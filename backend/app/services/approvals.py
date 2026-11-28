"""Executing actions once a human approves them."""
import re

from sqlmodel import Session

from .. import clock
from ..cases import add_task, log
from ..models import Approval, Case, Reservation, Secret
from .messaging import mark_guest_informed, send_external, send_guest_message

PLACEHOLDER = re.compile(r"\{\{secret:(\d+)\}\}")


def resolve_placeholders(s: Session, text: str) -> str:
    """Codes are filled in only at the moment a human-approved message is sent."""
    def _sub(m):
        sec = s.get(Secret, int(m.group(1)))
        return sec.value if sec else "[code]"
    return PLACEHOLDER.sub(_sub, text or "")


def display_text(text: str) -> str:
    return PLACEHOLDER.sub("[door code, filled in on send]", text or "")


def execute(s: Session, a: Approval, decided_by: str, edited_text: str | None = None) -> str:
    p = dict(a.params or {})
    if edited_text:
        p["text"] = edited_text
    case_id = a.case_id
    act = a.action
    if act == "send_guest_message":
        send_guest_message(s, p["reservation_id"], resolve_placeholders(s, p["text"]), sent_by=f"{decided_by} (Arbio)",
                           case_id=case_id)
        if case_id:
            mark_guest_informed(s, case_id)
        result = "Message sent to guest."
    elif act == "send_external_message":
        send_external(s, p.get("to", ""), p.get("subject", ""), p["text"], case_id=case_id, sent_by=f"{decided_by} (Arbio)")
        result = f"Email sent to {p.get('to')}."
    elif act == "compensation":
        msg = p.get("text") or (f"We are sorry for the trouble. As a gesture we will refund {p.get('amount')} EUR "
                                f"({p.get('reason', '')}). You will see it within a few days.")
        if p.get("reservation_id"):
            send_guest_message(s, p["reservation_id"], msg, sent_by=f"{decided_by} (Arbio)", case_id=case_id)
        if case_id:
            add_task(s, case_id, "finops", f"Pay out approved compensation {p.get('amount')} EUR ({p.get('reason', '')})",
                     actor=decided_by, priority="medium")
        result = "Compensation approved, guest told, FinOps task created."
    elif act == "payment_link":
        r = s.get(Reservation, p.get("reservation_id"))
        link = f"https://pay.arbio.example/{(r.resource_id if r else 'x')[-6:]}-{a.id}"
        send_guest_message(s, p["reservation_id"], p.get("text") or
                           f"Here is your payment link for {p.get('purpose')}: {link} ({p.get('amount')} EUR)",
                           sent_by=f"{decided_by} (Arbio)", case_id=case_id)
        result = f"Payment link sent ({link})."
    elif act == "spend":
        if case_id:
            log(s, case_id, decided_by, "approval", f"Spending approved: {p.get('amount')} EUR for {p.get('purpose')}")
        result = "Spending approved."
    elif act == "backup_access":
        sec = s.get(Secret, p.get("secret_id")) if p.get("secret_id") else None
        if sec:
            send_guest_message(s, p["reservation_id"], f"The code for the key box is {sec.value}. {p.get('where', '')}".strip(),
                               sent_by=f"{decided_by} (Arbio)", case_id=case_id)
        result = "Backup access released."
    else:
        result = f"Approved ({act}); nothing to execute automatically."
    a.status = "approved"
    a.decided_by = decided_by
    a.decided_at = clock.now(s)
    s.add(a)
    if case_id:
        log(s, case_id, decided_by, "approval", f"Approved {act}: {result}")
        c = s.get(Case, case_id)
        if c and c.status == "open":
            c.status = "in_progress"
            s.add(c)
    return result


def reject(s: Session, a: Approval, decided_by: str, note: str = "") -> None:
    a.status = "rejected"
    a.decided_by = decided_by
    a.decided_at = clock.now(s)
    s.add(a)
    if a.case_id:
        log(s, a.case_id, decided_by, "approval", f"Rejected {a.action}" + (f": {note}" if note else ""))
