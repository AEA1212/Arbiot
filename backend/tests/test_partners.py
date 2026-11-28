"""Partner portal: registry, ownership, job lifecycle, task<->job sync, guarded access."""
from datetime import datetime

import pytest
from fastapi import HTTPException
from sqlmodel import select

from app import clock, partners
from app import cases as ce
from app.api import ops, partner
from app.models import Job, PartnerSession, Task


def _session(s, key, member=None):
    ps = PartnerSession(token=f"t-{key}-{member}", partner_key=key, member=member, created_at=clock.now(s))
    s.add(ps)
    s.commit()
    return ps


def test_registry_and_seeded_jobs(s):
    reg = partners.registry(s)
    assert {"cleancrew-berlin", "sauber-co-wien", "haustechnik-kowalczyk", "elektroblitz-berlin",
            "installateur-wagner", "schadlingsfrei-wien"} == set(reg)
    assert reg["cleancrew-berlin"]["members"] == ["Olena Shevchenko", "Ana Popescu"]
    olena_jobs = s.exec(select(Job).where(Job.partner_key == "cleancrew-berlin")).all()
    assert olena_jobs and all(j.department == "housekeeping" for j in olena_jobs)


def test_suggestion_by_city_and_skill(s):
    c = ce.create_case(s, "Boiler F.28", "heating", unit_id="unt-a80ad179fd0b", created_by="test")
    t = ce.add_task(s, c.id, "technician", "Gas boiler shows F.28, no hot water")
    job = s.get(Job, t.job_id)
    assert job.partner_key is None and partners.suggest(s, job) == "haustechnik-kowalczyk"   # PM confirms repairs
    t2 = ce.add_task(s, c.id, "cleaning_partner", "Bring a second heater and clean the bathroom")
    assert s.get(Job, t2.job_id).partner_key == "cleancrew-berlin"                          # routine cleaning: auto


def test_partner_sees_only_own_jobs_and_no_guest_names(s):
    ps = _session(s, "sauber-co-wien")
    jobs = partner.jobs(ps, s)
    assert jobs and all(j["flat"].startswith(("Hofgarten", "Stadtbahn")) for j in jobs)
    other = s.exec(select(Job).where(Job.partner_key == "cleancrew-berlin")).first()
    with pytest.raises(HTTPException):
        partner.job_status(other.id, partner.StatusIn(status="accepted"), ps, s)
    text = str(jobs)
    assert "Hoffmann" not in text and "Berger" not in text and "@" not in text


def test_done_syncs_task_and_staff_tick_syncs_job(s):
    c = ce.create_case(s, "Extra cleaning", "cleanliness", unit_id="unt-01c572fed84c", created_by="test")
    t = ce.add_task(s, c.id, "cleaning_partner", "Make the beds in room 2, bring towels for 5")
    s.commit()
    ps = _session(s, "cleancrew-berlin", "Olena Shevchenko")
    partner.job_status(t.job_id, partner.StatusIn(status="accepted"), ps, s)
    partner.job_status(t.job_id, partner.StatusIn(status="done", note="all done", checklist={i: True for i in partner.CHECKLIST}), ps, s)
    assert s.get(Task, t.id).status == "done" and s.get(Job, t.job_id).status == "finished"
    # staff reopen the task → the job is open again, tick → finished again
    ops.task_status(t.id, ops.StatusIn(status="open", actor="Lena"), s)
    assert s.get(Job, t.job_id).status == "not_started"
    ops.task_status(t.id, ops.StatusIn(status="done", actor="Lena"), s)
    assert s.get(Job, t.job_id).status == "finished"


def test_access_codes_only_for_accepted_job_in_window(s):
    c = ce.create_case(s, "Studio 11 cleaning", "cleanliness", unit_id="unt-04d1cfc2733a", created_by="test")
    t = ce.add_task(s, c.id, "cleaning_partner", "Extra cleaning", due_at=datetime(2026, 11, 28, 14, 0))
    s.commit()
    ps = _session(s, "cleancrew-berlin")
    with pytest.raises(HTTPException):                       # not accepted yet
        partner.job_access(t.job_id, ps, s)
    partner.job_status(t.job_id, partner.StatusIn(status="accepted"), ps, s)
    with pytest.raises(HTTPException):                       # 10:00 is 4 h before the 14:00 job: too early
        partner.job_access(t.job_id, ps, s)
    clock.set_now(s, datetime(2026, 11, 28, 13, 0))
    out = partner.job_access(t.job_id, ps, s)                # within 2 h: codes for this flat's chain
    assert any(c["code"] == "1937" for c in out["codes"])    # Studio 11 key box
    assert all(c["code"] != "833445" for c in out["codes"])  # a guest's personal code is never shared


def test_password_login(s):
    from app.models import PartnerCredential
    ok = partner.login(partner.LoginIn(partner_key="cleancrew-berlin", member="Olena Shevchenko", password="olena-2026"), s)
    assert ok["token"]
    assert partner.login(partner.LoginIn(partner_key="cleancrew-berlin", password="cleancrew-2026"), s)["token"]  # dispatch
    with pytest.raises(HTTPException) as e:
        partner.login(partner.LoginIn(partner_key="cleancrew-berlin", member="Olena Shevchenko", password="ana-2026"), s)
    assert e.value.status_code == 401
    with pytest.raises(HTTPException):     # a Berlin cleaner is not a Vienna account
        partner.login(partner.LoginIn(partner_key="sauber-co-wien", member="Olena Shevchenko", password="olena-2026"), s)
    cred = s.exec(select(PartnerCredential).where(PartnerCredential.member == "Olena Shevchenko")).first()
    assert cred.password_hash != "olena-2026" and len(cred.salt) == 32          # only a salted hash is stored


def test_wrong_passwords_are_slowed_down(s):
    partner._FAILS.clear()
    for _ in range(5):
        with pytest.raises(HTTPException):
            partner.login(partner.LoginIn(partner_key="elektroblitz-berlin", password="guess"), s)
    with pytest.raises(HTTPException) as e:
        partner.login(partner.LoginIn(partner_key="elektroblitz-berlin", password="elektroblitz-2026"), s)
    assert e.value.status_code == 429                                           # even the right one waits a minute
    partner._FAILS.clear()
