"""Team dashboards: cases, tasks, approvals, notifications, knowledge (internal, no auth in the demo)."""
from datetime import timedelta

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlmodel import Session, or_, select

from .. import cases as ce
from .. import clock, routing
from ..db import get_session
from ..events import ENGINE_LOCK
from ..models import (Approval, Case, CaseLog, Event, Job, Knowledge, KnowledgeSuggestion, Message, Node, Notification,
                      Reservation, Task)
from ..services import approvals as approval_svc
from ..services.messaging import mark_guest_informed, send_guest_message
from ..timeutil import fmt, human

router = APIRouter(prefix="/api", tags=["ops"])


class ActorIn(BaseModel):
    actor: str = "Team member"


class TextIn(ActorIn):
    text: str


class StatusIn(ActorIn):
    status: str


class FlagsIn(ActorIn):
    fix_confirmed: bool | None = None
    guest_informed: bool | None = None


class TeamIn(ActorIn):
    team: str


class ApproveIn(ActorIn):
    text: str | None = None


def _case_row(s: Session, c: Case, now) -> dict:
    tasks = ce.tasks_of(s, c.id)
    r = s.get(Reservation, c.reservation_id) if c.reservation_id else None
    u = s.get(Node, c.unit_id) if c.unit_id else None
    return {
        "id": c.id, "title": c.title, "category": c.category, "priority": c.priority, "status": c.status,
        "team": c.assigned_team, "team_label": routing.TEAMS.get(c.assigned_team, {}).get("label", c.assigned_team),
        "assignee": c.assignee, "unit": u.name if u else None, "guest": r.guest_name if r else None,
        "created_at": fmt(c.created_at), "updated_at": fmt(c.updated_at), "due_at": fmt(c.due_at), "due_human": human(c.due_at),
        "overdue": bool(c.due_at and c.due_at < now and c.status not in ("closed", "resolved_pending_confirmation")),
        "needs_human": c.needs_human, "created_by": c.created_by, "fix_confirmed": c.fix_confirmed,
        "guest_informed": c.guest_informed, "open_tasks": sum(t.status != "done" for t in tasks),
        "pending_approvals": len(s.exec(select(Approval).where(Approval.case_id == c.id, Approval.status == "pending")).all()),
        "tags": c.tags, "next_followup": human(c.next_followup_at) if c.next_followup_at else None,
    }


@router.get("/teams")
def teams(s: Session = Depends(get_session)):
    now = clock.now(s)
    kn = s.exec(select(Knowledge)).all()
    out = []
    for key, t in routing.TEAMS.items():
        open_cases = s.exec(select(Case).where(Case.assigned_team == key, Case.status.in_(ce.OPEN_STATES))).all()
        out.append({
            "key": key, "label": t["label"], "open": len(open_cases),
            "urgent": sum(c.priority == "urgent" for c in open_cases),
            "approvals": len(s.exec(select(Approval).where(Approval.team == key, Approval.status == "pending")).all()),
            "open_tasks": len(s.exec(select(Task).where(Task.team == key, Task.status != "done")).all()),
            "is_open": routing.is_open(key, now), "on_duty": routing.on_duty(key, now),
            "oncall": t.get("oncall"), "oncall_note": t.get("oncall_note"),
            "has_finance": key == "finops",
            "has_occupancy": key in ("guest_comm_de_at", "central_ops", "finops", "property_management_de",
                                     "property_management_at"),
            "knowledge_review": sum(1 for k in kn if key in (k.owner_teams or [])
                                    and (k.state == "disputed" or (k.state == "active" and k.expires_at <= now) or k.state == "expired")),
        })
    return out


@router.get("/teams/{team}/cases")
def team_cases(team: str, include_closed: bool = False, s: Session = Depends(get_session)):
    now = clock.now(s)
    task_case_ids = {t.case_id for t in s.exec(select(Task).where(Task.team == team, Task.status != "done")).all()}
    # a case also shows up where an approval waits for this team (e.g. compensation on a Guest Comm case)
    task_case_ids |= {a.case_id for a in s.exec(select(Approval).where(Approval.team == team, Approval.status == "pending")).all()
                      if a.case_id}
    q = select(Case).where(or_(Case.assigned_team == team, Case.id.in_(task_case_ids or {-1})))
    if not include_closed:
        q = q.where(Case.status.in_(ce.OPEN_STATES))
    rows = [_case_row(s, c, now) for c in s.exec(q).all()]
    for r in rows:
        r["via_task"] = r["team"] != team
    rows.sort(key=lambda r: (routing.PRIORITY_ORDER.get(r["priority"], 9), r["due_at"] or "9999"))
    return rows


@router.get("/cases")
def all_cases(s: Session = Depends(get_session)):
    now = clock.now(s)
    return [_case_row(s, c, now) for c in s.exec(select(Case).order_by(Case.created_at.desc())).all()]


@router.get("/cases/{case_id}")
def case_detail(case_id: int, s: Session = Depends(get_session)):
    c = s.get(Case, case_id)
    if c is None:
        raise HTTPException(404)
    now = clock.now(s)
    r = s.get(Reservation, c.reservation_id) if c.reservation_id else None
    msgs = []
    if r:
        msgs = [{"at": human(m.at), "incoming": m.incoming, "from": "guest" if m.incoming else (m.sent_by or "team"),
                 "text": m.body}
                for m in s.exec(select(Message).where(Message.reservation_id == r.resource_id).order_by(Message.at, Message.id)).all()]
    logs = s.exec(select(CaseLog).where(CaseLog.case_id == case_id).order_by(CaseLog.at, CaseLog.id)).all()
    approvals = s.exec(select(Approval).where(Approval.case_id == case_id).order_by(Approval.id)).all()
    return {
        "case": {**_case_row(s, c, now), "summary": c.summary},
        "reservation": ({"id": r.resource_id, "guest": r.guest_name, "language": r.language, "channel": r.channel,
                         "arrival": human(r.arrival), "departure": human(r.departure), "state": r.state,
                         "guests": (r.doc.get("guest") or {}).get("composition")} if r else None),
        "tasks": [_task_row(s, t, now) for t in ce.tasks_of(s, case_id)],
        "log": [{"at": human(e.at), "actor": e.actor, "kind": e.kind, "text": e.text, "data": e.data} for e in logs],
        "approvals": [_approval_row(s, a) for a in approvals],
        "messages": msgs,
    }


def _task_row(s: Session, t: Task, now) -> dict:
    row = {"id": t.id, "team": t.team, "assignee": t.assignee, "description": t.description, "status": t.status,
           "due": human(t.due_at), "overdue": bool(t.due_at and t.due_at < now and t.status != "done"), "job": None}
    job = s.get(Job, t.job_id) if t.job_id else None
    if job is not None:
        from .. import partners
        reg = partners.registry(s)
        sug = None if job.partner_key else partners.suggest(s, job)
        row["job"] = {"id": job.id, "partner_key": job.partner_key,
                      "partner": reg[job.partner_key]["name"] if job.partner_key in reg else None,
                      "partner_status": job.partner_status, "done_by": job.done_by, "done_note": job.done_note,
                      "suggested_key": sug, "suggested": reg[sug]["name"] if sug in reg else None,
                      "choices": [{"key": k, "name": p["name"]} for k, p in reg.items()
                                  if p["city"] == partners.job_city(s, job)
                                  and (p["kind"] == "cleaning") == (job.department == "housekeeping")]}
    return row


class AssignIn(ActorIn):
    partner_key: str


@router.post("/jobs/{job_id}/assign")
def job_assign(job_id: int, body: AssignIn, s: Session = Depends(get_session)):
    from .. import partners
    job = s.get(Job, job_id)
    if job is None or body.partner_key not in partners.registry(s):
        raise HTTPException(400, "Unknown job or partner")
    partners.assign(s, job, body.partner_key, body.actor)
    for t in s.exec(select(Task).where(Task.job_id == job.id)).all():
        t.assignee = partners.registry(s)[body.partner_key]["name"]
        s.add(t)
    s.commit()
    return {"ok": True}


@router.get("/partners")
def partners_list(s: Session = Depends(get_session)):
    from .. import partners
    now = clock.now(s)
    out = []
    for key, p in partners.registry(s).items():
        jobs = s.exec(select(Job).where(Job.partner_key == key, Job.status != "finished")).all()
        out.append({k: p[k] for k in ("key", "name", "kind", "city", "availability", "members")} |
                   {"open_jobs": len(jobs), "new_jobs": sum(j.partner_status == "new" for j in jobs),
                    "late_jobs": sum(1 for j in jobs if j.scheduled_at and j.scheduled_at < now)})
    return sorted(out, key=lambda x: (x["kind"], x["city"] or "", x["name"]))


def _approval_row(s: Session, a: Approval) -> dict:
    p = dict(a.params or {})
    if "text" in p:
        p["text"] = approval_svc.display_text(p["text"])
    p.pop("secret_id", None)
    c = s.get(Case, a.case_id) if a.case_id else None
    return {"id": a.id, "case_id": a.case_id, "case_title": c.title if c else None, "team": a.team, "action": a.action,
            "params": p, "reason": a.reason, "requested_by": a.requested_by, "status": a.status, "decided_by": a.decided_by,
            "created_at": human(a.created_at)}


@router.post("/cases/{case_id}/note")
def case_note(case_id: int, body: TextIn, s: Session = Depends(get_session)):
    _get_case(s, case_id)
    ce.log(s, case_id, body.actor, "note", body.text)
    s.commit()
    return {"ok": True}


@router.post("/cases/{case_id}/status")
def case_status(case_id: int, body: StatusIn, s: Session = Depends(get_session)):
    c = _get_case(s, case_id)
    try:
        ce.set_status(s, c, body.status, body.actor)
    except ce.CaseRuleError as e:
        raise HTTPException(409, str(e))
    s.commit()
    return {"ok": True}


@router.post("/cases/{case_id}/flags")
def case_flags(case_id: int, body: FlagsIn, s: Session = Depends(get_session)):
    c = _get_case(s, case_id)
    if body.fix_confirmed is not None:
        c.fix_confirmed = body.fix_confirmed
        ce.log(s, c.id, body.actor, "status", f"Fix confirmed: {body.fix_confirmed}")
    if body.guest_informed is not None:
        c.guest_informed = body.guest_informed
        ce.log(s, c.id, body.actor, "status", f"Guest informed: {body.guest_informed}")
    s.add(c)
    s.commit()
    return {"ok": True}


@router.post("/cases/{case_id}/reassign")
def case_reassign(case_id: int, body: TeamIn, s: Session = Depends(get_session)):
    c = _get_case(s, case_id)
    if body.team not in routing.TEAMS:
        raise HTTPException(400, "unknown team")
    now = clock.now(s)
    c.assigned_team = body.team
    c.assignee, channel = routing.responder(body.team, c.priority, now)
    c.due_at = routing.due_at(body.team, c.priority, now)
    s.add(c)
    ce.log(s, c.id, body.actor, "status", f"Reassigned to {routing.TEAMS[body.team]['label']}")
    ce.notify(s, body.team, f"Case #{c.id} reassigned to you: {c.title}", person=c.assignee, channel=channel, case_id=c.id)
    s.commit()
    return {"ok": True}


@router.post("/cases/{case_id}/reply")
def case_reply(case_id: int, body: TextIn, s: Session = Depends(get_session)):
    c = _get_case(s, case_id)
    if not c.reservation_id:
        raise HTTPException(400, "No guest on this case")
    send_guest_message(s, c.reservation_id, body.text, sent_by=body.actor, case_id=c.id)
    mark_guest_informed(s, c.id)
    if c.status == "open":
        c.status = "in_progress"
        s.add(c)
    s.commit()
    return {"ok": True}


@router.post("/cases/{case_id}/suggest_reply")
def case_suggest_reply(case_id: int, s: Session = Depends(get_session)):
    """Layer 2: draft a reply for the human who took over (never sent automatically)."""
    c = _get_case(s, case_id)
    if not c.reservation_id:
        raise HTTPException(400, "No guest on this case")
    from ..llm.assist import suggest_reply
    return suggest_reply(s, c)


@router.post("/tasks/{task_id}/status")
def task_status(task_id: int, body: StatusIn, s: Session = Depends(get_session)):
    t = s.get(Task, task_id)
    if t is None or body.status not in ("open", "in_progress", "done", "blocked"):
        raise HTTPException(400)
    t.status = body.status
    s.add(t)
    ce.log(s, t.case_id, body.actor, "status", f"Task '{t.description[:80]}' → {body.status}")
    # keep the cleaning & repair plan in sync with the case task
    job = s.get(Job, t.job_id) if t.job_id else None
    if job is not None:
        from .. import partners
        if body.status == "done" and job.status != "finished":
            partners.finish_job(s, job, body.actor, "marked done by staff", notify_team=False)
        elif body.status != "done" and job.status == "finished":
            partners.reopen_job(s, job, body.actor)
    s.commit()
    return {"ok": True}


@router.get("/approvals")
def approvals(team: str | None = None, status: str = "pending", s: Session = Depends(get_session)):
    q = select(Approval).where(Approval.status == status)
    if team:
        q = q.where(Approval.team == team)
    return [_approval_row(s, a) for a in s.exec(q.order_by(Approval.id.desc())).all()]


@router.post("/approvals/{approval_id}/approve")
def approve(approval_id: int, body: ApproveIn, s: Session = Depends(get_session)):
    with ENGINE_LOCK:
        a = s.get(Approval, approval_id)
        if a is None or a.status != "pending":
            raise HTTPException(409, "Not pending")
        result = approval_svc.execute(s, a, body.actor, body.text)
        s.commit()
    return {"ok": True, "result": result}


@router.post("/approvals/{approval_id}/reject")
def reject(approval_id: int, body: ApproveIn, s: Session = Depends(get_session)):
    a = s.get(Approval, approval_id)
    if a is None or a.status != "pending":
        raise HTTPException(409, "Not pending")
    approval_svc.reject(s, a, body.actor, body.text or "")
    s.commit()
    return {"ok": True}


@router.get("/notifications")
def notifications(team: str | None = None, limit: int = 50, s: Session = Depends(get_session)):
    q = select(Notification)
    if team:
        q = q.where(Notification.team == team)
    return [{"id": n.id, "at": human(n.at), "team": n.team, "person": n.person, "channel": n.channel, "text": n.text,
             "case_id": n.case_id} for n in s.exec(q.order_by(Notification.id.desc())).all()[:limit]]


# ------------------------------------------------------------------ knowledge (manager)
@router.get("/knowledge")
def knowledge_list(s: Session = Depends(get_session)):
    now = clock.now(s)
    out = []
    for k in s.exec(select(Knowledge)).all():
        state = "expired" if (k.state == "active" and k.expires_at <= now) else k.state
        out.append({"id": k.resource_id, "title": k.title, "state": state, "ai_eligible": k.ai_eligible,
                    "created": k.created_at.date().isoformat(), "expires": k.expires_at.date().isoformat(),
                    "expires_soon": k.expires_at <= now + timedelta(days=30), "dispute_note": k.dispute_note,
                    "source": k.source, "body": k.body, "scopes": [_name(s, x) for x in k.scope_ids]})
    order = {"disputed": 0, "expired": 1, "active": 2, "stale": 3}
    return sorted(out, key=lambda x: (order.get(x["state"], 9), x["expires"]))


def _name(s: Session, node_id: str) -> str:
    n = s.get(Node, node_id)
    return n.name if n else node_id


class KnowledgeStateIn(ActorIn):
    state: str
    extend_days: int | None = None


@router.post("/knowledge/{kid}/state")
def knowledge_state(kid: str, body: KnowledgeStateIn, s: Session = Depends(get_session)):
    k = s.get(Knowledge, kid)
    if k is None or body.state not in ("active", "stale", "disputed"):
        raise HTTPException(400)
    k.state = body.state
    if body.state == "active":
        k.dispute_note = None
        if body.extend_days:
            k.expires_at = clock.now(s) + timedelta(days=body.extend_days)
    s.add(k)
    s.commit()
    return {"ok": True}


@router.get("/knowledge/suggestions")
def suggestions(s: Session = Depends(get_session)):
    return [{"id": x.id, "title": x.title, "body": x.body, "scope": _name(s, x.scope_id) if x.scope_id else None,
             "expires": x.expires_at.date().isoformat(), "replaces": x.replaces_id, "case_id": x.source_case_id,
             "status": x.status, "created": human(x.created_at), "by": x.created_by}
            for x in s.exec(select(KnowledgeSuggestion).order_by(KnowledgeSuggestion.id.desc())).all()]


@router.post("/knowledge/suggestions/{sid}/{decision}")
def decide_suggestion(sid: int, decision: str, body: ActorIn, s: Session = Depends(get_session)):
    x = s.get(KnowledgeSuggestion, sid)
    if x is None or x.status != "pending" or decision not in ("approve", "reject"):
        raise HTTPException(409)
    x.status = "approved" if decision == "approve" else "rejected"
    s.add(x)
    if decision == "approve":
        from ..knowledge import store_entry
        store_entry(s, f"kne-sug{sid:08d}", x.title, x.body, [x.scope_id] if x.scope_id else [], clock.now(s),
                    x.expires_at, source="approved_suggestion", actor=body.actor)
        if x.replaces_id and (old := s.get(Knowledge, x.replaces_id)):
            old.state = "stale"
            s.add(old)
    s.commit()
    return {"ok": True}


@router.get("/overview")
def overview(s: Session = Depends(get_session)):
    """Numbers for the header: what the AI handled alone vs. with humans."""
    evs = s.exec(select(Event).where(Event.status == "processed")).all()
    cases = s.exec(select(Case)).all()
    msgs = s.exec(select(Message).where(Message.sent_by == "Arbio AI")).all()
    return {"events_processed": len(evs), "ai_messages": len(msgs), "cases": len(cases),
            "open_cases": sum(c.status in ce.OPEN_STATES for c in cases),
            "pending_approvals": len(s.exec(select(Approval).where(Approval.status == "pending")).all())}


def _get_case(s: Session, case_id: int) -> Case:
    c = s.get(Case, case_id)
    if c is None:
        raise HTTPException(404)
    return c
