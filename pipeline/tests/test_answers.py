from datetime import date, timedelta

import duckdb

from fixtures import hm, trip, write_day
from reliability.answers import compute_answers, compute_station_activity
from reliability.config import GRID_START_MIN
from reliability.load import day_type, load_stops

I_8AM = 480 - GRID_START_MIN
END = date(2026, 12, 10)  # a Thursday


def build(tmp_path, days: dict[str, list[dict]], end: date = END):
    paths = [write_day(tmp_path, d, rows) for d, rows in days.items()]
    con = duckdb.connect()
    load_stops(con, paths)
    compute_answers(con, end=end)
    return con


def row(con, line, origin, dest, dt) -> dict:
    cur = con.execute("SELECT * FROM answers WHERE line = ? AND origin = ? AND dest = ? AND day_type = ?",
                      [line, origin, dest, dt])
    cols = [c[0] for c in cur.description]
    return dict(zip(cols, cur.fetchone()))


def weekdays_ending(end: date, n: int) -> list[str]:
    out, d = [], end
    while len(out) < n:
        if day_type(d) == "weekday":
            out.append(d.isoformat())
        d -= timedelta(days=1)
    return out


def sb_to_rugg(trip_id, d, board, arrive):
    return trip("Orange", trip_id, d, [("place-sbmnl", board), ("place-rugg", arrive)])


def test_percentiles_over_days(tmp_path):
    # On day k the only train boards Stony Brook (10+k) min before 8:00 and reaches Ruggles at 7:58.
    days = {d: sb_to_rugg(f"t{k}", d, hm(480 - (10 + k)), "07:58")
            for k, d in enumerate(weekdays_ending(END, 10))}
    r = row(build(tmp_path, days), "orange", "place-sbmnl", "place-rugg", "weekday")
    assert r["allow_p50_s"][I_8AM] == 14 * 60
    assert r["allow_p90_s"][I_8AM] == 18 * 60
    assert (r["days_running"][I_8AM], r["days_not_running"][I_8AM]) == (10, 0)


def test_latest_train_before_t_is_used(tmp_path):
    d = "2026-12-10"
    days = {d: sb_to_rugg("t1", d, "07:35", "07:50") + sb_to_rugg("t2", d, "07:50", "08:05")}
    r = row(build(tmp_path, days), "orange", "place-sbmnl", "place-rugg", "weekday")
    assert r["allow_p50_s"][I_8AM] == 25 * 60


def test_not_running_after_hour_gap(tmp_path):
    d = "2026-12-10"
    r = row(build(tmp_path, {d: sb_to_rugg("t1", d, "06:30", "06:40")}),
            "orange", "place-sbmnl", "place-rugg", "weekday")
    assert (r["days_running"][I_8AM], r["days_not_running"][I_8AM]) == (0, 1)       # 80 min gap
    i_730 = 450 - GRID_START_MIN
    assert (r["days_running"][i_730], r["days_not_running"][i_730]) == (1, 0)       # 50 min gap


def test_day_without_pair_trains_is_not_running(tmp_path):
    d = "2026-12-10"
    other = trip("Orange", "t1", d, [("place-grnst", "08:00"), ("place-jaksn", "08:05")])
    r = row(build(tmp_path, {d: other}), "orange", "place-sbmnl", "place-rugg", "weekday")
    assert sum(r["days_running"]) == 0
    assert set(r["days_not_running"]) == {1}


def test_any_green_branch_counts(tmp_path):
    d = "2026-12-10"
    days = {d: trip("Green-D", "d1", d, [("place-coecl", "08:00"), ("place-pktrm", "08:06")])}
    r = row(build(tmp_path, days), "green", "place-coecl", "place-pktrm", "weekday")
    assert r["days_running"][480 + 6 - GRID_START_MIN] == 1


def test_after_midnight_arrival(tmp_path):
    d = "2026-12-10"
    r = row(build(tmp_path, {d: sb_to_rugg("t1", d, "25:00", "25:05")}),
            "orange", "place-sbmnl", "place-rugg", "weekday")
    assert r["days_running"][1510 - GRID_START_MIN] == 1


def test_weekend_window_is_a_year(tmp_path):
    # Weekend shutdowns (no Green trains through the central subway on 10 of 23 Saturdays
    # in late 2026) left too few normal weekend days in 180; a year holds about 38.
    # 2026-05-30 (Sat) is 194 days before END: inside. 2025-12-06 (Sat) is 369 days: outside.
    days = {d: sb_to_rugg(f"t{d}", d, "07:45", "07:55") for d in ("2026-05-30", "2025-12-06")}
    sat = row(build(tmp_path, days), "orange", "place-sbmnl", "place-rugg", "saturday")
    assert sat["days_running"][I_8AM] == 1


def test_windows(tmp_path):
    # 2026-09-01 (Tue) is 100 days before END: outside the 90-day weekday window.
    # 2026-08-29 (Sat) is 103 days before: inside the weekend window.
    days = {d: sb_to_rugg(f"t{d}", d, "07:45", "07:55") for d in ("2026-09-01", "2026-08-29")}
    con = build(tmp_path, days)
    wk = row(con, "orange", "place-sbmnl", "place-rugg", "weekday")
    sat = row(con, "orange", "place-sbmnl", "place-rugg", "saturday")
    assert (wk["days_running"][I_8AM], wk["days_not_running"][I_8AM]) == (0, 0)
    assert sat["days_running"][I_8AM] == 1


def test_all_pairs_present(tmp_path):
    d = "2026-12-10"
    con = build(tmp_path, {d: sb_to_rugg("t1", d, "07:45", "07:55")})
    assert con.execute("SELECT count(*) FROM answers").fetchone()[0] == (20 * 19 + 25 * 24) * 3
    r = row(con, "green", "place-nuniv", "place-pktrm", "sunday")  # no data at all: zeros
    assert len(r["allow_p90_s"]) == 1380 and set(r["days_running"]) == {0}


def test_ride_median_by_hour(tmp_path):
    d = "2026-12-10"
    days = {d: sb_to_rugg("t1", d, "08:00", "08:10") + sb_to_rugg("t2", d, "08:10", "08:21")
            + sb_to_rugg("t3", d, "08:20", "08:35")}
    r = row(build(tmp_path, days), "orange", "place-sbmnl", "place-rugg", "weekday")
    assert len(r["ride_p50_by_hour_s"]) == 23
    assert r["ride_p50_by_hour_s"][8 - 4] == 660


def test_station_activity_last_seen(tmp_path):
    def many(d, stops, n=25):  # n trains on one day
        return [r for k in range(n) for r in trip("Green-E", f"{d}-{k}", d, [(s, hm(480 + k * 5 + i)) for i, s in enumerate(stops)])]
    days = {
        "2026-09-01": many("2026-09-01", ["place-nuniv", "place-symcl"]),
        # December: Symphony has only one stray record, far below a served station's ~230 a day.
        "2026-12-10": many("2026-12-10", ["place-nuniv", "place-prmnl"])
                      + trip("Green-E", "stray", "2026-12-10", [("place-symcl", "09:00")]),
    }
    con = build(tmp_path, days)
    compute_station_activity(con)
    seen = {(l, s): d for l, s, d in con.execute("SELECT line, station_id, last_seen FROM station_activity").fetchall()}
    assert seen[("green", "place-symcl")] == date(2026, 9, 1)
    assert seen[("green", "place-nuniv")] == date(2026, 12, 10)
    assert seen[("orange", "place-ogmnl")] is None
    assert len(seen) == 45


def test_same_trip_id_on_two_branches_not_paired(tmp_path):
    d = "2026-12-10"
    e_rows = trip("Green-E", "x", d, [("place-spmnl", "08:05")])
    e_rows[0]["stop_sequence"] = 20  # later in sequence than the D train's North Station stop (10)
    days = {d: trip("Green-D", "x", d, [("place-north", "08:00")]) + e_rows}
    r = row(build(tmp_path, days), "green", "place-north", "place-spmnl", "weekday")
    assert sum(r["days_running"]) == 0


def test_impossible_rides_ignored(tmp_path):
    d = "2026-12-10"
    days = {d: sb_to_rugg("backwards", d, "09:00", "07:58")      # arrives before it boards
               + sb_to_rugg("too_long", d, "05:00", "07:59")}    # 3-hour "ride" from a reused trip id
    r = row(build(tmp_path, days), "orange", "place-sbmnl", "place-rugg", "weekday")
    assert (r["days_running"][I_8AM], r["days_not_running"][I_8AM]) == (0, 1)
    assert min(r["allow_p90_s"]) >= 0
