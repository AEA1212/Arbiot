"""Which team gets a case, who is on duty, and when it is due (SLA).

Schedules are taken from people.json (availability texts) for the demo week.
"""
from datetime import datetime, timedelta

TEAMS = {
    "guest_comm_de_at": {"label": "Guest Communication", "days": range(0, 7), "start": 7, "end": 23,
                          "oncall": "Marek Nowak", "oncall_note": "night phone 23:00-07:00"},
    "property_management_de": {"label": "Property Management Berlin", "days": range(0, 5), "start": 8, "end": 18,
                                "oncall": "Sophie Wendt", "oncall_note": "on call this weekend, has car + spare keys"},
    "property_management_at": {"label": "Property Management Wien", "days": range(0, 5), "start": 8, "end": 18,
                                "oncall": "Katharina Gruber", "oncall_note": "on call this weekend"},
    "guest_experience": {"label": "Guest Experience", "days": range(0, 5), "start": 9, "end": 18, "oncall": None},
    "central_ops": {"label": "Central Ops", "days": range(0, 6), "start": 8, "end": 20, "oncall": None},
    "finops": {"label": "FinOps", "days": range(0, 5), "start": 9, "end": 17, "oncall": None},
}
PARTNERS = {"cleaning_partner", "technician"}

# on-call (phone) windows for the calendar, from people.json: (person, weekdays, start_hour, end_hour; >24 = next morning)
ONCALL = {
    "guest_comm_de_at": [("Marek Nowak", {4, 5, 6}, 23, 31), ("Night phone (rota)", {0, 1, 2, 3}, 23, 31)],
    "property_management_de": [("Sophie Wendt", {5, 6}, 0, 24)],
    "property_management_at": [("Katharina Gruber", {5, 6}, 0, 24)],
}

# person -> list of (weekdays, start_hour, end_hour) when working at a desk (on-call people are in TEAMS)
SCHEDULE = {
    "Lena Hartmann": [({5, 6}, 7, 15)],
    "Tomás Ribeiro": [(set(range(7)), 15, 23)],
    "Aylin Demir": [(set(range(5)), 7, 15)],
    "Jonas Albrecht": [(set(range(5)), 8, 18)],
    "Katharina Gruber": [(set(range(5)), 8, 18)],
    "Stefan Huber": [(set(range(5)), 8, 18)],
    "Priya Menon": [(set(range(5)), 9, 18)],
    "Felix Brandt": [({5}, 9, 17)],
    "Nadia Rossi": [(set(range(5)), 9, 17)],
}
PERSON_TEAM = {
    "Lena Hartmann": "guest_comm_de_at", "Tomás Ribeiro": "guest_comm_de_at", "Aylin Demir": "guest_comm_de_at",
    "Marek Nowak": "guest_comm_de_at", "Jonas Albrecht": "property_management_de", "Sophie Wendt": "property_management_de",
    "Katharina Gruber": "property_management_at", "Stefan Huber": "property_management_at", "Priya Menon": "guest_experience",
    "Felix Brandt": "central_ops", "Nadia Rossi": "finops",
}

CATEGORIES = {
    # category: (team or "pm" for the city's property management, default priority)
    "access": ("guest_comm_de_at", "urgent"),
    "guest_request": ("guest_comm_de_at", "medium"),
    "info": ("guest_comm_de_at", "low"),
    "late_checkout": ("guest_comm_de_at", "medium"),
    "early_checkin": ("guest_comm_de_at", "medium"),
    "cleanliness": ("guest_comm_de_at", "high"),
    "repair": ("pm", "high"),
    "heating": ("pm", "high"),
    "wifi": ("pm", "high"),
    "building": ("pm", "high"),
    "noise": ("pm", "high"),
    "house_rules": ("pm", "medium"),
    "owner": ("pm", "medium"),
    "pests": ("pm", "urgent"),
    "health_safety": ("pm", "urgent"),
    "compensation": ("guest_experience", "medium"),
    "damage": ("guest_experience", "medium"),
    "review": ("guest_experience", "high"),
    "relocation": ("central_ops", "high"),
    "availability": ("central_ops", "medium"),
    "double_booking": ("central_ops", "urgent"),
    "extension": ("central_ops", "medium"),
    "payment": ("finops", "medium"),
    "refund": ("finops", "medium"),
}
SLA = {"urgent": timedelta(minutes=15), "high": timedelta(hours=2), "medium": timedelta(hours=8), "low": timedelta(hours=24)}
PRIORITY_ORDER = {"urgent": 0, "high": 1, "medium": 2, "low": 3}


def team_for(category: str, city: str | None) -> str:
    team, _ = CATEGORIES.get(category, ("guest_comm_de_at", "medium"))
    if team == "pm":
        return "property_management_at" if (city or "").lower() in ("wien", "vienna") else "property_management_de"
    return team


def default_priority(category: str) -> str:
    return CATEGORIES.get(category, ("", "medium"))[1]


def _in_window(now: datetime, days, start: int, end: int) -> bool:
    h = now.hour + now.minute / 60
    if now.weekday() in days and start <= h < min(end, 24):
        return True
    if end > 24:  # night shift spilling into the next morning
        prev = (now.weekday() - 1) % 7
        return prev in days and h < end - 24
    return False


def is_open(team: str, now: datetime) -> bool:
    t = TEAMS.get(team)
    return bool(t) and _in_window(now, t["days"], t["start"], t["end"])


def on_duty(team: str, now: datetime) -> list[str]:
    return [p for p, windows in SCHEDULE.items() if PERSON_TEAM.get(p) == team
            and any(_in_window(now, d, a, b) for d, a, b in windows)]


def next_open(team: str, now: datetime) -> datetime:
    t = now.replace(minute=0, second=0, microsecond=0)
    for _ in range(24 * 8):
        t += timedelta(hours=1)
        if is_open(team, t):
            return t
    return now + timedelta(days=1)


def due_at(team: str, priority: str, now: datetime) -> datetime:
    if priority == "urgent" or team not in TEAMS or is_open(team, now):
        return now + SLA[priority]
    return next_open(team, now) + SLA[priority]


def responder(team: str, priority: str, now: datetime) -> tuple[str | None, str]:
    """Who should look now, and through which channel ('dashboard' or 'phone')."""
    people = on_duty(team, now)
    if people:
        return people[0], "dashboard"
    t = TEAMS.get(team, {})
    if priority in ("urgent",) and t.get("oncall"):
        return t["oncall"], "phone"
    if priority == "urgent" and team != "guest_comm_de_at":
        # nobody on duty and no on-call: Guest Communication (or its night phone) carries it
        return responder("guest_comm_de_at", priority, now)
    return None, "dashboard"
