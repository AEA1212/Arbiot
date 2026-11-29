"""Standalone guest chat: login with reservation number + SMS code (mocked), then chat."""
import secrets as pysecrets
from datetime import timedelta

from fastapi import APIRouter, Depends, Header, HTTPException, Request
from pydantic import BaseModel
from sqlmodel import Session, or_, select

from .. import clock
from ..db import get_session
from ..events import ingest
from ..models import GuestSession, Message, Node, Reservation, SmsOtp
from ..timeutil import human

router = APIRouter(prefix="/api/guest", tags=["guest"])


class LoginIn(BaseModel):
    reservation_number: str


class VerifyIn(BaseModel):
    reservation_number: str
    code: str


class ChatIn(BaseModel):
    text: str


def _find(s: Session, number: str) -> Reservation | None:
    n = number.strip()
    return s.exec(select(Reservation).where(or_(Reservation.channel_reservation_id == n, Reservation.external_id == n,
                                                Reservation.resource_id == n))).first()


def _mask(phone: str | None) -> str:
    p = (phone or "").replace(" ", "")
    return f"{p[:3]}••••{p[-2:]}" if len(p) > 5 else "your phone"


@router.post("/login")
def login(body: LoginIn, s: Session = Depends(get_session)):
    r = _find(s, body.reservation_number)
    if r is None or r.state in ("cancelled", "expired"):
        raise HTTPException(404, "We could not find an active booking with this number.")
    code = f"{pysecrets.randbelow(10**6):06d}"
    s.add(SmsOtp(reservation_id=r.resource_id, phone=r.guest_phone or "", code=code, created_at=clock.now(s)))
    s.commit()
    return {"sent_to": _mask(r.guest_phone), "note": "Demo: the SMS appears in the SMS outbox on the Replay page."}


@router.post("/verify")
def verify(body: VerifyIn, s: Session = Depends(get_session)):
    r = _find(s, body.reservation_number)
    if r is None:
        raise HTTPException(404, "Unknown booking")
    now = clock.now(s)
    otp = s.exec(select(SmsOtp).where(SmsOtp.reservation_id == r.resource_id, SmsOtp.used == False)  # noqa: E712
                 .order_by(SmsOtp.id.desc())).first()
    if otp is None or otp.code != body.code.strip() or otp.created_at < now - timedelta(minutes=30):
        raise HTTPException(401, "Wrong or expired code")
    otp.used = True
    token = pysecrets.token_urlsafe(24)
    s.add(otp)
    s.add(GuestSession(token=token, reservation_id=r.resource_id, created_at=now))
    s.commit()
    return {"token": token}


def guest_reservation(authorization: str = Header(default=""), s: Session = Depends(get_session)) -> str:
    token = authorization.removeprefix("Bearer ").strip()
    gs = s.get(GuestSession, token) if token else None
    if gs is None:
        raise HTTPException(401, "Please log in")
    return gs.reservation_id


@router.get("/me")
def me(rid: str = Depends(guest_reservation), s: Session = Depends(get_session)):
    r = s.get(Reservation, rid)
    u = s.get(Node, r.unit_id)
    return {"first_name": r.guest_first_name, "unit": u.name, "city": u.city, "arrival": human(r.arrival),
            "departure": human(r.departure), "language": r.language}


@router.get("/messages")
def messages(rid: str = Depends(guest_reservation), s: Session = Depends(get_session)):
    ms = s.exec(select(Message).where(Message.reservation_id == rid).order_by(Message.at, Message.id)).all()
    return [{"id": m.id, "at": human(m.at), "incoming": m.incoming,
             "from": "you" if m.incoming else ("Arbio" if (m.sent_by or "").startswith(("Arbio", "Auto")) else "Arbio team"),
             "text": m.body} for m in ms]


@router.post("/chat")
def chat(body: ChatIn, rid: str = Depends(guest_reservation), s: Session = Depends(get_session)):
    text = body.text.strip()
    if not text:
        raise HTTPException(400, "Empty message")
    if len(text) > 4000:
        raise HTTPException(400, "Message too long")
    # store the guest's words first, so they show in the chat at once even while the AI is busy with something else
    s.add(Message(reservation_id=rid, at=clock.now(s), incoming=True, sent_by=None, body=text, channel="chat"))
    s.commit()
    ev = ingest(s, "guest_message", text, {"reservationResourceId": rid, "already_stored": True}, source="guest (chat)")
    return {"ok": True, "event_id": ev.id}


# ------------------------------------------------------------------ voice (Google Cloud, EU region)
@router.get("/voice/status")
def voice_status():
    from ..config import VOICE_ENABLED
    return {"enabled": VOICE_ENABLED}


@router.post("/voice/transcribe")
async def voice_transcribe(request: Request, rid: str = Depends(guest_reservation)):
    """Guest voice message → text. Nothing is stored or sent to the chat: the guest checks the text and sends it."""
    from starlette.concurrency import run_in_threadpool
    from .. import voice
    from ..config import VOICE_ENABLED
    if not VOICE_ENABLED:
        raise HTTPException(503, "Voice is not available right now")
    audio = await request.body()
    if len(audio) > voice.MAX_AUDIO_BYTES:
        raise HTTPException(413, "The voice message is too long. Please keep it under a minute.")
    try:
        out = await run_in_threadpool(voice.transcribe, audio)
    except voice.VoiceError as e:
        raise HTTPException(502, str(e))
    if not out["text"]:
        raise HTTPException(422, "We could not hear any words. Please try again a bit closer to the microphone.")
    return out


@router.get("/voice/speak/{message_id}")
def voice_speak(message_id: int, rid: str = Depends(guest_reservation), s: Session = Depends(get_session)):
    """A reply from Arbio or the team, read aloud (WAV). Only messages in this guest's own conversation."""
    from fastapi.responses import Response
    from .. import voice
    from ..config import VOICE_ENABLED
    if not VOICE_ENABLED:
        raise HTTPException(503, "Voice is not available right now")
    m = s.get(Message, message_id)
    if m is None or m.reservation_id != rid or m.incoming:
        raise HTTPException(404, "Message not found")
    r = s.get(Reservation, rid)
    try:
        audio = voice.synthesize(m.body, r.language if r else None)
    except voice.VoiceError as e:
        raise HTTPException(502, str(e))
    return Response(content=audio, media_type="audio/wav", headers={"Cache-Control": "private, max-age=3600"})
