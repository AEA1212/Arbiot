"""Simulated clock, event timeline, manual events, and dev helpers (reset, SMS outbox)."""
import json
from datetime import timedelta

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlmodel import Session, select

from .. import clock
from ..config import DATA_DIR, GEMINI_MODEL_CHAT, GEMINI_MODEL_EMAIL, LLM_ENABLED
from ..db import engine, get_session
from ..events import ENGINE_LOCK, advance_to, ingest, next_event, step, trigger
from ..models import Event, Reservation, SmsOtp
from ..timeutil import fmt, human

router = APIRouter(prefix="/api", tags=["replay"])


class AdvanceIn(BaseModel):
    minutes: float = 15


class PlayIn(BaseModel):
    speed: float = 60


class EventIn(BaseModel):
    kind: str
    text: str
    source: str = "manual"
    refs: dict = {}


def _event_row(e: Event) -> dict:
    return {"id": e.id, "at": fmt(e.at), "at_human": human(e.at), "kind": e.kind, "source": e.source, "text": e.text,
            "status": e.status, "conditional": e.conditional, "situation": e.situation_id, "case_id": e.case_id,
            "result": e.result, "refs": {k: v for k, v in (e.refs or {}).items() if k != "situation_refs"}}


@router.get("/clock")
def get_clock(s: Session = Depends(get_session)):
    st = clock.state(s)
    nxt = next_event(s)
    return {"now": fmt(st.sim_now), "now_human": human(st.sim_now), "playing": st.playing, "speed": st.speed,
            "next_event": _event_row(nxt) if nxt else None, "llm": LLM_ENABLED,
            "models": {"chat": GEMINI_MODEL_CHAT, "email": GEMINI_MODEL_EMAIL}, "busy": _busy()}


def _busy() -> bool:
    got = ENGINE_LOCK.acquire(blocking=False)
    if got:
        ENGINE_LOCK.release()
    return not got


@router.post("/clock/step")
def clock_step(s: Session = Depends(get_session)):
    return {"log": step(s), "now": human(clock.now(s))}


@router.post("/clock/advance")
def clock_advance(body: AdvanceIn, s: Session = Depends(get_session)):
    target = clock.now(s) + timedelta(minutes=body.minutes)
    return {"log": advance_to(s, target), "now": human(clock.now(s))}


@router.post("/clock/play")
def clock_play(body: PlayIn, s: Session = Depends(get_session)):
    st = clock.state(s)
    st.playing, st.speed = True, max(1.0, min(body.speed, 3600.0))
    s.add(st)
    s.commit()
    return {"ok": True}


@router.post("/clock/pause")
def clock_pause(s: Session = Depends(get_session)):
    st = clock.state(s)
    st.playing = False
    s.add(st)
    s.commit()
    return {"ok": True}


@router.get("/events")
def events(situation: str | None = None, s: Session = Depends(get_session)):
    q = select(Event)
    if situation:
        q = q.where(Event.situation_id == situation)
    return [_event_row(e) for e in s.exec(q.order_by(Event.at, Event.id)).all()]


@router.post("/events/{event_id}/trigger")
def event_trigger(event_id: int, s: Session = Depends(get_session)):
    return {"result": trigger(s, event_id)}


@router.post("/events/{event_id}/skip")
def event_skip(event_id: int, s: Session = Depends(get_session)):
    e = s.get(Event, event_id)
    if e is None or e.status not in ("conditional", "scheduled"):
        raise HTTPException(409)
    e.status = "skipped"
    s.add(e)
    s.commit()
    return {"ok": True}


@router.post("/events")
def event_create(body: EventIn, s: Session = Depends(get_session)):
    if body.kind == "email":
        from ..models import Email
        em = Email(received_at=clock.now(s), from_name=body.source, from_email=body.refs.get("from_email", ""),
                   to="ops@arbio.example", subject=body.refs.get("subject", body.text[:80]), body=body.text)
        s.add(em)
        s.commit()
        body.refs = {**body.refs, "email_id": em.id}
    ev = ingest(s, body.kind, body.text, body.refs, source=body.source)
    s.refresh(ev)
    return _event_row(ev)


@router.get("/situations")
def situations(s: Session = Depends(get_session)):
    with open(DATA_DIR / "situations.json", encoding="utf-8") as f:
        data = json.load(f)
    out = []
    for sit in data:
        guests = []
        for rid in (sit.get("refs") or {}).get("reservationResourceIds") or []:
            r = s.get(Reservation, rid)
            if r:
                guests.append({"reservation_id": rid, "name": r.guest_name, "number": r.channel_reservation_id or r.external_id})
        parked = len(s.exec(select(Event).where(Event.situation_id == sit["id"], Event.status == "parked")).all())
        out.append({"id": sit["id"], "title": sit["title"], "what": sit["whatIsGoingOn"], "guests": guests,
                    "enabled": parked == 0})
    return out


@router.post("/situations/{sid}/enable")
def situation_enable(sid: str, s: Session = Depends(get_session)):
    n = 0
    for e in s.exec(select(Event).where(Event.situation_id == sid, Event.status == "parked")).all():
        e.status = (e.refs or {}).get("_status", "scheduled")
        s.add(e)
        n += 1
    s.commit()
    return {"enabled": n}


@router.get("/dev/sms")
def sms_outbox(s: Session = Depends(get_session)):
    rows = s.exec(select(SmsOtp).order_by(SmsOtp.id.desc())).all()[:20]
    return [{"to": (r.phone or "")[:4] + "…", "text": f"Your Arbio login code is {r.code}", "at": human(r.created_at),
             "used": r.used, "reservation_id": r.reservation_id} for r in rows]


@router.post("/dev/reset")
def dev_reset():
    from ..seed import seed
    with ENGINE_LOCK:
        engine.dispose()
        counts = seed()
    return {"ok": True, "counts": counts}
