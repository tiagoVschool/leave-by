from datetime import date

import duckdb

from fixtures import trip, write_day
from reliability.load import load_stops


def load(tmp_path, days: dict[str, list[dict]]):
    paths = [write_day(tmp_path, d, rows) for d, rows in days.items()]
    con = duckdb.connect()
    stats = load_stops(con, paths)
    return con, stats


def q(con, sql):
    return con.execute(sql).fetchall()


def test_times_are_service_day_seconds(tmp_path):
    con, _ = load(tmp_path, {"2026-12-10": trip("Orange", "t1", "2026-12-10",
                                                [("place-sbmnl", "07:50"), ("place-rugg", "07:58"),
                                                 ("place-masta", "25:10")])})
    got = dict(q(con, "SELECT station_id, arr_s FROM stops"))
    assert got["place-rugg"] == 28680
    assert got["place-masta"] == 90600


def test_clock_change_day_uses_wall_clock(tmp_path):
    days = {d: trip("Orange", f"t{d}", d, [("place-sbmnl", "07:50"), ("place-rugg", "08:00")])
            for d in ("2026-11-01", "2026-03-08")}
    con, _ = load(tmp_path, days)
    got = q(con, "SELECT service_date, arr_s FROM stops WHERE station_id = 'place-rugg' ORDER BY 1")
    assert got == [(date(2026, 3, 8), 28800), (date(2026, 11, 1), 28800)]


def test_missing_middle_stop_interpolated(tmp_path):
    con, _ = load(tmp_path, {"2026-12-10": trip("Orange", "t1", "2026-12-10",
                                                [("place-sbmnl", "07:40"), ("place-jaksn", None),
                                                 ("place-rcmnl", "07:50")])})
    assert q(con, "SELECT arr_s FROM stops WHERE station_id = 'place-jaksn'") == [(27900,)]


def test_missing_end_stop_dropped(tmp_path):
    d = "2026-12-10"
    stops = ["place-sbmnl", "place-jaksn", "place-rcmnl", "place-rugg"]
    gappy = trip("Orange", "t1", d, list(zip(stops, ["07:40", "07:45", "07:50", None])))
    # A second, complete trip keeps the day under the 20% heavy-gap limit (1 of 8 rows missing).
    complete = trip("Orange", "t2", d, list(zip(stops, ["08:40", "08:45", "08:50", "08:55"])))
    con, _ = load(tmp_path, {d: gappy + complete})
    assert q(con, "SELECT station_id FROM stops WHERE trip_id = 't1' ORDER BY seq") == [
        ("place-sbmnl",), ("place-jaksn",), ("place-rcmnl",)]


def test_terminal_boards_at_next_move_minus_60(tmp_path):
    con, _ = load(tmp_path, {"2026-12-10": trip("Orange", "t1", "2026-12-10",
                                                [("place-forhl", "07:30"), ("place-grnst", "07:37"),
                                                 ("place-sbmnl", "07:40")])})
    got = {s: (a, b) for s, a, b in q(con, "SELECT station_id, arr_s, board_s FROM stops")}
    assert got["place-forhl"] == (27000, 27300)        # board 07:35 = next move 07:36 - 60 s
    assert got["place-grnst"][1] == got["place-grnst"][0]  # non-terminal: board = arrival


def test_filters_routes_and_stations(tmp_path):
    d = "2026-12-10"
    rows = (trip("Red", "r1", d, [("place-pktrm", "08:00"), ("place-dwnxg", "08:02")])
            + trip("Green-B", "b1", d, [("place-kencl", "08:00"), ("place-coecl", "08:05")])
            + trip("Green-E", "e1", d, [("place-unsqu", "08:00"), ("place-lech", "08:04")])
            + trip("Green-D", "d1", d, [("place-pktrm", "08:00"), ("place-gover", "08:02")]))
    con, _ = load(tmp_path, {d: rows})
    got = set(q(con, "SELECT route_id, station_id, line FROM stops"))
    assert got == {
        ("Green-B", "place-coecl", "green"),
        ("Green-E", "place-lech", "green"),
        ("Green-D", "place-pktrm", "green"),
        ("Green-D", "place-gover", "green"),
    }


def test_day_types_and_holidays(tmp_path):
    days = {d: trip("Orange", f"t{d}", d, [("place-sbmnl", "07:50"), ("place-rugg", "08:00")])
            for d in ("2026-12-10", "2026-12-12", "2026-12-13", "2026-12-25")}
    con, _ = load(tmp_path, days)
    got = q(con, "SELECT DISTINCT service_date, day_type FROM stops ORDER BY 1")
    assert got == [(date(2026, 12, 10), "weekday"), (date(2026, 12, 12), "saturday"),
                   (date(2026, 12, 13), "sunday")]


def test_heavy_gap_line_day_dropped(tmp_path):
    d = "2026-12-10"
    # Each Green trip's first stop is missing and can't be filled: 1 of 3 rows = 33% > 20%.
    green = [r for i in range(3) for r in trip("Green-E", f"e{i}", d,
                                                [("place-nuniv", None), ("place-symcl", "08:00"),
                                                 ("place-prmnl", "08:02")])]
    orange = trip("Orange", "o1", d, [("place-sbmnl", "07:50"), ("place-rugg", "08:00")])
    con, _ = load(tmp_path, {d: green + orange})
    assert q(con, "SELECT line, count(*) FROM stops GROUP BY 1") == [("orange", 2)]


def test_stats(tmp_path):
    d = "2026-12-10"
    rows = (trip("Red", "r1", d, [("place-pktrm", "08:00"), ("place-dwnxg", "08:02")])
            + trip("Green-E", "e1", d, [("place-nuniv", "08:00"), ("place-symcl", None),
                                        ("place-prmnl", "08:04"), ("place-coecl", "08:06")])
            + trip("Orange", "o1", d, [("place-sbmnl", "07:50"), ("place-rugg", "08:00")]))
    _, stats = load(tmp_path, {d: rows})
    assert stats.files_read == 1
    assert stats.bytes_read > 0
    assert stats.rows_read == 8
    assert stats.rows_kept == 6
    assert stats.missing_rate == {"orange": 0.0, "green": 0.25}


def test_same_trip_id_on_two_branches_kept_apart(tmp_path):
    # Real LAMP data reuses a trip_id across Green branches for different trains.
    d = "2026-12-10"
    rows = (trip("Green-D", "x", d, [("place-pktrm", "08:00"), ("place-gover", None), ("place-haecl", "08:04")])
            + trip("Green-E", "x", d, [("place-pktrm", "08:30"), ("place-gover", "08:32")]))
    con, _ = load(tmp_path, {d: rows})
    got = q(con, "SELECT route_id, arr_s FROM stops WHERE station_id = 'place-gover' ORDER BY 1")
    assert got == [("Green-D", 28920), ("Green-E", 30720)]   # D's gap filled from D's own stops (08:02)


def test_duplicate_station_rows_keep_the_timed_one(tmp_path):
    d = "2026-12-10"
    rows = trip("Orange", "t1", d, [("place-sbmnl", "07:50"), ("place-rugg", "08:00")])
    rows.append(dict(rows[1], stop_timestamp=None, move_timestamp=None))  # same stop again, no time
    con, _ = load(tmp_path, {d: rows})
    assert q(con, "SELECT station_id, arr_s FROM stops ORDER BY seq") == [("place-sbmnl", 28200), ("place-rugg", 28800)]


def test_repeated_sequence_number_does_not_crash(tmp_path):
    d = "2026-12-10"
    rows = trip("Green-C", "t1", d, [("place-gover", "08:00"), ("place-pktrm", None), ("place-boyls", "08:06")])
    rows[1]["stop_sequence"] = rows[0]["stop_sequence"]  # two stations share one seq number
    rows += trip("Green-C", "t2", d, [("place-gover", "09:00"), ("place-pktrm", "09:02"),
                                      ("place-boyls", "09:04"), ("place-armnl", "09:06")])  # stay under heavy-gap limit
    con, _ = load(tmp_path, {d: rows})  # must not raise
    assert ("place-boyls", 29160) in q(con, "SELECT station_id, arr_s FROM stops")
