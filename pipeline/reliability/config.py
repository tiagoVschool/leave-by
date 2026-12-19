"""Every tunable number in the pipeline, in one place.

Each value comes from the design doc (docs/superpowers/specs/...-design.md).
Change a number here, not inside the SQL.
"""
from datetime import date

# The answer grid: one entry per arrival minute T, counted from local midnight
# of the service date. Service runs past midnight, so 1:10 AM is minute 1510.
GRID_START_MIN = 240          # 4:00 AM
GRID_LEN = 1380               # 4:00 AM through 26:59 (2:59 AM next day)

# "9 times out of 10"
PERCENTILE = 0.9

# A day counts as "trains weren't running" at minute T when the latest train
# reached the destination more than this long before T (shuttles, service ended).
NOT_RUNNING_GAP_S = 3600

# Fewer running days than this and the site says "not enough recent data".
MIN_DAYS = 15

# How much recent history drives the answer. Weekends get a longer window
# because there are fewer of them, and weekend shutdowns remove more: in late
# 2026 the Green Line ran no trains through the central subway on 10 of 23
# Saturdays, too few left out of 180 days; a year leaves about 38.
WEEKDAY_WINDOW_DAYS = 90
WEEKEND_WINDOW_DAYS = 365

# A ride longer than this, or negative, is bad data (some "added" trips reuse
# one trip ID all day). The longest real ride on these lines is about an hour.
MAX_RIDE_S = 2 * 3600

# A station counts as served on a day only if at least this many trains
# stopped there (real stations see 200+ a day; a closed one can still show a
# stray record or two).
ACTIVE_MIN_STOPS_PER_DAY = 20

# At end-of-line stations, trains sit at the platform before leaving.
# Boarding time there = departure (next stop's move time) minus this.
TERMINAL_BOARD_OFFSET_S = 60

# Trend chart: weekday arrivals from 7:00 to 10:00 AM, every 5 minutes.
TREND_T_MINUTES = range(420, 601, 5)

# Median ride time is stored per departure hour, 4 AM through 2 AM (hour 26).
RIDE_HOURS = range(4, 27)

# Drop a whole (day, line) if more than this share of rows are still missing
# a timestamp after gap filling.
HEAVY_GAP_RATE = 0.20

# A daily file smaller than this is a stub LAMP hasn't finished writing
# (real days are 0.8-1.8 MB); using it would look like "no trains ran".
MIN_FILE_BYTES = 100_000

# The quality gate wants at least this share of the window's daily files.
MIN_FILE_SHARE = 0.95

LAMP_INDEX_URL = "https://performancedata.mbta.com/lamp/subway-on-time-performance-v1/index.csv"
FIRST_SERVICE_DATE = date(2019, 9, 16)

LOCAL_TZ = "America/New_York"
