"""Voice for the guest chat: Google Cloud Speech-to-Text v2 (chirp_3) and Text-to-Speech (Chirp 3 HD voices), EU region.

Privacy: audio is sent to Google's EU endpoints only, never stored, never logged. The transcript goes back to the
guest to check; only what the guest then sends becomes a chat message (and passes every guardrail as usual).
"""
import base64
import re
import threading
import time
from collections import OrderedDict

import requests

from .config import GCP_PROJECT, GCP_SPEECH_LOCATION

MAX_AUDIO_BYTES = 8 * 1024 * 1024  # synchronous recognition: short voice messages (about a minute)
MAX_TTS_CHARS = 2500
VOICE_NAME = "Kore"  # one calm Chirp 3 HD voice, available in every language below
LANG_CODES = {"de": "de-DE", "en": "en-GB", "it": "it-IT", "fr": "fr-FR", "es": "es-ES", "pl": "pl-PL", "pt": "pt-PT",
              "nl": "nl-NL", "tr": "tr-TR"}


class VoiceError(RuntimeError):
    pass


_lock = threading.Lock()
_creds = None


def _headers() -> dict:
    """Bearer token from Application Default Credentials, refreshed when it is about to expire."""
    global _creds
    import google.auth
    import google.auth.transport.requests
    with _lock:
        if _creds is None:
            _creds, _ = google.auth.default(scopes=["https://www.googleapis.com/auth/cloud-platform"])
        if not _creds.valid or (_creds.expiry and (_creds.expiry.timestamp() - time.time()) < 120):
            _creds.refresh(google.auth.transport.requests.Request())
        return {"Authorization": f"Bearer {_creds.token}", "x-goog-user-project": GCP_PROJECT,
                "Content-Type": "application/json"}


def _host(service: str) -> str:
    return f"https://{GCP_SPEECH_LOCATION}-{service}.googleapis.com" if GCP_SPEECH_LOCATION != "global" \
        else f"https://{service}.googleapis.com"


def transcribe(audio: bytes) -> dict:
    """Voice message (webm/opus, mp4/aac, wav, ogg, mp3) → {"text", "language"}. Language is detected automatically."""
    if not GCP_PROJECT:
        raise VoiceError("Voice is not configured (GCP_PROJECT missing)")
    if not audio:
        raise VoiceError("No audio received")
    if len(audio) > MAX_AUDIO_BYTES:
        raise VoiceError("The voice message is too long. Please keep it under a minute.")
    body = {"config": {"autoDecodingConfig": {}, "model": "chirp_3", "languageCodes": ["auto"],
                       "features": {"enableAutomaticPunctuation": True}},
            "content": base64.b64encode(audio).decode()}
    url = f"{_host('speech')}/v2/projects/{GCP_PROJECT}/locations/{GCP_SPEECH_LOCATION}/recognizers/_:recognize"
    r = requests.post(url, headers=_headers(), json=body, timeout=60)
    if not r.ok:
        msg = (r.json().get("error") or {}).get("message", "") if r.headers.get("content-type", "").startswith("application/json") else r.text
        raise VoiceError(f"Speech-to-Text failed ({r.status_code}): {msg[:200]}")
    results = r.json().get("results") or []
    text = " ".join(((res.get("alternatives") or [{}])[0].get("transcript") or "").strip() for res in results).strip()
    lang = next((res.get("languageCode") for res in results if res.get("languageCode")), None)
    return {"text": text, "language": (lang or "")[:2] or None}


# ------------------------------------------------------------------ text to speech
_STOPWORDS = {
    "de": r"\b(und|der|die|das|ich|ist|nicht|wir|sie|ihnen|bitte|danke|heute|wohnung)\b",
    "en": r"\b(the|and|you|your|we|is|are|please|thank|today|apartment)\b",
    "it": r"\b(il|la|che|non|per|grazie|siamo|vostro|buongiorno|appartamento)\b",
    "fr": r"\b(le|la|les|et|vous|nous|est|pas|merci|bonjour|appartement)\b",
    "es": r"\b(el|la|los|las|y|usted|nosotros|está|gracias|hola|apartamento)\b",
    "pl": r"\b(i|nie|jest|dziękuję|proszę|mieszkanie|się)\b",
}


def detect_language(text: str, fallback: str | None = None) -> str:
    """Cheap language guess for choosing the voice (replies are written in the guest's language)."""
    t = text.lower()
    scores = {k: len(re.findall(p, t)) for k, p in _STOPWORDS.items()}
    best = max(scores, key=scores.get)
    return best if scores[best] >= 2 else ((fallback or "en")[:2] if (fallback or "en")[:2] in LANG_CODES else "en")


def _speakable(text: str) -> str:
    t = re.sub(r"https?://\S+", "the link in the chat", text)
    t = re.sub(r"[*_#`>]+", "", t)                 # markdown marks
    t = re.sub(r"\n{2,}", ". ", t).replace("\n", " ")
    return t[:MAX_TTS_CHARS]


_cache: "OrderedDict[tuple, bytes]" = OrderedDict()


def synthesize(text: str, language: str | None = None) -> bytes:
    """Reply text → WAV bytes (24 kHz, 16-bit) in a Chirp 3 HD voice matching the text's language. Small in-memory cache."""
    if not GCP_PROJECT:
        raise VoiceError("Voice is not configured (GCP_PROJECT missing)")
    lang = detect_language(text, language)
    code = LANG_CODES.get(lang, "en-GB")
    key = (code, text)
    with _lock:
        if key in _cache:
            _cache.move_to_end(key)
            return _cache[key]
    body = {"input": {"text": _speakable(text)}, "voice": {"languageCode": code, "name": f"{code}-Chirp3-HD-{VOICE_NAME}"},
            # uncompressed 24 kHz (the voice's native rate): clearer than MP3, no compression artefacts
            "audioConfig": {"audioEncoding": "LINEAR16", "sampleRateHertz": 24000}}
    r = requests.post(f"{_host('texttospeech')}/v1/text:synthesize", headers=_headers(), json=body, timeout=60)
    if not r.ok:
        raise VoiceError(f"Text-to-Speech failed ({r.status_code}): {r.text[:200]}")
    audio = base64.b64decode(r.json()["audioContent"])
    with _lock:
        _cache[key] = audio
        while len(_cache) > 200:
            _cache.popitem(last=False)
    return audio
