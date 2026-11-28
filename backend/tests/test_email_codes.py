"""Door code from an email: token → Secret → rule drafts notices → human approval fills the code in on send."""
from sqlmodel import select

from app.llm.email_agent import EmailCtx, t_store_fact
from app.models import Approval, Email, Message, Secret
from app.rules import engine as rules
from app.safe_view import email_context
from app.services.approvals import display_text, execute

CARLOS = "rsv-7d4f21c4d58c"


def test_door_code_email_flow(s):
    email = s.exec(select(Email).where(Email.subject.contains("Türcode"))).first()
    ctx_json, secrets = email_context(s, email)
    assert "8124" not in str(ctx_json)                     # the LLM never sees the code
    token = next(k for k, v in secrets.items() if v == "8124#")
    c = EmailCtx(s=s, email=email, secrets=secrets)
    out = t_store_fact(c, "bld-51c890fc63a9", "Building door code", f"New code {token} from 1 Dec",
                       valid_from="2026-12-01T00:00", secret_token=token)
    assert out["secret_stored"]
    s.commit()
    old = s.exec(select(Secret).where(Secret.value == "4471")).first()
    assert old.valid_until is not None and old.valid_until.isoformat().startswith("2026-12-01")
    rules.run_all(s)
    drafts = [a for a in s.exec(select(Approval)).all() if a.params.get("reservation_id") == CARLOS]
    assert drafts, "Carlos stays over 01.12. and must get a drafted notice"
    a = drafts[0]
    assert "8124" not in a.params["text"] and "8124" not in display_text(a.params["text"])
    execute(s, a, "Lena Hartmann")
    s.commit()
    sent = s.exec(select(Message).where(Message.reservation_id == CARLOS).order_by(Message.id.desc())).first()
    assert "8124#" in sent.body                             # code inserted only at send time, after approval
