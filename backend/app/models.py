"""Database tables.

Seeded entities keep a few query columns plus the original record in `doc`.
Operational tables (events, cases, tasks, approvals, ...) are ours.
"""
from pydantic import NaiveDatetime
from typing import Any, Optional

from sqlalchemy import JSON, Column
from sqlmodel import Field, SQLModel


def JsonField(default=None):  # noqa: N802
    return Field(default=default, sa_column=Column(JSON))


# ---------------------------------------------------------------- seeded world
class Node(SQLModel, table=True):
    """City, property, building or unit (linked by pms ids, `parent_pms`)."""

    resource_id: str = Field(primary_key=True)
    layer: str = Field(index=True)
    pms_id: str = Field(index=True)
    parent_pms: Optional[str] = None
    name: Optional[str] = None
    city: Optional[str] = None
    doc: dict = JsonField({})


class Reservation(SQLModel, table=True):
    resource_id: str = Field(primary_key=True)
    unit_id: str = Field(index=True)
    channel: str
    channel_reservation_id: Optional[str] = Field(default=None, index=True)
    external_id: Optional[str] = Field(default=None, index=True)
    state: str
    payment_state: Optional[str] = None
    arrival: NaiveDatetime
    departure: NaiveDatetime
    guest_name: str = ""
    guest_first_name: str = ""
    guest_phone: Optional[str] = None
    language: Optional[str] = None
    doc: dict = JsonField({})


class Message(SQLModel, table=True):
    id: Optional[int] = Field(default=None, primary_key=True)
    external_id: Optional[str] = None
    reservation_id: str = Field(index=True)
    at: NaiveDatetime
    incoming: bool
    sent_by: Optional[str] = None  # None for guest, "Auto-reply", "Arbio AI", colleague name
    body: str
    channel: str = "chat"  # chat (our standalone bot) or the booking platform
    case_id: Optional[int] = None


class Person(SQLModel, table=True):
    id: str = Field(primary_key=True)
    type: str
    name: str = Field(index=True)
    parent: Optional[str] = None
    team_key: Optional[str] = None  # resolved team name for employees / cleaners
    doc: dict = JsonField({})


class Job(SQLModel, table=True):
    """Entry of the cleaning and repair plan."""

    id: Optional[int] = Field(default=None, primary_key=True)
    unit_id: str = Field(index=True)
    reservation_id: Optional[str] = None
    name: str
    department: str
    status: str = "not_started"
    scheduled_at: Optional[NaiveDatetime] = None
    finished_at: Optional[NaiveDatetime] = None
    assignees: list = JsonField([])
    notes: Optional[str] = None
    case_id: Optional[int] = None
    # partner side: new → accepted → on_the_way → done (or problem); set from the partner portal or by staff
    partner_key: Optional[str] = Field(default=None, index=True)
    partner_status: str = "new"
    accepted_at: Optional[NaiveDatetime] = None
    done_by: Optional[str] = None
    done_note: Optional[str] = None
    checklist: dict = JsonField({})


class PartnerCredential(SQLModel, table=True):
    """Password login for a partner account (company dispatch or a named cleaner). Only a salted hash is stored."""

    id: Optional[int] = Field(default=None, primary_key=True)
    partner_key: str = Field(index=True)
    member: Optional[str] = None
    salt: str
    password_hash: str
    demo_password: Optional[str] = None  # prototype only: shown on the login page so the demo can log in


class PartnerSession(SQLModel, table=True):
    token: str = Field(primary_key=True)
    partner_key: str
    member: Optional[str] = None  # a named cleaner inside the company, or None for the company account
    created_at: NaiveDatetime


class LockDevice(SQLModel, table=True):
    resource_id: str = Field(primary_key=True)
    name: str
    provider: str
    scope_id: Optional[str] = None  # unit / building / property it belongs to
    status: str = "online"
    battery: Optional[int] = None
    lock_state: Optional[str] = None
    last_seen: Optional[NaiveDatetime] = None
    doc: dict = JsonField({})


class AccessCode(SQLModel, table=True):
    resource_id: str = Field(primary_key=True)
    lock_id: str = Field(index=True)
    reservation_id: str = Field(index=True)
    code: str
    valid_from: NaiveDatetime
    valid_until: NaiveDatetime
    status: str


class Email(SQLModel, table=True):
    id: Optional[int] = Field(default=None, primary_key=True)
    received_at: NaiveDatetime
    from_name: str = ""
    from_email: str = ""
    to: str = ""
    subject: str = ""
    body: str = ""
    case_id: Optional[int] = None
    processed: bool = False


class Knowledge(SQLModel, table=True):
    resource_id: str = Field(primary_key=True)
    title: str
    body: str  # redacted body, secrets moved to Secret
    status: str = "published"
    ai_eligible: bool = True
    scope_ids: list = JsonField([])
    created_at: NaiveDatetime
    expires_at: NaiveDatetime
    state: str = "active"  # active | disputed | expired | stale
    source: str = "seed"  # seed | approved_suggestion
    dispute_note: Optional[str] = None
    owner_teams: list = JsonField([])  # teams that maintain this entry (can be several)
    updated_by: Optional[str] = None


class Secret(SQLModel, table=True):
    """Codes that must never reach an LLM prompt. Released only by guarded services."""

    id: Optional[int] = Field(default=None, primary_key=True)
    scope_id: str = Field(index=True)
    kind: str  # backup_key_code | door_code | other
    label: str = ""
    value: str
    valid_from: Optional[NaiveDatetime] = None
    valid_until: Optional[NaiveDatetime] = None
    source: str = ""


class Fact(SQLModel, table=True):
    """Dated fact about a building/unit, e.g. from an email (redacted text only)."""

    id: Optional[int] = Field(default=None, primary_key=True)
    scope_id: str = Field(index=True)
    key: str
    text: str
    valid_from: Optional[NaiveDatetime] = None
    valid_until: Optional[NaiveDatetime] = None
    secret_id: Optional[int] = None
    source_event_id: Optional[int] = None
    created_at: NaiveDatetime


# ---------------------------------------------------------------- operations
class Event(SQLModel, table=True):
    id: Optional[int] = Field(default=None, primary_key=True)
    at: NaiveDatetime = Field(index=True)
    kind: str
    source: str = ""
    text: str = ""
    refs: dict = JsonField({})
    status: str = Field(default="scheduled", index=True)  # scheduled|conditional|processed|skipped|failed
    conditional: bool = False
    situation_id: Optional[str] = None
    case_id: Optional[int] = None
    result: Optional[str] = None
    processed_at: Optional[NaiveDatetime] = None


class Case(SQLModel, table=True):
    id: Optional[int] = Field(default=None, primary_key=True)
    title: str
    category: str
    priority: str  # urgent | high | medium | low
    assigned_team: str = Field(index=True)
    assignee: Optional[str] = None
    status: str = "open"
    reservation_id: Optional[str] = Field(default=None, index=True)
    unit_id: Optional[str] = Field(default=None, index=True)
    created_by: str = "llm"
    summary: str = ""
    created_at: NaiveDatetime
    updated_at: NaiveDatetime
    due_at: Optional[NaiveDatetime] = None
    fix_confirmed: bool = False
    guest_informed: bool = False
    needs_human: bool = True
    next_followup_at: Optional[NaiveDatetime] = None
    escalated: bool = False
    tags: list = JsonField([])


class Task(SQLModel, table=True):
    id: Optional[int] = Field(default=None, primary_key=True)
    case_id: int = Field(index=True)
    team: str = Field(index=True)
    assignee: Optional[str] = None
    description: str
    status: str = "open"  # open | in_progress | done | blocked
    due_at: Optional[NaiveDatetime] = None
    created_at: NaiveDatetime
    job_id: Optional[int] = None


class Approval(SQLModel, table=True):
    id: Optional[int] = Field(default=None, primary_key=True)
    case_id: Optional[int] = Field(default=None, index=True)
    team: str = Field(index=True)
    action: str  # send_guest_message | send_external_message | compensation | payment_link | backup_access | spend
    params: dict = JsonField({})
    reason: str = ""
    requested_by: str = "llm"
    status: str = "pending"  # pending | approved | rejected
    decided_by: Optional[str] = None
    created_at: NaiveDatetime
    decided_at: Optional[NaiveDatetime] = None


class CaseLog(SQLModel, table=True):
    id: Optional[int] = Field(default=None, primary_key=True)
    case_id: int = Field(index=True)
    at: NaiveDatetime
    actor: str
    kind: str  # note | tool | message_in | message_out | status | event | approval | escalation
    text: str
    data: dict = JsonField({})


class Notification(SQLModel, table=True):
    id: Optional[int] = Field(default=None, primary_key=True)
    at: NaiveDatetime
    team: str = Field(index=True)
    person: Optional[str] = None
    channel: str = "dashboard"  # dashboard | phone | sms
    text: str
    case_id: Optional[int] = None
    seen: bool = False


class KnowledgeSuggestion(SQLModel, table=True):
    id: Optional[int] = Field(default=None, primary_key=True)
    title: str
    body: str
    scope_id: Optional[str] = None
    expires_at: NaiveDatetime
    replaces_id: Optional[str] = None
    owner_teams: list = JsonField([])
    source_case_id: Optional[int] = None
    created_by: str = "llm"
    status: str = "pending"
    created_at: NaiveDatetime


class GuestSession(SQLModel, table=True):
    token: str = Field(primary_key=True)
    reservation_id: str
    created_at: NaiveDatetime


class SmsOtp(SQLModel, table=True):
    id: Optional[int] = Field(default=None, primary_key=True)
    reservation_id: str
    phone: str
    code: str
    created_at: NaiveDatetime
    used: bool = False


class Setting(SQLModel, table=True):
    """A backend setting or rule parameter, editable by its owner teams. The backend reads it on every run."""

    key: str = Field(primary_key=True)
    rule: str  # groups parameters of one rule, e.g. "lock_battery"
    label: str
    description: str = ""
    kind: str = "number"  # number | bool
    value: Any = JsonField(None)
    default: Any = JsonField(None)
    unit: str = ""
    owner_teams: list = JsonField([])  # empty = shared by all teams
    updated_by: Optional[str] = None
    updated_at: Optional[NaiveDatetime] = None


class ClockState(SQLModel, table=True):
    id: int = Field(default=1, primary_key=True)
    sim_now: NaiveDatetime
    playing: bool = False
    speed: float = 60.0  # simulated seconds per real second


