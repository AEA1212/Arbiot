"""Case engine: cases, tasks, timeline, notifications, approvals and the close rule."""
from datetime import datetime, timedelta

from sqlmodel import Session, select

from . import clock, routing
from .models import Approval, Case, CaseLog, Job, Node, Notification, Reservation, Task
from .timeutil import human

OPEN_STATES = ("open", "in_progress", "waiting_external", "waiting_guest", "resolved_pending_confirmation")
STATUSES = OPEN_STATES + ("closed",)
PRIORITIES = ("urgent", "high", "medium", "low")


class CaseRuleError(ValueError):
    pass


def _city(s: Session, unit_id: str | None) -> str | None:
    n = s.get(Node, unit_id) if unit_id else None
    return n.city if n else None


def log(s: Session, case_id: int, actor: str, kind: str, text: str, data: dict | None = None) -> CaseLog:
    entry = CaseLog(case_id=case_id, at=clock.now(s), actor=actor, kind=kind, text=text, data=data or {})
    s.add(entry)
    c = s.get(Case, case_id)
    if c:
        c.updated_at = entry.at
        s.add(c)
    s.flush()
    return entry


def notify(s: Session, team: str, text: str, person: str | None = None, channel: str = "dashboard",
           case_id: int | None = None) -> Notification:
    n = Notification(at=clock.now(s), team=team, person=person, channel=channel, text=text, case_id=case_id)
    s.add(n)
    s.flush()
    return n


def find_open_case(s: Session, reservation_id: str | None = None, unit_id: str | None = None,
                   category: str | None = None, tag: str | None = None) -> Case | None:
    q = select(Case).where(Case.status.in_(OPEN_STATES))
    if reservation_id:
        q = q.where(Case.reservation_id == reservation_id)
    if unit_id:
        q = q.where(Case.unit_id == unit_id)
    if category:
        q = q.where(Case.category == category)
    cases = s.exec(q.order_by(Case.created_at.desc())).all()
    if tag:
        cases = [c for c in cases if tag in (c.tags or [])]
    return cases[0] if cases else None


def create_case(s: Session, title: str, category: str, *, priority: str | None = None, reservation_id: str | None = None,
                unit_id: str | None = None, summary: str = "", created_by: str = "llm", tags: list | None = None,
                team: str | None = None) -> Case:
    now = clock.now(s)
    if reservation_id and not unit_id:
        r = s.get(Reservation, reservation_id)
        unit_id = r.unit_id if r else None
    category = category if category in routing.CATEGORIES else "guest_request"
    priority = priority if priority in PRIORITIES else routing.default_priority(category)
    team = team if team in routing.TEAMS else routing.team_for(category, _city(s, unit_id))
    who, channel = routing.responder(team, priority, now)
    c = Case(title=title[:200], category=category, priority=priority, assigned_team=team, assignee=who,
             reservation_id=reservation_id, unit_id=unit_id, created_by=created_by, summary=summary,
             created_at=now, updated_at=now, due_at=routing.due_at(team, priority, now), tags=tags or [])
    s.add(c)
    s.flush()
    log(s, c.id, created_by, "status", f"Case opened → {routing.TEAMS[team]['label']} ({priority}), due {human(c.due_at)}"
        + (f", responder {who} via {channel}" if who else ""))
    _alert(s, c, f"New {priority} case #{c.id}: {c.title}", who, channel)
    return c


def _alert(s: Session, c: Case, text: str, who: str | None, channel: str):
    notify(s, c.assigned_team, text, person=who, channel="dashboard", case_id=c.id)
    if channel == "phone" and who:
        notify(s, c.assigned_team, f"📞 CALL {who}: {text}", person=who, channel="phone", case_id=c.id)


def raise_priority(s: Session, c: Case, priority: str, reason: str, actor: str = "system"):
    if routing.PRIORITY_ORDER[priority] < routing.PRIORITY_ORDER[c.priority]:
        now = clock.now(s)
        c.priority = priority
        c.due_at = min(c.due_at or now + timedelta(days=1), routing.due_at(c.assigned_team, priority, now))
        who, channel = routing.responder(c.assigned_team, priority, now)
        c.assignee = c.assignee or who
        s.add(c)
        log(s, c.id, actor, "escalation", f"Priority raised to {priority}: {reason}")
        _alert(s, c, f"Case #{c.id} is now {priority}: {reason}", who, channel)


def add_task(s: Session, case_id: int, team: str, description: str, *, due_at: datetime | None = None,
             assignee: str | None = None, actor: str = "llm", priority: str | None = None) -> Task:
    now = clock.now(s)
    c = s.get(Case, case_id)
    if team not in routing.TEAMS and team not in routing.PARTNERS:
        team = c.assigned_team if c else "guest_comm_de_at"
    prio = priority or (c.priority if c else "medium")
    if due_at is None:
        due_at = routing.due_at(team, prio, now) if team in routing.TEAMS else now + routing.SLA[prio]
    if assignee is None and team in routing.TEAMS:
        assignee, _ = routing.responder(team, prio, now)
    t = Task(case_id=case_id, team=team, assignee=assignee, description=description[:500], due_at=due_at, created_at=now)
    s.add(t)
    s.flush()
    if team in routing.PARTNERS and c and c.unit_id:  # partners work from the cleaning and repair plan
        job = Job(unit_id=c.unit_id, reservation_id=c.reservation_id, name=description[:120],
                  department="housekeeping" if team == "cleaning_partner" else "maintenance",
                  status="not_started", scheduled_at=due_at, assignees=[assignee] if assignee else [],
                  notes=f"From case #{case_id}", case_id=case_id)
        s.add(job)
        s.flush()
        t.job_id = job.id
        s.add(t)
        # routine cleaning goes straight to the city's cleaning company; a repair waits for Property Management
        # to confirm the suggested technician
        from . import partners
        if team == "cleaning_partner" and (key := partners.suggest(s, job)):
            partners.assign(s, job, key, "system")
            t.assignee = partners.registry(s)[key]["name"]
            s.add(t)
    log(s, case_id, actor, "tool", f"Task for {team}: {description} (due {human(due_at)})", {"task_id": t.id})
    if team in routing.TEAMS and (not c or team != c.assigned_team):
        notify(s, team, f"New task on case #{case_id}: {description}", person=assignee, case_id=case_id)
    return t


def set_status(s: Session, c: Case, status: str, actor: str, note: str = ""):
    if status not in STATUSES:
        raise CaseRuleError(f"unknown status {status}")
    if status == "closed" and not (c.fix_confirmed and c.guest_informed):
        raise CaseRuleError("A case closes only when the fix is confirmed AND the guest has been told.")
    if status == "closed" and any(t.status != "done" for t in tasks_of(s, c.id)):
        raise CaseRuleError("Open tasks remain on this case.")
    c.status = status
    s.add(c)
    log(s, c.id, actor, "status", f"Status → {status}" + (f": {note}" if note else ""))


def tasks_of(s: Session, case_id: int) -> list[Task]:
    return list(s.exec(select(Task).where(Task.case_id == case_id)).all())


def request_approval(s: Session, case_id: int | None, action: str, params: dict, reason: str,
                     team: str | None = None, requested_by: str = "llm") -> Approval:
    """Something the AI prepared but may not do alone. It always lives on a case, so people see it in context."""
    c = s.get(Case, case_id) if case_id else None
    if c is None:  # never leave an approval floating outside a case
        team = team if team in routing.TEAMS else "guest_comm_de_at"
        c = create_case(s, reason[:120] or f"Review: {action}", "guest_request", priority="medium",
                        reservation_id=params.get("reservation_id"), summary=reason, created_by=requested_by, team=team)
        case_id = c.id
    team = team or c.assigned_team
    a = Approval(case_id=case_id, team=team, action=action, params=params, reason=reason[:500],
                 requested_by=requested_by, created_at=clock.now(s))
    s.add(a)
    s.flush()
    log(s, case_id, requested_by, "approval", f"Waiting for OK ({action}): {reason}", {"approval_id": a.id})
    notify(s, team, f"Approval needed: {action} — {reason[:120]}", case_id=case_id)
    return a


def case_brief(s: Session, c: Case, with_log: int = 8) -> dict:
    """Compact, safe summary of a case (used in LLM context and APIs)."""
    entries = s.exec(select(CaseLog).where(CaseLog.case_id == c.id).order_by(CaseLog.at.desc())).all()[:with_log]
    return {
        "case_id": c.id, "title": c.title, "category": c.category, "priority": c.priority, "status": c.status,
        "team": routing.TEAMS.get(c.assigned_team, {}).get("label", c.assigned_team), "due": human(c.due_at),
        "summary": c.summary, "fix_confirmed": c.fix_confirmed, "guest_informed": c.guest_informed,
        "tasks": [{"team": t.team, "description": t.description, "status": t.status, "due": human(t.due_at)}
                  for t in tasks_of(s, c.id)],
        "recent": [f"{human(e.at)} {e.actor}: {e.text[:200]}" for e in reversed(entries)],
    }
