import duckdb

from reliability.load import LoadStats
from reliability.quality import check_outputs

GOOD_STATS = LoadStats(files_read=180, bytes_read=300_000_000, rows_read=8_000_000, rows_kept=4_000_000,
                       missing_rate={"orange": 0.0, "green": 0.07})


def make_answers(rows: int = 2940, p90: int = 900, fh_days: int = 60) -> duckdb.DuckDBPyConnection:
    """An `answers` table shaped like the real one: `rows - 1` filler rows plus Forest Hills -> Ruggles."""
    con = duckdb.connect()
    con.execute(f"""
        CREATE TABLE answers AS
        SELECT 'orange' AS line, 'o' || i AS origin, 'd' AS dest, 'weekday' AS day_type,
               list_transform(range(1380), lambda x: 600)::INTEGER[] AS allow_p50_s,
               list_transform(range(1380), lambda x: {p90})::INTEGER[] AS allow_p90_s,
               list_transform(range(1380), lambda x: 60)::INTEGER[] AS days_running,
               list_transform(range(1380), lambda x: 0)::INTEGER[] AS days_not_running,
               list_transform(range(23), lambda x: 600)::INTEGER[] AS ride_p50_by_hour_s
        FROM range({rows - 1}) t(i)
        UNION ALL
        SELECT 'orange', 'place-forhl', 'place-rugg', 'weekday',
               list_transform(range(1380), lambda x: 600)::INTEGER[],
               list_transform(range(1380), lambda x: 900)::INTEGER[],
               list_transform(range(1380), lambda x: {fh_days})::INTEGER[],
               list_transform(range(1380), lambda x: 0)::INTEGER[],
               list_transform(range(23), lambda x: 600)::INTEGER[]
    """)
    return con


def test_clean_outputs_pass():
    assert check_outputs(make_answers(), GOOD_STATS) == []


def test_wrong_row_count():
    problems = check_outputs(make_answers(rows=2000), GOOD_STATS)
    assert problems == ["answers has 2000 rows, expected 2940"]


def test_negative_time_to_allow():
    assert check_outputs(make_answers(p90=-5), GOOD_STATS) == ["time to allow out of range: -5 to 900 s"]


def test_time_to_allow_over_3_hours():
    assert check_outputs(make_answers(p90=10801), GOOD_STATS) == ["time to allow out of range: 900 to 10801 s"]


def test_missing_rate_too_high():
    stats = LoadStats(180, 1, 1, 1, {"orange": 0.0, "green": 0.31})
    assert check_outputs(make_answers(), stats) == ["missing rate for green is 0.31 (limit 0.25)"]


def test_forest_hills_ruggles_thin():
    assert check_outputs(make_answers(fh_days=3), GOOD_STATS) == [
        "Forest Hills -> Ruggles, weekday 8:00 AM has only 3 running days (need 15)"]


def test_no_rows_kept():
    stats = LoadStats(180, 1, 1, 0, {"orange": 0.0, "green": 0.0})
    assert check_outputs(make_answers(), stats) == ["no rows kept from the input files"]


def test_too_few_files_read():
    stats = LoadStats(150, 1, 1, 1, {"orange": 0.0, "green": 0.0})
    assert check_outputs(make_answers(), stats, expected_files=180) == [
        "only 150 of 180 daily files were read (need 95%)"]
