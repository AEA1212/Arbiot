"""Partner portal for cleaning companies and technicians: password login, their jobs only, status, problems, access.

Privacy: partners see the flat, the time window and the job, never guest names, phones or e-mails.
Codes are released only for an accepted job, around its planned time, and every release is logged.
"""
import secrets as pysecrets
from datetime import timedelta

from fastapi import APIRouter, Depends, Header, HTTPException
from pydantic import BaseModel
from sqlmodel import Session, select

from .. import cases as ce
from .. import clock, partners, routing
from ..db import get_session
from ..events import ENGINE_LOCK, ingest
from ..inheritance import chain, chain_ids
from ..models import Job, Node, PartnerCredential, PartnerSession, Reservation, Secret
from ..redact import redact_all
from ..timeutil import human

router = APIRouter(prefix="/api/partner", tags=["partner"])
CHECKLIST = ["Beds made for all guests", "Fresh towels for all guests", "Kitchen and dishes clean", "Bathroom clean",
             "Trash taken out", "Floors done", "Consumables refilled", "Damage or missing items reported"]


class LoginIn(BaseModel):
    partner_key: str
    member: str | None = None
    password: str


class StatusIn(BaseModel):
    status: str  # accepted | on_the_way | done
    note: str = ""
    checklist: dict | None = None


class ProblemIn(BaseModel):
    text: str


class RequestIn(BaseModel):
    kind: str  # more_time | extra_cost
    text: str
    amount_eur: float | None = None
    new_time: str | None = None


# simple brute-force brake: 5 wrong passwords per account → 60 s pause (in memory; enough for the prototype)
_FAILS: dict[str, list[float]] = {}


@router.get("/directory")
def directory(s: Session = Depends(get_session)):
    """Public list for the login screen: company names and cleaners' names only."""
    return [{"key": p["key"], "name": p["name"], "kind": p["kind"], "city": p["city"], "members": p["members"]}
            for p in partners.registry(s).values()]


@router.get("/prototype-passwords/{partner_key}")
def prototype_passwords(partner_key: str, s: Session = Depends(get_session)):
    """PROTOTYPE ONLY: the demo passwords for one partner's accounts, so the demo can log in. Remove for production."""
    rows = s.exec(select(PartnerCredential).where(PartnerCredential.partner_key == partner_key)).all()
    return [{"member": r.member, "password": r.demo_password} for r in rows if r.demo_password]


@router.post("/login")
def login(body: LoginIn, s: Session = Depends(get_session)):
    import time
    account = f"{body.partner_key}:{body.member or ''}"
    recent = [x for x in _FAILS.get(account, []) if time.monotonic() - x < 60]
    if len(recent) >= 5:
        raise HTTPException(429, "Too many wrong passwords. Wait a minute and try again.")
    if not partners.check_password(s, body.partner_key, body.member or None, body.password):
        _FAILS[account] = recent + [time.monotonic()]
        raise HTTPException(401, "Wrong company, name or password")
    _FAILS.pop(account, None)
    token = pysecrets.token_urlsafe(24)
    s.add(PartnerSession(token=token, partner_key=body.partner_key, member=body.member or None, created_at=clock.now(s)))
    s.commit()
    return {"token": token}


def partner_session(authorization: str = Header(default=""), s: Session = Depends(get_session)) -> PartnerSession:
    token = authorization.removeprefix("Bearer ").strip()
    ps = s.get(PartnerSession, token) if token else None
    if ps is None:
        raise HTTPException(401, "Please log in")
    return ps


def _own_job(s: Session, ps: PartnerSession, job_id: int) -> Job:
    job = s.get(Job, job_id)
    if job is None or job.partner_key != ps.partner_key:
        raise HTTPException(404, "Not your job")
    if ps.member and job.assignees and ps.member not in job.assignees and partners.registry(s)[ps.partner_key]["name"] not in job.assignees:
        raise HTTPException(404, "Not your job")
    return job


def _who(s: Session, ps: PartnerSession) -> str:
    return ps.member or partners.registry(s)[ps.partner_key]["name"]


def _job_view(s: Session, job: Job, now) -> dict:
    unit = s.get(Node, job.unit_id)
    prop = next((n for n in chain(s, job.unit_id) if n.layer == "property"), None)
    addr = ((prop.doc.get("profile") or {}).get("address") or {}).get("fullAddress") if prop else None
    res = [r for r in s.exec(select(Reservation).where(Reservation.unit_id == job.unit_id)).all()
           if r.state not in ("cancelled", "expired", "no_show")]
    at = job.scheduled_at or now
    inside = next((r for r in res if r.arrival <= at < r.departure), None)
    nxt = min((r for r in res if r.arrival > at), key=lambda r: r.arrival, default=None)
    guard = None
    if inside:
        guard = f"Guests are in the flat until {human(inside.departure)}. Ring first; do not enter without their OK."
    return {
        "id": job.id, "name": redact_all(job.name), "department": job.department,
        "kind": "Cleaning" if job.department == "housekeeping" else "Repair",
        "flat": unit.name if unit else job.unit_id, "address": addr,
        "where": ((unit.doc.get("profile") or {}).get("locationInBuilding") if unit else None),
        "planned": human(job.scheduled_at), "planned_iso": job.scheduled_at.strftime("%Y-%m-%dT%H:%M") if job.scheduled_at else None,
        "status": job.partner_status, "finished": job.status == "finished", "done_note": job.done_note, "done_by": job.done_by,
        "notes": redact_all(job.notes or ""), "assignees": job.assignees,
        "late": bool(job.scheduled_at and job.scheduled_at < now and job.status != "finished"),
        "guard": guard,
        "next_arrival": (f"Next guests arrive {human(nxt.arrival)}"
                         + (f" ({(nxt.doc.get('guest') or {}).get('composition', {}).get('numberOfGuests')} guests)" if nxt else ""))
        if nxt and job.department == "housekeeping" else None,
        "checklist": job.checklist or {}, "checklist_items": CHECKLIST if job.department == "housekeeping" else [],
        "access_open": partners.access_window(job, now) and job.partner_status in ("accepted", "on_the_way"),
    }


@router.get("/me")
def me(ps: PartnerSession = Depends(partner_session), s: Session = Depends(get_session)):
    p = partners.registry(s)[ps.partner_key]
    return {"key": p["key"], "name": p["name"], "kind": p["kind"], "city": p["city"], "member": ps.member,
            "availability": p["availability"], "description": p["description"], "now": human(clock.now(s))}


@router.get("/jobs")
def jobs(ps: PartnerSession = Depends(partner_session), s: Session = Depends(get_session)):
    now = clock.now(s)
    company = partners.registry(s)[ps.partner_key]["name"]
    out = []
    for j in s.exec(select(Job).where(Job.partner_key == ps.partner_key).order_by(Job.scheduled_at)).all():
        if ps.member and j.assignees and ps.member not in j.assignees and company not in j.assignees:
            continue  # a cleaner sees their own jobs and the company's unassigned ones
        recent = j.scheduled_at and now - timedelta(days=2) <= j.scheduled_at <= now + timedelta(days=14)
        if recent or (j.status != "finished" and j.scheduled_at and j.scheduled_at < now):
            out.append(_job_view(s, j, now))
    return out


@router.post("/jobs/{job_id}/status")
def job_status(job_id: int, body: StatusIn, ps: PartnerSession = Depends(partner_session), s: Session = Depends(get_session)):
    with ENGINE_LOCK:
        job = _own_job(s, ps, job_id)
        who = _who(s, ps)
        now = clock.now(s)
        if body.status == "accepted":
            job.partner_status, job.accepted_at = "accepted", now
            if ps.member and ps.member not in job.assignees:
                job.assignees = [ps.member]
            msg = f"{who} accepted the job"
        elif body.status == "on_the_way":
            job.partner_status = "on_the_way"
            msg = f"{who} is on the way"
        elif body.status == "done":
            if job.department == "housekeeping" and body.checklist is not None:
                missing = [i for i in CHECKLIST[:-1] if not body.checklist.get(i)]
                if missing and not body.note.strip():
                    raise HTTPException(400, "Tick every checklist item, or explain in the note what is missing")
            partners.finish_job(s, job, who, body.note.strip(), body.checklist)
            s.commit()
            return {"ok": True}
        else:
            raise HTTPException(400, "Unknown status")
        s.add(job)
        if job.case_id:
            ce.log(s, job.case_id, who, "status", f"{msg}: {job.name[:80]}")
        s.commit()
    return {"ok": True}


@router.post("/jobs/{job_id}/problem")
def job_problem(job_id: int, body: ProblemIn, ps: PartnerSession = Depends(partner_session), s: Session = Depends(get_session)):
    """A problem on site goes into the inbox like any partner update; the case agent updates or opens a case."""
    job = _own_job(s, ps, job_id)
    text = body.text.strip()
    if not text:
        raise HTTPException(400, "Describe the problem")
    job.partner_status = "problem"
    s.add(job)
    s.commit()
    rid = job.reservation_id
    ev = ingest(s, "partner_update", f"{_who(s, ps)} at {s.get(Node, job.unit_id).name} (job '{job.name[:60]}'): {text}",
                {"unitResourceId": job.unit_id, **({"reservationResourceId": rid} if rid else {}), "job_id": job.id},
                source=_who(s, ps))
    return {"ok": True, "result": ev.result}


@router.post("/jobs/{job_id}/request")
def job_request(job_id: int, body: RequestIn, ps: PartnerSession = Depends(partner_session), s: Session = Depends(get_session)):
    """More time or extra cost: never promised to the guest, always decided by Property Management."""
    with ENGINE_LOCK:
        job = _own_job(s, ps, job_id)
        who = _who(s, ps)
        team = routing.team_for("repair", partners.job_city(s, job))
        if body.kind == "extra_cost":
            if not body.amount_eur or body.amount_eur <= 0:
                raise HTTPException(400, "Give the amount in EUR")
            a = ce.request_approval(s, job.case_id, "spend", {"amount": body.amount_eur, "purpose": f"{who}: {body.text}"},
                                    f"{who} asks for {body.amount_eur:.0f} EUR extra on '{job.name[:60]}': {body.text}",
                                    team=team, requested_by=who)
            if job.case_id is None:
                job.case_id = a.case_id
                s.add(job)
        elif body.kind == "more_time":
            text = f"{who} needs more time for '{job.name[:60]}'" + (f" (new time: {body.new_time})" if body.new_time else "") \
                + f": {body.text}"
            if job.case_id:
                ce.log(s, job.case_id, who, "event", text)
            ce.notify(s, team, text, case_id=job.case_id)
        else:
            raise HTTPException(400, "Unknown request")
        s.commit()
    return {"ok": True}


@router.get("/jobs/{job_id}/access")
def job_access(job_id: int, ps: PartnerSession = Depends(partner_session), s: Session = Depends(get_session)):
    """Entry codes for this job only: accepted job, around the planned time. Every release is logged and the team told."""
    with ENGINE_LOCK:
        job = _own_job(s, ps, job_id)
        now = clock.now(s)
        if job.partner_status not in ("accepted", "on_the_way"):
            raise HTTPException(403, "Accept the job first")
        if not partners.access_window(job, now):
            raise HTTPException(403, "Codes are available from 2 hours before the planned time")
        ids = chain_ids(s, job.unit_id)
        codes = []
        for sec in s.exec(select(Secret).where(Secret.scope_id.in_(ids))).all():
            valid = (sec.valid_from is None or sec.valid_from <= now) and (sec.valid_until is None or now < sec.valid_until)
            if valid and sec.kind in ("door_code", "backup_key_code") and all(c["code"] != sec.value for c in codes):
                codes.append({"label": sec.label.split(":")[0] if sec.kind == "door_code" else "Key box (backup key)",
                              "code": sec.value})
        who = _who(s, ps)
        text = f"Entry codes released to {who} for job '{job.name[:60]}' ({len(codes)} code(s))"
        if job.case_id:
            ce.log(s, job.case_id, "Partner portal", "tool", text)
        ce.notify(s, routing.team_for("repair", partners.job_city(s, job)), text, case_id=job.case_id)
        s.commit()
    return {"codes": codes, "note": "Valid for this job only. Personal guest codes are never shared."
            if codes else "No codes on file for this flat: use your company key or call Property Management."}
