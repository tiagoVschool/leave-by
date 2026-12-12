"""The core calculation: "be at station O by ___ to reach D by T, 9 times out of 10".

For one station pair (O -> D), one past service day, and one arrival minute T:
  1. Look at every train that stopped at O and later at D that day.
  2. Find the latest one that reached D at or before T.
  3. "Need to be at O" = the latest boarding time at O among trains that made it.
  4. Time to allow that day = T - need to be at O (riding + waiting for a train).
  5. If that train reached D more than an hour before T (or no train ran),
     trains weren't running at T that day (shuttles, service ended): that day
     is counted separately and left out of the percentiles.
Across the days in the window: usual = median time to allow, bad day = 90th
percentile. The site computes "be at O by" = T - bad day.

We do this for every minute T of the service day at once with a DuckDB ASOF
join ("for each T, the latest train at or before T"), one origin station at a
time so memory stays small even with months of data.

Output table (one row per ordered station pair and day type, 2,940 rows):
    answers(line, origin, dest, day_type,
            allow_p50_s INTEGER[], allow_p90_s INTEGER[],          -- 1,380 minutes from 4:00 AM
            days_running INTEGER[], days_not_running INTEGER[],
            ride_p50_by_hour_s INTEGER[])                          -- 23 hours, 4 AM to 2 AM
Array entries are 0 where there were no running days.
"""
from datetime import date, timedelta

import duckdb

from .config import (ACTIVE_MIN_STOPS_PER_DAY, GRID_LEN, GRID_START_MIN, MAX_RIDE_S, NOT_RUNNING_GAP_S, PERCENTILE, RIDE_HOURS,
                     WEEKDAY_WINDOW_DAYS, WEEKEND_WINDOW_DAYS)
from .stations import LINE_ROUTES, STATIONS, stations_for

DAY_TYPES = ("weekday", "saturday", "sunday")


def window_start(day_type: str, end: date) -> date:
    days = WEEKDAY_WINDOW_DAYS if day_type == "weekday" else WEEKEND_WINDOW_DAYS
    return end - timedelta(days=days - 1)


def pair_legs_sql(line: str, origin: str, day_type: str, start: date | None, end: date | None) -> str:
    """SQL for every (train, destination) leg starting at `origin`: when you'd board
    at the origin and when that train reached each later station on the line.

    A trip is (route_id, trip_id): LAMP reuses trip IDs across Green branches.
    Legs with a negative or over-2-hour ride are bad data and are skipped.
    Station IDs and line names come from our own station list, never user input.
    """
    dates = ""
    if start is not None:
        dates += f" AND s1.service_date >= DATE '{start.isoformat()}'"
    if end is not None:
        dates += f" AND s1.service_date <= DATE '{end.isoformat()}'"
    return f"""
        SELECT s1.service_date, s2.station_id AS dest, s1.board_s AS board_o, s2.arr_s AS arr_d
        FROM stops s1
        JOIN stops s2 ON s1.service_date = s2.service_date AND s1.route_id = s2.route_id
                     AND s1.trip_id = s2.trip_id
        WHERE s1.line = '{line}' AND s2.line = '{line}' AND s1.station_id = '{origin}'
          AND s1.day_type = '{day_type}' AND s2.seq > s1.seq
          AND s2.arr_s - s1.board_s BETWEEN 0 AND {MAX_RIDE_S} {dates}
    """


# For one origin: given temp tables `legs`, `w_days` (days in the window) and
# `w_dests` (every other station), produce one answers row per destination.
_ANSWER_SQL = f"""
WITH legs_m AS (
    -- Latest boarding time at O among all trains that reached D by this train's
    -- arrival (guards against the rare train that overtakes another).
    SELECT service_date, dest, arr_d,
           max(board_o) OVER (PARTITION BY service_date, dest ORDER BY arr_d) AS need_o
    FROM legs
),
t_grid AS (SELECT range AS t_min FROM range({GRID_START_MIN}, {GRID_START_MIN + GRID_LEN})),
grid AS (
    SELECT d.service_date, x.dest, g.t_min, g.t_min * 60 AS t_s
    FROM w_days d CROSS JOIN w_dests x CROSS JOIN t_grid g
),
joined AS (
    SELECT grid.dest, grid.t_min,
           (legs_m.arr_d IS NOT NULL AND grid.t_s - legs_m.arr_d <= {NOT_RUNNING_GAP_S}) AS running,
           grid.t_s - legs_m.need_o AS allow_s
    FROM grid ASOF LEFT JOIN legs_m
      ON grid.service_date = legs_m.service_date AND grid.dest = legs_m.dest AND grid.t_s >= legs_m.arr_d
),
per_t AS (
    SELECT dest, t_min,
           coalesce(quantile_disc(allow_s, 0.5) FILTER (WHERE running), 0) AS p50,
           coalesce(quantile_disc(allow_s, {PERCENTILE}) FILTER (WHERE running), 0) AS p90,
           count(*) FILTER (WHERE running) AS n_run,
           count(*) FILTER (WHERE NOT running) AS n_not
    FROM joined GROUP BY dest, t_min
),
arrays AS (
    SELECT dest,
           list(p50 ORDER BY t_min)::INTEGER[] AS allow_p50_s,
           list(p90 ORDER BY t_min)::INTEGER[] AS allow_p90_s,
           list(n_run ORDER BY t_min)::INTEGER[] AS days_running,
           list(n_not ORDER BY t_min)::INTEGER[] AS days_not_running
    FROM per_t GROUP BY dest
),
ride AS (
    SELECT dest, (board_o // 3600)::INTEGER AS h, quantile_disc(arr_d - board_o, 0.5) AS r
    FROM legs GROUP BY ALL
),
ride_l AS (
    SELECT x.dest, list(coalesce(ride.r, 0) ORDER BY hrs.h)::INTEGER[] AS ride_p50_by_hour_s
    FROM w_dests x
    CROSS JOIN (SELECT range AS h FROM range({RIDE_HOURS.start}, {RIDE_HOURS.stop})) hrs
    LEFT JOIN ride ON ride.dest = x.dest AND ride.h = hrs.h
    GROUP BY x.dest
),
zeros AS (SELECT list(0 ORDER BY t_min)::INTEGER[] AS z FROM t_grid)
SELECT ? AS line, ? AS origin, x.dest, ? AS day_type,
       coalesce(a.allow_p50_s, zeros.z) AS allow_p50_s,
       coalesce(a.allow_p90_s, zeros.z) AS allow_p90_s,
       coalesce(a.days_running, zeros.z) AS days_running,
       coalesce(a.days_not_running, zeros.z) AS days_not_running,
       ride_l.ride_p50_by_hour_s
FROM w_dests x CROSS JOIN zeros
LEFT JOIN arrays a ON a.dest = x.dest
LEFT JOIN ride_l ON ride_l.dest = x.dest
"""


def compute_answers(con: duckdb.DuckDBPyConnection, end: date) -> None:
    """Build the `answers` table from `stops`, using history up to and including `end`."""
    con.execute("""
        CREATE OR REPLACE TABLE answers (
            line VARCHAR, origin VARCHAR, dest VARCHAR, day_type VARCHAR,
            allow_p50_s INTEGER[], allow_p90_s INTEGER[],
            days_running INTEGER[], days_not_running INTEGER[],
            ride_p50_by_hour_s INTEGER[])
    """)
    for line in LINE_ROUTES:
        stations = stations_for(line)
        for dt in DAY_TYPES:
            start = window_start(dt, end)
            # Every day of this type in the window that has ANY trains on the line.
            # A day with trains elsewhere on the line but none for a pair counts
            # as "not running" for that pair (e.g. a station being bypassed).
            con.execute("""
                CREATE OR REPLACE TEMP TABLE w_days AS
                SELECT DISTINCT service_date FROM stops
                WHERE line = ? AND day_type = ? AND service_date BETWEEN ? AND ?
            """, [line, dt, start, end])
            for origin in stations:
                dests = [s.station_id for s in stations if s.station_id != origin.station_id]
                con.execute("CREATE OR REPLACE TEMP TABLE w_dests AS SELECT unnest(?::VARCHAR[]) AS dest", [dests])
                con.execute("CREATE OR REPLACE TEMP TABLE legs AS "
                            + pair_legs_sql(line, origin.station_id, dt, start, end))
                con.execute("INSERT INTO answers " + _ANSWER_SQL, [line, origin.station_id, dt])


def compute_station_activity(con: duckdb.DuckDBPyConnection) -> None:
    """`station_activity(line, station_id, last_seen)`: the last day trains really served it
    (at least ACTIVE_MIN_STOPS_PER_DAY stops that day; stray records don't count).

    Lets the site say "No trains have stopped at Symphony recently" instead of
    a misleading "not enough data".
    """
    con.execute("CREATE OR REPLACE TEMP TABLE all_stations (line VARCHAR, station_id VARCHAR)")
    con.executemany("INSERT INTO all_stations VALUES (?, ?)", [(s.line, s.station_id) for s in STATIONS])
    con.execute(f"""
        CREATE OR REPLACE TABLE station_activity AS
        WITH served AS (
            SELECT line, station_id, service_date FROM stops
            GROUP BY ALL HAVING count(*) >= {ACTIVE_MIN_STOPS_PER_DAY}
        )
        SELECT a.line, a.station_id, max(s.service_date) AS last_seen
        FROM all_stations a LEFT JOIN served s USING (line, station_id)
        GROUP BY ALL
    """)
