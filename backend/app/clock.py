"""Simulated clock. The whole system reads time only from here."""
from datetime import datetime, timedelta

from sqlmodel import Session

from .models import ClockState


def state(s: Session) -> ClockState:
    st = s.get(ClockState, 1)
    if st is None:
        raise RuntimeError("clock not initialised, run seed first")
    return st


def now(s: Session) -> datetime:
    return state(s).sim_now


def set_now(s: Session, value: datetime) -> datetime:
    st = state(s)
    if value > st.sim_now:  # the clock never runs backwards
        st.sim_now = value
        s.add(st)
        s.commit()
    return st.sim_now


def advance(s: Session, seconds: float) -> datetime:
    return set_now(s, now(s) + timedelta(seconds=seconds))
