"""Sanity checks that must pass before anything is published.

If any check fails, the run stops and yesterday's answers stay live: better
slightly stale answers than wrong ones.
"""
import duckdb

from .config import GRID_START_MIN, MIN_DAYS, MIN_FILE_SHARE
from .load import LoadStats
from .stations import STATIONS

EXPECTED_ANSWER_ROWS = sum(
    len([s for s in STATIONS if s.line == line]) * (len([s for s in STATIONS if s.line == line]) - 1)
    for line in ("orange", "green")
) * 3  # every ordered station pair x 3 day types = 2,940
MAX_ALLOW_S = 3 * 3600
MAX_MISSING_RATE = 0.25


class QualityError(Exception):
    pass


def check_outputs(con: duckdb.DuckDBPyConnection, stats: LoadStats, expected_files: int | None = None) -> list[str]:
    """Returns a list of problems; empty means OK to publish.

    expected_files: how many daily files the window should have; if too many
    failed to download, the answers would rest on thinner samples than they say.
    """
    problems = []
    if expected_files and stats.files_read < MIN_FILE_SHARE * expected_files:
        problems.append(f"only {stats.files_read} of {expected_files} daily files were read "
                        f"(need {MIN_FILE_SHARE:.0%})")

    rows = con.execute("SELECT count(*) FROM answers").fetchone()[0]
    if rows != EXPECTED_ANSWER_ROWS:
        problems.append(f"answers has {rows} rows, expected {EXPECTED_ANSWER_ROWS}")

    lo, hi = con.execute("SELECT min(x), max(x) FROM (SELECT unnest(allow_p90_s) AS x FROM answers)").fetchone()
    if lo is not None and (lo < 0 or hi > MAX_ALLOW_S):
        problems.append(f"time to allow out of range: {lo} to {hi} s")

    for line, rate in sorted(stats.missing_rate.items()):
        if rate > MAX_MISSING_RATE:
            problems.append(f"missing rate for {line} is {rate:.2f} (limit {MAX_MISSING_RATE})")

    # A trip that always has plenty of data: if this is thin, something upstream broke.
    i = 480 - GRID_START_MIN + 1  # DuckDB lists are 1-based
    found = con.execute("""
        SELECT days_running[?] FROM answers
        WHERE line = 'orange' AND origin = 'place-forhl' AND dest = 'place-rugg' AND day_type = 'weekday'
    """, [i]).fetchone()
    days = found[0] if found else 0
    if days < MIN_DAYS:
        problems.append(f"Forest Hills -> Ruggles, weekday 8:00 AM has only {days} running days (need {MIN_DAYS})")

    if stats.rows_kept == 0:
        problems.append("no rows kept from the input files")

    return problems
