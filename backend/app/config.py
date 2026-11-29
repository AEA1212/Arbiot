"""Settings loaded from the repo-level .env (never commit it)."""
import os
from pathlib import Path

from dotenv import load_dotenv

REPO_ROOT = Path(__file__).resolve().parents[2]
DATA_DIR = REPO_ROOT / "data"
load_dotenv(REPO_ROOT / ".env")

GEMINI_API_KEY = os.getenv("GEMINI_API_KEY", "")
GEMINI_MODEL_CHAT = os.getenv("GEMINI_MODEL_CHAT") or "gemini-3.8-flash"
GEMINI_MODEL_EMAIL = os.getenv("GEMINI_MODEL_EMAIL") or "gemini-4-neon"
DB_PATH = Path(os.getenv("ARBIO_DB", str(REPO_ROOT / "backend" / "arbio.db")))
SNAPSHOT_AT = "2026-11-28T10:00:00"  # Europe/Berlin local time, the data snapshot
# LLM can be switched off (tests, offline demo): then agents fall back to a safe handover.
LLM_ENABLED = os.getenv("ARBIO_LLM", "1") == "1" and bool(GEMINI_API_KEY)
CHAT_CONFIDENCE_MIN = 0.6

# Voice chat: Google Cloud Speech-to-Text v2 (chirp_3) and Text-to-Speech (Chirp 3 HD), EU region.
# Credentials come from Application Default Credentials (gcloud auth application-default login or a service account).
GCP_PROJECT = os.getenv("GCP_PROJECT", "")
GCP_SPEECH_LOCATION = os.getenv("GCP_SPEECH_LOCATION", "eu")
VOICE_ENABLED = bool(GCP_PROJECT) and os.getenv("ARBIO_VOICE", "1") == "1"
