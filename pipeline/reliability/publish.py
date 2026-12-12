"""Copy the results from DuckDB into Postgres, all or nothing.

The pipeline owns these tables; the website only reads them (Prisma never
migrates them). Everything happens in ONE Postgres transaction:
  1. create empty `<table>_new` copies and fill them,
  2. drop the live tables and rename the `_new` ones into place,
  3. log the run in `pipeline_runs`.
If anything fails, the transaction rolls back and the site keeps serving
yesterday's answers. Running the same night twice gives the same tables.
"""
from dataclasses import dataclass
from datetime import date, datetime, timezone
from typing import Literal

import duckdb
import psycopg
from psycopg.types.json import Jsonb

from .load import LoadStats
from .stations import STATIONS

_TABLES = {
    "stations": """line text, station_id text, name text, position int, is_campus bool,
                   is_terminal bool, last_seen date, PRIMARY KEY (line, station_id)""",
    "answers": """line text, origin text, dest text, day_type text,
                  allow_p50_s int[], allow_p90_s int[], days_running int[], days_not_running int[],
                  ride_p50_by_hour_s int[], PRIMARY KEY (line, origin, dest, day_type)""",
    "trend": """line text, origin text, dest text, month date, allow_p50_s int, allow_p90_s int,
                days int, PRIMARY KEY (line, origin, dest, month)""",
}

_RUNS_DDL = """
CREATE TABLE IF NOT EXISTS pipeline_runs (
    id serial PRIMARY KEY, kind text, status text, started_at timestamptz, finished_at timestamptz,
    files_read int, bytes_read bigint, rows_read bigint, rows_kept bigint,
    missing_rate jsonb, window_start date, window_end date)
"""


@dataclass
class RunInfo:
    kind: str              # "nightly" or "backfill"
    started_at: datetime
    window_start: date
    window_end: date
    stats: LoadStats


def _previous_month_start(d: date) -> date:
    return date(d.year - 1, 12, 1) if d.month == 1 else date(d.year, d.month - 1, 1)


def _copy(cur: psycopg.Cursor, table: str, columns: list[str], rows) -> None:
    """Bulk insert. psycopg sends executemany() batches in pipeline mode, so this is
    fast over the network, and (unlike COPY) it also works on local Postgres emulators."""
    if not rows:
        return
    placeholders = ", ".join(["%s"] * len(columns))
    cur.executemany(f"INSERT INTO {table} ({', '.join(columns)}) VALUES ({placeholders})", rows)


def publish(con: duckdb.DuckDBPyConnection, dsn: str, run: RunInfo,
            trend_mode: Literal["replace", "merge_recent"]) -> None:
    """Publish DuckDB tables `answers`, `trend`, `station_activity` to Postgres.

    trend_mode="replace": the computed `trend` is the full history (backfill).
    trend_mode="merge_recent": keep the live trend for older months and replace
    only the previous and current month (nightly; it only has recent data).
    """
    last_seen = {(l, s): d for l, s, d in
                 con.execute("SELECT line, station_id, last_seen FROM station_activity").fetchall()}
    stations = [(s.line, s.station_id, s.name, s.position, s.is_campus, s.is_terminal,
                 last_seen.get((s.line, s.station_id))) for s in STATIONS]
    answers = con.execute("SELECT * FROM answers").fetchall()
    cutoff = _previous_month_start(run.window_end)
    if trend_mode == "merge_recent":
        trend = con.execute("SELECT * FROM trend WHERE month >= ?", [cutoff]).fetchall()
    else:
        trend = con.execute("SELECT * FROM trend").fetchall()

    with psycopg.connect(dsn) as pg, pg.cursor() as cur:  # one transaction; commits on success
        cur.execute(_RUNS_DDL)
        for table, cols in _TABLES.items():
            cur.execute(f"DROP TABLE IF EXISTS {table}_new")
            cur.execute(f"CREATE TABLE {table}_new ({cols})")

        _copy(cur, "stations_new", ["line", "station_id", "name", "position", "is_campus",
                                    "is_terminal", "last_seen"], stations)
        _copy(cur, "answers_new", ["line", "origin", "dest", "day_type", "allow_p50_s", "allow_p90_s",
                                   "days_running", "days_not_running", "ride_p50_by_hour_s"], answers)
        if trend_mode == "merge_recent" and cur.execute("SELECT to_regclass('trend')").fetchone()[0]:
            cur.execute("INSERT INTO trend_new SELECT * FROM trend WHERE month < %s", [cutoff])
        _copy(cur, "trend_new", ["line", "origin", "dest", "month", "allow_p50_s", "allow_p90_s", "days"], trend)

        # The swap. Postgres DDL is transactional, so readers see old or new, never half.
        for table in _TABLES:
            cur.execute(f"DROP TABLE IF EXISTS {table}")
            cur.execute(f"ALTER TABLE {table}_new RENAME TO {table}")
            cur.execute(f"ALTER INDEX {table}_new_pkey RENAME TO {table}_pkey")

        s = run.stats
        cur.execute("""
            INSERT INTO pipeline_runs (kind, status, started_at, finished_at, files_read, bytes_read,
                                       rows_read, rows_kept, missing_rate, window_start, window_end)
            VALUES (%s, 'ok', %s, %s, %s, %s, %s, %s, %s, %s, %s)
        """, [run.kind, run.started_at, datetime.now(timezone.utc), s.files_read, s.bytes_read,
              s.rows_read, s.rows_kept, Jsonb(s.missing_rate), run.window_start, run.window_end])
