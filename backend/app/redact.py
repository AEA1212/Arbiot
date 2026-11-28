"""Redaction: secrets, phones and e-mail addresses never reach an LLM prompt."""
import re

PHONE_RE = re.compile(r"(?<![\w#])\+?\d[\d \-/()]{6,}\d(?![\w#])")
EMAIL_RE = re.compile(r"[\w.+-]+@[\w-]+(?:\.[\w-]+)+")
# "code 1937", "Code November 2026: 4471#", "PIN: 1234", "Code: 8124#"
CODE_RE = re.compile(
    r"(?i)\b(code|pin|türcode|tuercode|zugangscode)\b([^\n\d]{0,25}?)(?:\b20\d\d\b[^\n\d]{0,5})?(\d{3,8}#?)"
)
STANDALONE_HASH_CODE_RE = re.compile(r"\b\d{3,8}#")


def find_codes(text: str) -> list[str]:
    found = [m.group(3) for m in CODE_RE.finditer(text or "")]
    found += STANDALONE_HASH_CODE_RE.findall(text or "")
    return list(dict.fromkeys(found))


def redact_codes(text: str, placeholder: str = "[code stored securely]") -> str:
    if not text:
        return text
    text = CODE_RE.sub(lambda m: f"{m.group(1)}{m.group(2)}{placeholder}", text)
    return STANDALONE_HASH_CODE_RE.sub(placeholder, text)


def redact_contacts(text: str) -> str:
    if not text:
        return text
    text = EMAIL_RE.sub("[email on file]", text)
    return PHONE_RE.sub(lambda m: m.group(0) if _looks_like_date(m.group(0)) else "[phone on file]", text)


def _looks_like_date(s: str) -> bool:
    return bool(re.fullmatch(r"\s*\d{1,4}[-/.]\d{1,2}[-/.]\d{1,4}\s*", s)) or bool(re.fullmatch(r"\d{4}\s*-\s*\d{4}", s.strip()))


def redact_all(text: str) -> str:
    return redact_contacts(redact_codes(text))


def tokenize_secrets(text: str) -> tuple[str, dict[str, str]]:
    """Replace codes with [SECRET_n] tokens; return redacted text and token->value map (server side only)."""
    mapping: dict[str, str] = {}

    def _token(value: str) -> str:
        for k, v in mapping.items():
            if v == value:
                return k
        key = f"[SECRET_{len(mapping) + 1}]"
        mapping[key] = value
        return key

    out = CODE_RE.sub(lambda m: f"{m.group(1)}{m.group(2)}{_token(m.group(3))}", text or "")
    out = STANDALONE_HASH_CODE_RE.sub(lambda m: _token(m.group(0)), out)
    return redact_contacts(out), mapping


def scrub_doc(obj, drop_keys=("pointOfContacts", "defaultCode", "contacts", "phone", "email")):
    """Deep copy of a JSON doc with contact/secret keys removed and strings redacted."""
    if isinstance(obj, dict):
        return {k: scrub_doc(v, drop_keys) for k, v in obj.items() if k not in drop_keys}
    if isinstance(obj, list):
        return [scrub_doc(v, drop_keys) for v in obj]
    if isinstance(obj, str):
        return redact_all(obj)
    return obj
