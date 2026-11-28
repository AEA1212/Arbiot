"""Ops mailbox: the careful path. Stronger model + thinking; internal actions only, every outbound text is a draft."""
import json
import logging
from dataclasses import dataclass, field
from datetime import timedelta

from sqlmodel import Session, select

from .. import cases as case_engine
from .. import clock, routing
from ..config import GEMINI_MODEL_EMAIL
from ..inheritance import units_under
from ..knowledge import owner_teams_for
from ..models import Case, Email, Fact, KnowledgeSuggestion, Node, Reservation, Secret
from ..redact import redact_all
from ..safe_view import email_context
from ..timeutil import human, parse_dt
from .gemini import LLMUnavailable, Tool, run_agent
from .prompts import EMAIL_SYSTEM

log = logging.getLogger("arbio.email")
STR = {"type": "string"}
INT = {"type": "integer"}
NUM = {"type": "number"}
ACTOR = "Arbio AI (mail)"


@dataclass
class EmailCtx:
    s: Session
    email: Email
    secrets: dict
    event_id: int | None = None
    cases: set = field(default_factory=set)

    @property
    def now(self):
        return clock.now(self.s)


def _dt(value: str | None):
    if not value:
        return None
    try:
        return parse_dt(value if "T" in value else value + "T00:00")
    except ValueError:
        return None


def _scope_ok(c: EmailCtx, scope_id: str) -> bool:
    return c.s.get(Node, scope_id) is not None


def t_create_case(c: EmailCtx, title: str, category: str, summary: str, scope_id: str = "", reservation_id: str = "",
                  priority: str = "") -> dict:
    unit_id = scope_id if scope_id and (n := c.s.get(Node, scope_id)) is not None and n.layer == "unit" else None
    if reservation_id and c.s.get(Reservation, reservation_id) is None:
        reservation_id = ""
    team = None
    if category == "owner" or "owner" in (title + summary).lower():
        city = (c.s.get(Node, scope_id).city if scope_id and _scope_ok(c, scope_id) else None)
        team = routing.team_for("owner", city)
    if category in ("noise", "damage", "house_rules", "health_safety", "pests") and priority in ("", "medium", "low"):
        priority = "high"
    case = case_engine.create_case(c.s, title, category, priority=priority or None, reservation_id=reservation_id or None,
                                   unit_id=unit_id, summary=redact_all(summary), created_by=ACTOR, team=team,
                                   tags=["email"])
    if scope_id and not unit_id and _scope_ok(c, scope_id):
        case.tags = ["email", f"scope:{scope_id}"]
        c.s.add(case)
    c.email.case_id = c.email.case_id or case.id
    c.cases.add(case.id)
    case_engine.log(c.s, case.id, ACTOR, "event", f"From email '{c.email.subject}' ({c.email.from_name})")
    return {"case_id": case.id, "team": case.assigned_team, "priority": case.priority, "due": human(case.due_at)}


def t_link_to_case(c: EmailCtx, case_id: int, note: str, raise_priority_to: str = "") -> dict:
    case = c.s.get(Case, case_id)
    if case is None:
        return {"error": "unknown case"}
    case_engine.log(c.s, case.id, ACTOR, "event", f"Email from {c.email.from_name}: {c.email.subject}. {redact_all(note)}")
    if raise_priority_to in case_engine.PRIORITIES:
        case_engine.raise_priority(c.s, case, raise_priority_to, note[:120], ACTOR)
    c.email.case_id = c.email.case_id or case.id
    c.cases.add(case.id)
    return {"ok": True}


def t_add_task(c: EmailCtx, case_id: int, team: str, description: str) -> dict:
    if c.s.get(Case, case_id) is None:
        return {"error": "unknown case"}
    t = case_engine.add_task(c.s, case_id, team, redact_all(description), actor=ACTOR)
    c.cases.add(case_id)
    return {"task_id": t.id, "due": human(t.due_at)}


def t_store_fact(c: EmailCtx, scope_id: str, key: str, text: str, valid_from: str = "", valid_until: str = "",
                 secret_token: str = "") -> dict:
    if not _scope_ok(c, scope_id):
        return {"error": "unknown scope_id; use an id from our_places"}
    secret_id = None
    if secret_token:
        value = c.secrets.get(secret_token.strip())
        if not value:
            return {"error": "unknown secret token"}
        sec = Secret(scope_id=scope_id, kind="door_code" if "code" in key.lower() or "door" in key.lower() else "other",
                     label=key, value=value, valid_from=_dt(valid_from), valid_until=_dt(valid_until),
                     source=f"email:{c.email.id}")
        c.s.add(sec)
        c.s.flush()
        secret_id = sec.id
        # the previous code of the same door stops when the new one starts
        if sec.kind == "door_code" and sec.valid_from:
            for old in c.s.exec(select(Secret).where(Secret.kind == "door_code", Secret.id != sec.id)).all():
                if old.scope_id in _related_scopes(c.s, scope_id) and (old.valid_until is None or old.valid_until > sec.valid_from):
                    old.valid_until = sec.valid_from
                    c.s.add(old)
    for tok in c.secrets:
        text = text.replace(tok, "[code stored securely]")
    f = Fact(scope_id=scope_id, key=key, text=redact_all(text), valid_from=_dt(valid_from), valid_until=_dt(valid_until),
             secret_id=secret_id, source_event_id=c.event_id, created_at=c.now)
    c.s.add(f)
    c.s.flush()
    return {"fact_id": f.id, "secret_stored": bool(secret_id)}


def _related_scopes(s: Session, scope_id: str) -> set:
    """The node, its ancestors and its descendants (a building code can live on the property or building)."""
    out = {scope_id}
    n = s.get(Node, scope_id)
    while n is not None and n.parent_pms:
        n = s.exec(select(Node).where(Node.pms_id == n.parent_pms)).first()
        if n:
            out.add(n.resource_id)
    root = s.get(Node, scope_id)
    if root:
        out |= {x.resource_id for x in s.exec(select(Node)).all() if x.pms_id.startswith(root.pms_id + ".")}
    return out


def t_find_affected_stays(c: EmailCtx, scope_id: str, from_date: str = "", to_date: str = "") -> dict:
    if not _scope_ok(c, scope_id):
        return {"error": "unknown scope_id"}
    start = _dt(from_date) or c.now
    end = _dt(to_date) or start + timedelta(days=1)
    if end <= start:
        end = start + timedelta(days=1)
    out = []
    for u in units_under(c.s, scope_id):
        for r in c.s.exec(select(Reservation).where(Reservation.unit_id == u.resource_id)).all():
            if r.state in ("cancelled", "expired", "no_show", "completed"):
                continue
            if r.arrival < end and r.departure > start:
                out.append({"reservation_id": r.resource_id, "unit": u.name, "first_name": r.guest_first_name,
                            "arrival": human(r.arrival), "departure": human(r.departure), "language": r.language,
                            "state": r.state})
    return {"stays": out}


def _clean(c: EmailCtx, text: str) -> str:
    for tok in c.secrets:
        text = text.replace(tok, "[code]")
    return text


def t_draft_guest_message(c: EmailCtx, reservation_id: str, text: str, case_id: int = 0) -> dict:
    if c.s.get(Reservation, reservation_id) is None:
        return {"error": "unknown reservation"}
    case = c.s.get(Case, case_id) if case_id else None
    team = case.assigned_team if case else "guest_comm_de_at"
    a = case_engine.request_approval(c.s, case.id if case else None, "send_guest_message",
                                     {"reservation_id": reservation_id, "text": _clean(c, text)},
                                     f"Draft to guest (from email '{c.email.subject[:60]}')", team=team, requested_by=ACTOR)
    return {"approval_id": a.id, "status": "draft waiting for a human"}


def t_draft_external_reply(c: EmailCtx, to: str, subject: str, text: str, case_id: int = 0) -> dict:
    case = c.s.get(Case, case_id) if case_id else None
    team = case.assigned_team if case else "guest_comm_de_at"
    a = case_engine.request_approval(c.s, case.id if case else None, "send_external_message",
                                     {"to": to, "subject": subject, "text": _clean(c, text)},
                                     f"Draft reply to {to}", team=team, requested_by=ACTOR)
    return {"approval_id": a.id, "status": "draft waiting for a human"}


def t_propose_spend(c: EmailCtx, amount_eur: float, purpose: str, case_id: int = 0) -> dict:
    case = c.s.get(Case, case_id) if case_id else None
    a = case_engine.request_approval(c.s, case.id if case else None, "spend", {"amount": amount_eur, "purpose": purpose},
                                     f"Spend {amount_eur} EUR: {purpose}",
                                     team=case.assigned_team if case else "guest_comm_de_at", requested_by=ACTOR)
    return {"approval_id": a.id}


def t_suggest_knowledge(c: EmailCtx, title: str, body: str, scope_id: str = "", expires_in_days: int = 180) -> dict:
    sug = KnowledgeSuggestion(title=title, body=_clean(c, redact_all(body)), scope_id=scope_id or None,
                              expires_at=c.now + timedelta(days=max(7, min(int(expires_in_days), 730))),
                              created_by=ACTOR, created_at=c.now,
                              owner_teams=owner_teams_for(c.s, [scope_id] if scope_id else []))
    c.s.add(sug)
    c.s.flush()
    return {"suggestion_id": sug.id}


def build_tools(c: EmailCtx) -> list[Tool]:
    T = Tool
    prio = {"type": "string", "enum": ["urgent", "high", "medium", "low"]}
    return [
        T("create_case", "Open a case. scope_id = unit/building/property id from our_places.",
          {"title": STR, "category": STR, "summary": STR, "scope_id": STR, "reservation_id": STR, "priority": prio},
          lambda **a: t_create_case(c, **a), ["title", "category", "summary"]),
        T("link_to_case", "Attach this email to an existing open case.", {"case_id": INT, "note": STR, "raise_priority_to": prio},
          lambda **a: t_link_to_case(c, **a), ["case_id", "note"]),
        T("add_task", "Task for a team on a case.", {"case_id": INT, "team": STR, "description": STR},
          lambda **a: t_add_task(c, **a), ["case_id", "team", "description"]),
        T("store_fact", "Store a dated fact for a building/unit (dates as YYYY-MM-DDTHH:MM). Codes only via secret_token.",
          {"scope_id": STR, "key": STR, "text": STR, "valid_from": STR, "valid_until": STR, "secret_token": STR},
          lambda **a: t_store_fact(c, **a), ["scope_id", "key", "text"]),
        T("find_affected_stays", "Stays at/below a building or unit overlapping a period (minimal guest data).",
          {"scope_id": STR, "from_date": STR, "to_date": STR}, lambda **a: t_find_affected_stays(c, **a), ["scope_id"]),
        T("draft_guest_message", "Draft a message to a guest; a human approves before it is sent.",
          {"reservation_id": STR, "text": STR, "case_id": INT}, lambda **a: t_draft_guest_message(c, **a),
          ["reservation_id", "text"]),
        T("draft_external_reply", "Draft an email to an outside party (building management, owner, technician).",
          {"to": STR, "subject": STR, "text": STR, "case_id": INT}, lambda **a: t_draft_external_reply(c, **a),
          ["to", "subject", "text"]),
        T("propose_spend", "Ask a human to approve spending money.", {"amount_eur": NUM, "purpose": STR, "case_id": INT},
          lambda **a: t_propose_spend(c, **a), ["amount_eur", "purpose"]),
        T("suggest_knowledge", "Suggest a knowledge entry (manager approves).",
          {"title": STR, "body": STR, "scope_id": STR, "expires_in_days": INT}, lambda **a: t_suggest_knowledge(c, **a),
          ["title", "body"]),
        T("finish", "Done with this email.",
          {"summary": STR, "action": {"type": "string", "enum": ["logged", "case", "linked", "facts_only"]},
           "needs_human": {"type": "boolean"}}, None, ["summary", "action", "needs_human"]),
    ]


def handle_email(s: Session, email: Email, event_id: int | None = None) -> dict:
    ctx_json, secrets = email_context(s, email)
    c = EmailCtx(s=s, email=email, secrets=secrets, event_id=event_id)
    user = "CONTEXT:\n" + json.dumps(ctx_json, ensure_ascii=False, default=str)
    finish, trace, error = None, [], None
    try:
        res = run_agent(GEMINI_MODEL_EMAIL, EMAIL_SYSTEM, user, build_tools(c), thinking="high", max_steps=14)
        finish, trace, error = res.finish, res.trace, res.error
    except LLMUnavailable as e:
        error = str(e)
    except Exception as e:
        log.exception("email agent failed")
        error = f"{type(e).__name__}: {e}"
    if not finish:  # careful fallback: a human reads it
        case = case_engine.create_case(s, f"Email needs review: {email.subject[:100]}", "guest_request", priority="medium",
                                       summary=f"From {email.from_name}. The assistant could not process it ({error}).",
                                       created_by=ACTOR, tags=["email"])
        c.cases.add(case.id)
        finish = {"summary": "Fallback: sent to Guest Communication for review.", "action": "case", "needs_human": True}
    for cid in c.cases:
        case_engine.log(s, cid, ACTOR, "tool", "Mail AI steps: " + " → ".join(t["tool"] for t in trace),
                        {"trace": trace, "error": error})
        if finish.get("needs_human"):
            case = s.get(Case, cid)
            case.needs_human = True
            s.add(case)
    email.processed = True
    s.add(email)
    s.commit()
    return {"summary": finish.get("summary"), "action": finish.get("action"), "needs_human": finish.get("needs_human"),
            "cases": sorted(c.cases), "error": error, "trace": trace}
