"""Guest chat: message → guardrails → Gemini with scoped tools → policy → reply."""
import json
import logging

from sqlmodel import Session

from .. import cases as case_engine
from .. import clock
from .. import settings as cfg
from ..config import GEMINI_MODEL_CHAT
from ..models import Case, Message, Reservation
from ..safe_view import guest_context
from ..services import guest as g
from ..services.messaging import send_guest_message
from .gemini import LLMUnavailable, Tool, run_agent
from .guardrails import filter_secrets, precheck
from .prompts import CHAT_SYSTEM

log = logging.getLogger("arbio.chat")
STR = {"type": "string"}
NUM = {"type": "number"}
INT = {"type": "integer"}

HANDOVER_TEXT = {
    "de": "Danke für Ihre Nachricht. Ich habe das an mein Team weitergegeben, wir melden uns so schnell wie möglich.",
    "it": "Grazie per il messaggio. L'ho passato al mio team, vi rispondiamo il prima possibile.",
    "fr": "Merci pour votre message. Je l'ai transmis à mon équipe, nous revenons vers vous au plus vite.",
    "en": "Thank you for your message. I have passed this on to my team and we will get back to you as soon as possible.",
}


def build_tools(c: g.GuestCtx) -> list[Tool]:
    T = Tool
    return [
        T("get_my_reservation", "This guest's booking (dates, guests, extras, payment state).", {}, lambda: g.get_my_reservation(c)),
        T("get_unit_info", "Unit data (amenities with status, house rules, check-in steps, notes). Optional topic filter.",
          {"topic": STR}, lambda topic="": g.get_unit_info(c, topic)),
        T("search_knowledge", "Search valid knowledge entries for this apartment/building/city.", {"query": STR},
          lambda query: g.search_knowledge(c, query), ["query"]),
        T("get_cleaning_status", "Cleaning and repair plan for this apartment around this stay.", {}, lambda: g.get_cleaning_status(c)),
        T("check_availability", "Is this apartment (or others in the city) free between two dates (YYYY-MM-DD)?",
          {"from_date": STR, "to_date": STR}, lambda from_date, to_date: g.check_availability(c, from_date, to_date),
          ["from_date", "to_date"]),
        T("get_lock_status", "Status/battery/last events of the locks on the way to this apartment.", {}, lambda: g.get_lock_status(c)),
        T("get_my_access_codes", "The guest's own door codes (only within the stay window).", {}, lambda: g.get_my_access_codes(c)),
        T("request_backup_access", "Lockout: release the backup key box code if the system allows it, else ask a human.",
          {"guest_report": STR}, lambda guest_report="": g.request_backup_access(c, guest_report)),
        T("request_time_change", "Late check-out or early check-in request. kind: late_checkout | early_checkin.",
          {"kind": {"type": "string", "enum": ["late_checkout", "early_checkin"]}, "requested_time": STR},
          lambda kind, requested_time: g.request_time_change(c, kind, requested_time), ["kind", "requested_time"]),
        T("create_case", "Open (or update) a case for a problem a team must handle.",
          {"title": STR, "category": STR, "priority": {"type": "string", "enum": ["urgent", "high", "medium", "low"]},
           "summary": STR}, lambda title, category, priority="", summary="": g.create_case(c, title, category, priority, summary),
          ["title", "category", "summary"]),
        T("add_task", "Add a task for a team on the current case.", {"team": STR, "description": STR, "case_id": INT},
          lambda team, description, case_id=None: g.add_task(c, team, description, case_id), ["team", "description"]),
        T("add_case_note", "Write what was tried / learned on the current case.", {"note": STR, "case_id": INT},
          lambda note, case_id=None: g.add_case_note(c, note, case_id), ["note"]),
        T("get_case_status", "Status of this guest's cases and their tasks.", {}, lambda: g.get_case_status(c)),
        T("schedule_followup", "Promise the guest an update within N minutes (creates a timer).",
          {"minutes": INT, "note": STR}, lambda minutes, note="": g.schedule_followup(c, minutes, note), ["minutes"]),
        T("escalate_to_human", "Hand over to a human now (safety, vulnerable guests, decisions you may not take).",
          {"reason": STR, "urgency": {"type": "string", "enum": ["urgent", "high", "medium", "low"]}, "category": STR},
          lambda reason, urgency="high", category="guest_request": g.escalate_to_human(c, reason, urgency, category), ["reason"]),
        T("propose_compensation", "Propose compensation/refund/hotel cost for human approval. Never tell the amount to the guest.",
          {"amount_eur": NUM, "reason": STR}, lambda amount_eur, reason: g.propose_compensation(c, amount_eur, reason),
          ["amount_eur", "reason"]),
        T("propose_payment_link", "Ask a human to send a payment link (extras like parking, pets, late check-out).",
          {"amount_eur": NUM, "purpose": STR}, lambda amount_eur, purpose: g.propose_payment_link(c, amount_eur, purpose),
          ["amount_eur", "purpose"]),
        T("report_contradiction", "Guest says our info is wrong, or sources disagree. Marks the entry disputed, opens a case.",
          {"topic": STR, "guest_statement": STR, "knowledge_id": STR},
          lambda topic, guest_statement, knowledge_id="": g.report_contradiction(c, topic, guest_statement, knowledge_id),
          ["topic", "guest_statement"]),
        T("suggest_knowledge", "Suggest a new/corrected knowledge entry (a manager approves it).",
          {"title": STR, "body": STR, "expires_in_days": INT, "replaces_id": STR},
          lambda title, body, expires_in_days=180, replaces_id="": g.suggest_knowledge(c, title, body, expires_in_days, replaces_id),
          ["title", "body"]),
        T("finish", "Final answer to the guest.",
          {"reply": STR, "outcome": {"type": "string", "enum": ["answered", "answered_and_case", "handover"]},
           "confidence": NUM, "category": STR}, None, ["reply", "outcome", "confidence"]),
    ]


def handle_guest_message(s: Session, reservation_id: str, text: str | None, *, store: bool = True,
                         source: str = "guest") -> dict:
    """Process one guest message (or, with text=None, re-evaluate an open conversation)."""
    r = s.get(Reservation, reservation_id)
    if r is None:
        raise ValueError("unknown reservation")
    if text and store:
        s.add(Message(reservation_id=reservation_id, at=clock.now(s), incoming=True, sent_by=None, body=text, channel="chat"))
        s.commit()  # visible to the guest's chat (and the team) at once, not only after the AI has answered
    recent_incoming = text or _last_incoming(s, reservation_id)
    flags = precheck(recent_incoming)
    ctx = g.GuestCtx(s=s, reservation_id=reservation_id)
    context = guest_context(s, reservation_id)
    user = ("CONTEXT (this guest only):\n" + json.dumps(context, ensure_ascii=False, default=str) +
            f"\n\nSAFETY FLAGS from our keyword check: {flags.as_text()}"
            + (f"\n\nNEW GUEST MESSAGE:\n{text}" if text else
               "\n\nThe conversation above is waiting for an answer from us. Answer the guest's latest message(s).")
            )
    trace, finish, error = [], None, None
    try:
        res = run_agent(GEMINI_MODEL_CHAT, CHAT_SYSTEM, user, build_tools(ctx))
        trace, finish, error = res.trace, res.finish, res.error
    except LLMUnavailable as e:
        error = str(e)
    except Exception as e:  # never leave a guest without an answer
        log.exception("chat agent failed")
        error = f"{type(e).__name__}: {e}"

    lang = (r.language or "en")[:2]
    if not finish or not (finish.get("reply") or "").strip():
        finish = {"reply": HANDOVER_TEXT.get(lang, HANDOVER_TEXT["en"]), "outcome": "handover", "confidence": 0.0,
                  "category": "guest_request"}
    outcome = finish.get("outcome", "handover")
    confidence = float(finish.get("confidence") or 0)
    category = finish.get("category") or "guest_request"
    policy_notes = []

    # --- policy enforced in code
    if outcome == "answered" and confidence < float(cfg.get(s, "ai_chat.confidence_min")):
        outcome = "handover"
        policy_notes.append(f"low confidence {confidence:.2f} → handover")
    if outcome == "handover" and not ctx.touched_cases:
        g.escalate_to_human(ctx, f"Assistant could not solve it: {(recent_incoming or '')[:160]}",
                            "high" if (flags.safety or flags.money) else "medium", category)
        policy_notes.append("handover → case created")
    if flags.needs_human:
        reason = f"Safety flags ({flags.as_text()}: {', '.join(flags.matched)})"
        if ctx.touched_cases:
            for cid in ctx.touched_cases:
                c = s.get(Case, cid)
                case_engine.raise_priority(s, c, "urgent", reason)
                c.needs_human = True
                s.add(c)
        else:
            g.escalate_to_human(ctx, reason, "urgent", "health_safety")
        policy_notes.append("safety flags → urgent + human")
    reply, removed = filter_secrets(s, finish["reply"], ctx.released)
    if removed:
        policy_notes.append("secret removed from reply")
    case_id = ctx.case_id or (next(iter(ctx.touched_cases)) if ctx.touched_cases else None)
    msg = send_guest_message(s, reservation_id, reply, sent_by="Arbio AI", case_id=case_id)
    for cid in ctx.touched_cases:
        if cid != case_id:
            case_engine.log(s, cid, "Arbio AI", "message_out", reply)
        if text:
            case_engine.log(s, cid, "guest", "message_in", text)
    if case_id and trace:
        case_engine.log(s, case_id, "Arbio AI", "tool", "AI steps: " + " → ".join(t["tool"] for t in trace),
                        {"trace": trace, "policy": policy_notes, "error": error, "confidence": confidence})
    s.commit()
    return {"reply": reply, "message_id": msg.id, "outcome": outcome, "confidence": confidence, "case_id": case_id,
            "cases": sorted(ctx.touched_cases), "flags": flags.as_text(), "policy": policy_notes, "error": error,
            "trace": trace}


def _last_incoming(s: Session, reservation_id: str) -> str:
    from sqlmodel import select
    msgs = s.exec(select(Message).where(Message.reservation_id == reservation_id, Message.incoming == True)  # noqa: E712
                  .order_by(Message.at.desc())).all()[:3]
    return "\n".join(m.body for m in reversed(msgs))
