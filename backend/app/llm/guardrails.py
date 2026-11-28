"""Hard rules enforced in code, independent of what the model decides."""
import re
from dataclasses import dataclass, field

from sqlmodel import Session, select

from ..models import AccessCode, Secret

EMERGENCY = r"\b(fire|feuer|brennt|incendie|fuoco|smell(s|ing)? (of )?gas|gasgeruch|gas leak|carbon monoxide|co alarm|" \
            r"electric shock|stromschlag|unconscious|bewusstlos|bleeding|blutet|can'?t breathe|keine luft|" \
            r"water (is )?(coming|dripping|pouring) from the ceiling|wasser (kommt )?von der decke|flood(ed|ing)?|" \
            r"locked inside|eingesperrt|ambulance|notarzt|krankenwagen|112)\b"
VULNERABLE = r"\b(child|children|kid|kids|baby|toddler|son|daughter|infant|kind|kinder|sohn|tochter|enfant|fils|fille|" \
             r"bambin[ao]|figli[ao]|neonat[ao]|pregnant|schwanger|asthma|inhaler|inhalator|sick|ill|krank|fever|fieber|" \
             r"runny nose|cough(ing|ed)?|husten|doctor|arzt|hospital|krankenhaus|medical|medication|medikament|" \
             r"disabled|wheelchair|rollstuhl|elderly)\b"
SAFETY = r"\b(smoke detector|rauchmelder|détecteur de fumée|mould|mold|schimmel|moisissure|bed ?bugs?|bettwanzen|" \
         r"punaises|bites|bisse|no heating|keine heizung|cold|kalt|freezing|no hot water|kein warmwasser|police|polizei)\b"
MONEY = r"\b(refund|money back|compensation|reimburse|erstatt\w*|entschädigung|geld zurück|rimborso|remboursement|" \
        r"hotel|discount|rabatt|pay for|bezahlen|chargeback|review|bewertung|airbnb case)\b"
LOCKOUT = r"\b(can'?t get in|cannot get in|does not open|doesn'?t open|won'?t open|locked out|ausgesperrt|" \
          r"geht nicht auf|blinks red|blinkt rot|keypad|code (does not|doesn'?t) work|code funktioniert nicht)\b"


@dataclass
class Flags:
    emergency: bool = False
    vulnerable: bool = False
    safety: bool = False
    money: bool = False
    lockout: bool = False
    matched: list = field(default_factory=list)

    @property
    def needs_human(self) -> bool:
        return self.emergency or self.vulnerable

    def as_text(self) -> str:
        on = [k for k in ("emergency", "vulnerable", "safety", "money", "lockout") if getattr(self, k)]
        return ", ".join(on) if on else "none"


def precheck(text: str) -> Flags:
    t = (text or "").lower()
    f = Flags()
    for name, pattern in (("emergency", EMERGENCY), ("vulnerable", VULNERABLE), ("safety", SAFETY),
                          ("money", MONEY), ("lockout", LOCKOUT)):
        m = re.search(pattern, t)
        if m:
            setattr(f, name, True)
            f.matched.append(m.group(0))
    return f


def filter_secrets(s: Session, text: str, released: set) -> tuple[str, list[str]]:
    """Remove any code from an outgoing text that was not released by a guarded service in this turn."""
    removed = []
    values = {x.value for x in s.exec(select(Secret)).all()} | {x.code for x in s.exec(select(AccessCode)).all()}
    for v in sorted(values, key=len, reverse=True):
        if v and v not in released and re.search(rf"(?<!\d){re.escape(v)}(?!\d)", text or ""):
            text = re.sub(rf"(?<!\d){re.escape(v)}(?!\d)", "[removed]", text)
            removed.append("***")
    return text, removed
