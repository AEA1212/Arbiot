"""Voice endpoints, offline: Google is mocked. Checks scoping, privacy and the language choice for the voice."""
from fastapi.testclient import TestClient
from sqlmodel import select

from app import clock, voice
from app.main import app
from app.models import GuestSession, Message

DANIEL, ANNA = "rsv-198d6c3f0eda", "rsv-3eeb36b503f1"


def _client(s, rid, monkeypatch):
    monkeypatch.setattr("app.config.VOICE_ENABLED", True)
    s.add(GuestSession(token=f"tok-{rid}", reservation_id=rid, created_at=clock.now(s)))
    s.commit()
    return TestClient(app), {"authorization": f"Bearer tok-{rid}"}


def test_transcribe_returns_text_and_stores_nothing(s, monkeypatch):
    c, h = _client(s, DANIEL, monkeypatch)
    monkeypatch.setattr(voice, "transcribe", lambda audio: {"text": "The door does not open.", "language": "en"})
    before = len(s.exec(select(Message)).all())
    r = c.post("/api/guest/voice/transcribe", content=b"fake-webm", headers={**h, "content-type": "audio/webm"})
    assert r.status_code == 200 and r.json() == {"text": "The door does not open.", "language": "en"}
    assert len(s.exec(select(Message)).all()) == before          # the guest still has to send it


def test_transcribe_needs_login_and_limits_size(s, monkeypatch):
    c, h = _client(s, DANIEL, monkeypatch)
    assert c.post("/api/guest/voice/transcribe", content=b"x").status_code == 401
    big = b"0" * (voice.MAX_AUDIO_BYTES + 1)
    assert c.post("/api/guest/voice/transcribe", content=big, headers=h).status_code == 413


def test_speak_only_own_outgoing_messages(s, monkeypatch):
    c, h = _client(s, DANIEL, monkeypatch)
    monkeypatch.setattr(voice, "synthesize", lambda text, lang=None: b"RIFFfake-wav")
    own_reply = s.exec(select(Message).where(Message.reservation_id == DANIEL, Message.incoming == False)).first()  # noqa: E712
    anna_reply = s.exec(select(Message).where(Message.reservation_id == ANNA, Message.incoming == False)).first()   # noqa: E712
    r = c.get(f"/api/guest/voice/speak/{own_reply.id}", headers=h)
    assert r.status_code == 200 and r.headers["content-type"] == "audio/wav"
    assert c.get(f"/api/guest/voice/speak/{anna_reply.id}", headers=h).status_code == 404   # another guest's message


def test_voice_language_follows_the_text():
    assert voice.detect_language("Hallo Anna, der Techniker kommt heute und bringt Ihnen eine Heizung.") == "de"
    assert voice.detect_language("Buongiorno, grazie per il messaggio, il vostro appartamento è pronto.") == "it"
    assert voice.detect_language("Hi Carlos, the remote is in the kitchen drawer and you can park.") == "en"
    assert voice.detect_language("OK", "es") == "es"                                        # too short: booking language


def test_speakable_strips_links_and_markdown():
    assert voice._speakable("**Pay** here: https://pay.example/x") == "Pay here: the link in the chat"




def test_chat_message_is_stored_before_the_ai_runs(s, monkeypatch):
    """The guest's words are saved before the engine lock is taken, so they appear even while the AI is busy."""
    c, h = _client(s, DANIEL, monkeypatch)
    seen = {}
    def fake_ingest(sess, kind, text, refs, source=""):
        seen["stored"] = any(m.body == text and m.incoming for m in sess.exec(select(Message)).all())
        seen["flag"] = refs.get("already_stored")
        class E: id = 1
        return E()
    monkeypatch.setattr("app.api.guest.ingest", fake_ingest)
    assert c.post("/api/guest/chat", json={"text": "Where is the hair dryer?"}, headers=h).status_code == 200
    assert seen == {"stored": True, "flag": True}
