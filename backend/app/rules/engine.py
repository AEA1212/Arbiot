"""Deterministic backend rules. Idempotent: every finding carries a tag so it is raised once."""
from datetime import timedelta

from sqlmodel import Session, select

from .. import cases as ce
from .. import clock, routing
from .. import settings as cfg
from ..inheritance import units_under
from ..models import Case, LockDevice, Message, Node, Reservation, Secret
from ..timeutil import human

ACTOR = "Backend rule"
ACTIVE = ("booked", "confirmed", "pre_checkin", "during_stay")


def _tagged(s: Session, tag: str) -> Case | None:
    for c in s.exec(select(Case).where(Case.created_by == ACTOR)).all():
        if tag in (c.tags or []):
            return c
    return None


def _city(s: Session, unit_id: str) -> str | None:
    n = s.get(Node, unit_id)
    return n.city if n else None


def run_all(s: Session) -> list[str]:
    cfg.apply_runtime(s)  # SLA times may have been changed by a team
    out = []
    for rule in (double_booking, lock_battery, amenity_out_of_order, door_code_changes, sla_overdue, followups):
        out += rule(s) or []
    s.commit()
    return out


# ------------------------------------------------------------------ consistency
def double_booking(s: Session) -> list[str]:
    if not cfg.get(s, "double_booking.enabled"):
        return []
    now = clock.now(s)
    horizon = now + timedelta(days=float(cfg.get(s, "double_booking.horizon_days")))
    urgent_within = timedelta(days=float(cfg.get(s, "double_booking.urgent_within_days")))
    out = []
    res = [r for r in s.exec(select(Reservation)).all() if r.state in ACTIVE and r.departure > now and r.arrival < horizon]
    by_unit: dict[str, list[Reservation]] = {}
    for r in res:
        by_unit.setdefault(r.unit_id, []).append(r)
    for unit_id, items in by_unit.items():
        items.sort(key=lambda r: r.arrival)
        for i, a in enumerate(items):
            for b in items[i + 1:]:
                if b.arrival < a.departure and a.arrival < b.departure:
                    tag = f"rule:double_booking:{a.resource_id}:{b.resource_id}"
                    if _tagged(s, tag):
                        continue
                    overlap_from, overlap_to = max(a.arrival, b.arrival), min(a.departure, b.departure)
                    unit = s.get(Node, unit_id).name
                    c = ce.create_case(
                        s, f"Double booking {unit} {overlap_from:%d.%m.}–{overlap_to:%d.%m.}", "double_booking",
                        priority="urgent" if overlap_from - now < urgent_within else "high", unit_id=unit_id,
                        summary=(f"{a.resource_id} ({a.channel}, {human(a.arrival)}–{human(a.departure)}, {a.payment_state}) overlaps "
                                 f"{b.resource_id} ({b.channel}, {human(b.arrival)}–{human(b.departure)}, {b.payment_state}). "
                                 "Find a replacement flat and hold it before telling any guest."),
                        created_by=ACTOR, tags=[tag])
                    ce.add_task(s, c.id, "guest_experience", "Confirm both bookings are paid (double-booking check)", actor=ACTOR)
                    out.append(f"double booking {unit}")
    return out


def amenity_out_of_order(s: Session) -> list[str]:
    if not cfg.get(s, "broken_amenity.enabled"):
        return []
    now = clock.now(s)
    ahead = timedelta(hours=float(cfg.get(s, "broken_amenity.lookahead_hours")))
    out = []
    for u in s.exec(select(Node).where(Node.layer == "unit")).all():
        broken = [a for a in u.doc.get("equipmentAndAmenities") or [] if a.get("status") not in (None, "operational")]
        if not broken:
            continue
        stays = [r for r in s.exec(select(Reservation).where(Reservation.unit_id == u.resource_id)).all()
                 if r.state in ACTIVE and r.arrival < now + ahead and r.departure > now]
        if not stays:
            continue
        for a in broken:
            tag = f"rule:amenity:{u.resource_id}:{a.get('resourceId')}"
            if _tagged(s, tag):
                continue
            guests = ", ".join(f"{r.guest_first_name} ({human(r.arrival)}–{human(r.departure)})" for r in stays)
            c = ce.create_case(s, f"{a.get('name')} {a.get('status')} in {u.name}", "repair", priority="medium",
                               unit_id=u.resource_id, summary=f"{a.get('name')} is {a.get('status')} "
                               f"({a.get('statusNote') or 'no note'}). Affected stays: {guests}.", created_by=ACTOR, tags=[tag])
            ce.add_task(s, c.id, "guest_comm_de_at", f"Tell affected guests honestly that the {a.get('name')} does not work "
                        "(and check what the automatic replies told them)", actor=ACTOR, priority="high")
            out.append(f"amenity {a.get('name')} {u.name}")
    return out


def door_code_changes(s: Session) -> list[str]:
    """A door code that starts in the future → every stay spanning the change gets a drafted notice."""
    if not cfg.get(s, "door_code_notice.enabled"):
        return []
    now = clock.now(s)
    out = []
    for sec in s.exec(select(Secret).where(Secret.kind == "door_code")).all():
        if not sec.valid_from or sec.valid_from <= now - timedelta(hours=1):
            continue
        for u in units_under(s, sec.scope_id):
            for r in s.exec(select(Reservation).where(Reservation.unit_id == u.resource_id)).all():
                if r.state not in ACTIVE or not (r.arrival < sec.valid_from < r.departure):
                    continue
                tag = f"rule:codechange:{sec.id}:{r.resource_id}"
                if _tagged(s, tag):
                    continue
                c = ce.create_case(s, f"Door code changes {human(sec.valid_from)} during {r.guest_first_name}'s stay",
                                   "info", priority="medium", reservation_id=r.resource_id,
                                   summary=f"{sec.label} changes on {human(sec.valid_from)}; guest stays until {human(r.departure)}.",
                                   created_by=ACTOR, tags=[tag], team="guest_comm_de_at")
                when = sec.valid_from.strftime("%d.%m. %H:%M")
                text = (f"Hallo {r.guest_first_name}, kurzer Hinweis: Ab {when} gilt für die Haustür ein neuer Code: "
                        f"{{{{secret:{sec.id}}}}}. Der alte Code funktioniert dann nicht mehr. Ihr Wohnungscode bleibt gleich."
                        if (r.language or "").startswith("de") else
                        f"Hi {r.guest_first_name}, a quick note: from {when} the building door has a new code: "
                        f"{{{{secret:{sec.id}}}}}. The old code stops working then. Your apartment code stays the same.")
                ce.request_approval(s, c.id, "send_guest_message", {"reservation_id": r.resource_id, "text": text},
                                    "Notify guest about the door code change (code is filled in by the system on send)",
                                    team="guest_comm_de_at", requested_by=ACTOR)
                out.append(f"code change notice {r.guest_first_name}")
    return out


# ------------------------------------------------------------------ devices
def lock_battery(s: Session) -> list[str]:
    if not cfg.get(s, "lock_battery.enabled"):
        return []
    now = clock.now(s)
    warn, urgent = float(cfg.get(s, "lock_battery.warn_pct")), float(cfg.get(s, "lock_battery.urgent_pct"))
    ahead = timedelta(hours=float(cfg.get(s, "lock_battery.lookahead_hours")))
    out = []
    for d in s.exec(select(LockDevice).where(LockDevice.provider == "vendor_b")).all():
        if d.battery is None or d.battery >= warn or not d.scope_id:
            continue
        stays = [r for r in s.exec(select(Reservation).where(Reservation.unit_id == d.scope_id)).all()
                 if r.state in ACTIVE and r.departure > now and r.arrival < now + ahead]
        if not stays and d.battery > urgent:
            continue
        tag = f"rule:battery:{d.resource_id}"
        existing = _tagged(s, tag)
        nxt = min(stays, key=lambda r: r.arrival) if stays else None
        prio = "urgent" if (d.battery <= urgent and nxt and nxt.arrival < now + timedelta(hours=24)) else "high"
        if existing:
            if existing.status in ce.OPEN_STATES and d.battery <= 5 and "battery<=5" not in (existing.tags or []):
                existing.tags = (existing.tags or []) + ["battery<=5"]
                s.add(existing)
                ce.raise_priority(s, existing, "urgent", f"{d.name} battery now {d.battery}%", ACTOR)
                ce.log(s, existing.id, ACTOR, "escalation", f"Battery dropped to {d.battery}%. Lock may stop any moment.")
                out.append(f"battery escalated {d.name}")
            continue
        unit = s.get(Node, d.scope_id)
        arrival_txt = f" Next guest: {nxt.guest_first_name}, arrival {human(nxt.arrival)}" + (
            f" (expected {(nxt.doc.get('guest') or {}).get('trip', {}).get('estimatedArrivalTime')})" if nxt else "") if nxt else ""
        c = ce.create_case(s, f"Smart lock battery {d.battery}% – {unit.name}", "repair", priority=prio, unit_id=d.scope_id,
                           summary=f"{d.name} battery at {d.battery}% (vendor_b, 4x AA in the lock).{arrival_txt}",
                           created_by=ACTOR, tags=[tag])
        ce.add_task(s, c.id, routing.team_for("repair", unit.city), f"Replace the batteries of {d.name} before the next arrival",
                    actor=ACTOR, priority=prio)
        out.append(f"battery {d.name}")
    return out


# ------------------------------------------------------------------ timers
def sla_overdue(s: Session) -> list[str]:
    now = clock.now(s)
    out = []
    for c in s.exec(select(Case).where(Case.status.in_(("open",)), Case.escalated == False)).all():  # noqa: E712
        if c.due_at and c.due_at < now:
            c.escalated = True
            s.add(c)
            who, channel = routing.responder(c.assigned_team, "urgent" if c.priority in ("urgent", "high") else c.priority, now)
            ce.log(s, c.id, ACTOR, "escalation", f"SLA missed (due {human(c.due_at)}). Escalated" + (f" to {who}" if who else ""))
            ce.notify(s, c.assigned_team, f"⏰ Overdue: case #{c.id} {c.title}", person=who,
                      channel=channel if c.priority in ("urgent", "high") else "dashboard", case_id=c.id)
            out.append(f"overdue #{c.id}")
    return out


FOLLOWUP_TEXT = {
    "de": "Kurzes Update: Wir haben Sie nicht vergessen, mein Team arbeitet weiter daran. Nächstes Update bis {t}.",
    "en": "Quick update: we have not forgotten you, my team is still working on it. Next update by {t}.",
    "fr": "Petite mise à jour : nous ne vous oublions pas, mon équipe s'en occupe. Prochaine mise à jour avant {t}.",
    "it": "Breve aggiornamento: non ci siamo dimenticati di voi, il mio team ci sta lavorando. Prossimo aggiornamento entro le {t}.",
}


def _is_holding(m: Message | None) -> bool:
    return bool(m) and (m.sent_by == "Arbio AI") and any(
        m.body.startswith(x.split("{t}")[0][:25]) for x in FOLLOWUP_TEXT.values())


def followups(s: Session) -> list[str]:
    """A promised update is due. Send ONE honest holding message; if one was already sent, page the responder instead."""
    if not cfg.get(s, "followup.enabled"):
        return []
    now = clock.now(s)
    m_urgent, m_normal = float(cfg.get(s, "followup.urgent_minutes")), float(cfg.get(s, "followup.normal_minutes"))
    out = []
    for c in s.exec(select(Case).where(Case.status.in_(ce.OPEN_STATES))).all():
        if not c.next_followup_at or c.next_followup_at > now or not c.reservation_id:
            continue
        r = s.get(Reservation, c.reservation_id)
        last_out = s.exec(select(Message).where(Message.reservation_id == c.reservation_id, Message.incoming == False)  # noqa: E712
                          .order_by(Message.at.desc(), Message.id.desc())).first()
        human_updated = last_out and last_out.at >= c.next_followup_at - timedelta(minutes=30) and \
            last_out.sent_by not in ("Arbio AI", "Auto-reply", "Arbio (automatic message)")
        nxt = now + timedelta(minutes=m_urgent if c.priority in ("urgent", "high") else m_normal)
        if human_updated:
            c.next_followup_at = None
        elif _is_holding(last_out):
            who, channel = routing.responder(c.assigned_team, "urgent", now)
            ce.log(s, c.id, ACTOR, "escalation", f"Guest promised an update, still no real update. Paging {who or 'team'}.")
            ce.notify(s, c.assigned_team, f"Guest {r.guest_first_name} is waiting for a real update on case #{c.id}: {c.title}",
                      person=who, channel=channel, case_id=c.id)
            c.next_followup_at = nxt
            out.append(f"followup escalated #{c.id}")
        else:
            from ..services.messaging import send_guest_message
            text = FOLLOWUP_TEXT.get((r.language or "en")[:2], FOLLOWUP_TEXT["en"]).format(t=nxt.strftime("%H:%M"))
            send_guest_message(s, c.reservation_id, text, sent_by="Arbio AI", case_id=c.id)
            c.next_followup_at = nxt
            ce.notify(s, c.assigned_team, f"Promised guest update on case #{c.id} was due; holding message sent. "
                      "Please give the guest a real update.", person=c.assignee, case_id=c.id)
            out.append(f"followup #{c.id}")
        s.add(c)
    return out
