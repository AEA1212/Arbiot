"""Team-owned knowledge, data access and rule settings."""
import pytest
from fastapi import HTTPException
from sqlmodel import select

from app import settings as cfg
from app.api import team_tools
from app.models import Case, Knowledge
from app.rules import engine as rules


def test_knowledge_belongs_to_city_pm_and_guest_comm(s):
    k = s.exec(select(Knowledge).where(Knowledge.title == "Studio 11: door and keypad")).first()
    assert set(k.owner_teams) == {"property_management_de", "guest_comm_de_at"}
    v = s.exec(select(Knowledge).where(Knowledge.title == "Hofgarten: smoke detectors")).first()
    assert "property_management_at" in v.owner_teams and "property_management_de" not in v.owner_teams


def test_team_knowledge_view_is_scoped(s):
    de = {e["title"] for e in team_tools.team_knowledge("property_management_de", s)["entries"]}
    at = {e["title"] for e in team_tools.team_knowledge("property_management_at", s)["entries"]}
    assert "Studio 11: door and keypad" in de and "Studio 11: door and keypad" not in at
    assert "1937" not in str(team_tools.team_knowledge("property_management_de", s))   # codes stay in the vault


def test_rule_setting_changes_backend_behaviour(s):
    team_tools.setting_update("lock_battery.warn_pct", team_tools.SettingIn(team="property_management_de", value=5), s)
    rules.run_all(s)
    assert not any("battery" in c.title.lower() for c in s.exec(select(Case)).all())   # 9% is no longer "low"
    cfg.update(s, "lock_battery.warn_pct", 20, "test")
    rules.run_all(s)
    assert any("battery" in c.title.lower() for c in s.exec(select(Case)).all())


def test_rule_owned_by_other_team_is_read_only(s):
    with pytest.raises(HTTPException) as e:
        team_tools.setting_update("double_booking.enabled", team_tools.SettingIn(team="finops", value=False), s)
    assert e.value.status_code == 403


def test_data_access_per_team(s):
    assert {t["key"] for t in team_tools.team_data_tables("finops")} == {"reservations", "money", "events"}
    with pytest.raises(HTTPException):
        team_tools.team_data("finops", "locks", s)
    locks = team_tools.team_data("property_management_at", "locks", s)
    assert all("Lindenhof" not in r[0] for r in locks["rows"])      # Vienna team sees Vienna locks only


def test_sla_setting_applies_to_routing(s):
    from app import routing
    cfg.update(s, "sla.high_minutes", 60, "test")
    assert routing.SLA["high"].total_seconds() == 3600
    cfg.update(s, "sla.high_minutes", 120, "test")


def test_schedule_shows_shifts_and_team_items(s):
    from app.rules import engine as rules_engine
    rules_engine.run_all(s)
    sat = team_tools.team_schedule("property_management_de", "2026-11-28", 3, s)["days"][0]
    assert any(sh["person"] == "Sophie Wendt" and sh["kind"] == "oncall" for sh in sat["shifts"])
    kinds = {i["kind"] for i in sat["items"]}
    assert {"arrival", "cleaning", "task"} <= kinds                    # Daniel arrives, departure cleans, battery task
    assert all("Hofgarten" not in i["detail"] for i in sat["items"])   # Berlin team: Berlin flats only
    gc = team_tools.team_schedule("guest_comm_de_at", "2026-11-28", 1, s)["days"][0]
    assert [sh["person"] for sh in gc["shifts"]][:3] == ["Marek Nowak", "Lena Hartmann", "Tomás Ribeiro"]


def test_occupancy_per_team(s):
    de = team_tools.team_occupancy("property_management_de", "2026-11-28", 14, s)
    assert {f["city"] for f in de["flats"]} == {"Berlin"}
    kb = next(f for f in de["flats"] if f["name"] == "Kanalblick Work and Stay")
    assert kb["lanes"] == 2 and sum(st["overlap"] for st in kb["stays"]) == 2     # S08 double booking on two rows
    assert de["summary"]["double_bookings"] >= 1
    loft = next(f for f in de["flats"] if f["name"] == "Kanalblick Loft")
    assert any(t["day"] == 0 for t in loft["turnovers"])                          # Tobias out, Carlos in on Saturday
    assert team_tools.team_occupancy("finops", "2026-11-28", 14, s)["color_by"] == "payment"
    with pytest.raises(HTTPException):
        team_tools.team_occupancy("guest_experience", None, 14, s)


def test_finance_sheet_is_finops_only_and_adds_up(s):
    f = team_tools.team_finance("finops", s)
    assert len(f["bookings"]) == 95
    b = next(x for x in f["bookings"] if x["id"] == "rsv-198d6c3f0eda")       # Daniel: awaiting charge, nothing paid
    assert b["outstanding"] == b["total"] and b["paid"] == 0
    carlos = next(x for x in f["bookings"] if x["id"] == "rsv-7d4f21c4d58c")
    assert "Garage space" in carlos["extras_detail"]
    for x in f["bookings"]:
        assert x["outstanding"] >= 0 and x["total"] >= x["commission"]
    with pytest.raises(HTTPException):
        team_tools.team_finance("guest_comm_de_at", s)


def test_data_tables_flag_unsettled_rows(s):
    from app.rules import engine as rules_engine
    rules_engine.run_all(s)
    res = team_tools.team_data("finops", "reservations", s)
    assert len(res["status"]) == len(res["rows"])
    daniel = res["rows"].index(next(r for r in res["rows"] if r[0] == "rsv-198d6c3f0eda"))
    assert res["status"][daniel] == "awaiting"                       # arrives tonight, not charged yet
    assert set(res["legend"]) <= set(team_tools.UNSETTLED)
    locks = team_tools.team_data("property_management_de", "locks", s)
    i = next(k for k, r in enumerate(locks["rows"]) if r[0] == "Lindenhof 11")
    assert locks["status"][i] == "low"                               # 9% battery
