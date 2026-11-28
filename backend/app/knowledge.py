"""Knowledge retrieval for the LLM: published, AI-eligible, not expired, not disputed, scoped to the unit chain."""
import re
from datetime import datetime

from sqlmodel import Session, select

from .inheritance import chain_ids
from .models import Knowledge


def eligible(s: Session, unit_id: str | None, now: datetime) -> list[Knowledge]:
    scope = set(chain_ids(s, unit_id)) if unit_id else set()
    out = []
    for k in s.exec(select(Knowledge)).all():
        if k.expires_at <= now and k.state == "active":
            k.state = "expired"
            s.add(k)
        if k.status != "published" or not k.ai_eligible or k.state != "active":
            continue
        if not k.scope_ids or scope.intersection(k.scope_ids):
            out.append(k)
    return out


def search(s: Session, unit_id: str | None, query: str, now: datetime, limit: int = 4) -> list[Knowledge]:
    words = [w for w in re.findall(r"\w{3,}", query.lower())]
    scored = []
    for k in eligible(s, unit_id, now):
        text = (k.title + " " + k.body).lower()
        score = sum(text.count(w) for w in words) + 3 * sum(w in k.title.lower() for w in words)
        if score:
            scored.append((score, k))
    return [k for _, k in sorted(scored, key=lambda x: -x[0])[:limit]]


def dispute(s: Session, resource_id: str, note: str) -> Knowledge | None:
    k = s.get(Knowledge, resource_id)
    if k:
        k.state = "disputed"
        k.dispute_note = note[:500]
        s.add(k)
        s.flush()
    return k


# ------------------------------------------------------------------ ownership and writing
GC = "guest_comm_de_at"


def owner_teams_for(s: Session, scope_ids: list[str]) -> list[str]:
    """Apartment/building/city knowledge belongs to that city's Property Management AND Guest Communication
    (who answer guests with it). Knowledge without a scope belongs to Guest Communication."""
    from . import routing
    from .models import Node
    teams = []
    for sid in scope_ids or []:
        n = s.get(Node, sid)
        if n is not None:
            teams.append(routing.team_for("repair", n.city))
    teams.append(GC)
    return list(dict.fromkeys(teams))


def store_entry(s: Session, resource_id: str, title: str, body: str, scope_ids: list[str], created_at: datetime,
                expires_at: datetime, *, ai_eligible: bool = True, source: str = "seed", actor: str | None = None,
                state: str | None = None) -> Knowledge:
    """Save an entry: codes go to the Secret vault, the stored body is redacted, owners are derived from the scope."""
    from .models import Secret
    from .redact import find_codes, redact_all
    from .timeutil import combine
    for line in body.splitlines():
        for code in find_codes(line):
            kind = "backup_key_code" if re.search(r"(?i)backup|key ?box|schlüssel", line) else "door_code"
            valid_until = combine("2026-12-01", "00:00") if re.search(r"(?i)november", line) else None
            for sc in scope_ids or ["global"]:
                s.add(Secret(scope_id=sc, kind=kind, label=f"{title}: {line.strip()[:60]}", value=code,
                             valid_until=valid_until, source=resource_id))
    k = Knowledge(resource_id=resource_id, title=title, body=redact_all(body), status="published", ai_eligible=ai_eligible,
                  scope_ids=scope_ids, created_at=created_at, expires_at=expires_at,
                  state=state or ("expired" if expires_at <= created_at else "active"), source=source,
                  owner_teams=owner_teams_for(s, scope_ids), updated_by=actor)
    s.add(k)
    s.flush()
    return k
