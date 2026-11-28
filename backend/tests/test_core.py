import json
from datetime import datetime

import pytest
from sqlmodel import select

from app import cases as ce
from app import clock, routing
from app.events import advance_to, tick
from app.llm.guardrails import filter_secrets, precheck
from app.models import AccessCode, Case, Knowledge, LockDevice, Message, Secret, Task
from app.rules import engine as rules
from app.safe_view import guest_context
from app.services import guest as g

DANIEL = "rsv-198d6c3f0eda"   # S02, Studio 11, arrives tonight
CARLOS = "rsv-7d4f21c4d58c"   # S05, Kanalblick Loft
ANNA = "rsv-3eeb36b503f1"     # S01, Loft 31, toddler


def dump(x) -> str:
    return json.dumps(x, ensure_ascii=False, default=str)


# ------------------------------------------------------------------ safe view
@pytest.mark.parametrize("rid", [DANIEL, CARLOS, ANNA])
def test_guest_context_contains_no_secrets_or_contacts(s, rid):
    text = dump(guest_context(s, rid))
    for sec in s.exec(select(Secret)).all():
        assert sec.value not in text
    for code in s.exec(select(AccessCode)).all():
        assert code.code not in text
    assert "@" not in text                        # no e-mail addresses (guest relay or staff)
    assert "+234" not in text and "030 23125" not in text  # no phone numbers


def test_guest_context_only_this_guest(s):
    text = dump(guest_context(s, DANIEL))
    for other in ("Anna", "Carlos", "Henrik", "Rhys", "Sarah"):
        assert other not in text


def test_knowledge_expiry_excludes_old_wifi_entry(s):
    titles = [k["title"] for k in guest_context(s, "rsv-c3c3c18f9dec")["knowledge"]]  # Henrik, Kanalblick 1.2
    assert "Kanalblick 1.2 internet" not in titles   # 2025 entry, expired after 12 months
    k = s.get(Knowledge, s.exec(select(Knowledge).where(Knowledge.title == "Kanalblick 1.2 internet")).first().resource_id)
    assert k.state == "expired"


# ------------------------------------------------------------------ tools are scoped server side
def test_tools_cannot_reach_other_reservations(s):
    ctx = g.GuestCtx(s=s, reservation_id=DANIEL)
    r = g.get_my_reservation(ctx)
    assert r["guest_first_name"] == "Daniel"
    # a case id from another guest is ignored: the note lands on Daniel's own case, never on someone else's
    other = ce.create_case(s, "Anna case", "heating", reservation_id=ANNA, created_by="test")
    own = g.create_case(ctx, "Daniel question", "info", "low", "test")
    g.add_case_note(ctx, "hello", case_id=other.id)
    s.commit()
    from app.models import CaseLog
    assert not any("hello" in l.text for l in s.exec(select(CaseLog).where(CaseLog.case_id == other.id)).all())
    assert any("hello" in l.text for l in s.exec(select(CaseLog).where(CaseLog.case_id == own["case_id"])).all())


def test_access_codes_only_in_stay_window(s):
    ctx = g.GuestCtx(s=s, reservation_id="rsv-972e641d2606")  # Julia arrives 3 Dec → too early on 28 Nov
    assert g.get_my_access_codes(ctx)["available"] is False
    ctx2 = g.GuestCtx(s=s, reservation_id=DANIEL)            # arrives today → within 2 days
    out = g.get_my_access_codes(ctx2)
    assert out["available"] and any(c["code"] == "833445" for c in out["codes"])


def test_backup_key_needs_evidence_and_time_window(s):
    ctx = g.GuestCtx(s=s, reservation_id=DANIEL)
    # 10:00 is before check-in (15:00): no automatic release, a human must approve
    out = g.request_backup_access(ctx, "keypad red")
    assert out["released"] is False
    clock.set_now(s, datetime(2026, 11, 28, 23, 47))
    lock = s.get(LockDevice, "sml-a8eb8ee4c426")
    lock.status = "offline"
    s.add(lock)
    s.commit()
    ctx = g.GuestCtx(s=s, reservation_id=DANIEL)
    out = g.request_backup_access(ctx, "keypad red, lock not reachable")
    assert out["released"] is True and out["key_box_code"] == "1937"
    assert "1937" in ctx.released
    tasks = [t.description for t in s.exec(select(Task)).all()]
    assert any("key box" in t.lower() for t in tasks)


def test_output_filter_removes_unreleased_codes(s):
    text, removed = filter_secrets(s, "Try the key box code 1937 or 833445.", released={"833445"})
    assert "1937" not in text and "833445" in text and removed


# ------------------------------------------------------------------ rules
def test_double_booking_found_for_s08(s):
    rules.run_all(s)
    c = s.exec(select(Case).where(Case.category == "double_booking")).all()
    assert len(c) == 1 and c[0].assigned_team == "central_ops" and "Kanalblick Work and Stay" in c[0].title
    rules.run_all(s)  # idempotent
    assert len(s.exec(select(Case).where(Case.category == "double_booking")).all()) == 1


def test_battery_rule_for_s02_goes_to_oncall(s):
    rules.run_all(s)
    c = [x for x in s.exec(select(Case)).all() if "battery" in x.title.lower()]
    assert c and c[0].priority == "urgent" and c[0].assigned_team == "property_management_de"
    assert c[0].assignee == "Sophie Wendt"   # Saturday: PM Berlin closed, on-call person


def test_amenity_rule_washing_machine(s):
    rules.run_all(s)
    assert any("Washing machine" in c.title for c in s.exec(select(Case)).all())


# ------------------------------------------------------------------ routing & case rules
def test_routing_saturday_night():
    night = datetime(2026, 11, 28, 23, 50)
    assert routing.responder("guest_comm_de_at", "urgent", night) == ("Marek Nowak", "phone")
    assert routing.responder("guest_experience", "urgent", night) == ("Marek Nowak", "phone")
    assert routing.due_at("finops", "medium", night) > datetime(2026, 11, 30, 9, 0)
    assert routing.team_for("heating", "Wien") == "property_management_at"


def test_close_rule(s):
    c = ce.create_case(s, "t", "repair", unit_id="unt-a80ad179fd0b", created_by="test")
    with pytest.raises(ce.CaseRuleError):
        ce.set_status(s, c, "closed", "test")
    c.fix_confirmed = True
    with pytest.raises(ce.CaseRuleError):
        ce.set_status(s, c, "closed", "test")
    c.guest_informed = True
    ce.set_status(s, c, "closed", "test")
    assert c.status == "closed"


def test_guardrail_flags():
    assert precheck("Our son has a runny nose now").vulnerable
    assert precheck("There is water coming from the ceiling").emergency
    assert precheck("Can you book us a hotel?").money
    assert precheck("The keypad blinks red").lockout
    assert not precheck("Where is the hair dryer?").needs_human


# ------------------------------------------------------------------ replay without LLM: safe fallbacks
def test_replay_without_llm_falls_back_to_humans(s):
    tick(s)  # 10:00 backlog: emails + Anna's open chat
    anna_cases = s.exec(select(Case).where(Case.reservation_id == ANNA)).all()
    assert anna_cases and anna_cases[0].priority == "urgent"       # toddler + cold → urgent even without LLM
    last = s.exec(select(Message).where(Message.reservation_id == ANNA).order_by(Message.id.desc())).first()
    assert not last.incoming and "passed this on" in last.body      # guest never left without an answer
    advance_to(s, datetime(2026, 11, 28, 11, 0))
    assert clock.now(s) == datetime(2026, 11, 28, 11, 0)
