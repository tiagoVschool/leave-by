from datetime import date

import duckdb

from fixtures import hm, trip, write_day
from reliability.load import load_stops
from reliability.trend import compute_trend


def build(tmp_path, days: dict[str, list[dict]]):
    paths = [write_day(tmp_path, d, rows) for d, rows in days.items()]
    con = duckdb.connect()
    load_stops(con, paths)
    compute_trend(con)
    return con


def every_5_min(d: str, ride_min: int) -> list[dict]:
    """Trains reach Ruggles at 6:55, 7:00, ... 10:00, each boarding Stony Brook `ride_min` earlier,
    so for every 5-minute arrival time the time to allow is exactly `ride_min`."""
    rows = []
    for arrive in range(415, 601, 5):
        rows += trip("Orange", f"{d}-{arrive}", d,
                     [("place-sbmnl", hm(arrive - ride_min)), ("place-rugg", hm(arrive))])
    return rows


def test_trend_two_months(tmp_path):
    days = {d: every_5_min(d, 12) for d in ("2026-10-06", "2026-10-07")}
    days |= {d: every_5_min(d, 20) for d in ("2026-11-03", "2026-11-04")}
    con = build(tmp_path, days)
    got = con.execute("SELECT line, origin, dest, month, allow_p50_s, allow_p90_s, days FROM trend ORDER BY month").fetchall()
    assert got == [
        ("orange", "place-sbmnl", "place-rugg", date(2026, 10, 1), 720, 720, 2),
        ("orange", "place-sbmnl", "place-rugg", date(2026, 11, 1), 1200, 1200, 2),
    ]


def test_trend_ignores_weekends_and_non_morning(tmp_path):
    days = {
        "2026-12-12": trip("Orange", "sat", "2026-12-12", [("place-sbmnl", "07:50"), ("place-rugg", "08:00")]),
        "2026-12-10": trip("Orange", "pm", "2026-12-10", [("place-sbmnl", "14:50"), ("place-rugg", "15:00")]),
    }
    con = build(tmp_path, days)
    assert con.execute("SELECT count(*) FROM trend").fetchone()[0] == 0
