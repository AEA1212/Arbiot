"""Thin Gemini wrapper: a manual function-calling loop that must end with a `finish` tool call."""
import json
import logging
import time
from dataclasses import dataclass, field
from typing import Any, Callable

from google import genai
from google.genai import types

from ..config import GEMINI_API_KEY, LLM_ENABLED

log = logging.getLogger("arbio.llm")
_client = None


def client() -> genai.Client:
    global _client
    if _client is None:
        _client = genai.Client(api_key=GEMINI_API_KEY)
    return _client


@dataclass
class Tool:
    name: str
    description: str
    params: dict  # JSON schema "properties"
    fn: Callable[..., Any] | None
    required: list = field(default_factory=list)

    def declaration(self) -> types.FunctionDeclaration:
        return types.FunctionDeclaration(
            name=self.name, description=self.description,
            parameters_json_schema={"type": "object", "properties": self.params, "required": self.required},
        )


@dataclass
class RunResult:
    finish: dict | None
    trace: list = field(default_factory=list)
    error: str | None = None


class LLMUnavailable(RuntimeError):
    pass


def run_agent(model: str, system: str, user: str, tools: list[Tool], *, thinking: str | None = None,
              max_steps: int = 12, finish_name: str = "finish") -> RunResult:
    if not LLM_ENABLED:
        raise LLMUnavailable("LLM disabled")
    by_name = {t.name: t for t in tools}
    cfg = dict(
        system_instruction=system,
        tools=[types.Tool(function_declarations=[t.declaration() for t in tools])],
        tool_config=types.ToolConfig(function_calling_config=types.FunctionCallingConfig(mode="ANY")),
        automatic_function_calling=types.AutomaticFunctionCallingConfig(disable=True),
        temperature=0.2,
    )
    if thinking:
        cfg["thinking_config"] = types.ThinkingConfig(thinking_level=thinking)
    config = types.GenerateContentConfig(**cfg)
    contents: list = [types.Content(role="user", parts=[types.Part(text=user)])]
    result = RunResult(finish=None)
    for _step in range(max_steps):
        if _step == max_steps - 1:  # last round: the model must wrap up with `finish`
            config = config.model_copy(update={"tool_config": types.ToolConfig(function_calling_config=types.FunctionCallingConfig(
                mode="ANY", allowed_function_names=[finish_name]))})
        resp = _generate(model, contents, config)
        cand = resp.candidates[0] if resp.candidates else None
        if cand is None or cand.content is None:
            result.error = "empty response"
            break
        contents.append(cand.content)
        calls = resp.function_calls or []
        if not calls:
            text = (resp.text or "").strip()
            result.finish = {"reply": text, "outcome": "handover", "confidence": 0.3, "_no_finish": True}
            break
        parts = []
        for call in calls:
            args = dict(call.args or {})
            if call.name == finish_name:
                result.finish = args
                result.trace.append({"tool": finish_name, "args": args})
                continue
            tool = by_name.get(call.name)
            try:
                out = tool.fn(**args) if tool and tool.fn else {"error": f"unknown tool {call.name}"}
            except TypeError as e:
                out = {"error": f"bad arguments: {e}"}
            except Exception as e:  # tools must never crash the agent
                log.exception("tool %s failed", call.name)
                out = {"error": f"{type(e).__name__}: {e}"}
            result.trace.append({"tool": call.name, "args": args, "result": _short(out)})
            parts.append(types.Part.from_function_response(name=call.name, response={"result": out}))
        if result.finish is not None:
            break
        contents.append(types.Content(role="user", parts=parts))
    else:
        result.error = "max steps reached"
    return result


def _generate(model, contents, config, retries: int = 2):
    last = None
    for attempt in range(retries + 1):
        try:
            return client().models.generate_content(model=model, contents=contents, config=config)
        except Exception as e:  # rate limit / transient errors
            last = e
            msg = str(e)
            if "thinking" in msg.lower() and getattr(config, "thinking_config", None) is not None:
                config.thinking_config = None
                continue
            time.sleep(1.5 * (attempt + 1))
    raise LLMUnavailable(f"Gemini call failed: {last}")


def _short(obj, limit: int = 600) -> str:
    try:
        t = json.dumps(obj, ensure_ascii=False, default=str)
    except Exception:
        t = str(obj)
    return t if len(t) <= limit else t[:limit] + "…"
