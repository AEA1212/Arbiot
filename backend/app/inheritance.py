"""Resolve a unit's chain unit -> building -> property -> city (unit values win)."""
from sqlmodel import Session, select

from .models import Node


def chain(s: Session, unit_id: str) -> list[Node]:
    """Return [unit, building, property, city] (whatever exists), most specific first."""
    node = s.get(Node, unit_id)
    out: list[Node] = []
    while node is not None:
        out.append(node)
        if not node.parent_pms:
            break
        node = s.exec(select(Node).where(Node.pms_id == node.parent_pms)).first()
    return out


def chain_ids(s: Session, unit_id: str) -> list[str]:
    return [n.resource_id for n in chain(s, unit_id)]


def node_of_layer(s: Session, unit_id: str, layer: str) -> Node | None:
    return next((n for n in chain(s, unit_id) if n.layer == layer), None)


def units_under(s: Session, scope_id: str) -> list[Node]:
    """All units at or below a node (unit itself, a building, a property or a city)."""
    root = s.get(Node, scope_id)
    if root is None:
        return []
    if root.layer == "unit":
        return [root]
    units = s.exec(select(Node).where(Node.layer == "unit")).all()
    return [u for u in units if u.pms_id.startswith(root.pms_id + ".")]


def check_in_steps(s: Session, unit_id: str) -> list[dict]:
    steps = []
    for n in chain(s, unit_id):
        for st in ((n.doc.get("accessInfo") or {}).get("checkInSteps") or []):
            steps.append({**st, "_from": n.layer})
    return sorted(steps, key=lambda x: x.get("order") or 0)


def resolved_field(s: Session, unit_id: str, *path: str):
    """First non-empty value along the chain for a nested key path."""
    for n in chain(s, unit_id):
        cur = n.doc
        for p in path:
            cur = cur.get(p) if isinstance(cur, dict) else None
            if cur is None:
                break
        if cur not in (None, "", [], {}):
            return cur
    return None
