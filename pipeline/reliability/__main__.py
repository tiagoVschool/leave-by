"""Command line entry points.

    python -m reliability nightly   [--end YYYY-MM-DD] [--cache-dir DIR] [--dry-run]
    python -m reliability backfill  [--since YYYY-MM-DD] [--cache-dir DIR] [--keep-cache] [--dry-run]

nightly:  last 365 days -> answers + this/last month's trend -> quality gate -> publish.
backfill: every month since 2019, one at a time (so memory stays small) -> full trend,
          then the nightly steps, then publish everything.
--dry-run computes everything and prints a summary instead of publishing.
The database URL comes from DATABASE_URL (or pipeline/.env, which is git-ignored).
"""
import argparse
import logging
import os
import sys
import time
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from zoneinfo import ZoneInfo

import duckdb
from dotenv import load_dotenv

from .answers import compute_answers, compute_station_activity
from .config import FIRST_SERVICE_DATE, GRID_START_MIN, LOCAL_TZ, WEEKEND_WINDOW_DAYS
from .fetch import DayFile, download, fetch_index, select_days
from .load import LoadStats, load_stops
from .publish import RunInfo, publish
from .quality import check_outputs
from .trend import compute_trend

log = logging.getLogger("reliability")
PIPELINE_DIR = Path(__file__).resolve().parents[1]

SAMPLE_TRIPS = [  # printed by --dry-run as a smell test
    ("orange", "place-forhl", "place-rugg", "weekday", 480),
    ("orange", "place-rugg", "place-dwnxg", "weekday", 540),
    ("green", "place-nuniv", "place-pktrm", "weekday", 540),
    ("green", "place-pktrm", "place-nuniv", "saturday", 600),  # weekend shutdowns hit this one hardest
]


def _today() -> date:
    return datetime.now(ZoneInfo(LOCAL_TZ)).date()


def _latest_complete_day(index: list[DayFile]) -> date:
    today = _today()
    return max(f.service_date for f in index if f.service_date < today)


def _answers_for_window(con, index: list[DayFile], end: date, cache_dir: Path) -> tuple[LoadStats, date]:
    """Load the weekend window (the longest) and compute answers + station activity."""
    start = end - timedelta(days=WEEKEND_WINDOW_DAYS - 1)
    paths = download(select_days(index, start, end, _today()), cache_dir)
    stats = load_stops(con, paths)
    compute_answers(con, end)
    compute_station_activity(con)
    return stats, start


def _print_summary(con, run: RunInfo, seconds: float) -> None:
    s = run.stats
    print(f"{run.kind}: {s.files_read:,} files, {s.bytes_read / 1e9:.2f} GB, {s.rows_read:,} rows read, "
          f"{s.rows_kept:,} kept, missing {({k: round(v, 4) for k, v in s.missing_rate.items()})}, "
          f"{seconds:.0f} s")
    for line, o, d, dt, minute in SAMPLE_TRIPS:
        i = minute - GRID_START_MIN + 1  # DuckDB lists are 1-based
        p50, p90, n = con.execute(
            "SELECT allow_p50_s[?], allow_p90_s[?], days_running[?] FROM answers "
            "WHERE line = ? AND origin = ? AND dest = ? AND day_type = ?", [i, i, i, line, o, d, dt]).fetchall()[0]
        print(f"  {o} -> {d} {dt} by {minute // 60}:{minute % 60:02d}: "
              f"usually {p50 / 60:.1f} min, bad day {p90 / 60:.1f} min, {n} days")


def _finish(con, gate_stats: LoadStats, run: RunInfo, trend_mode: str, dry_run: bool, t0: float) -> int:
    problems = check_outputs(con, gate_stats, expected_files=WEEKEND_WINDOW_DAYS)
    if problems:
        for p in problems:
            log.error("quality gate: %s", p)
        log.error("not publishing; the live data stays as it was")
        return 1
    if dry_run:
        _print_summary(con, run, time.time() - t0)
        return 0
    dsn = os.environ.get("DATABASE_URL")
    if not dsn:
        log.error("DATABASE_URL is not set (put it in pipeline/.env or the environment)")
        return 1
    publish(con, dsn, run, trend_mode)
    _print_summary(con, run, time.time() - t0)
    log.info("published")
    return 0


def nightly(args) -> int:
    t0, started = time.time(), datetime.now(timezone.utc)
    index = fetch_index()
    end = args.end or _latest_complete_day(index)
    con = duckdb.connect()
    stats, start = _answers_for_window(con, index, end, args.cache_dir)
    compute_trend(con)
    run = RunInfo("nightly", started, start, end, stats)
    return _finish(con, stats, run, "merge_recent", args.dry_run, t0)


def _month_starts(since: date, end: date):
    m = date(since.year, since.month, 1)
    while m <= end:
        yield m
        m = date(m.year + (m.month == 12), m.month % 12 + 1, 1)


def backfill(args) -> int:
    t0, started = time.time(), datetime.now(timezone.utc)
    index = fetch_index()
    end = args.end or _latest_complete_day(index)
    keep_from = end - timedelta(days=WEEKEND_WINDOW_DAYS - 1)  # files the final step needs again
    args.cache_dir.mkdir(parents=True, exist_ok=True)
    # File-backed so DuckDB can spill to disk instead of running out of memory.
    con = duckdb.connect(str(args.cache_dir / "backfill.duckdb"))
    con.execute("""CREATE OR REPLACE TABLE trend_all (line VARCHAR, origin VARCHAR, dest VARCHAR, month DATE,
                   allow_p50_s INTEGER, allow_p90_s INTEGER, days INTEGER)""")

    totals = LoadStats(0, 0, 0, 0, {})
    missing_weighted: dict[str, float] = {}
    for m in _month_starts(args.since, end):
        next_m = date(m.year + (m.month == 12), m.month % 12 + 1, 1)
        files = select_days(index, max(m, args.since), min(next_m - timedelta(days=1), end), _today())
        paths = download(files, args.cache_dir)
        s = load_stops(con, paths)
        compute_trend(con)
        con.execute("INSERT INTO trend_all SELECT * FROM trend")
        totals.files_read += s.files_read
        totals.bytes_read += s.bytes_read
        totals.rows_read += s.rows_read
        totals.rows_kept += s.rows_kept
        for line, rate in s.missing_rate.items():
            missing_weighted[line] = missing_weighted.get(line, 0.0) + rate * s.rows_kept
        if not args.keep_cache:
            for p in paths:
                if date.fromisoformat(p.stem) < keep_from:
                    p.unlink()
        log.info("%s: %d files, %s rows read (total %s, %.0f s)", m.strftime("%Y-%m"), s.files_read,
                 f"{s.rows_read:,}", f"{totals.rows_read:,}", time.time() - t0)
    if totals.rows_kept:
        totals.missing_rate = {k: v / totals.rows_kept for k, v in missing_weighted.items()}

    window_stats, _ = _answers_for_window(con, index, end, args.cache_dir)
    con.execute("CREATE OR REPLACE TABLE trend AS SELECT * FROM trend_all")
    run = RunInfo("backfill", started, args.since, end, totals)
    return _finish(con, window_stats, run, "replace", args.dry_run, t0)


def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    load_dotenv(PIPELINE_DIR / ".env")
    parser = argparse.ArgumentParser(prog="python -m reliability")
    sub = parser.add_subparsers(dest="command", required=True)
    for name, fn in (("nightly", nightly), ("backfill", backfill)):
        p = sub.add_parser(name)
        p.set_defaults(fn=fn)
        p.add_argument("--end", type=date.fromisoformat, help="last service date to use (default: yesterday)")
        p.add_argument("--cache-dir", type=Path, default=PIPELINE_DIR / ".cache")
        p.add_argument("--dry-run", action="store_true", help="compute and print, don't publish")
        if name == "backfill":
            p.add_argument("--since", type=date.fromisoformat, default=FIRST_SERVICE_DATE)
            p.add_argument("--keep-cache", action="store_true", help="keep downloaded month files")
    args = parser.parse_args()
    sys.exit(args.fn(args))


if __name__ == "__main__":
    main()
