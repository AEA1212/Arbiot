"""Layer 2: help the human who took over — summary, next steps, and a draft reply (never auto-sent)."""
import json

from google.genai import types
from sqlmodel import Session

from ..cases import case_brief
from ..config import GEMINI_MODEL_CHAT, LLM_ENABLED
from ..models import Case
from ..safe_view import guest_context
from .gemini import client

ASSIST_SYSTEM = """You help an Arbio colleague who has taken over a guest case. Using only CONTEXT (one guest, one case),
return JSON with keys: "summary" (2-3 sentences, what is going on and what was already done), "next_steps" (list of short
imperative steps for the colleague, following Arbio rules: fix first, never promise unconfirmed times/money, owners only
via Property Management, close only when the fix is confirmed and the guest told), and "draft_reply" (a reply to the
guest in the guest's language; honest, concrete, says until when they hear back; no amounts unless approved in the log)."""


def suggest_reply(s: Session, c: Case) -> dict:
    if not LLM_ENABLED:
        return {"summary": c.summary, "next_steps": [], "draft_reply": ""}
    ctx = {"guest": guest_context(s, c.reservation_id), "case": case_brief(s, c, 20)}
    resp = client().models.generate_content(
        model=GEMINI_MODEL_CHAT,
        contents="CONTEXT:\n" + json.dumps(ctx, ensure_ascii=False, default=str),
        config=types.GenerateContentConfig(system_instruction=ASSIST_SYSTEM, temperature=0.3,
                                           response_mime_type="application/json"),
    )
    try:
        out = json.loads(resp.text)
    except (TypeError, ValueError):
        out = {"summary": "", "next_steps": [], "draft_reply": resp.text or ""}
    return {"summary": out.get("summary", ""), "next_steps": out.get("next_steps", []),
            "draft_reply": out.get("draft_reply", "")}
