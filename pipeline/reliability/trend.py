"""Monthly trend: how much time a trip needed, month by month since 2019.

Same calculation as answers.py (latest train by T, time to allow, not-running
rule), restricted to weekday arrivals between 7:00 and 10:00 AM every 5
minutes, and summarized per calendar month instead of per minute.

Output table:
    trend(line, origin, dest, month DATE, allow_p50_s INTEGER, allow_p90_s INTEGER, days INTEGER)
`days` = how many days in that month had at least one running sample.
Pairs or months with no running samples get no row.
"""
import duckdb

from .answers import pair_legs_sql
from .config import NOT_RUNNING_GAP_S, PERCENTILE, TREND_T_MINUTES
from .stations import LINE_ROUTES, stations_for

_FIRST_T_S = TREND_T_MINUTES.start * 60
_LAST_T_S = (TREND_T_MINUTES.stop - 1) * 60

_TREND_SQL = f"""
WITH legs_m AS (
    SELECT service_date, dest, arr_d,
           max(board_o) OVER (PARTITION BY service_date, dest ORDER BY arr_d) AS need_o
    FROM legs
    -- only trains that can matter for 7:00-10:00 arrivals
    WHERE arr_d BETWEEN {_FIRST_T_S - NOT_RUNNING_GAP_S} AND {_LAST_T_S}
),
t_grid AS (SELECT range AS t_min FROM range({TREND_T_MINUTES.start}, {TREND_T_MINUTES.stop}, {TREND_T_MINUTES.step})),
grid AS (
    SELECT d.service_date, x.dest, g.t_min * 60 AS t_s
    FROM w_days d CROSS JOIN w_dests x CROSS JOIN t_grid g
),
joined AS (
    SELECT grid.service_date, grid.dest,
           (legs_m.arr_d IS NOT NULL AND grid.t_s - legs_m.arr_d <= {NOT_RUNNING_GAP_S}) AS running,
           grid.t_s - legs_m.need_o AS allow_s
    FROM grid ASOF LEFT JOIN legs_m
      ON grid.service_date = legs_m.service_date AND grid.dest = legs_m.dest AND grid.t_s >= legs_m.arr_d
)
SELECT ? AS line, ? AS origin, dest, date_trunc('month', service_date)::DATE AS month,
       quantile_disc(allow_s, 0.5)::INTEGER AS allow_p50_s,
       quantile_disc(allow_s, {PERCENTILE})::INTEGER AS allow_p90_s,
       count(DISTINCT service_date)::INTEGER AS days
FROM joined
WHERE running
GROUP BY dest, month
"""


def compute_trend(con: duckdb.DuckDBPyConnection) -> None:
    """Build the `trend` table from every weekday in `stops`."""
    con.execute("""
        CREATE OR REPLACE TABLE trend (
            line VARCHAR, origin VARCHAR, dest VARCHAR, month DATE,
            allow_p50_s INTEGER, allow_p90_s INTEGER, days INTEGER)
    """)
    for line in LINE_ROUTES:
        stations = stations_for(line)
        con.execute("""
            CREATE OR REPLACE TEMP TABLE w_days AS
            SELECT DISTINCT service_date FROM stops WHERE line = ? AND day_type = 'weekday'
        """, [line])
        for origin in stations:
            dests = [s.station_id for s in stations if s.station_id != origin.station_id]
            con.execute("CREATE OR REPLACE TEMP TABLE w_dests AS SELECT unnest(?::VARCHAR[]) AS dest", [dests])
            con.execute("CREATE OR REPLACE TEMP TABLE legs AS "
                        + pair_legs_sql(line, origin.station_id, "weekday", None, None))
            con.execute("INSERT INTO trend " + _TREND_SQL, [line, origin.station_id])
