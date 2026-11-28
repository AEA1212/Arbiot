"""One ingest path for everything that happens: guest messages, emails, devices, partners, timers.

`tick()` delivers due events in time order, then runs the backend rules. A global lock keeps it single-threaded.
"""
import logging
import re
import threading
from datetime import datetime

from sqlmodel import Session, select

from . import cases as ce
from . import clock
from .db import engine
from .models import Email, Event, Job, LockDevice, Message, Reservation
from .rules import engine as rules

log = logging.getLogger("arbio.events")
ENGINE_LOCK = threading.RLock()
CASE_AGENT_KINDS = {"partner_update", "technician_note", "phone_call", "outside_world", "cleaning", "checkout",
                    "arrival", "review", "new_booking"}


def ingest(s: Session, kind: str, text: str, refs: dict | None = None, source: str = "", at: datetime | None = None,
           process_now: bool = True) -> Event:
    ev = Event(at=at or clock.now(s), kind=kind, source=source, text=text, refs=refs or {}, status="scheduled")
    s.add(ev)
    s.commit()
    if process_now:
        with ENGINE_LOCK:
            process_event(s, ev)
    return ev


def process_event(s: Session, ev: Event) -> str:
    kind = ev.kind
    refs = ev.refs or {}
    try:
        if kind in ("guest_message", "open_conversation"):
            from .llm.chat_agent import handle_guest_message
            rid = refs.get("reservationResourceId")
            out = handle_guest_message(s, rid, ev.text if kind == "guest_message" else None,
                                       store=not refs.get("already_stored"))
            ev.case_id = out.get("case_id")
            result = f"AI replied ({out['outcome']}, conf {out['confidence']:.2f}); cases {out['cases']}; policy {out['policy']}"
            if out.get("error"):
                result += f"; error {out['error']}"
        elif kind == "email":
            from .llm.email_agent import handle_email
            email = s.get(Email, refs["email_id"]) if refs.get("email_id") else None
            if email is None:  # situation events describe an email in prose
                email = Email(received_at=ev.at, from_name=ev.source, from_email="", to="ops@arbio.example",
                              subject=_subject(ev.text), body=_strip_if(ev.text))
                s.add(email)
                s.flush()
                refs = {**refs, "email_id": email.id}
                ev.refs = refs
            out = handle_email(s, email, ev.id)
            ev.case_id = (out.get("cases") or [None])[0]
            result = f"Mail AI: {out.get('action')} – {out.get('summary')}; cases {out.get('cases')}"
            if out.get("error"):
                result += f"; error {out['error']}"
        elif kind == "device_event":
            result = _device(s, ev)
        elif kind == "automation":
            rid = refs.get("reservationResourceId")
            if rid:
                s.add(Message(reservation_id=rid, at=ev.at, incoming=False, sent_by="Arbio (automatic message)",
                              body=ev.text, channel="chat"))
            result = "automatic message recorded"
        elif kind in CASE_AGENT_KINDS:
            _data_update(s, ev)
            from .llm.case_agent import handle_update
            out = handle_update(s, ev)
            ev.case_id = (out.get("cases") or [None])[0]
            result = f"Case AI: {out.get('summary')}; cases {out.get('cases')}"
        else:
            result = "logged"
        ev.status = "processed"
    except Exception as e:  # an event must never block the queue
        log.exception("event %s failed", ev.id)
        s.rollback()
        ev = s.get(Event, ev.id)
        ev.status = "failed"
        result = f"{type(e).__name__}: {e}"
    ev.result = (result or "")[:2000]
    ev.processed_at = clock.now(s)
    s.add(ev)
    s.commit()
    return ev.result


def _subject(text: str) -> str:
    t = _strip_if(text)
    return (t[:80] + "…") if len(t) > 80 else t


def _strip_if(text: str) -> str:
    """'If someone writes to the owner: automatic reply…' → 'automatic reply…' (the condition was met when triggered)."""
    m = re.match(r"(?is)^if [^:]{0,120}:\s*(.*)$", text.strip())
    return m.group(1) if m else text


def _device(s: Session, ev: Event) -> str:
    refs = ev.refs or {}
    lock = s.get(LockDevice, refs.get("smartLockResourceId")) if refs.get("smartLockResourceId") else None
    t = ev.text.lower()
    if lock:
        lock.last_seen = ev.at
        m = re.search(r"battery[^0-9]*(\d+)\s*%", t)
        if m:
            lock.battery = int(m.group(1))
        if "not reachable" in t or "offline" in t:
            lock.status = "offline"
            rid = refs.get("reservationResourceId")
            if rid:
                c = ce.find_open_case(s, reservation_id=rid, category="access") or ce.create_case(
                    s, f"Lock not reachable – {lock.name}", "access", priority="urgent", reservation_id=rid,
                    summary=f"Device: {ev.text}", created_by="Backend rule")
                ce.raise_priority(s, c, "urgent", "lock not reachable while guest is at the door")
                ce.log(s, c.id, "System", "event", ev.text)
                ev.case_id = c.id
        s.add(lock)
    s.commit()
    rules.run_all(s)
    return f"device update applied ({lock.name if lock else 'no lock'})"


def _data_update(s: Session, ev: Event):
    refs = ev.refs or {}
    t = ev.text.lower()
    if ev.kind == "checkout" and refs.get("reservationResourceId"):
        r = s.get(Reservation, refs["reservationResourceId"])
        if r:
            r.state = "post_checkout"
            s.add(r)
    if ev.kind == "cleaning" and "finished" in t and refs.get("unitResourceId"):
        day = ev.at.date()
        for j in s.exec(select(Job).where(Job.unit_id == refs["unitResourceId"], Job.department == "housekeeping")).all():
            if j.scheduled_at and j.scheduled_at.date() == day and j.status != "finished":
                from .partners import finish_job
                finish_job(s, j, ev.source or "Cleaner", "reported finished", notify_team=False)
                j.finished_at = ev.at
                s.add(j)
    s.commit()


# ------------------------------------------------------------------ clock driving
def due_events(s: Session, until: datetime) -> list[Event]:
    return list(s.exec(select(Event).where(Event.status == "scheduled", Event.at <= until).order_by(Event.at, Event.id)).all())


def next_event(s: Session) -> Event | None:
    return s.exec(select(Event).where(Event.status == "scheduled").order_by(Event.at, Event.id)).first()


def tick(s: Session) -> list[str]:
    """Process everything due at the current simulated time, then the rules."""
    with ENGINE_LOCK:
        out = []
        now = clock.now(s)
        for ev in due_events(s, now):
            out.append(f"{ev.at:%d.%m. %H:%M} {ev.kind}: {process_event(s, ev)[:160]}")
        out += [f"rule: {x}" for x in rules.run_all(s)]
        return out


def advance_to(s: Session, target: datetime) -> list[str]:
    """Move the clock forward, delivering events in order at their own time."""
    with ENGINE_LOCK:
        out = []
        while True:
            ev = next_event(s)
            if ev is None or ev.at > target:
                break
            if ev.at > clock.now(s):
                clock.set_now(s, ev.at)
            out += tick(s)
        clock.set_now(s, target)
        out += tick(s)
        return out


def step(s: Session) -> list[str]:
    ev = next_event(s)
    if ev is None:
        return []
    return advance_to(s, max(ev.at, clock.now(s)))


def trigger(s: Session, event_id: int) -> str:
    """Fire a conditional ("If …") event now, because the condition was met."""
    with ENGINE_LOCK:
        ev = s.get(Event, event_id)
        if ev is None or ev.status != "conditional":
            return "not a pending conditional event"
        if ev.at > clock.now(s):
            clock.set_now(s, ev.at)
        ev.status = "scheduled"
        s.add(ev)
        s.commit()
        return process_event(s, ev)


def background_loop(stop: threading.Event):
    """When the clock is 'playing', advance it with real time × speed."""
    import time
    last = time.monotonic()
    while not stop.is_set():
        time.sleep(1.0)
        now_real = time.monotonic()
        elapsed, last = now_real - last, now_real
        try:
            with Session(engine, expire_on_commit=False) as s:
                st = clock.state(s)
                if st.playing:
                    from datetime import timedelta
                    advance_to(s, st.sim_now + timedelta(seconds=min(elapsed, 2.0) * st.speed))
            last = time.monotonic()  # time spent processing (LLM calls) does not move the clock
        except Exception:
            log.exception("background tick failed")
