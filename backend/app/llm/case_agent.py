"""Outside updates (technician, cleaner, phone call, outage, check-out...) → keep the related case moving."""
import json
import logging
from dataclasses import dataclass, field

from sqlmodel import Session, select

from .. import cases as case_engine
from .. import clock
from ..config import GEMINI_MODEL_CHAT
from ..models import Case, Event, Node, Reservation
from ..redact import redact_all
from ..safe_view import unit_view
from ..timeutil import human
from .gemini import LLMUnavailable, Tool, run_agent
from .prompts import CASE_SYSTEM

log = logging.getLogger("arbio.case")
STR = {"type": "string"}
INT = {"type": "integer"}
NUM = {"type": "number"}
ACTOR = "Arbio AI (cases)"


@dataclass
class CaseCtx:
    s: Session
    event: Event
    unit_id: str | None
    reservation_id: str | None
    cases: set = field(default_factory=set)

    def case(self, case_id) -> Case | None:
        c = self.s.get(Case, case_id) if case_id else None
        if c is None:
            return None
        if self.unit_id and c.unit_id and c.unit_id != self.unit_id:
            return None  # stay inside the current unit's context
        return c


def related_cases(s: Session, unit_id: str | None, reservation_id: str | None) -> list[Case]:
    q = select(Case).where(Case.status.in_(case_engine.OPEN_STATES))
    out = []
    for c in s.exec(q.order_by(Case.created_at.desc())).all():
        if (reservation_id and c.reservation_id == reservation_id) or (unit_id and c.unit_id == unit_id):
            out.append(c)
    return out


def build_tools(c: CaseCtx) -> list[Tool]:
    T = Tool
    prio = {"type": "string", "enum": ["urgent", "high", "medium", "low"]}

    def note(case_id, note):
        case = c.case(case_id)
        if not case:
            return {"error": "unknown case"}
        case_engine.log(c.s, case.id, ACTOR, "event", redact_all(note))
        c.cases.add(case.id)
        return {"ok": True}

    def status(case_id, status, note=""):
        case = c.case(case_id)
        if not case:
            return {"error": "unknown case"}
        if status == "closed":
            return {"error": "Only humans close cases."}
        try:
            case_engine.set_status(c.s, case, status, ACTOR, note)
        except case_engine.CaseRuleError as e:
            return {"error": str(e)}
        c.cases.add(case.id)
        return {"ok": True}

    def priority(case_id, priority, reason):
        case = c.case(case_id)
        if not case:
            return {"error": "unknown case"}
        case_engine.raise_priority(c.s, case, priority, reason, ACTOR)
        c.cases.add(case.id)
        return {"ok": True, "priority": case.priority}

    def task(case_id, team, description):
        case = c.case(case_id)
        if not case:
            return {"error": "unknown case"}
        t = case_engine.add_task(c.s, case.id, team, redact_all(description), actor=ACTOR)
        c.cases.add(case.id)
        return {"task_id": t.id, "due": human(t.due_at)}

    def create(title, category, summary, priority=""):
        case = case_engine.create_case(c.s, title, category, priority=priority or None, reservation_id=c.reservation_id,
                                       unit_id=c.unit_id, summary=redact_all(summary), created_by=ACTOR)
        c.cases.add(case.id)
        return {"case_id": case.id, "team": case.assigned_team}

    def draft(text, case_id=0):
        case = c.case(case_id)
        rid = (case.reservation_id if case else None) or c.reservation_id
        if not rid:
            return {"error": "no guest on this case"}
        a = case_engine.request_approval(c.s, case.id if case else None, "send_guest_message",
                                         {"reservation_id": rid, "text": text}, "Guest update after outside news",
                                         team=case.assigned_team if case else "guest_comm_de_at", requested_by=ACTOR)
        return {"approval_id": a.id}

    def spend(amount_eur, purpose, case_id=0):
        case = c.case(case_id)
        a = case_engine.request_approval(c.s, case.id if case else None, "spend", {"amount": amount_eur, "purpose": purpose},
                                         f"Spend {amount_eur} EUR: {purpose}",
                                         team=case.assigned_team if case else "guest_comm_de_at", requested_by=ACTOR)
        return {"approval_id": a.id}

    def compensation(amount_eur, reason, case_id=0):
        case = c.case(case_id)
        rid = (case.reservation_id if case else None) or c.reservation_id
        a = case_engine.request_approval(c.s, case.id if case else None, "compensation",
                                         {"reservation_id": rid, "amount": amount_eur, "reason": reason},
                                         f"Proposed {amount_eur} EUR: {reason}", team="guest_experience", requested_by=ACTOR)
        return {"approval_id": a.id}

    return [
        T("add_case_note", "Record the update on a case.", {"case_id": INT, "note": STR}, note, ["case_id", "note"]),
        T("update_case_status", "Set status (not closed).", {"case_id": INT, "status": STR, "note": STR}, status,
          ["case_id", "status"]),
        T("raise_priority", "Raise priority.", {"case_id": INT, "priority": prio, "reason": STR}, priority,
          ["case_id", "priority", "reason"]),
        T("add_task", "Task for a team.", {"case_id": INT, "team": STR, "description": STR}, task,
          ["case_id", "team", "description"]),
        T("create_case", "New case for this unit/guest.", {"title": STR, "category": STR, "summary": STR, "priority": prio},
          create, ["title", "category", "summary"]),
        T("draft_guest_message", "Draft for the guest (a human approves).", {"text": STR, "case_id": INT}, draft, ["text"]),
        T("propose_spend", "Ask approval to spend money.", {"amount_eur": NUM, "purpose": STR, "case_id": INT}, spend,
          ["amount_eur", "purpose"]),
        T("propose_compensation", "Ask approval for compensation.", {"amount_eur": NUM, "reason": STR, "case_id": INT},
          compensation, ["amount_eur", "reason"]),
        T("finish", "Done.", {"summary": STR}, None, ["summary"]),
    ]


def handle_update(s: Session, event: Event) -> dict:
    refs = event.refs or {}
    rid = refs.get("reservationResourceId")
    uid = refs.get("unitResourceId") or (s.get(Reservation, rid).unit_id if rid and s.get(Reservation, rid) else None)
    c = CaseCtx(s=s, event=event, unit_id=uid, reservation_id=rid)
    rel = related_cases(s, uid, rid)
    r = s.get(Reservation, rid) if rid else None
    ctx = {
        "now": human(clock.now(s)),
        "update": {"kind": event.kind, "from": event.source, "at": human(event.at), "text": redact_all(event.text)},
        "unit": ({"name": s.get(Node, uid).name, "city": s.get(Node, uid).city,
                  "amenities": unit_view(s, uid)["amenities"]} if uid else None),
        "guest_stay": ({"reservation_id": r.resource_id, "first_name": r.guest_first_name, "arrival": human(r.arrival),
                        "departure": human(r.departure), "guests": (r.doc.get("guest") or {}).get("composition")} if r else None),
        "related_open_cases": [case_engine.case_brief(s, x, 6) for x in rel],
    }
    finish, trace, error = None, [], None
    try:
        res = run_agent(GEMINI_MODEL_CHAT, CASE_SYSTEM, "CONTEXT:\n" + json.dumps(ctx, ensure_ascii=False, default=str),
                        build_tools(c), max_steps=10)
        finish, trace, error = res.finish, res.trace, res.error
    except LLMUnavailable as e:
        error = str(e)
    except Exception as e:
        log.exception("case agent failed")
        error = f"{type(e).__name__}: {e}"
    if not finish:  # fallback: attach to the most relevant case, or open one for a human
        if rel:
            case_engine.log(s, rel[0].id, ACTOR, "event", f"{event.kind} from {event.source}: {redact_all(event.text)}")
            c.cases.add(rel[0].id)
        else:
            case = case_engine.create_case(s, f"Update needs review: {event.kind} from {event.source}", "guest_request",
                                           reservation_id=rid, unit_id=uid, summary=redact_all(event.text), created_by=ACTOR)
            c.cases.add(case.id)
        finish = {"summary": f"Fallback: attached for human review ({error})."}
    for cid in c.cases:
        case_engine.log(s, cid, ACTOR, "tool", "Case AI steps: " + " → ".join(t["tool"] for t in trace), {"trace": trace})
    s.commit()
    return {"summary": finish.get("summary"), "cases": sorted(c.cases), "error": error, "trace": trace}
