"""Scoped, redacted context for the LLM.

Guest context  = this reservation + its unit chain + eligible knowledge + current facts + own chat + own cases.
Email context  = the email (secrets tokenized) + a public catalogue of our buildings/units + open case titles.
Nothing here contains other guests' data, contacts, codes or prices of other bookings.
"""
from datetime import datetime, timedelta

from sqlmodel import Session, select

from . import clock
from .cases import OPEN_STATES, case_brief
from .inheritance import chain, chain_ids
from .knowledge import eligible
from .models import Case, Email, Fact, Message, Node, Reservation
from .redact import redact_all, scrub_doc, tokenize_secrets
from .timeutil import human

UNIT_KEYS = ("maxOccupancy", "bedrooms", "bathrooms", "maxPetsAllowed", "maxChildrenAllowed", "maxInfantsAllowed",
             "houseRules", "operationalInfo", "otherDetails")
NODE_KEYS = ("houseRules", "operationalInfo", "otherDetails")


def _amenities(doc: dict) -> list[dict]:
    out = []
    for a in doc.get("equipmentAndAmenities") or []:
        if a.get("suppressed"):
            continue
        item = {"name": a.get("name"), "status": a.get("status"), "location": a.get("location")}
        for k in ("statusNote", "brand", "notes"):
            if a.get(k):
                item[k] = a[k]
        if a.get("instructions"):
            item["instructions"] = a["instructions"]
        out.append(item)
    return scrub_doc(out)


def _steps(n: Node) -> list[dict]:
    out = []
    for st in ((n.doc.get("accessInfo") or {}).get("checkInSteps") or []):
        out.append({
            "order": st.get("order"), "name": st.get("name"), "description": st.get("description"),
            "instructions": [m.get("instructions") for m in st.get("accessMethods") or []],
            "lock": {k: (st.get("lock") or {}).get(k) for k in ("type", "classification", "subtype", "storageType")},
        })
    return scrub_doc(out)


def unit_view(s: Session, unit_id: str) -> dict:
    nodes = chain(s, unit_id)
    unit = nodes[0]
    prof = dict(unit.doc.get("profile") or {})
    prof.pop("photos", None)
    view = {"unit_id": unit_id, "name": unit.name, "city": unit.city, "profile": scrub_doc(prof),
            "amenities": _amenities(unit.doc), "check_in_steps": [], "layers": []}
    view.update({k: scrub_doc(unit.doc.get(k)) for k in UNIT_KEYS if unit.doc.get(k) not in (None, [], {})})
    for n in nodes:
        view["check_in_steps"] += _steps(n)
        if n.layer == "unit":
            continue
        layer = {"layer": n.layer, "name": n.name}
        p = n.doc.get("profile") or {}
        if p.get("address"):
            layer["address"] = p["address"].get("fullAddress")
        if p.get("wifiDetails"):
            layer["wifi"] = p["wifiDetails"]
        parking = (n.doc.get("accessInfo") or {}).get("parking")
        if parking:
            layer["parking"] = parking
        for k in NODE_KEYS:
            if n.doc.get(k):
                layer[k] = n.doc[k]
        if n.doc.get("nearby"):
            layer["nearby"] = [{"title": x.get("title"), "description": x.get("description")} for x in n.doc["nearby"]]
        view["layers"].append(scrub_doc(layer))
    view["check_in_steps"].sort(key=lambda x: x.get("order") or 0)
    return view


def facts_for(s: Session, unit_id: str, now: datetime) -> list[dict]:
    ids = chain_ids(s, unit_id)
    out = []
    for f in s.exec(select(Fact).where(Fact.scope_id.in_(ids))).all():
        if f.valid_until and f.valid_until < now - timedelta(days=1):
            continue
        out.append({"key": f.key, "text": f.text, "valid_from": human(f.valid_from) if f.valid_from else None,
                    "valid_until": human(f.valid_until) if f.valid_until else None})
    return out


def guest_context(s: Session, reservation_id: str) -> dict:
    now = clock.now(s)
    r = s.get(Reservation, reservation_id)
    g = r.doc.get("guest") or {}
    comp = g.get("composition") or {}
    trip = g.get("trip") or {}
    msgs = s.exec(select(Message).where(Message.reservation_id == reservation_id).order_by(Message.at)).all()[-25:]
    cases = s.exec(select(Case).where(Case.reservation_id == reservation_id, Case.status.in_(OPEN_STATES))).all()
    # cases about the apartment itself (no guest attached): title/status only, summaries may name other guests
    unit_cases = s.exec(select(Case).where(Case.unit_id == r.unit_id, Case.reservation_id == None,  # noqa: E711
                                           Case.status.in_(OPEN_STATES))).all()
    return {
        "now": human(now),
        "reservation": {
            "guest_first_name": r.guest_first_name, "language": r.language, "channel": r.channel,
            "state": r.state, "arrival": human(r.arrival), "departure": human(r.departure),
            "guests": comp, "purpose": trip.get("purposeOfTravel"), "estimated_arrival": trip.get("estimatedArrivalTime"),
            "extras": [e.get("name") if isinstance(e, dict) else e for e in (r.doc.get("pricing") or {}).get("extras") or []],
            "guest_notes": redact_all((r.doc.get("operationalData") or {}).get("guestNotes") or "") or None,
        },
        "unit": unit_view(s, r.unit_id),
        "facts": facts_for(s, r.unit_id, now),
        "knowledge": [{"id": k.resource_id, "title": k.title, "written": k.created_at.date().isoformat(), "body": k.body}
                      for k in eligible(s, r.unit_id, now)],
        "conversation": [{"at": human(m.at), "from": "guest" if m.incoming else (m.sent_by or "team"),
                          "text": redact_all(m.body)} for m in msgs],
        "open_cases": [{k: v for k, v in case_brief(s, c, 0).items() if k != "recent"} for c in cases],
        "open_apartment_cases": [{"case_id": c.id, "title": c.title, "category": c.category, "status": c.status}
                                 for c in unit_cases],
    }


def catalogue(s: Session) -> list[dict]:
    """Public catalogue of our places, for matching emails to buildings/units."""
    out = []
    for n in s.exec(select(Node).where(Node.layer.in_(["property", "building", "unit"]))).all():
        item = {"id": n.resource_id, "layer": n.layer, "name": n.name, "city": n.city}
        p = n.doc.get("profile") or {}
        if p.get("address"):
            item["address"] = p["address"].get("fullAddress")
        if n.layer == "unit":
            item["unit_number"] = p.get("unitNumber")
            item["location"] = p.get("locationInBuilding")
            item["parent"] = n.parent_pms
        if n.layer == "building":
            item["notes"] = redact_all(((n.doc.get("operationalInfo") or {}).get("notes") or "")[:160])
        item["pms_id"] = n.pms_id
        out.append(item)
    return out


def email_context(s: Session, email: Email) -> tuple[dict, dict[str, str]]:
    body, secrets = tokenize_secrets(email.body)
    subject, secrets2 = tokenize_secrets(email.subject)
    secrets.update({k: v for k, v in secrets2.items() if v not in secrets.values()})
    open_cases = s.exec(select(Case).where(Case.status.in_(OPEN_STATES))).all()
    ctx = {
        "now": human(clock.now(s)),
        "email": {"received": human(email.received_at), "from_name": email.from_name,
                  "from_domain": email.from_email.split("@")[-1] if "@" in email.from_email else "",
                  "subject": subject, "body": body},
        "our_places": catalogue(s),
        "open_cases": [{"case_id": c.id, "title": c.title, "unit_id": c.unit_id, "team": c.assigned_team,
                        "category": c.category} for c in open_cases],
    }
    return ctx, secrets
