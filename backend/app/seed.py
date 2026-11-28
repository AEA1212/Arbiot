"""Load the data pack into SQLite and schedule the replay events.

Run:  python -m app.seed            (from backend/)
"""
import json
import os
import re
from datetime import timedelta

from sqlmodel import Session, select

from .config import DATA_DIR, SNAPSHOT_AT
from .db import create_all, drop_all, engine
from .models import (
    AccessCode, ClockState, Email, Event, Job, LockDevice, Message, Node, Person,
    Reservation, Secret,
)
from .timeutil import combine, parse_dt

SNAPSHOT = parse_dt(SNAPSHOT_AT)
KNOWLEDGE_TTL = timedelta(days=365)
DEMO_SITUATIONS = {"S01", "S02", "S05", "S10"}


def _load(name):
    with open(DATA_DIR / name, encoding="utf-8") as f:
        return json.load(f)


def seed(bootstrap: str | None = None) -> dict:
    """(Re)create the database. bootstrap: 'demo' (default) or 'all' open conversations to re-process at 10:00."""
    bootstrap = bootstrap or os.getenv("ARBIO_BOOTSTRAP", "demo")
    drop_all()
    create_all()
    with Session(engine) as s:
        from . import settings as cfg
        cfg.seed_defaults(s)
        _nodes(s)
        _reservations_and_messages(s)
        _people(s)
        _jobs(s)
        from .partners import seed_credentials
        seed_credentials(s)
        _locks(s)
        _emails_and_knowledge(s)
        situations = _situation_events(s)
        _bootstrap_conversations(s, situations, bootstrap)
        s.add(ClockState(id=1, sim_now=SNAPSHOT, playing=False, speed=60.0))
        s.commit()
        counts = {
            "nodes": len(s.exec(select(Node)).all()),
            "reservations": len(s.exec(select(Reservation)).all()),
            "events": len(s.exec(select(Event)).all()),
            "secrets": len(s.exec(select(Secret)).all()),
        }
    return counts


# ------------------------------------------------------------------ world
def _nodes(s: Session):
    props = _load("properties.json")
    units = _load("units.json")
    by_pms = {p["pmsId"]: p for p in props}
    city_of = {}
    for p in props:
        if p["layer"] == "city":
            city_of[p["pmsId"]] = p["city"]

    def city(pms):
        return city_of.get(pms.split(".")[0])

    for p in props:
        if p["layer"] == "city":
            name = p["city"]
        elif p["layer"] == "property":
            name = p["profile"]["name"]
        else:  # building: name it after the property and what the notes say
            prop = by_pms.get(p["parent"], {})
            notes = ((p.get("operationalInfo") or {}).get("notes") or "")
            first = notes.split(":")[0].split(".")[0][:40] if notes else ""
            label = first if re.search(r"(?i)building|haus", first) else p["idReference"]
            name = f"{prop.get('profile', {}).get('name', '')} · {label}".strip(" ·")
        s.add(Node(resource_id=p["resourceId"], layer=p["layer"], pms_id=p["pmsId"], parent_pms=p.get("parent"),
                   name=name, city=city(p["pmsId"]), doc=p))
    for u in units:
        s.add(Node(resource_id=u["resourceId"], layer="unit", pms_id=u["pmsId"], parent_pms=u["parent"],
                   name=u["profile"]["name"], city=city(u["pmsId"]), doc=u))
    s.flush()
    # defaultCode on access steps is a secret (e.g. Kanalblick monthly building code)
    for n in s.exec(select(Node)).all():
        for st in ((n.doc.get("accessInfo") or {}).get("checkInSteps") or []):
            code = (st.get("lock") or {}).get("defaultCode")
            if code:
                s.add(Secret(scope_id=n.resource_id, kind="door_code", label=f"{st.get('name')} code",
                             value=code, valid_until=combine("2026-12-01", "00:00"), source="properties.json"))


def _reservations_and_messages(s: Session):
    for r in _load("reservations.json"):
        g = r.get("guest") or {}
        s.add(Reservation(
            resource_id=r["resourceId"], unit_id=r["unitResourceId"], channel=r["channelName"],
            channel_reservation_id=str(r.get("channelReservationId") or ""), external_id=str(r.get("externalId") or ""),
            state=r["lifecycleState"], payment_state=r.get("paymentState"),
            arrival=combine(r["arrivalDate"], r.get("checkInTime"), "15:00"),
            departure=combine(r["departureDate"], r.get("checkOutTime"), "11:00"),
            guest_name=g.get("fullName") or "", guest_first_name=g.get("firstName") or "",
            guest_phone=g.get("phone"), language=g.get("preferredLanguage"), doc=r,
        ))
    for c in _load("conversations.json"):
        for m in c["messages"]:
            s.add(Message(external_id=m["id"], reservation_id=c["reservationResourceId"], at=parse_dt(m["date"]),
                          incoming=bool(m["isIncoming"]), sent_by=m.get("sentBy"), body=m["body"], channel=c["type"]))


def _people(s: Session):
    people = _load("people.json")
    names = {p["_id"]: p["name"] for p in people}
    for p in people:
        team = p["name"] if p["type"] == "Team" else names.get(p.get("parent"))
        s.add(Person(id=p["_id"], type=p["type"], name=p["name"], parent=p.get("parent"), team_key=team, doc=p))


def _jobs(s: Session):
    from .partners import company_of
    s.flush()  # people are needed to map assignees to partner companies
    for j in _load("cleaning_and_repairs.json"):
        assignees = j.get("assignees") or []
        key = next((k for a in assignees if (k := company_of(s, a))), None)
        s.add(Job(id=j["jobId"], unit_id=j["unitResourceId"], reservation_id=j.get("reservationResourceId"),
                  name=j["name"], department=j["department"], status=j["status"],
                  scheduled_at=combine(j["scheduledDate"], j.get("scheduledTime"), "10:00") if j.get("scheduledDate") else None,
                  finished_at=parse_dt(j.get("finishedAt")), assignees=assignees, notes=j.get("notes"),
                  partner_key=key, partner_status="done" if j["status"] == "finished" else ("accepted" if key else "new"),
                  done_by=assignees[0] if j["status"] == "finished" and assignees else None))


def _locks(s: Session):
    data = _load("smart_locks.json")
    scope = {}
    for n in s.exec(select(Node)).all():
        for st in ((n.doc.get("accessInfo") or {}).get("checkInSteps") or []):
            lid = (st.get("lock") or {}).get("smartLockResourceId")
            if lid:
                scope[lid] = n.resource_id
    for d in data["devices"]:
        s.add(LockDevice(resource_id=d["resourceId"], name=d["name"], provider=d["provider"], scope_id=scope.get(d["resourceId"]),
                         status=d.get("status") or "online", battery=d.get("batteryLevel"), lock_state=d.get("lockState"),
                         last_seen=parse_dt(d.get("lastSeenAt")), doc=d))
    for a in data["accessCodes"]:
        s.add(AccessCode(resource_id=a["resourceId"], lock_id=a["smartLockResourceId"], reservation_id=a["reservationResourceId"],
                         code=a["code"], valid_from=parse_dt(a["validFrom"]), valid_until=parse_dt(a["validUntil"]), status=a["status"]))


def _emails_and_knowledge(s: Session):
    for e in _load("emails.json"):
        to = e.get("to")
        to_str = ", ".join(x.get("email", "") if isinstance(x, dict) else str(x) for x in to) if isinstance(to, list) else (
            to.get("email", "") if isinstance(to, dict) else str(to or ""))
        em = Email(received_at=parse_dt(e.get("receivedAt") or e.get("date")), from_name=(e.get("from") or {}).get("name", ""),
                   from_email=(e.get("from") or {}).get("email", ""), to=to_str, subject=e.get("subject", ""), body=e.get("body", ""))
        s.add(em)
        s.flush()
        s.add(Event(at=em.received_at, kind="email", source=em.from_name, text=f"{em.subject}", refs={"email_id": em.id},
                    status="scheduled"))
    from . import settings as cfg
    from .knowledge import store_entry
    ttl = timedelta(days=float(cfg.get(s, "knowledge.ttl_days")))
    for k in _load("knowledge.json"):
        rev = k["latestRevision"]
        created = parse_dt(rev["createdAt"])
        expires = created + ttl
        store_entry(s, k["resourceId"], rev["title"], rev["bodyMarkdown"],
                    [l["resourceId"] for l in k.get("links", []) if l.get("resourceId")], created, expires,
                    ai_eligible=bool(k.get("aiEligible")), state="expired" if expires < SNAPSHOT else "active")


# ------------------------------------------------------------------ replay
def _situation_events(s: Session) -> list[dict]:
    situations = _load("situations.json")
    for sit in situations:
        refs = sit.get("refs") or {}
        fallback = {}
        if refs.get("unitResourceIds"):
            fallback["unitResourceId"] = refs["unitResourceIds"][0]
        if refs.get("reservationResourceIds"):
            fallback["reservationResourceId"] = refs["reservationResourceIds"][0]
        for e in sit["whatCanStillHappen"]:
            ev_refs = {k: v for k, v in (e.get("refs") or {}).items()}
            for k, v in fallback.items():
                ev_refs.setdefault(k, v)
            ev_refs["situation_refs"] = refs
            conditional = e["text"].strip().lower().startswith("if ")
            status = "conditional" if conditional else "scheduled"
            if sit["id"] not in DEMO_SITUATIONS and os.getenv("ARBIO_SITUATIONS", "demo") != "all":
                ev_refs["_status"] = status  # parked: enable the situation on the Replay page
                status = "parked"
            s.add(Event(at=parse_dt(e["at"]), kind=e["kind"], source=e.get("by") or "", text=e["text"], refs=ev_refs,
                        conditional=conditional, status=status, situation_id=sit["id"]))
    return situations


def _bootstrap_conversations(s: Session, situations: list[dict], mode: str):
    """At 10:00 some chats wait for an answer (unanswered, or handed over by the auto-reply)."""
    wanted = None
    if mode != "all":
        wanted = set()
        for sit in situations:
            if sit["id"] in DEMO_SITUATIONS:
                wanted |= set((sit.get("refs") or {}).get("reservationResourceIds") or [])
    since = SNAPSHOT - timedelta(hours=24)
    msgs = s.exec(select(Message).where(Message.at >= since).order_by(Message.at)).all()
    last: dict[str, Message] = {}
    for m in msgs:
        last[m.reservation_id] = m
    for rid, m in last.items():
        if wanted is not None and rid not in wanted:
            continue
        handed_over = (not m.incoming) and m.sent_by == "Auto-reply" and "passed this on" in m.body
        if m.incoming or handed_over:
            s.add(Event(at=SNAPSHOT, kind="open_conversation", source="System",
                        text="Conversation waiting for an answer at the snapshot.",
                        refs={"reservationResourceId": rid}, status="scheduled"))


if __name__ == "__main__":
    print(seed())
