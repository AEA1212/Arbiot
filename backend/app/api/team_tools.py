"""Per-team tools: the team's knowledge, its view of the database, and the rules/settings it owns."""
from datetime import timedelta

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlmodel import Session, select

from .. import clock, routing
from .. import settings as cfg
from ..db import get_session
from ..knowledge import store_entry
from ..models import Approval, Event, Job, Knowledge, KnowledgeSuggestion, LockDevice, Node, Reservation, Secret
from ..redact import find_codes, redact_all
from ..timeutil import human

router = APIRouter(prefix="/api", tags=["team tools"])
GC, CO, GX, FIN = "guest_comm_de_at", "central_ops", "guest_experience", "finops"
PM = ["property_management_de", "property_management_at"]


def _team(team: str) -> str:
    if team not in routing.TEAMS:
        raise HTTPException(404, "Unknown team")
    return team


def _city_of_team(team: str) -> str | None:
    return {"property_management_de": "Berlin", "property_management_at": "Wien"}.get(team)


def _name(s: Session, node_id: str | None) -> str:
    n = s.get(Node, node_id) if node_id else None
    return n.name if n else (node_id or "")


# ------------------------------------------------------------------ knowledge
class NewEntry(BaseModel):
    title: str
    body: str
    scope_id: str | None = None
    actor: str = "Team member"


class EditEntry(BaseModel):
    title: str | None = None
    body: str | None = None
    actor: str = "Team member"


def _entry_row(s: Session, k: Knowledge, now) -> dict:
    state = "expired" if (k.state == "active" and k.expires_at <= now) else k.state
    return {"id": k.resource_id, "title": k.title, "state": state, "ai_eligible": k.ai_eligible, "body": k.body,
            "created": k.created_at.date().isoformat(), "expires": k.expires_at.date().isoformat(),
            "expires_soon": k.expires_at <= now + timedelta(days=30), "dispute_note": k.dispute_note,
            "source": k.source, "updated_by": k.updated_by, "scopes": [_name(s, x) for x in k.scope_ids],
            "owners": [routing.TEAMS[t]["label"] for t in (k.owner_teams or []) if t in routing.TEAMS]}


@router.get("/teams/{team}/knowledge")
def team_knowledge(team: str, s: Session = Depends(get_session)):
    _team(team)
    now = clock.now(s)
    entries = [_entry_row(s, k, now) for k in s.exec(select(Knowledge)).all() if team in (k.owner_teams or [])]
    order = {"disputed": 0, "expired": 1, "active": 2, "stale": 3}
    entries.sort(key=lambda x: (order.get(x["state"], 9), x["expires"]))
    sugs = [{"id": x.id, "title": x.title, "body": x.body, "scope": _name(s, x.scope_id) if x.scope_id else None,
             "expires": x.expires_at.date().isoformat(), "replaces": x.replaces_id, "case_id": x.source_case_id,
             "created": human(x.created_at), "by": x.created_by}
            for x in s.exec(select(KnowledgeSuggestion).where(KnowledgeSuggestion.status == "pending")).all()
            if team in (x.owner_teams or [GC])]
    # places this team can write about (for the "new entry" form)
    city = _city_of_team(team)
    places = [{"id": n.resource_id, "name": n.name, "layer": n.layer}
              for n in s.exec(select(Node).where(Node.layer.in_(["city", "property", "unit"]))).all()
              if city is None or n.city == city]
    return {"entries": entries, "suggestions": sugs, "places": places,
            "ttl_days": cfg.get(s, "knowledge.ttl_days")}


@router.post("/teams/{team}/knowledge")
def team_knowledge_add(team: str, body: NewEntry, s: Session = Depends(get_session)):
    _team(team)
    if not body.title.strip() or not body.body.strip():
        raise HTTPException(400, "Title and text are needed")
    now = clock.now(s)
    n = len(s.exec(select(Knowledge)).all()) + 1
    k = store_entry(s, f"kne-team{n:07d}", body.title.strip(), body.body, [body.scope_id] if body.scope_id else [], now,
                    now + timedelta(days=float(cfg.get(s, "knowledge.ttl_days"))), source=f"team:{team}", actor=body.actor)
    if team not in k.owner_teams:
        k.owner_teams = k.owner_teams + [team]
        s.add(k)
    s.commit()
    return {"ok": True, "id": k.resource_id, "codes_moved_to_vault": len(find_codes(body.body))}


@router.put("/knowledge/{kid}")
def knowledge_edit(kid: str, body: EditEntry, s: Session = Depends(get_session)):
    """Editing re-checks the entry: it becomes active again and its expiry restarts."""
    k = s.get(Knowledge, kid)
    if k is None:
        raise HTTPException(404)
    now = clock.now(s)
    if body.title:
        k.title = body.title.strip()
    if body.body is not None:
        for code in find_codes(body.body):
            for sc in k.scope_ids or ["global"]:
                s.add(Secret(scope_id=sc, kind="door_code", label=f"{k.title}", value=code, source=kid))
        k.body = redact_all(body.body)
    k.state, k.dispute_note, k.updated_by = "active", None, body.actor
    k.created_at = now
    k.expires_at = now + timedelta(days=float(cfg.get(s, "knowledge.ttl_days")))
    s.add(k)
    s.commit()
    return {"ok": True}


# ------------------------------------------------------------------ rules & settings
class SettingIn(BaseModel):
    team: str
    value: float | bool
    actor: str = "Team member"


@router.get("/teams/{team}/rules")
def team_rules(team: str, s: Session = Depends(get_session)):
    _team(team)
    return cfg.for_team(s, team)


@router.put("/settings/{key}")
def setting_update(key: str, body: SettingIn, s: Session = Depends(get_session)):
    from ..models import Setting
    row = s.get(Setting, key)
    if row is None:
        raise HTTPException(404)
    if row.owner_teams and body.team not in row.owner_teams:
        raise HTTPException(403, "This rule belongs to another team")
    try:
        cfg.update(s, key, body.value, f"{body.actor} ({routing.TEAMS.get(body.team, {}).get('label', body.team)})")
    except ValueError as e:
        raise HTTPException(400, str(e))
    s.commit()
    return {"ok": True}


# ------------------------------------------------------------------ data
# Each table returns "status": one entry per row, the kind of unsettled item (or None when settled),
# and "legend": what each kind means. The page highlights each kind differently.
UNSETTLED = {
    "overdue": "Guest arrived, not paid",
    "failed": "Payment failed / device offline / event failed",
    "awaiting": "Awaiting charge",
    "pending": "Payment pending",
    "partial": "Partly paid",
    "waiting_ok": "Waiting for a person's OK",
    "not_paid_out": "Approved, not paid out yet",
    "late": "Planned time passed, not done",
    "low": "Low battery",
    "broken": "Broken equipment",
}


def _legend(status: list) -> dict:
    return {k: UNSETTLED[k] for k in UNSETTLED if k in status}


def _pay_status(r: Reservation, now) -> str | None:
    if r.state in INACTIVE or r.payment_state in (None, "paid", "refunded", "partially_refunded"):
        return None
    if r.payment_state in ("charge_failed", "payment_invalid"):
        return "failed"
    if r.arrival <= now:
        return "overdue"
    return {"awaiting_charge": "awaiting", "pending": "pending", "partially_paid": "partial"}.get(r.payment_state, "pending")


def _t_reservations(s: Session, team: str, now) -> dict:
    rows, status = [], []
    for r in s.exec(select(Reservation).order_by(Reservation.arrival)).all():
        if r.departure < now - timedelta(days=3) or r.arrival > now + timedelta(days=21):
            continue
        p = r.doc.get("pricing") or {}
        rows.append([r.resource_id, r.guest_name, _name(s, r.unit_id), r.channel, human(r.arrival), human(r.departure),
                     r.state, r.payment_state, f"{r.doc.get('totalPrice', '')} {p.get('currency', '')}", r.doc.get("totalPaid")])
        status.append(_pay_status(r, now))
    return {"columns": ["Booking", "Guest", "Flat", "Channel", "Arrival", "Departure", "State", "Payment", "Total", "Paid"],
            "rows": rows, "status": status, "legend": _legend(status), "note": "Bookings from 3 days ago to 3 weeks ahead."}


def _t_flats(s: Session, team: str, now) -> dict:
    city = _city_of_team(team)
    rows, status = [], []
    for u in s.exec(select(Node).where(Node.layer == "unit")).all():
        if city and u.city != city:
            continue
        broken = [f"{a.get('name')} ({a.get('status')})" for a in u.doc.get("equipmentAndAmenities") or []
                  if a.get("status") not in (None, "operational")]
        stay = next((r for r in s.exec(select(Reservation).where(Reservation.unit_id == u.resource_id)).all()
                     if r.arrival <= now < r.departure and r.state not in ("cancelled", "expired")), None)
        rows.append([u.resource_id, u.name, u.city, u.doc.get("maxOccupancy"), stay.guest_name if stay else "empty",
                     ", ".join(broken) or "all working"])
        status.append("broken" if broken else None)
    return {"columns": ["Flat id", "Flat", "City", "Max guests", "Now", "Broken equipment"], "rows": rows,
            "status": status, "legend": _legend(status)}


def _t_locks(s: Session, team: str, now) -> dict:
    from .. import settings as cfg
    city = _city_of_team(team)
    warn = float(cfg.get(s, "lock_battery.warn_pct"))
    rows, status = [], []
    for d in s.exec(select(LockDevice)).all():
        n = s.get(Node, d.scope_id) if d.scope_id else None
        if city and n is not None and n.city != city:
            continue
        rows.append([d.name, n.name if n else "", "battery" if d.provider == "vendor_b" else "mains",
                     f"{d.battery}%" if d.battery is not None else "–", d.status, human(d.last_seen)])
        status.append("failed" if d.status != "online" else "low" if d.battery is not None and d.battery < warn else None)
    return {"columns": ["Lock", "Where", "Power", "Battery", "Status", "Last seen"], "rows": rows,
            "status": status, "legend": _legend(status), "note": "Codes are never shown here; they stay in the vault."}


def _t_plan(s: Session, team: str, now) -> dict:
    city = _city_of_team(team)
    rows, status = [], []
    for j in s.exec(select(Job).order_by(Job.scheduled_at)).all():
        n = s.get(Node, j.unit_id)
        if (city and n and n.city != city) or not j.scheduled_at or j.scheduled_at < now - timedelta(days=2) \
                or j.scheduled_at > now + timedelta(days=14):
            continue
        rows.append([j.id, j.name, n.name if n else j.unit_id, j.department, human(j.scheduled_at), j.status,
                     ", ".join(j.assignees or []), j.notes or "", f"#{j.case_id}" if j.case_id else ""])
        status.append("late" if j.status != "finished" and j.scheduled_at < now else None)
    return {"columns": ["Job", "What", "Flat", "Department", "Planned", "Status", "Who", "Notes", "Case"], "rows": rows,
            "status": status, "legend": _legend(status), "note": "Cleaning and repair plan, 2 days back to 2 weeks ahead."}


def _t_money(s: Session, team: str, now) -> dict:
    from ..models import Task
    rows, status = [], []
    for a in s.exec(select(Approval).where(Approval.action.in_(["compensation", "payment_link", "spend"]))
                    .order_by(Approval.id.desc())).all():
        p = a.params or {}
        rows.append([a.id, a.action.replace("_", " "), p.get("amount"), (p.get("reason") or p.get("purpose") or "")[:120],
                     f"#{a.case_id}" if a.case_id else "", a.status, a.decided_by or "", human(a.created_at)])
        st = None
        if a.status == "pending":
            st = "waiting_ok"
        elif a.status == "approved" and a.action == "compensation" and a.case_id:
            payout = [t for t in s.exec(select(Task).where(Task.case_id == a.case_id, Task.team == FIN)).all()
                      if "compensation" in t.description.lower()]
            st = "not_paid_out" if any(t.status != "done" for t in payout) else None
        status.append(st)
    return {"columns": ["#", "Type", "EUR", "Why", "Case", "Status", "Decided by", "Asked"], "rows": rows,
            "status": status, "legend": _legend(status)}


def _t_events(s: Session, team: str, now) -> dict:
    evs = s.exec(select(Event).where(Event.status.in_(["processed", "failed"])).order_by(Event.at.desc())).all()[:200]
    rows = [[e.id, human(e.at), e.kind, e.source, e.text[:140], e.status, f"#{e.case_id}" if e.case_id else ""] for e in evs]
    status = ["failed" if e.status == "failed" else None for e in evs]
    return {"columns": ["#", "When", "Kind", "From", "What", "Status", "Case"], "rows": rows,
            "status": status, "legend": _legend(status), "note": "Everything the system received, newest first."}


DATA_TABLES = {
    "reservations": ("Bookings", [GC, CO, FIN, GX], _t_reservations),
    "flats": ("Flats & equipment", PM + [GC, CO], _t_flats),
    "locks": ("Locks & batteries", PM + [GC], _t_locks),
    "plan": ("Cleaning & repair plan", PM + [GC], _t_plan),
    "money": ("Money requests", [FIN, GX], _t_money),
    "events": ("Event log", [GC, CO] + PM + [GX, FIN], _t_events),
}


@router.get("/teams/{team}/data")
def team_data_tables(team: str):
    _team(team)
    return [{"key": k, "label": v[0]} for k, v in DATA_TABLES.items() if team in v[1]]


@router.get("/teams/{team}/data/{table}")
def team_data(team: str, table: str, s: Session = Depends(get_session)):
    _team(team)
    t = DATA_TABLES.get(table)
    if t is None or team not in t[1]:
        raise HTTPException(403, "This team has no access to that table")
    return {"key": table, "label": t[0], **t[2](s, team, clock.now(s))}


# ------------------------------------------------------------------ schedule (calendar)
def _shifts(team: str, day) -> list[dict]:
    """Desk shifts and on-call windows touching this calendar day."""
    out = []
    wd = day.weekday()
    for person, windows in routing.SCHEDULE.items():
        if routing.PERSON_TEAM.get(person) != team:
            continue
        for days, a, b in windows:
            if wd in days:
                out.append({"person": person, "from": f"{a:02d}:00", "to": f"{min(b, 24):02d}:00", "kind": "desk"})
    for person, days, a, b in routing.ONCALL.get(team, []):
        if wd in days:
            out.append({"person": person, "from": f"{a:02d}:00", "to": "24:00" if b >= 24 else f"{b:02d}:00", "kind": "oncall"})
        prev = (wd - 1) % 7
        if b > 24 and prev in days:  # night shift that started yesterday
            out.append({"person": person, "from": "00:00", "to": f"{b - 24:02d}:00", "kind": "oncall"})
    t = routing.TEAMS[team]
    open_hours = f"{t['start']:02d}:00–{t['end']:02d}:00" if wd in t["days"] else None
    return sorted(out, key=lambda x: x["from"]), open_hours


def _item(at, kind: str, title: str, detail: str = "", case_id: int | None = None, done: bool = False, until=None) -> dict:
    return {"at": at.strftime("%Y-%m-%dT%H:%M"), "time": at.strftime("%H:%M"), "until": until.strftime("%H:%M") if until else None,
            "kind": kind, "title": title, "detail": detail, "case_id": case_id, "done": done}


@router.get("/teams/{team}/schedule")
def team_schedule(team: str, start: str | None = None, days: int = 7, s: Session = Depends(get_session)):
    """A week calendar for one team: who works, and what is due, arriving or planned for this team."""
    from datetime import date, datetime as dt

    from ..cases import OPEN_STATES
    from ..models import Case, Fact, Task
    _team(team)
    now = clock.now(s)
    first = date.fromisoformat(start) if start else now.date()
    days = max(1, min(days, 14))
    t0 = dt.combine(first, dt.min.time())
    t1 = t0 + timedelta(days=days)
    city = _city_of_team(team)
    items: list[tuple] = []

    def in_range(x):
        return x is not None and t0 <= x < t1

    def unit_ok(unit_id):
        if city is None:
            return True
        n = s.get(Node, unit_id) if unit_id else None
        return n is not None and n.city == city

    # tasks for this team, and deadlines / promised updates on its cases
    for tk in s.exec(select(Task).where(Task.team == team)).all():
        if in_range(tk.due_at):
            items.append((tk.due_at, _item(tk.due_at, "task", tk.description[:90], f"task on case #{tk.case_id}", tk.case_id,
                                           tk.status == "done")))
    for c in s.exec(select(Case).where(Case.assigned_team == team)).all():
        if c.status in OPEN_STATES and in_range(c.due_at):
            items.append((c.due_at, _item(c.due_at, "deadline", c.title[:90], f"{c.priority} · case #{c.id}", c.id)))
        if c.status in OPEN_STATES and in_range(c.next_followup_at):
            items.append((c.next_followup_at, _item(c.next_followup_at, "followup", "Guest expects an update",
                                                    c.title[:80], c.id)))

    # arrivals and departures
    if team in (GC, CO) or team in PM or team == FIN:
        for r in s.exec(select(Reservation)).all():
            if r.state in ("cancelled", "expired", "no_show") or not unit_ok(r.unit_id):
                continue
            flat = _name(s, r.unit_id)
            if team == FIN:
                if in_range(r.arrival) and r.payment_state not in ("paid", "refunded"):
                    items.append((r.arrival, _item(r.arrival, "payment", f"{r.guest_name}: not fully paid at arrival",
                                                   f"{flat} · {r.payment_state}")))
                continue
            if in_range(r.arrival):
                n = (r.doc.get("guest") or {}).get("composition", {}).get("numberOfGuests")
                eta = (r.doc.get("guest") or {}).get("trip", {}).get("estimatedArrivalTime")
                items.append((r.arrival, _item(r.arrival, "arrival", f"Arrival {r.guest_name}",
                                               f"{flat}{f' · {n} guest' + ('s' if n != 1 else '') if n else ''}{f' · expected {eta}' if eta else ''}")))
            if in_range(r.departure):
                items.append((r.departure, _item(r.departure, "departure", f"Departure {r.guest_name}", flat)))

    # cleaning and repair plan
    if team in PM or team == GC:
        for j in s.exec(select(Job)).all():
            if in_range(j.scheduled_at) and unit_ok(j.unit_id):
                kind = "cleaning" if j.department == "housekeeping" else "repair"
                items.append((j.scheduled_at, _item(j.scheduled_at, kind, j.name[:90],
                                                    f"{_name(s, j.unit_id)} · {', '.join(j.assignees or []) or 'unassigned'}",
                                                    j.case_id, j.status == "finished")))

    # dated facts from emails (maintenance windows, door code changes)
    if team in PM or team == GC:
        for f in s.exec(select(Fact)).all():
            if in_range(f.valid_from):
                scope = s.get(Node, f.scope_id)
                if city and scope is not None and scope.city != city:
                    continue
                same_day = f.valid_until and f.valid_until.date() == f.valid_from.date()
                items.append((f.valid_from, _item(f.valid_from, "building", f.key[:80],
                                                  f"{_name(s, f.scope_id)} · {f.text[:120]}", until=f.valid_until if same_day else None)))

    out_days = []
    for i in range(days):
        d = first + timedelta(days=i)
        shifts, open_hours = _shifts(team, d)
        day_items = [it for at, it in sorted(items, key=lambda x: x[0]) if at.date() == d]
        out_days.append({"date": d.isoformat(), "label": d.strftime("%a %d.%m."), "is_today": d == now.date(),
                         "open_hours": open_hours, "shifts": shifts, "items": day_items})
    return {"now": now.strftime("%Y-%m-%dT%H:%M"), "start": first.isoformat(), "days": out_days}


# ------------------------------------------------------------------ occupancy (flats × nights)
OCCUPANCY_TEAMS = [GC, CO, FIN] + PM   # Property Management sees its own city only
INACTIVE = ("cancelled", "expired", "no_show")


@router.get("/teams/{team}/occupancy")
def team_occupancy(team: str, start: str | None = None, days: int = 14, s: Session = Depends(get_session)):
    """Which flat is occupied which night, by whom; double bookings, same-day turnovers and broken equipment."""
    from datetime import date
    _team(team)
    if team not in OCCUPANCY_TEAMS:
        raise HTTPException(403, "This team has no occupancy view")
    now = clock.now(s)
    first = date.fromisoformat(start) if start else now.date()
    days = max(7, min(days, 31))
    last = first + timedelta(days=days)
    city = _city_of_team(team)
    dates = [first + timedelta(days=i) for i in range(days)]

    flats, per_night = [], [0] * days
    totals = {"arrivals_today": 0, "departures_today": 0, "double_bookings": 0, "tight_turnovers": 0}
    for u in sorted(s.exec(select(Node).where(Node.layer == "unit")).all(), key=lambda n: (n.city or "", n.name or "")):
        if city and u.city != city:
            continue
        res = [r for r in s.exec(select(Reservation).where(Reservation.unit_id == u.resource_id)).all()
               if r.state not in INACTIVE]
        stays = []
        for r in sorted(res, key=lambda r: r.arrival):
            a, d = r.arrival.date(), r.departure.date()
            if a == now.date():
                totals["arrivals_today"] += 1
            if d == now.date():
                totals["departures_today"] += 1
            if d <= first or a >= last:
                continue
            overlap = any(o is not r and o.arrival < r.departure and r.arrival < o.departure for o in res)
            g = r.doc.get("guest") or {}
            stays.append({
                "reservation_id": r.resource_id, "guest": r.guest_name, "from": max(0, (a - first).days),
                "to": min(days, (d - first).days), "starts_before": a < first, "ends_after": d > last,
                "arrival": human(r.arrival), "departure": human(r.departure), "state": r.state,
                "payment": r.payment_state, "channel": r.channel, "overlap": overlap,
                "guests": (g.get("composition") or {}).get("numberOfGuests"),
                "in_house": r.arrival <= now < r.departure,
            })
        # lanes: overlapping stays (double bookings) go on separate rows
        lane_end: list[int] = []
        for st in stays:
            for i, end in enumerate(lane_end):
                if st["from"] >= end:
                    st["lane"] = i
                    lane_end[i] = st["to"]
                    break
            else:
                st["lane"] = len(lane_end)
                lane_end.append(st["to"])
        nights = [False] * days
        for st in stays:
            for i in range(st["from"], st["to"]):
                nights[i] = True
        for i, occ in enumerate(nights):
            per_night[i] += occ
        # same-day turnovers: someone leaves and someone arrives on the same day
        turnovers = []
        for r in res:
            for o in res:
                if o is not r and r.departure.date() == o.arrival.date() and first <= o.arrival.date() < last:
                    turnovers.append({"day": (o.arrival.date() - first).days, "out": r.departure.strftime("%H:%M"),
                                      "in": o.arrival.strftime("%H:%M")})
        totals["tight_turnovers"] += len(turnovers)
        totals["double_bookings"] += sum(1 for st in stays if st["overlap"]) // 2
        broken = [a.get("name") for a in u.doc.get("equipmentAndAmenities") or [] if a.get("status") not in (None, "operational")]
        flats.append({"id": u.resource_id, "name": u.name, "city": u.city, "max_guests": u.doc.get("maxOccupancy"),
                      "lanes": max(1, len(lane_end)), "stays": stays, "turnovers": turnovers, "broken": broken,
                      "occupied_nights": sum(nights)})
    n = len(flats) or 1
    tonight = (now.date() - first).days
    return {
        "now": now.strftime("%Y-%m-%dT%H:%M"), "start": first.isoformat(), "days": days,
        "dates": [{"date": d.isoformat(), "dow": d.strftime("%a"), "day": d.strftime("%d.%m."), "weekend": d.weekday() >= 5,
                   "is_today": d == now.date()} for d in dates],
        "per_night_pct": [round(100 * x / n) for x in per_night],
        "flats": flats, "color_by": "payment" if team == FIN else "state",
        "summary": {**totals, "flats": len(flats), "occupancy_pct": round(100 * sum(per_night) / (n * days)),
                    "tonight": per_night[tonight] if 0 <= tonight < days else None},
    }


# ------------------------------------------------------------------ finance sheet (FinOps)
OPEN_PAYMENT = ("pending", "awaiting_charge", "partially_paid", "charge_failed", "payment_invalid")
FINANCE_TEAMS = [FIN]


@router.get("/teams/{team}/finance")
def team_finance(team: str, s: Session = Depends(get_session)):
    """Every money figure in one sheet: bookings with their price breakdown, and all money requests."""
    from ..models import Case, Task
    _team(team)
    if team not in FINANCE_TEAMS:
        raise HTTPException(403, "The finance sheet belongs to FinOps")
    now = clock.now(s)
    bookings = []
    for r in sorted(s.exec(select(Reservation)).all(), key=lambda r: r.arrival):
        p = r.doc.get("pricing") or {}
        total = float(r.doc.get("totalPrice") or 0)
        paid = float(r.doc.get("totalPaid") or 0)
        extras = p.get("extras") or []
        extras_total = sum(float(e.get("amount") or 0) for e in extras if isinstance(e, dict))
        commission = float((p.get("channelPricing") or {}).get("commissionAmount") or 0)
        tax = float(p.get("taxAmount") or 0)
        cancelled = r.state in INACTIVE
        open_payment = (r.payment_state in OPEN_PAYMENT) and not cancelled
        outstanding = round(max(total - paid, 0), 2) if open_payment else 0.0
        refunded = round(max(total - paid, 0), 2) if r.payment_state in ("refunded", "partially_refunded") else 0.0
        nights = max((r.departure.date() - r.arrival.date()).days, 0)
        n = s.get(Node, r.unit_id)
        bookings.append({
            "id": r.resource_id, "ref": r.channel_reservation_id or r.external_id, "guest": r.guest_name,
            "flat": n.name if n else r.unit_id, "city": n.city if n else "", "channel": r.channel,
            "arrival": r.arrival.date().isoformat(), "departure": r.departure.date().isoformat(), "nights": nights,
            "month": r.arrival.strftime("%Y-%m"), "state": r.state, "payment": r.payment_state,
            "nightly_rate": float(p.get("nightlyRate") or 0), "accommodation": float(p.get("accommodation") or 0),
            "cleaning": float(p.get("cleaningFee") or 0), "tax": tax, "extras": round(extras_total, 2),
            "extras_detail": ", ".join(f"{e.get('name')} {e.get('amount')} ({e.get('status', 'booked')})" for e in extras
                                       if isinstance(e, dict)),
            "deposit": float(p.get("securityDepositFee") or 0), "total": round(total, 2), "paid": round(paid, 2),
            "outstanding": outstanding, "refunded": refunded, "commission": round(commission, 2),
            "net": round(total - commission - tax, 2) if not cancelled else round(paid - refunded, 2),
            "coupon": p.get("couponCode"), "policy": r.doc.get("cancellationPolicy"), "cancelled": cancelled,
            "overdue": open_payment and r.arrival <= now,
        })
    requests = []
    for a in s.exec(select(Approval).where(Approval.action.in_(["compensation", "payment_link", "spend"]))
                    .order_by(Approval.id.desc())).all():
        prm = a.params or {}
        c = s.get(Case, a.case_id) if a.case_id else None
        rsv = s.get(Reservation, prm.get("reservation_id") or (c.reservation_id if c else None) or "")
        payout = None
        if c is not None and a.action == "compensation" and a.status == "approved":
            t = next((t for t in s.exec(select(Task).where(Task.case_id == c.id, Task.team == FIN)).all()
                      if "compensation" in t.description.lower()), None)
            payout = t.status if t else None
        requests.append({
            "id": a.id, "type": {"compensation": "Compensation", "payment_link": "Payment link", "spend": "Spending"}[a.action],
            "direction": "in" if a.action == "payment_link" else "out", "amount": float(prm.get("amount") or 0),
            "why": (prm.get("reason") or prm.get("purpose") or a.reason or "")[:160], "case_id": a.case_id,
            "guest": rsv.guest_name if rsv else "", "flat": _name(s, rsv.unit_id) if rsv else (_name(s, c.unit_id) if c else ""),
            "status": a.status, "decided_by": a.decided_by or "", "asked": human(a.created_at), "approver_team": a.team,
            "payout": payout,
        })
    return {"now": now.strftime("%Y-%m-%dT%H:%M"), "currency": "EUR", "bookings": bookings, "requests": requests}
