"""Turn raw LAMP Parquet files into one clean table: `stops`.

Each row is one train (trip) stopping at one of our stations on one service
day. Times become "seconds since local midnight of the service date", so a
1:10 AM train after Friday's service is 90,600 s. Each step below is one
numbered rule from the plan (Task 3), so the SQL can be read top to bottom.

Output table:
    stops(service_date DATE, day_type VARCHAR, line VARCHAR, route_id VARCHAR,
          trip_id VARCHAR, station_id VARCHAR, seq INTEGER, arr_s INTEGER, board_s INTEGER)

    arr_s   = when the train stopped at the station
    board_s = the latest moment you can be on the platform and still board it
              (same as arr_s, except at end-of-line stations; see rule 5)
"""
from dataclasses import dataclass
from datetime import date
from pathlib import Path

import duckdb
import holidays

from .config import HEAVY_GAP_RATE, LOCAL_TZ, TERMINAL_BOARD_OFFSET_S
from .stations import LINE_ROUTES, STATIONS

# US federal holidays plus Massachusetts ones (Patriots' Day...). The MBTA runs
# special schedules on these, so they would skew the "normal day" answers.
_HOLIDAYS = holidays.US(subdiv="MA", years=range(2019, 2031))


def day_type(d: date) -> str | None:
    """'weekday', 'saturday' or 'sunday'; None for holidays (left out entirely)."""
    if d in _HOLIDAYS:
        return None
    return {5: "saturday", 6: "sunday"}.get(d.weekday(), "weekday")


@dataclass
class LoadStats:
    files_read: int
    bytes_read: int
    rows_read: int                 # every row in the files, all lines
    rows_kept: int                 # rows in `stops`
    missing_rate: dict[str, float]  # per line: share of our rows with no timestamp, before gap filling


def _sql_list(paths: list[Path]) -> str:
    return "[" + ", ".join("'" + p.as_posix().replace("'", "''") + "'" for p in paths) + "]"


def load_stops(con: duckdb.DuckDBPyConnection, paths: list[Path]) -> LoadStats:
    con.execute(f"SET TimeZone = '{LOCAL_TZ}'")

    # 1. Read only the columns we use.
    if paths:
        con.execute(f"""
            CREATE OR REPLACE TEMP TABLE raw AS
            SELECT service_date, route_id, trip_id, parent_station, stop_sequence,
                   stop_timestamp, move_timestamp
            FROM read_parquet({_sql_list(paths)})
        """)
    else:
        con.execute("""
            CREATE OR REPLACE TEMP TABLE raw (service_date BIGINT, route_id VARCHAR, trip_id VARCHAR,
                parent_station VARCHAR, stop_sequence BIGINT, stop_timestamp BIGINT, move_timestamp BIGINT)
        """)
    rows_read = con.execute("SELECT count(*) FROM raw").fetchone()[0]

    # 2. Keep our lines' trains at our stations. A Green train of any branch
    #    counts at an E-route station (design doc 6.2).
    #    Real data quirks: the same trip_id can appear on two Green branches for
    #    different trains, so a trip is identified by (route_id, trip_id); and a
    #    trip can list the same station twice, so we keep the row that has a time.
    con.execute("CREATE OR REPLACE TEMP TABLE line_stations "
                "(line VARCHAR, route_id VARCHAR, station_id VARCHAR, is_terminal BOOLEAN)")
    con.executemany("INSERT INTO line_stations VALUES (?, ?, ?, ?)", [
        (s.line, route, s.station_id, s.is_terminal)
        for s in STATIONS for route in LINE_ROUTES[s.line]
    ])
    # 3. Convert timestamps to service-day seconds using local wall-clock time,
    #    so 8:00 AM is 28,800 s even on the days the clocks change.
    con.execute(f"""
        CREATE OR REPLACE TEMP TABLE timed AS
        WITH kept AS (
            SELECT ls.line, r.route_id, r.trip_id, r.parent_station AS station_id, ls.is_terminal,
                   strptime(r.service_date::VARCHAR, '%Y%m%d')::DATE AS service_date,
                   r.stop_sequence::INTEGER AS seq, r.stop_timestamp, r.move_timestamp
            FROM raw r
            JOIN line_stations ls ON r.route_id = ls.route_id AND r.parent_station = ls.station_id
            QUALIFY row_number() OVER (
                PARTITION BY r.service_date, r.route_id, r.trip_id, r.parent_station
                ORDER BY r.stop_timestamp IS NULL, r.stop_timestamp, r.stop_sequence) = 1
        )
        SELECT *,
            date_diff('second', service_date::TIMESTAMP,
                      timezone('{LOCAL_TZ}', to_timestamp(stop_timestamp)))::INTEGER AS arr_raw,
            date_diff('second', service_date::TIMESTAMP,
                      timezone('{LOCAL_TZ}', to_timestamp(move_timestamp)))::INTEGER AS move_s
        FROM kept
    """)
    missing_rate = {line: 0.0 for line in LINE_ROUTES}
    missing_rate.update(dict(con.execute(
        "SELECT line, avg((stop_timestamp IS NULL)::DOUBLE) FROM timed GROUP BY line").fetchall()))

    # 4. Fill a missing stop time by drawing a straight line between the
    #    nearest known stops before and after it on the same trip.
    #    Missing at either end of a trip: can't be filled, the row is dropped.
    # 5. At end-of-line stations a train waits before leaving, so you can board
    #    until just before it departs: the next stop's move time minus 60 s.
    con.execute(f"""
        CREATE OR REPLACE TEMP TABLE filled AS
        WITH w AS (
            SELECT *,
                last_value(arr_raw IGNORE NULLS) OVER before AS p_arr,
                last_value(CASE WHEN arr_raw IS NOT NULL THEN seq END IGNORE NULLS) OVER before AS p_seq,
                first_value(arr_raw IGNORE NULLS) OVER after AS n_arr,
                first_value(CASE WHEN arr_raw IS NOT NULL THEN seq END IGNORE NULLS) OVER after AS n_seq,
                lead(move_s) OVER (PARTITION BY service_date, route_id, trip_id ORDER BY seq, station_id)
                    AS next_move_s
            FROM timed
            WINDOW before AS (PARTITION BY service_date, route_id, trip_id ORDER BY seq, station_id
                              ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING),
                   after  AS (PARTITION BY service_date, route_id, trip_id ORDER BY seq, station_id
                              ROWS BETWEEN 1 FOLLOWING AND UNBOUNDED FOLLOWING)
        ), interpolated AS (
            SELECT *, COALESCE(arr_raw, CASE WHEN p_arr IS NOT NULL AND n_arr IS NOT NULL AND n_seq > p_seq THEN
                       round(p_arr + (n_arr - p_arr) * (seq - p_seq) / (n_seq - p_seq))::INTEGER END) AS arr_s
            FROM w
        )
        SELECT *,
            CASE WHEN is_terminal AND next_move_s IS NOT NULL
                 THEN greatest(arr_s, next_move_s - {TERMINAL_BOARD_OFFSET_S})
                 ELSE arr_s END AS board_s
        FROM interpolated
    """)

    # 6. Label each service date weekday / saturday / sunday; holidays are dropped.
    con.execute("CREATE OR REPLACE TEMP TABLE day_types (service_date DATE, day_type VARCHAR)")
    dates = [r[0] for r in con.execute("SELECT DISTINCT service_date FROM filled").fetchall()]
    con.executemany("INSERT INTO day_types VALUES (?, ?)",
                    [(d, day_type(d)) for d in dates if day_type(d) is not None])

    # 7. A (day, line) where too many stops are still missing is unreliable:
    #    drop that line for that day entirely rather than trust half a day.
    con.execute(f"""
        CREATE OR REPLACE TABLE stops AS
        WITH heavy AS (
            SELECT service_date, line FROM filled
            GROUP BY ALL HAVING avg((arr_s IS NULL)::DOUBLE) > {HEAVY_GAP_RATE}
        )
        SELECT f.service_date, dt.day_type, f.line, f.route_id, f.trip_id, f.station_id,
               f.seq, f.arr_s, f.board_s
        FROM filled f
        JOIN day_types dt USING (service_date)
        ANTI JOIN heavy USING (service_date, line)
        WHERE f.arr_s IS NOT NULL
    """)

    return LoadStats(
        files_read=len(paths),
        bytes_read=sum(p.stat().st_size for p in paths),
        rows_read=rows_read,
        rows_kept=con.execute("SELECT count(*) FROM stops").fetchone()[0],
        missing_rate=missing_rate,
    )
