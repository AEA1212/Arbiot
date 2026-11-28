"""External partners (cleaning companies and technicians): who they are, which jobs are theirs,
which partner fits a repair, and the job state changes shared by the partner portal and the staff dashboards."""
import hashlib
import hmac
import re
import secrets
import unicodedata
from datetime import timedelta

from sqlmodel import Session, select

from . import clock
from .models import Case, Job, Node, PartnerCredential, Person, Task

CLEANING_COMPANIES = ("CleanCrew Berlin", "Sauber & Co Wien")
# what each technician company is called for (from people.json descriptions)
SKILLS = {
    "Haustechnik Kowalczyk": r"heat|boiler|gas|therme|f\.\d|hot water|warm|radiator|plumb|shower|leak|water|drain|pipe",
    "ElektroBlitz Berlin": r"electr|power|fuse|socket|light|router|wifi|wi-fi|internet|washing machine|appliance|dryer|lock|battery",
    "Installateur Wagner": r"plumb|heat|boiler|hot water|shower|leak|water|drain|appliance|washing machine|dryer|dishwasher|smoke detector",
    "Schädlingsfrei Wien": r"pest|bed ?bug|bites|bugs|mice|mouse|cockroach|insect",
}


def slug(name: str) -> str:
    s = unicodedata.normalize("NFKD", name).encode("ascii", "ignore").decode().lower()
    return re.sub(r"[^a-z0-9]+", "-", s.replace("&", " ")).strip("-")


def registry(s: Session) -> dict[str, dict]:
    people = s.exec(select(Person)).all()
    out = {}
    for p in people:
        is_cleaning = p.type == "Team" and p.name in CLEANING_COMPANIES
        if not (is_cleaning or p.type == "Technician"):
            continue
        attrs = (p.doc or {}).get("attributes") or {}
        contacts = (p.doc or {}).get("contacts") or []
        out[slug(p.name)] = {
            "key": slug(p.name), "name": p.name, "kind": "cleaning" if is_cleaning else "technician",
            "city": attrs.get("city"), "availability": attrs.get("availability"),
            "description": (p.doc or {}).get("description") or "",
            "phone": next((c.get("value") for c in contacts if c.get("type") == "phone"), None),
            "members": [m.name for m in people if m.type == "Cleaner" and m.parent == p.id],
        }
    return out


def company_of(s: Session, name: str | None) -> str | None:
    """Partner key for a company name or for one of its cleaners."""
    if not name:
        return None
    for key, p in registry(s).items():
        if name == p["name"] or name in p["members"]:
            return key
    return None


def job_city(s: Session, job: Job) -> str | None:
    n = s.get(Node, job.unit_id)
    return n.city if n else None


def cleaning_partner_for(s: Session, city: str | None) -> str | None:
    return next((k for k, p in registry(s).items() if p["kind"] == "cleaning" and p["city"] == city), None)


def suggest(s: Session, job: Job) -> str | None:
    """Best partner for a job: the city's cleaning company, or a technician whose skills match the job text."""
    city = job_city(s, job)
    if job.department == "housekeeping":
        return cleaning_partner_for(s, city)
    text = f"{job.name} {job.notes or ''}".lower()
    best = None
    for key, p in registry(s).items():
        if p["kind"] != "technician" or p["city"] != city:
            continue
        hits = len(re.findall(SKILLS.get(p["name"], r"$^"), text))
        if hits and (best is None or hits > best[0]):
            best = (hits, key)
    return best[1] if best else None


def assign(s: Session, job: Job, partner_key: str, actor: str) -> None:
    p = registry(s)[partner_key]
    job.partner_key = partner_key
    job.assignees = [p["name"]]
    if job.partner_status in ("new", "problem"):
        job.partner_status = "new"
    s.add(job)
    if job.case_id:
        from .cases import log
        log(s, job.case_id, actor, "status", f"Job '{job.name[:70]}' assigned to {p['name']}")


# ------------------------------------------------------------------ state changes (portal and dashboards share these)
def _team_for_job(s: Session, job: Job) -> str:
    from . import routing
    c = s.get(Case, job.case_id) if job.case_id else None
    return c.assigned_team if c else routing.team_for("repair", job_city(s, job))


def finish_job(s: Session, job: Job, by: str, note: str = "", checklist: dict | None = None, notify_team: bool = True) -> None:
    """Job done → linked case tasks done → case history → team alerted. Repairs still need a person to confirm the fix."""
    from .cases import log, notify, set_status
    now = clock.now(s)
    job.status, job.partner_status, job.finished_at = "finished", "done", job.finished_at or now
    job.done_by, job.done_note = by, (note or job.done_note)
    if checklist is not None:
        job.checklist = checklist
    s.add(job)
    for t in s.exec(select(Task).where(Task.job_id == job.id)).all():
        if t.status != "done":
            t.status = "done"
            s.add(t)
    if job.case_id:
        c = s.get(Case, job.case_id)
        log(s, job.case_id, by, "status", f"Job done: {job.name[:80]}" + (f" · note: {note}" if note else ""))
        open_tasks = [t for t in s.exec(select(Task).where(Task.case_id == job.case_id)).all() if t.status != "done"]
        if c and not open_tasks and c.status in ("open", "in_progress", "waiting_external"):
            set_status(s, c, "resolved_pending_confirmation", "system", "all tasks done, please confirm the fix and tell the guest")
    if notify_team:
        notify(s, _team_for_job(s, job), f"✓ {by} finished: {job.name[:90]}" + (f" ({note[:80]})" if note else ""),
               case_id=job.case_id)


def reopen_job(s: Session, job: Job, by: str) -> None:
    job.status, job.partner_status, job.finished_at = "not_started", ("accepted" if job.partner_key else "new"), None
    s.add(job)
    for t in s.exec(select(Task).where(Task.job_id == job.id)).all():
        if t.status == "done":
            t.status = "open"
            s.add(t)
    if job.case_id:
        from .cases import log
        log(s, job.case_id, by, "status", f"Job reopened: {job.name[:80]}")


def access_window(job: Job, now) -> bool:
    """Partners get entry codes only around the job's planned time."""
    if not job.scheduled_at:
        return False
    return job.scheduled_at - timedelta(hours=2) <= now <= job.scheduled_at + timedelta(hours=8)


# ------------------------------------------------------------------ password login (prototype)
def hash_password(password: str, salt: str) -> str:
    return hashlib.pbkdf2_hmac("sha256", password.encode(), bytes.fromhex(salt), 200_000).hex()


def demo_password(name: str) -> str:
    """Prototype passwords: first word of the account name + -2026, e.g. olena-2026, cleancrew-2026."""
    return f"{slug(name).split('-')[0]}-2026"


def seed_credentials(s: Session) -> None:
    """One account per company (dispatch) and per named cleaner. Runs once; existing accounts are kept."""
    if s.exec(select(PartnerCredential)).first() is not None:
        return
    for key, p in registry(s).items():
        for member in [None] + p["members"]:
            pw = demo_password(member or p["name"])
            salt = secrets.token_hex(16)
            s.add(PartnerCredential(partner_key=key, member=member, salt=salt, password_hash=hash_password(pw, salt),
                                    demo_password=pw))
    s.flush()


def check_password(s: Session, partner_key: str, member: str | None, password: str) -> bool:
    cred = s.exec(select(PartnerCredential).where(PartnerCredential.partner_key == partner_key,
                                                  PartnerCredential.member == member)).first()
    if cred is None:
        hash_password(password, "00" * 16)  # same work either way: no timing hint about which accounts exist
        return False
    return hmac.compare_digest(cred.password_hash, hash_password(password, cred.salt))
