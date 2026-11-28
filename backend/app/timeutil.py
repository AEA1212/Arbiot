"""All timestamps are stored as naive Europe/Berlin local datetimes."""
from datetime import date, datetime, time, timedelta
from zoneinfo import ZoneInfo

BERLIN = ZoneInfo("Europe/Berlin")


def parse_dt(value: str | None) -> datetime | None:
    if not value:
        return None
    dt = datetime.fromisoformat(value)
    if dt.tzinfo is not None:
        dt = dt.astimezone(BERLIN).replace(tzinfo=None)
    return dt


def combine(day: str | date, hhmm: str | None, default: str = "00:00") -> datetime:
    d = date.fromisoformat(day) if isinstance(day, str) else day
    h, m = (hhmm or default).split(":")[:2]
    return datetime.combine(d, time(int(h), int(m)))


def fmt(dt: datetime | None) -> str | None:
    return dt.strftime("%Y-%m-%dT%H:%M") if dt else None


def human(dt: datetime | None) -> str:
    return dt.strftime("%a %d.%m. %H:%M") if dt else "-"


__all__ = ["BERLIN", "parse_dt", "combine", "fmt", "human", "timedelta", "datetime"]
