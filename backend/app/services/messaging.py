"""Outgoing messages to guests and to external parties (building management, owners, technicians)."""
from sqlmodel import Session

from .. import clock
from ..cases import log
from ..models import Case, Email, Message


def send_guest_message(s: Session, reservation_id: str, text: str, sent_by: str = "Arbio AI",
                       case_id: int | None = None) -> Message:
    m = Message(reservation_id=reservation_id, at=clock.now(s), incoming=False, sent_by=sent_by, body=text,
                channel="chat", case_id=case_id)
    s.add(m)
    s.flush()
    if case_id:
        log(s, case_id, sent_by, "message_out", text)
    return m


def mark_guest_informed(s: Session, case_id: int):
    c = s.get(Case, case_id)
    if c and not c.guest_informed:
        c.guest_informed = True
        s.add(c)


def send_external(s: Session, to: str, subject: str, text: str, case_id: int | None = None,
                  sent_by: str = "Arbio Ops") -> Email:
    e = Email(received_at=clock.now(s), from_name=sent_by, from_email="ops@arbio.example", to=to, subject=subject,
              body=text, case_id=case_id, processed=True)
    s.add(e)
    s.flush()
    if case_id:
        log(s, case_id, sent_by, "message_out", f"Email to {to}: {subject}\n{text}")
    return e
