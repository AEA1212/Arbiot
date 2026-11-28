"""Backend settings and rule definitions. Each rule belongs to one or more teams, who can tune it in their dashboard.

The backend reads the values on every run, so a change takes effect at the next event or clock tick.
"""
from datetime import timedelta

from sqlmodel import Session, select

from . import clock, routing
from .models import Setting

PM = ["property_management_de", "property_management_at"]
GC = "guest_comm_de_at"

# rule id → (title, what it does, owner teams, [(param, label, kind, default, unit, help)])
RULES: dict[str, dict] = {
    "double_booking": {
        "title": "Double booking check", "owners": ["central_ops"],
        "does": "Two active bookings overlap in the same flat → case for Central Ops and a payment check for Guest Experience.",
        "params": [("enabled", "Rule on", "bool", True, "", ""),
                   ("horizon_days", "Look ahead", "number", 60, "days", "Only bookings starting within this window"),
                   ("urgent_within_days", "Urgent if overlap starts within", "number", 7, "days", "")],
    },
    "lock_battery": {
        "title": "Smart lock battery", "owners": PM,
        "does": "A battery-powered lock is low before an arrival → task to replace the batteries (the on-call person at weekends).",
        "params": [("enabled", "Rule on", "bool", True, "", ""),
                   ("warn_pct", "Warn below", "number", 20, "%", ""),
                   ("urgent_pct", "Urgent below", "number", 10, "%", "Urgent when the next guest arrives within 24 h"),
                   ("lookahead_hours", "Check arrivals within", "number", 48, "hours", "")],
    },
    "broken_amenity": {
        "title": "Broken equipment before a stay", "owners": PM + [GC],
        "does": "Equipment is not operational while a guest stays or arrives → repair case, and Guest Communication tells the guest honestly.",
        "params": [("enabled", "Rule on", "bool", True, "", ""),
                   ("lookahead_hours", "Check arrivals within", "number", 48, "hours", "")],
    },
    "door_code_notice": {
        "title": "Door code change notice", "owners": [GC],
        "does": "A building door code changes during a stay → a drafted message per guest. The code is filled in only when a person approves it.",
        "params": [("enabled", "Rule on", "bool", True, "", "")],
    },
    "followup": {
        "title": "Promised guest updates", "owners": [GC],
        "does": "When an update promised to a guest is due: one holding message, then the responsible person is paged instead of messaging again.",
        "params": [("enabled", "Rule on", "bool", True, "", ""),
                   ("urgent_minutes", "Next update for urgent/high cases", "number", 30, "min", ""),
                   ("normal_minutes", "Next update for other cases", "number", 120, "min", "")],
    },
    "backup_key": {
        "title": "Backup key release", "owners": [GC] + PM,
        "does": "The AI may give the key box code only during the stay, with an open lockout case and a lock fault. Otherwise a person decides.",
        "params": [("before_checkin_minutes", "Allowed before check-in time", "number", 60, "min", "")],
    },
    "ai_chat": {
        "title": "AI chat hand-over", "owners": [GC],
        "does": "If the AI is less sure than this, the chat is handed to a person even when it thinks it answered.",
        "params": [("confidence_min", "Minimum confidence", "number", 0.6, "0–1", "")],
    },
    "compensation": {
        "title": "Compensation approval", "owners": ["guest_experience"],
        "does": "The AI never promises money. Proposals above this amount are approved by Guest Experience, smaller ones by the case's own team.",
        "params": [("gx_threshold_eur", "Guest Experience approves above", "number", 100, "EUR", "")],
    },
    "sla": {
        "title": "Response times (SLA)", "owners": [],
        "does": "How fast a case must be picked up. Missed deadlines are escalated to the on-call person.",
        "params": [("urgent_minutes", "Urgent", "number", 15, "min", ""), ("high_minutes", "High", "number", 120, "min", ""),
                   ("medium_minutes", "Medium", "number", 480, "min", ""), ("low_minutes", "Low", "number", 1440, "min", "")],
    },
    "knowledge": {
        "title": "Knowledge expiry", "owners": [],
        "does": "Every knowledge entry expires after this time unless someone re-checks it. Expired entries are never shown to the AI.",
        "params": [("ttl_days", "Valid for", "number", 365, "days", "")],
    },
}


def seed_defaults(s: Session) -> None:
    for rule, r in RULES.items():
        for name, label, kind, default, unit, help_ in r["params"]:
            key = f"{rule}.{name}"
            if s.get(Setting, key) is None:
                s.add(Setting(key=key, rule=rule, label=label, description=help_, kind=kind, value=default, default=default,
                              unit=unit, owner_teams=list(r["owners"])))
    s.flush()
    apply_runtime(s)


def get(s: Session, key: str):
    row = s.get(Setting, key)
    if row is not None:
        return row.value
    rule, name = key.split(".", 1)
    return next(p[3] for p in RULES[rule]["params"] if p[0] == name)


def update(s: Session, key: str, value, actor: str) -> Setting:
    row = s.get(Setting, key)
    if row is None:
        raise KeyError(key)
    if row.kind == "bool":
        value = bool(value)
    else:
        value = float(value)
        if value < 0:
            raise ValueError("Value must be 0 or more")
        if key == "ai_chat.confidence_min" and value > 1:
            raise ValueError("Confidence is between 0 and 1")
        if value.is_integer():
            value = int(value)
    row.value = value
    row.updated_by = actor
    row.updated_at = clock.now(s)
    s.add(row)
    s.flush()
    apply_runtime(s)
    return row


def apply_runtime(s: Session) -> None:
    """Push values that pure modules use (routing has no DB session)."""
    for prio in ("urgent", "high", "medium", "low"):
        routing.SLA[prio] = timedelta(minutes=float(get(s, f"sla.{prio}_minutes")))


def for_team(s: Session, team: str) -> list[dict]:
    rows = {r.key: r for r in s.exec(select(Setting)).all()}
    out = []
    for rule, r in RULES.items():
        if r["owners"] and team not in r["owners"]:
            continue
        params = [rows[f"{rule}.{p[0]}"] for p in r["params"] if f"{rule}.{p[0]}" in rows]
        out.append({
            "rule": rule, "title": r["title"], "does": r["does"], "shared": not r["owners"],
            "owners": [routing.TEAMS[t]["label"] for t in r["owners"]] or ["All teams"],
            "params": [{"key": p.key, "label": p.label, "kind": p.kind, "value": p.value, "default": p.default,
                        "unit": p.unit, "help": p.description, "updated_by": p.updated_by,
                        "updated_at": p.updated_at.strftime("%a %d.%m. %H:%M") if p.updated_at else None} for p in params],
        })
    return out
