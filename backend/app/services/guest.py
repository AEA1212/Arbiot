"""Backend APIs for one guest's reservation. The reservation is always taken from the server-side context."""
from dataclasses import dataclass, field
from datetime import datetime, timedelta

from sqlmodel import Session, select

from .. import cases as case_engine
from .. import clock, knowledge, routing
from .. import settings as cfg
from ..inheritance import chain_ids, check_in_steps
from ..models import AccessCode, Case, Event, Job, KnowledgeSuggestion, LockDevice, Node, Reservation, Secret
from ..safe_view import unit_view
from ..timeutil import combine, human


@dataclass
class GuestCtx:
    s: Session
    reservation_id: str
    actor: str = "Arbio AI"
    released: set = field(default_factory=set)  # secret values released by guarded services in this turn
    touched_cases: set = field(default_factory=set)
    case_id: int | None = None  # the case this turn works on (created or found)

    @property
    def r(self) -> Reservation:
        return self.s.get(Reservation, self.reservation_id)

    @property
    def now(self) -> datetime:
        return clock.now(self.s)


# ------------------------------------------------------------------ read
def get_my_reservation(c: GuestCtx) -> dict:
    r = c.r
    return {"guest_first_name": r.guest_first_name, "unit": s_name(c.s, r.unit_id), "arrival": human(r.arrival),
            "departure": human(r.departure), "state": r.state, "payment_state": r.payment_state,
            "guests": (r.doc.get("guest") or {}).get("composition"),
            "extras": [e.get("name") if isinstance(e, dict) else e for e in (r.doc.get("pricing") or {}).get("extras") or []]}


def s_name(s: Session, node_id: str) -> str:
    n = s.get(Node, node_id)
    return n.name if n else node_id


def get_unit_info(c: GuestCtx, topic: str = "") -> dict:
    view = unit_view(c.s, c.r.unit_id)
    if not topic:
        return view
    t = topic.lower()
    amen = [a for a in view["amenities"] if t in str(a).lower()]
    return {"topic": topic, "matching_amenities": amen, "unit": view if not amen else {"name": view["name"]}}


def search_knowledge(c: GuestCtx, query: str) -> dict:
    hits = knowledge.search(c.s, c.r.unit_id, query, c.now)
    return {"results": [{"id": k.resource_id, "title": k.title, "written": k.created_at.date().isoformat(),
                         "body": k.body} for k in hits],
            "note": "Only valid (not expired, not disputed) entries are returned. Entries can still be outdated."}


def get_cleaning_status(c: GuestCtx) -> dict:
    r = c.r
    day_start = r.arrival.replace(hour=0, minute=0)
    jobs = c.s.exec(select(Job).where(Job.unit_id == r.unit_id)).all()
    relevant = [j for j in jobs if j.scheduled_at and day_start - timedelta(days=1) <= j.scheduled_at <= r.departure + timedelta(days=1)]
    return {"jobs": [{"name": j.name, "department": j.department, "status": j.status,
                      "scheduled": human(j.scheduled_at), "finished": human(j.finished_at) if j.finished_at else None,
                      "for_this_stay": j.reservation_id == r.resource_id} for j in relevant]}


def check_availability(c: GuestCtx, from_date: str, to_date: str) -> dict:
    start = combine(from_date, "15:00")
    end = combine(to_date, "11:00")
    r = c.r
    city = c.s.get(Node, r.unit_id).city

    def free(unit_id: str) -> bool:
        res = c.s.exec(select(Reservation).where(Reservation.unit_id == unit_id)).all()
        return not any(x.resource_id != r.resource_id and x.state not in ("cancelled", "expired", "no_show")
                       and x.arrival < end and x.departure > start for x in res)

    units = c.s.exec(select(Node).where(Node.layer == "unit")).all()
    alternatives = [{"unit": u.name, "max_guests": u.doc.get("maxOccupancy"), "bedrooms": u.doc.get("bedrooms")}
                    for u in units if u.city == city and u.resource_id != r.unit_id and free(u.resource_id)]
    return {"same_apartment_free": free(r.unit_id), "other_free_apartments_same_city": alternatives,
            "note": "Availability only. Holding or moving a booking is done by Central Ops after a human decision."}


def _locks(c: GuestCtx) -> list[LockDevice]:
    ids = chain_ids(c.s, c.r.unit_id)
    return list(c.s.exec(select(LockDevice).where(LockDevice.scope_id.in_(ids))).all())


def get_lock_status(c: GuestCtx) -> dict:
    out = []
    for d in _locks(c):
        recent = c.s.exec(select(Event).where(Event.kind == "device_event", Event.status == "processed")
                          .order_by(Event.at.desc())).all()
        last = next((e for e in recent if (e.refs or {}).get("smartLockResourceId") == d.resource_id), None)
        out.append({"name": d.name, "status": d.status, "battery": d.battery, "lock_state": d.lock_state,
                    "battery_powered": d.provider == "vendor_b", "last_event": f"{human(last.at)} {last.text}" if last else None})
    return {"locks": out}


def _code_window(c: GuestCtx) -> tuple[datetime, datetime]:
    r = c.r
    return r.arrival.replace(hour=0, minute=0) - timedelta(days=2), r.departure


def get_my_access_codes(c: GuestCtx) -> dict:
    start, end = _code_window(c)
    if not (start <= c.now <= end):
        return {"available": False, "reason": "Codes are shared from two days before arrival until check-out."}
    out = []
    names = {d.resource_id: d.name for d in c.s.exec(select(LockDevice)).all()}
    for a in c.s.exec(select(AccessCode).where(AccessCode.reservation_id == c.reservation_id)).all():
        out.append({"door": names.get(a.lock_id, a.lock_id), "code": a.code, "valid_from": human(a.valid_from),
                    "valid_until": human(a.valid_until)})
        c.released.add(a.code)
    for sec in c.s.exec(select(Secret).where(Secret.scope_id.in_(chain_ids(c.s, c.r.unit_id)),
                                             Secret.kind == "door_code")).all():
        if (sec.valid_from is None or sec.valid_from <= c.now) and (sec.valid_until is None or c.now < sec.valid_until):
            out.append({"door": sec.label.split(":")[0], "code": sec.value,
                        "valid_until": human(sec.valid_until) if sec.valid_until else None})
            c.released.add(sec.value)
    return {"available": True, "codes": out}


def request_backup_access(c: GuestCtx, guest_report: str = "") -> dict:
    """Guarded: stay window + open access case + technical evidence → release key box code; otherwise ask a human."""
    r = c.r
    now = c.now
    # from 1h before check-in time until check-out; earlier = an early check-in question for a human
    in_window = r.arrival - timedelta(minutes=float(cfg.get(c.s, "backup_key.before_checkin_minutes"))) <= now <= r.departure
    case = case_engine.find_open_case(c.s, reservation_id=r.resource_id, category="access")
    if case is None:
        case = case_engine.create_case(c.s, f"Guest cannot get into {s_name(c.s, r.unit_id)}", "access",
                                       priority="urgent", reservation_id=r.resource_id,
                                       summary=guest_report or "Guest reports a lockout.", created_by=c.actor)
    c.case_id = case.id
    c.touched_cases.add(case.id)
    evidence = []
    for d in _locks(c):
        if d.provider == "vendor_b" and (d.status != "online" or (d.battery is not None and d.battery <= 10)):
            evidence.append(f"{d.name}: status {d.status}, battery {d.battery}%")
    unit_ids = chain_ids(c.s, r.unit_id)
    secret = c.s.exec(select(Secret).where(Secret.scope_id.in_(unit_ids), Secret.kind == "backup_key_code")).first()
    where = next((m.get("instructions") for st in check_in_steps(c.s, r.unit_id)
                  if (st.get("lock") or {}).get("classification") == "backup" for m in st.get("accessMethods") or []), "")
    if secret is None:
        case_engine.raise_priority(c.s, case, "urgent", "No backup key on file for this flat", c.actor)
        return {"released": False, "reason": "There is no backup key for this apartment. A colleague is alerted now.",
                "case_id": case.id}
    if not (in_window and evidence):
        case_engine.request_approval(c.s, case.id, "backup_access",
                                     {"reservation_id": r.resource_id, "secret_id": secret.id, "where": where},
                                     f"Backup key requested. In stay window: {in_window}. Evidence: {evidence or 'none'}. "
                                     f"Guest says: {guest_report[:200]}", team="guest_comm_de_at", requested_by=c.actor)
        return {"released": False, "reason": "Needs a colleague's approval (no technical lock fault seen). "
                "Tell the guest a colleague is checking right now.", "case_id": case.id}
    c.released.add(secret.value)
    case_engine.log(c.s, case.id, c.actor, "tool", f"Backup key code released to guest. Evidence: {'; '.join(evidence)}")
    who, channel = routing.responder("guest_comm_de_at", "urgent", now)
    case_engine.notify(c.s, "guest_comm_de_at", f"Backup key code released to {r.guest_first_name} ({s_name(c.s, r.unit_id)}). "
                       "Stay in contact until the guest confirms they are inside.", person=who, channel=channel, case_id=case.id)
    if not any("backup key" in t.description.lower() for t in case_engine.tasks_of(c.s, case.id)):
        case_engine.add_task(c.s, case.id, "cleaning_partner", "Backup key is out: check the key is back in the key box at the next cleaning",
                             due_at=r.departure + timedelta(hours=2), actor=c.actor, priority="low")
        pm = routing.team_for("repair", c.s.get(Node, r.unit_id).city)
        case_engine.add_task(c.s, case.id, pm, f"Fix the smart lock ({'; '.join(evidence)}): replace batteries / check lock",
                             actor=c.actor, priority="urgent")
    return {"released": True, "key_box_code": secret.value, "where": where, "case_id": case.id,
            "next": "Stay with the guest until they confirm they are inside."}


def request_time_change(c: GuestCtx, kind: str, requested_time: str) -> dict:
    """Late check-out / early check-in. Never promise; auto-yes only when the plan clearly allows it."""
    r = c.r
    unit_res = c.s.exec(select(Reservation).where(Reservation.unit_id == r.unit_id)).all()
    if kind == "late_checkout":
        next_arrival = [x for x in unit_res if x.resource_id != r.resource_id and x.state not in ("cancelled", "expired")
                        and x.arrival.date() == r.departure.date()]
        info = {"new_guest_arrives_same_day": bool(next_arrival)}
    else:
        jobs = c.s.exec(select(Job).where(Job.unit_id == r.unit_id, Job.department == "housekeeping")).all()
        today = [j for j in jobs if j.scheduled_at and j.scheduled_at.date() == r.arrival.date()]
        repairs = [j for j in c.s.exec(select(Job).where(Job.unit_id == r.unit_id, Job.department == "maintenance",
                                                         Job.status == "not_started")).all()
                   if j.scheduled_at and j.scheduled_at.date() == r.arrival.date()]
        cleaned = bool(today) and all(j.status == "finished" for j in today)
        info = {"departure_cleaning_finished": cleaned, "repair_planned_today": bool(repairs)}
        if cleaned and not repairs:
            ready = "now" if c.now.hour >= 12 else "from 12:00"
            return {"decision": "yes", "detail": f"The apartment is cleaned. The guest can come in {ready}.", **info}
    case = case_engine.find_open_case(c.s, reservation_id=r.resource_id, category=kind) or case_engine.create_case(
        c.s, f"{kind.replace('_', ' ').title()} request {requested_time} – {s_name(c.s, r.unit_id)}", kind,
        reservation_id=r.resource_id, summary=f"Guest asks for {kind.replace('_', ' ')} at {requested_time}. {info}",
        created_by=c.actor)
    c.case_id = case.id
    c.touched_cases.add(case.id)
    case_engine.add_task(c.s, case.id, "cleaning_partner",
                         f"Can the cleaning move for {kind.replace('_', ' ')} at {requested_time}? Please confirm.",
                         actor=c.actor, priority="high")
    return {"decision": "pending", "case_id": case.id, **info,
            "instruction": "Do not promise. Tell the guest we are checking with the cleaning team and answer today, "
                           "with the time by which they will hear back."}


# ------------------------------------------------------------------ act
def create_case(c: GuestCtx, title: str, category: str, priority: str = "", summary: str = "") -> dict:
    existing = case_engine.find_open_case(c.s, reservation_id=c.reservation_id, category=category)
    if existing is None:  # an apartment-level case (e.g. from a backend rule) about the same thing
        unit_case = case_engine.find_open_case(c.s, unit_id=c.r.unit_id, category=category)
        if unit_case is not None and unit_case.reservation_id is None and unit_case.created_by == "Backend rule":
            existing = unit_case
    if existing:
        case_engine.log(c.s, existing.id, c.actor, "note", f"Update: {summary or title}")
        if priority:
            case_engine.raise_priority(c.s, existing, priority, summary or title, c.actor)
        c.case_id = existing.id
        c.touched_cases.add(existing.id)
        return {"case_id": existing.id, "existing": True, "team": existing.assigned_team, "due": human(existing.due_at)}
    case = case_engine.create_case(c.s, title, category, priority=priority or None, reservation_id=c.reservation_id,
                                   summary=summary, created_by=c.actor)
    c.case_id = case.id
    c.touched_cases.add(case.id)
    return {"case_id": case.id, "team": routing.TEAMS[case.assigned_team]["label"], "priority": case.priority,
            "due": human(case.due_at), "responder": case.assignee}


def _own_case(c: GuestCtx, case_id: int | None) -> Case | None:
    case = c.s.get(Case, case_id) if case_id else None
    if case is None or case.reservation_id != c.reservation_id:
        case = c.s.get(Case, c.case_id) if c.case_id else case_engine.find_open_case(c.s, reservation_id=c.reservation_id)
    return case


def add_task(c: GuestCtx, team: str, description: str, case_id: int | None = None) -> dict:
    case = _own_case(c, case_id)
    if case is None:
        return {"error": "Create a case first."}
    t = case_engine.add_task(c.s, case.id, team, description, actor=c.actor)
    c.touched_cases.add(case.id)
    return {"task_id": t.id, "team": t.team, "due": human(t.due_at)}


def add_case_note(c: GuestCtx, note: str, case_id: int | None = None) -> dict:
    case = _own_case(c, case_id)
    if case is None:
        return {"error": "No open case."}
    case_engine.log(c.s, case.id, c.actor, "note", note)
    c.touched_cases.add(case.id)
    return {"ok": True, "case_id": case.id}


def get_case_status(c: GuestCtx) -> dict:
    cs = c.s.exec(select(Case).where(Case.reservation_id == c.reservation_id).order_by(Case.created_at.desc())).all()
    return {"cases": [{k: v for k, v in case_engine.case_brief(c.s, x, 3).items()} for x in cs[:5]]}


def schedule_followup(c: GuestCtx, minutes: int, note: str = "", case_id: int | None = None) -> dict:
    case = _own_case(c, case_id)
    if case is None:
        return {"error": "No open case."}
    minutes = max(10, min(int(minutes), 24 * 60))
    case.next_followup_at = c.now + timedelta(minutes=minutes)
    c.s.add(case)
    case_engine.log(c.s, case.id, c.actor, "tool", f"Follow-up promised to guest by {human(case.next_followup_at)}. {note}")
    return {"followup_at": human(case.next_followup_at)}


def escalate_to_human(c: GuestCtx, reason: str, urgency: str = "high", category: str = "guest_request") -> dict:
    case = _own_case(c, None)
    if case is None:
        case = case_engine.create_case(c.s, reason[:120], category, priority=urgency if urgency in case_engine.PRIORITIES else "high",
                                       reservation_id=c.reservation_id, summary=reason, created_by=c.actor)
    else:
        case_engine.raise_priority(c.s, case, urgency if urgency in case_engine.PRIORITIES else "high", reason, c.actor)
    case.needs_human = True
    c.s.add(case)
    c.case_id = case.id
    c.touched_cases.add(case.id)
    who, channel = routing.responder(case.assigned_team, case.priority, c.now)
    case_engine.log(c.s, case.id, c.actor, "escalation", f"Handed over to a human: {reason}")
    case_engine.notify(c.s, case.assigned_team, f"Human needed on case #{case.id}: {reason}", person=who,
                       channel=channel, case_id=case.id)
    return {"case_id": case.id, "team": routing.TEAMS[case.assigned_team]["label"], "responder": who,
            "responder_reachable_now": bool(who), "due": human(case.due_at)}


def propose_compensation(c: GuestCtx, amount_eur: float, reason: str) -> dict:
    case = _own_case(c, None) or case_engine.create_case(c.s, f"Compensation request – {c.r.guest_first_name}",
                                                         "compensation", reservation_id=c.reservation_id,
                                                         summary=reason, created_by=c.actor)
    c.touched_cases.add(case.id)
    a = case_engine.request_approval(c.s, case.id, "compensation",
                                     {"reservation_id": c.reservation_id, "amount": amount_eur, "reason": reason},
                                     f"Proposed {amount_eur} EUR: {reason}", team="guest_experience"
                                     if amount_eur > float(cfg.get(c.s, "compensation.gx_threshold_eur")) else case.assigned_team, requested_by=c.actor)
    return {"approval_id": a.id, "status": "pending human approval",
            "instruction": "Do not mention any amount to the guest. Say a colleague will come back about it."}


def propose_payment_link(c: GuestCtx, amount_eur: float, purpose: str) -> dict:
    case = _own_case(c, None) or case_engine.create_case(c.s, f"Payment for {purpose}", "payment",
                                                         reservation_id=c.reservation_id, summary=purpose, created_by=c.actor)
    c.touched_cases.add(case.id)
    a = case_engine.request_approval(c.s, case.id, "payment_link", {"reservation_id": c.reservation_id,
                                     "amount": amount_eur, "purpose": purpose}, f"Payment link {amount_eur} EUR for {purpose}",
                                     requested_by=c.actor)
    return {"approval_id": a.id, "status": "pending human approval"}


def report_contradiction(c: GuestCtx, topic: str, guest_statement: str, knowledge_id: str = "") -> dict:
    """Guest says our info is wrong, or our sources disagree → mark entry disputed and hand to a team."""
    if knowledge_id:
        knowledge.dispute(c.s, knowledge_id, f"Guest {c.r.guest_first_name}: {guest_statement}")
    cat = "wifi" if "wifi" in topic.lower() or "internet" in topic.lower() else "repair"
    out = create_case(c, f"Info contradicted: {topic}", cat, "high",
                      f"Guest says: {guest_statement}. Our info ({knowledge_id or 'unit data'}) may be wrong.")
    case_engine.add_task(c.s, out["case_id"], routing.team_for("repair", c.s.get(Node, c.r.unit_id).city),
                         f"Verify and correct our info about '{topic}' (knowledge {knowledge_id or 'unit data'})", actor=c.actor)
    return {**out, "instruction": "Do not insist on the old info. Tell the guest a colleague is checking."}


def suggest_knowledge(c: GuestCtx, title: str, body: str, expires_in_days: int = 180, replaces_id: str = "") -> dict:
    sug = KnowledgeSuggestion(title=title, body=body, scope_id=c.r.unit_id,
                              expires_at=c.now + timedelta(days=max(7, min(int(expires_in_days), 730))),
                              replaces_id=replaces_id or None, source_case_id=c.case_id, created_by=c.actor,
                              created_at=c.now, owner_teams=knowledge.owner_teams_for(c.s, [c.r.unit_id]))
    c.s.add(sug)
    c.s.flush()
    return {"suggestion_id": sug.id, "status": "waiting for manager approval"}


