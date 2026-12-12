# Campus T Times Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A live web app that tells a student when to be at an Orange Line or Green Line (E route) station to arrive on time 9 times out of 10. The answers come from MBTA train history since 2019, and the app adds live predictions for trips leaving soon.

**Architecture:** A Python + DuckDB pipeline downloads LAMP daily Parquet files. It turns them into a small set of precomputed answer arrays, a monthly trend, and run stats, and swaps these into Postgres all at once. It runs once as a backfill, then nightly on GitHub Actions. A Next.js site on Vercel looks answers up through Prisma and calls the MBTA V3 API server-side for predictions and alerts.

**Tech Stack:** Python 3.12+, DuckDB, psycopg 3, `holidays`, pytest · Next.js (App Router) + TypeScript + Tailwind + Prisma, Recharts, Vitest · Neon Postgres (free) · Vercel Hobby · GitHub Actions.

**Spec:** `docs/superpowers/specs/2026-12-12-campus-t-times-design.md`

## Global Constraints

- Deployed and working by end of **2026-12-14**; 2026-12-15 is buffer and submission.
- Free tiers only.
- Times are America/New_York. A **service-day minute** counts from local midnight of the service date and can go past 1440, so 1:10 AM after a Friday service day is 1510.
- Answer grid: arrival-time minutes **240 to 1619**, 1-minute steps, so **1380** entries. Array index = minute − 240.
- Confidence: **90th percentile** (`quantile_disc(0.9)`); "usually" uses `quantile_disc(0.5)`.
- Windows: weekdays use the last **90** days, Saturday and Sunday the last **180** days. Holidays (US + Massachusetts) are dropped from every day type.
- Not running: the latest train arrived at D more than **3600 s** before T, or there was no train at all. Those days are left out of the percentiles and counted separately.
- Minimum sample: **15** running days, otherwise "not enough recent data". If not-running days outnumber running days, say trains weren't running instead.
- End-of-line stations (Forest Hills, Oak Grove, Heath Street, Medford/Tufts): boarding time = the next stop's `move_timestamp` − **60 s**, never earlier than the arrival time.
- Live mode: the "catch" train must be predicted to arrive at least **180 s** before arrive-by. MBTA responses are cached about **20 s**.
- Footer text, exactly: "Data provided by MassDOT/MBTA. Independent student project, not affiliated with the MBTA, MassDOT, or Northeastern. Estimates from past data, not guarantees."
- No MBTA/MassDOT logos or trademarks. "Campus T Times" is a working title until the author picks the final name.
- Secrets live only in env files and secret stores and are never committed. `MBTA_API_KEY` is used only on the server.
- Clarity over cleverness: the author must be able to explain every file. Every module starts with a short docstring/comment saying what it does and why.
- Mobile-first layout.

## Review Focus

1. **Days when clocks change** (2026-03-08, 2026-11-01): an 8:00 AM train must count as service-day second 28,800, not 7:00 or 9:00. Test in Task 3.
2. **Arrive-by after midnight or before the first train** (for example 12:45 AM or 4:30 AM): the page shows a not-running or out-of-range message, never a wrong-day number or a crash. Test in Task 8.
3. **From and To are the same station**, or a pair across lines: the page shows a friendly message, never a 500 error. Test in Task 8.
4. **MBTA API down, rate-limited, or key missing:** the planning answer still renders, and the live panel quietly hides. Test in Task 10.
5. **A station closed for weeks (Symphony today):** show "No trains have stopped at Symphony recently", not a misleading "not enough data". Tests in Task 4 (`last_seen`) and Task 8.

---

## File Structure

```
.gitignore                      Python/Node/env/cache ignores
README.md                       what, how it works, numbers, decisions, what's next (Task 11)
pipeline/
  pyproject.toml                deps + pytest config
  reliability/
    __init__.py
    __main__.py                 `python -m reliability backfill|nightly`
    config.py                   every constant from Global Constraints
    stations.py                 hardcoded station list (45 rows), line→route mapping
    fetch.py                    LAMP index parsing + cached downloads
    load.py                     Parquet → cleaned `stops` table (times, gaps, day types)
    answers.py                  `answers` arrays + `station_activity`
    trend.py                    monthly weekday-morning trend
    quality.py                  sanity gate before publishing
    publish.py                  Postgres DDL, *_new tables, transactional swap, run log
  tests/
    fixtures.py                 tiny hand-built Parquet days
    test_stations.py test_fetch.py test_load.py test_answers.py test_trend.py test_quality.py
web/                            create-next-app (TypeScript, Tailwind, App Router, src/)
  prisma/schema.prisma          read-only models mirroring pipeline tables
  src/lib/grid.ts               minute grid, clock formatting, day type, service-day epoch
  src/lib/answer.ts             AnswerRow → Answer (pure)
  src/lib/db.ts                 Prisma client + queries
  src/lib/mbta.ts               V3 API client (server-only)
  src/lib/live.ts               pure live-mode logic
  src/app/page.tsx              form + answer + live panel + trend
  src/app/how-it-works/page.tsx explanation + latest run numbers
  src/app/api/live/route.ts     live JSON for the client panel
  src/components/{TripForm,AnswerCard,LivePanel,AlertBanner,TrendChart,Footer}.tsx
  src/lib/*.test.ts             Vitest
.github/workflows/ci.yml nightly.yml backfill.yml
```

The pipeline owns the database schema (DDL in `publish.py`). Prisma only reads it and never runs migrations.

**Postgres tables (created by `publish.py`; Prisma mirrors them):**
```
stations(line text, station_id text, name text, position int, is_campus bool, is_terminal bool, last_seen date, PK(line, station_id))
answers(line text, origin text, dest text, day_type text,
        allow_p50_s int[], allow_p90_s int[], days_running int[], days_not_running int[],   -- each length 1380
        ride_p50_by_hour_s int[],                                                           -- length 23, hours 4..26
        PK(line, origin, dest, day_type))
trend(line text, origin text, dest text, month date, allow_p50_s int, allow_p90_s int, days int, PK(line, origin, dest, month))
pipeline_runs(id serial PK, kind text, status text, started_at timestamptz, finished_at timestamptz,
              files_read int, bytes_read bigint, rows_read bigint, rows_kept bigint,
              missing_rate jsonb, window_start date, window_end date)
```
`line` ∈ {`orange`, `green`}; `day_type` ∈ {`weekday`, `saturday`, `sunday`}. An array entry for a minute with no running days holds 0.

---

### Task 0: Author's account setup (the author does this; it runs in parallel with Tasks 1–6)

- [ ] **Step 1:** Create a GitHub account if needed, plus an empty **public** repo (no README). Run `gh auth login` in a terminal so Claude can push.
- [ ] **Step 2:** Create a Vercel account by signing in with GitHub.
- [ ] **Step 3:** In Vercel → Storage, create a free Neon Postgres database. Copy its pooled URL into `web/.env.local` as `DATABASE_URL`, and its unpooled (direct) URL into `pipeline/.env` as `DATABASE_URL`. **Do not paste either into chat.**
- [ ] **Step 4:** Register at https://api-v3.mbta.com for a free key and put it in `web/.env.local` as `MBTA_API_KEY`.
- [ ] **Step 5:** Choose the final app name before Task 11. It must not use MBTA marks.

---

### Task 1: Repo, config, and station list

**Files:**
- Create: `.gitignore`, `pipeline/pyproject.toml`, `pipeline/reliability/__init__.py`, `pipeline/reliability/config.py`, `pipeline/reliability/stations.py`
- Test: `pipeline/tests/test_stations.py`

**Interfaces:**
- Produces:
  - `config.py`: `GRID_START_MIN = 240`, `GRID_LEN = 1380`, `PERCENTILE = 0.9`, `NOT_RUNNING_GAP_S = 3600`, `MIN_DAYS = 15`, `WEEKDAY_WINDOW_DAYS = 90`, `WEEKEND_WINDOW_DAYS = 180`, `TERMINAL_BOARD_OFFSET_S = 60`, `TREND_T_MINUTES = range(420, 601, 5)`, `RIDE_HOURS = range(4, 27)`, `HEAVY_GAP_RATE = 0.20`, `LAMP_INDEX_URL = "https://performancedata.mbta.com/lamp/subway-on-time-performance-v1/index.csv"`, `FIRST_SERVICE_DATE = date(2019, 9, 16)`.
  - `stations.py`:
    - `@dataclass(frozen=True) class Station: line: str; station_id: str; name: str; position: int; is_campus: bool; is_terminal: bool`
    - `STATIONS: list[Station]`
    - `stations_for(line: str) -> list[Station]`
    - `LINE_ROUTES = {"orange": ["Orange"], "green": ["Green-B", "Green-C", "Green-D", "Green-E"]}`

- [ ] **Step 1: `git init`** in the workspace root. Write `.gitignore` with `.venv/`, `__pycache__/`, `.pytest_cache/`, `pipeline/.cache/`, `*.duckdb`, `.env`, `.env.local`, `node_modules/`, `.next/`, `.vercel/`.
- [ ] **Step 2: Write the failing test** `pipeline/tests/test_stations.py`

```python
from reliability.stations import STATIONS, stations_for

def test_counts():
    assert len(stations_for("orange")) == 20
    assert len(stations_for("green")) == 25

def test_campus_flags():
    campus = {(s.line, s.station_id) for s in STATIONS if s.is_campus}
    assert campus == {("orange", "place-rugg"), ("orange", "place-masta"),
                      ("green", "place-prmnl"), ("green", "place-symcl"), ("green", "place-nuniv"),
                      ("green", "place-mfa"), ("green", "place-lngmd")}

def test_terminals():
    assert {s.station_id for s in STATIONS if s.is_terminal} == {"place-forhl", "place-ogmnl", "place-hsmnl", "place-mdftf"}

def test_positions_contiguous_and_ids_unique_per_line():
    for line in ("orange", "green"):
        st = stations_for(line)
        assert [s.position for s in st] == list(range(len(st)))
        assert len({s.station_id for s in st}) == len(st)
```

- [ ] **Step 3: Run it.** `cd pipeline && python -m venv .venv && .venv/Scripts/pip install -e .[dev] && .venv/Scripts/python -m pytest tests/test_stations.py -v`. Expected: FAIL (module missing).
- [ ] **Step 4: Implement** `config.py` and `stations.py`. List stations in order along the line:
  - Orange, south to north: `place-forhl` Forest Hills, `place-grnst` Green Street, `place-sbmnl` Stony Brook, `place-jaksn` Jackson Square, `place-rcmnl` Roxbury Crossing, `place-rugg` Ruggles, `place-masta` Massachusetts Avenue, `place-bbsta` Back Bay, `place-tumnl` Tufts Medical Center, `place-chncl` Chinatown, `place-dwnxg` Downtown Crossing, `place-state` State, `place-haecl` Haymarket, `place-north` North Station, `place-ccmnl` Community College, `place-sull` Sullivan Square, `place-astao` Assembly, `place-welln` Wellington, `place-mlmnl` Malden Center, `place-ogmnl` Oak Grove.
  - Green (E route), Heath Street to Medford/Tufts: `place-hsmnl` Heath Street, `place-bckhl` Back of the Hill, `place-rvrwy` Riverway, `place-mispk` Mission Park, `place-fenwd` Fenwood Road, `place-brmnl` Brigham Circle, `place-lngmd` Longwood Medical Area, `place-mfa` Museum of Fine Arts, `place-nuniv` Northeastern University, `place-symcl` Symphony, `place-prmnl` Prudential, `place-coecl` Copley, `place-armnl` Arlington, `place-boyls` Boylston, `place-pktrm` Park Street, `place-gover` Government Center, `place-haecl` Haymarket, `place-north` North Station, `place-spmnl` Science Park/West End, `place-lech` Lechmere, `place-esomr` East Somerville, `place-gilmn` Gilman Square, `place-mgngl` Magoun Square, `place-balsq` Ball Square, `place-mdftf` Medford/Tufts.

  `pyproject.toml` deps: `duckdb`, `psycopg[binary]`, `holidays`, `python-dotenv`; dev extra: `pytest`. pytest `pythonpath = ["."]`.
- [ ] **Step 5: Run the tests.** Expected: 4 passed.
- [ ] **Step 6: Commit** `git add -A && git commit -m "pipeline: config and station list"`

---

### Task 2: LAMP index and cached downloads

**Files:**
- Create: `pipeline/reliability/fetch.py`
- Test: `pipeline/tests/test_fetch.py`

**Interfaces:**
- Consumes: `config.LAMP_INDEX_URL`
- Produces:
  - `@dataclass(frozen=True) class DayFile: service_date: date; url: str; size_bytes: int`
  - `parse_index(text: str) -> list[DayFile]`
  - `select_days(files: list[DayFile], start: date, end: date, today: date) -> list[DayFile]`: inclusive range, drops `service_date >= today` (today's file is a ~3 KB stub), sorted by date.
  - `fetch_index() -> list[DayFile]`
  - `download(files: list[DayFile], cache_dir: Path, workers: int = 4) -> list[Path]`: skips a file already cached with the same size. Writes to `.part`, then renames. Retries 3 times. A file that still fails is logged and **left out** of the result, so the run continues.

- [ ] **Step 1: Write the failing tests**

```python
SAMPLE = """size_bytes,last_modified,service_date,file_url
1773888,2026-12-11 00:22:55+00:00,2026-12-09,https://x/2026-12-09-subway-on-time-performance-v1.parquet
1756526,2026-12-11 08:36:30+00:00,2026-12-10,https://x/2026-12-10-subway-on-time-performance-v1.parquet
3286,2026-12-11 08:26:22+00:00,2026-12-11,https://x/2026-12-11-subway-on-time-performance-v1.parquet
"""

def test_parse_index():
    files = parse_index(SAMPLE)
    assert files[0] == DayFile(date(2026, 12, 9), "https://x/2026-12-09-subway-on-time-performance-v1.parquet", 1773888)
    assert len(files) == 3

def test_select_days_inclusive_and_excludes_today():
    files = parse_index(SAMPLE)
    got = select_days(files, date(2026, 12, 9), date(2026, 12, 11), today=date(2026, 12, 11))
    assert [f.service_date for f in got] == [date(2026, 12, 9), date(2026, 12, 10)]

def test_download_skips_cached_and_survives_failures(tmp_path, monkeypatch):
    a = DayFile(date(2026, 12, 9), "https://x/a.parquet", 3)
    b = DayFile(date(2026, 12, 10), "https://x/b.parquet", 3)
    (tmp_path / "a.parquet").write_bytes(b"abc")          # already cached, same size
    calls = []
    def fake_get(url):
        calls.append(url)
        raise OSError("boom")
    monkeypatch.setattr(fetch, "_get", fake_get)
    assert download([a, b], tmp_path) == [tmp_path / "a.parquet"]
    assert calls == ["https://x/b.parquet"] * 3           # A never fetched, B retried 3 times then skipped
```

- [ ] **Step 2: Run them.** `.venv/Scripts/python -m pytest tests/test_fetch.py -v`. Expected: FAIL.
- [ ] **Step 3: Implement** using `urllib.request` (no extra dependency) behind a module-level `_get(url) -> bytes` that the test monkeypatches, and a `ThreadPoolExecutor` for `workers`.
- [ ] **Step 4: Run the tests.** Expected: 3 passed.
- [ ] **Step 5: Commit** `git commit -am "pipeline: LAMP index and downloads"`

---

### Task 3: Load and clean stops

**Files:**
- Create: `pipeline/reliability/load.py`, `pipeline/tests/fixtures.py`
- Test: `pipeline/tests/test_load.py`

**Interfaces:**
- Consumes: `STATIONS`, `LINE_ROUTES`, config constants
- Produces:
  - `day_type(d: date) -> str | None`: `"weekday" | "saturday" | "sunday"`, or `None` for a holiday (`holidays.US(subdiv="MA")`).
  - `@dataclass class LoadStats: files_read: int; bytes_read: int; rows_read: int; rows_kept: int; missing_rate: dict[str, float]`. `missing_rate` is the share of kept-station rows per line with a null `stop_timestamp` *before* gap filling.
  - `load_stops(con: duckdb.DuckDBPyConnection, paths: list[Path]) -> LoadStats`: creates or replaces table `stops(service_date DATE, day_type VARCHAR, line VARCHAR, route_id VARCHAR, trip_id VARCHAR, station_id VARCHAR, seq INTEGER, arr_s INTEGER, board_s INTEGER)`.
  - `fixtures.py`:
    - `ts(service_date: str, hhmm: str) -> int`: POSIX seconds for a local wall time on that service date. `hh` may be ≥ 24 (the next calendar day).
    - `trip(route_id: str, trip_id: str, service_date: str, stops: list[tuple[str, str | None]]) -> list[dict]`: seq = 10, 20, …; `move_timestamp` = stop time − 60; `None` time gives null timestamps.
    - `write_day(dir: Path, service_date: str, rows: list[dict]) -> Path`: writes Parquet with only the columns `load_stops` reads (`service_date` int64 YYYYMMDD, `route_id`, `trip_id`, `parent_station`, `stop_sequence`, `stop_timestamp`, `move_timestamp`).

Rules `load_stops` applies, in this order:
1. Read only those columns with `read_parquet(paths)`.
2. Keep rows whose `route_id` is in `LINE_ROUTES` and whose `parent_station` is a station of that line.
3. Convert timestamps to seconds since service-date local midnight using wall-clock arithmetic: `epoch(timezone('America/New_York', to_timestamp(x)) - service_date::TIMESTAMP)`. This is what keeps clock-change days right.
4. Fill a null `arr_s` by linear interpolation by `seq` between the nearest earlier and later known stops on the same trip. Drop it if either neighbor is missing.
5. `board_s` = `arr_s`, except at terminal stations: there it's `max(arr_s, next stop's move_s − 60)` when that exists.
6. Assign `day_type`; drop holiday rows.
7. Drop all rows for any (service_date, line) where the share of rows still null after step 4 exceeds `HEAVY_GAP_RATE`.

- [ ] **Step 1: Write the failing tests** (each builds 1–2 tiny days with `fixtures`, then queries `stops`)
  - `test_times_are_service_day_seconds`: a stop at "07:58" gives `arr_s == 28680`, and one at "25:10" (1:10 AM next day) gives `arr_s == 90600`.
  - `test_clock_change_day_uses_wall_clock`: service date 2026-11-01, stop at "08:00", `arr_s == 28800`. Same on 2026-03-08.
  - `test_missing_middle_stop_interpolated`: stops 07:40 / None / 07:50 give a middle `arr_s` of 07:45 (27900).
  - `test_missing_end_stop_dropped`: a None at the last stop means no row for that station.
  - `test_terminal_boards_at_next_move_minus_60`: Forest Hills arrives 07:30, and the next stop's move is 07:36, so `board_s` = 07:35 (27300). A non-terminal stop has `board_s == arr_s`.
  - `test_filters_routes_and_stations`: Red rows, Green-B rows at a non-E station (`place-kencl`), and Green-E at `place-unsqu` are all dropped. A Green-D row at `place-pktrm` is kept with `line == "green"`.
  - `test_day_types_and_holidays`: 2026-12-10 is weekday, 2026-12-12 saturday, 2026-12-13 sunday, and 2026-12-25 has no rows.
  - `test_heavy_gap_line_day_dropped`: a Green day with 30% unfillable nulls has no Green rows, while Orange rows that day remain.
  - `test_stats`: `rows_read` counts every input row, including Red. `missing_rate["green"]` matches the fixture.
- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Implement** `load.py` as a few readable SQL statements (one per rule above, each commented), plus `day_type` in Python, registered as a DuckDB function or applied through a small date→type lookup table built from the distinct dates.
- [ ] **Step 4: Run the tests.** Expected: all pass.
- [ ] **Step 5: Commit** `git commit -am "pipeline: load and clean stops"`

---

### Task 4: Answers and station activity

**Files:**
- Create: `pipeline/reliability/answers.py`
- Test: `pipeline/tests/test_answers.py`

**Interfaces:**
- Consumes: the `stops` table (Task 3); config constants
- Produces:
  - `compute_answers(con, end: date) -> None`: creates table `answers(line, origin, dest, day_type, allow_p50_s INTEGER[], allow_p90_s INTEGER[], days_running INTEGER[], days_not_running INTEGER[], ride_p50_by_hour_s INTEGER[])`. There is one row per ordered station pair of a line (origin ≠ dest, both directions) and day type, **including pairs with no trains** (all zeros, all days counted as not running).
  - `compute_station_activity(con) -> None`: creates table `station_activity(line, station_id, last_seen DATE)` with the max `service_date` per station in `stops` (null if never seen).

Algorithm. The tests pin the results; this pins the approach, which needs to stay memory-safe at 75M+ trip legs. Loop over (line, origin station) and day type in Python. For each chunk:

```sql
-- legs for this origin: every eligible trip that stops at origin then dest (any route of the line)
legs   := SELECT s1.service_date, s2.station_id AS dest, s1.board_s AS board_o, s2.arr_s AS arr_d
          FROM stops s1 JOIN stops s2 USING (service_date, trip_id)
          WHERE s1.line=:line AND s1.station_id=:origin AND s2.seq > s1.seq AND s1.day_type=:dt AND s1.service_date BETWEEN :start AND :end
-- latest boarding that still makes it by arr_d (protects against rare overtakes)
legs_m := SELECT *, max(board_o) OVER (PARTITION BY service_date, dest ORDER BY arr_d ROWS UNBOUNDED PRECEDING) AS need_o FROM legs
-- grid = every day of this type in the window that has ANY stops for the line × every dest × every T
grid   := days × dests × range(GRID_START_MIN, GRID_START_MIN+GRID_LEN) AS t_min
joined := grid ASOF LEFT JOIN legs_m ON grid.service_date=legs_m.service_date AND grid.dest=legs_m.dest AND grid.t_min*60 >= legs_m.arr_d
running := arr_d IS NOT NULL AND t_min*60 - arr_d <= NOT_RUNNING_GAP_S ;  allow_s := t_min*60 - need_o
-- aggregate per (dest, t_min): quantile_disc(allow_s, 0.5/0.9) FILTER (running), count FILTER (running), count FILTER (NOT running)
-- then list(... ORDER BY t_min) per dest → arrays; 0 where no running days
```

`ride_p50_by_hour_s[h-4]` = median of `arr_d − board_o` over legs whose `board_o` falls in hour h (h from 4 to 26), within the same window.

- [ ] **Step 1: Write the failing tests** (Orange `place-sbmnl` → `place-rugg` unless stated; `i = 480 - GRID_START_MIN`)

```python
def test_percentiles_over_days(tmp_path):
    # 10 weekdays ending 2026-12-10; on day k the only train boards Stony Brook (10+k) min before 8:00, reaches Ruggles 07:58
    row = answers_for(tmp_path, days, ...)       # helper: write_day → load_stops → compute_answers(end=2026-12-10) → fetch row
    assert row["allow_p50_s"][i] == 14 * 60
    assert row["allow_p90_s"][i] == 18 * 60
    assert (row["days_running"][i], row["days_not_running"][i]) == (10, 0)
```
  - `test_latest_train_before_t_is_used`: trains arrive Ruggles 07:50 (board 07:35) and 08:05 (board 07:50), so at T=8:00 the allow is 25 min.
  - `test_not_running_after_hour_gap`: the last train reaches Ruggles at 06:40. At T=8:00 that day is not running (1 not-running, 0 running); at T=7:30 it's running.
  - `test_day_without_pair_trains_is_not_running`: the line has trips that day but none stopping at the origin, so every T counts that day as not running.
  - `test_any_green_branch_counts`: a Green-D trip Copley 08:00 → Park Street 08:06 gives a green `place-coecl` → `place-pktrm` row with `days_running[480+6-240] == 1`.
  - `test_after_midnight_arrival`: Ruggles at "25:05", so at T=1510 the day is running.
  - `test_windows`: with `end` = 2026-12-10, a weekday 100 days earlier is excluded and a Saturday 100 days earlier is included.
  - `test_all_pairs_present`: the row count is `(20*19 + 25*24) * 3 == 2940`, including pairs with no trains.
  - `test_ride_median_by_hour`: three 08:xx legs with 600, 660, 900 s ride give `ride_p50_by_hour_s[8-4] == 660`.
  - `test_station_activity_last_seen`: Symphony is seen only on 2026-09-01, so `last_seen == 2026-09-01`. A never-seen station gives null.
- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Implement** `answers.py` as above.
- [ ] **Step 4: Run the tests.** Expected: all pass.
- [ ] **Step 5: Real-data sanity check.** Run a scratch script (don't commit it) that downloads the last 180 days, runs `load_stops` and `compute_answers`, and prints three things:
  - runtime and peak memory;
  - Forest Hills → Ruggles, weekday, 8:00 AM, as p50/p90/days;
  - Northeastern → Park Street, weekday, 9:00 AM;
  - the median Forest Hills dwell (`board_s − arr_s`).

  Expected: plausible minutes (10–30) and a runtime under 15 minutes. **Show the author these numbers.** If the terminal rule shifts answers by more than 3 minutes compared with plain `arr_s`, raise it with the author before continuing.
- [ ] **Step 6: Commit** `git commit -am "pipeline: answers and station activity"`

---

### Task 5: Monthly trend

**Files:**
- Create: `pipeline/reliability/trend.py`
- Test: `pipeline/tests/test_trend.py`

**Interfaces:**
- Consumes: the `stops` table; the same legs/ASOF approach as Task 4 (factor the shared legs SQL into a helper in `answers.py`: `pair_legs_sql(line: str, origin: str, day_type: str, start: date | None, end: date | None) -> str`, where `None` means no date bound)
- Produces: `compute_trend(con) -> None`, which creates table `trend(line, origin, dest, month DATE, allow_p50_s INTEGER, allow_p90_s INTEGER, days INTEGER)` from **weekday** days in `stops` and T in `TREND_T_MINUTES`. The percentiles are over all running (day, T) samples in the month; `days` is the number of distinct days with at least one running sample. Pairs or months with no running samples get no row.

- [ ] **Step 1: Write the failing tests**
  - `test_trend_two_months`: weekdays in October and November with constant allows of 12 min and 20 min give two rows with p50 values 720 and 1200, and `days` equal to the number of fixture days.
  - `test_trend_ignores_weekends_and_non_morning`: Saturday trains and a weekday train arriving at 15:00 produce no rows.
- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run the tests.** Expected: pass.
- [ ] **Step 5: Commit** `git commit -am "pipeline: monthly trend"`

---

### Task 6: Quality gate, publish, CLI

**Files:**
- Create: `pipeline/reliability/quality.py`, `pipeline/reliability/publish.py`, `pipeline/reliability/__main__.py`
- Test: `pipeline/tests/test_quality.py`

**Interfaces:**
- Consumes: `fetch_index`, `select_days`, `download`, `load_stops`, `LoadStats`, `compute_answers`, `compute_station_activity`, `compute_trend`
- Produces:
  - `class QualityError(Exception)`
  - `check_outputs(con, stats: LoadStats) -> list[str]`. The answer row count is fixed at 2940 because every pair is always present, so no comparison with the previous run is needed. It returns problem strings when:
    - `answers` doesn't have 2940 rows;
    - any `allow_p90_s` is < 0 or > 10800;
    - any line's `missing_rate` is > 0.25;
    - Forest Hills → Ruggles weekday at 8:00 has fewer than `MIN_DAYS` running days;
    - `stats.rows_kept == 0`.
  - `@dataclass class RunInfo: kind: str; started_at: datetime; window_start: date; window_end: date; stats: LoadStats`
  - `publish(con, dsn: str, run: RunInfo, trend_mode: Literal["replace", "merge_recent"]) -> None`. It creates `stations_new`, `answers_new`, `trend_new` and fills them with `COPY`. `stations` takes `last_seen` from `station_activity`. With `merge_recent`, it first copies live `trend` rows older than the previous month, then adds the computed rows for the previous and current month. In **one transaction** it drops the live tables and renames the `_new` ones, creating tables on first run. Finally it inserts a `pipeline_runs` row with status `ok`.
  - CLI `python -m reliability nightly [--end YYYY-MM-DD] [--cache-dir DIR] [--dry-run]` (default cache: `pipeline/.cache`, resolved from the package, so it is the same wherever the command runs):
    - Window: the last `WEEKEND_WINDOW_DAYS` complete days.
    - Then: load → answers → station activity → trend for the window's last two months → gate → publish(`merge_recent`).
    - The DSN comes from env `DATABASE_URL` (via `python-dotenv` reading `pipeline/.env`).
    - Exits 1 with the problems listed if the gate fails; nothing is published.
  - CLI `python -m reliability backfill [--since 2019-09-16] [--cache-dir] [--keep-cache] [--dry-run]`:
    - Month by month: download, then load into a fresh in-memory DuckDB, then `compute_trend`, appending to a persistent `trend_all` table in `pipeline/.cache/backfill.duckdb`. Delete that month's files unless `--keep-cache`.
    - Sum `LoadStats` across months.
    - Then run the nightly steps and publish with `trend_mode="replace"`, using `trend_all`.
  - `--dry-run` prints a summary (rows, runtime, the three sanity answers from Task 4 Step 5) instead of publishing.

- [ ] **Step 1: Write the failing tests:** `test_quality.py`, one test per problem string above, plus `test_clean_outputs_pass` that returns `[]`. Use a small in-memory `answers` table built in the test.
- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Implement** `quality.py`, `publish.py` (psycopg 3, `cursor.copy(...)`, `write_row`), and `__main__.py` (argparse).
- [ ] **Step 4: Run the tests.** Expected: pass.
- [ ] **Step 5: Run the real nightly in dry-run mode.** `.venv/Scripts/python -m reliability nightly --dry-run`. Expected: summary printed, gate passes.
- [ ] **Step 6: Run the real nightly against Neon** (needs Task 0 Step 3). `.venv/Scripts/python -m reliability nightly`. Expected: exit 0. Check with `psql` or a short Python query that `answers` has 2940 rows and `pipeline_runs` has one `ok` row. Run it a second time: the output is the same and there are still 2940 rows.
- [ ] **Step 7: Commit** `git commit -am "pipeline: quality gate, publish, CLI"`

---

### Task 7: Backfill and scheduled jobs

**Files:**
- Create: `.github/workflows/ci.yml`, `.github/workflows/nightly.yml`, `.github/workflows/backfill.yml`

**Interfaces:**
- Consumes: the CLI from Task 6
- Produces: a daily refresh; the full-history `trend` table in Neon

- [ ] **Step 1: Write the workflows.**
  - `ci.yml` (push/PR): a Python 3.12 job runs `pip install -e pipeline[dev]` then pytest; a Node 22 job runs `npm ci` then `npm test` then `npm run build` in `web/` (the web job is added in Task 8).
  - `nightly.yml`: `schedule: cron "0 10 * * *"` plus `workflow_dispatch`, running `python -m reliability nightly` with `DATABASE_URL: ${{ secrets.DATABASE_URL }}`.
  - `backfill.yml`: `workflow_dispatch` only, running `python -m reliability backfill`.
- [ ] **Step 2: Run the backfill locally** (needs about 1 GB of free disk at a time, since month files are deleted as it goes): `.venv/Scripts/python -m reliability backfill`. Expected: exit 0 and a `pipeline_runs` row of kind `backfill` with `rows_read` around 125M. Record its runtime and numbers for the README. If it can't finish by the end of 2026-12-13, rerun with `--since 2022-01-01` and say so in the README (spec risk fallback).
- [ ] **Step 3: Push** to GitHub (needs Task 0 Step 1). Add the repo secret `DATABASE_URL` (the author pastes it in GitHub → Settings → Secrets). Trigger `nightly` manually. Expected: a green run and a new `ok` row in `pipeline_runs`.
- [ ] **Step 4: Commit** `git commit -am "ci: tests, nightly and backfill workflows" && git push`

---

### Task 8: Site scaffold, data access, planning answer

**Files:**
- Create: `web/` via `npx create-next-app@latest web --ts --tailwind --app --src-dir --eslint --use-npm`
- Create: `web/prisma/schema.prisma`, `web/src/lib/grid.ts`, `web/src/lib/answer.ts`, `web/src/lib/db.ts`, `web/src/components/TripForm.tsx`, `web/src/components/AnswerCard.tsx`, `web/src/components/Footer.tsx`
- Modify: `web/src/app/page.tsx`, `web/src/app/layout.tsx`, `web/package.json` (scripts: `"test": "vitest run"`, `"postinstall": "prisma generate"`)
- Test: `web/src/lib/grid.test.ts`, `web/src/lib/answer.test.ts`

**Interfaces:**
- Consumes: the Postgres tables listed in File Structure
- Produces:
  - `grid.ts`:
    - `GRID_START_MIN = 240`, `GRID_LEN = 1380`, `MIN_DAYS = 15`
    - `type DayType = "weekday" | "saturday" | "sunday"`
    - `parseArriveBy(s: string): number | null`: "HH:MM" → service-day minute; times before 04:00 get +1440; invalid input gives null.
    - `formatClock(min: number): string` ("7:38 AM", 1510 → "1:10 AM")
    - `dayTypeFor(d: Date): DayType` (America/New_York; service day rolls over at 04:00)
    - `serviceDayEpoch(now: Date, min: number): number` (epoch seconds of that service-day minute on the current service day)
  - `answer.ts`:
    - `type AnswerRow = { allowP50S: number[]; allowP90S: number[]; daysRunning: number[]; daysNotRunning: number[]; ridePerHourS: number[] }`
    - `type Answer = { status: "ok"; beAtMin: number; usualMin: number; badMin: number; daysRunning: number; daysNotRunning: number } | { status: "not_enough_data" | "not_running"; daysRunning: number; daysNotRunning: number } | { status: "out_of_range" | "same_station" | "no_such_pair" | "station_closed"; stationName?: string }`
    - `answerAt(row: AnswerRow | null, arriveByMin: number): Answer`. Rules: `usualMin = ceil(p50/60)`, `badMin = ceil(p90/60)`, `beAtMin = arriveByMin − badMin`. Status is `not_running` if not-running days > running days, else `not_enough_data` if running days < 15.
    - `checkPair(from: StationInfo | undefined, to: StationInfo | undefined, today: Date): Answer | null`, where `StationInfo = { stationId: string; name: string; lastSeen: Date | null }`. Returns `no_such_pair` if either station is undefined (unknown id, or not on the selected line), `same_station` if the ids match, `station_closed` (with `stationName`) if either `lastSeen` is null or more than 14 days before `today`, else `null`. The page calls it before `answerAt`.
  - `db.ts`: `getStations(): Promise<Station[]>`, `getAnswerRow(line, origin, dest, dayType): Promise<AnswerRow | null>`, `getTrend(line, origin, dest): Promise<TrendPoint[]>`, `getLatestRuns(): Promise<{ backfill: Run | null; nightly: Run | null }>`
  - Page query params: `line` (`orange|green`), `from`, `to` (station ids), `by` ("HH:MM"), `day` (DayType). Defaults: orange, `place-forhl` → `place-rugg`, 08:00, today's day type.

- [ ] **Step 1: Scaffold** the app. Add `prisma`, `@prisma/client`, `vitest`. Write `schema.prisma` mapping models `Station`, `Answer`, `Trend`, `PipelineRun` onto the four tables with `@@map`/`@map`, composite `@@id`, and `Int[]` arrays. If the current Prisma version requires a driver adapter for Postgres, use `@prisma/adapter-pg`. Run `npx prisma generate`. Expected: generates cleanly.
- [ ] **Step 2: Write the failing tests**

```ts
// grid.test.ts
expect(parseArriveBy("08:00")).toBe(480); expect(parseArriveBy("00:45")).toBe(1485); expect(parseArriveBy("8am")).toBeNull();
expect(formatClock(458)).toBe("7:38 AM"); expect(formatClock(1510)).toBe("1:10 AM");
expect(dayTypeFor(new Date("2026-12-12T15:00:00Z"))).toBe("saturday");
expect(dayTypeFor(new Date("2026-12-13T07:30:00Z"))).toBe("saturday"); // 2:30 AM Sunday local is still Saturday's service day

// answer.test.ts — row helper fills arrays with a value at index 480-240
expect(answerAt(rowWith({ p50: 14*60, p90: 22*60, run: 61, not: 2 }), 480))
  .toEqual({ status: "ok", beAtMin: 458, usualMin: 14, badMin: 22, daysRunning: 61, daysNotRunning: 2 });
expect(answerAt(rowWith({ run: 10, not: 3 }), 480).status).toBe("not_enough_data");
expect(answerAt(rowWith({ run: 5, not: 40 }), 480).status).toBe("not_running");
expect(answerAt(rowWith({}), 230).status).toBe("out_of_range");      // before 4:00 AM
expect(answerAt(null, 480).status).toBe("no_such_pair");
const fh = { stationId: "place-forhl", name: "Forest Hills", lastSeen: new Date("2026-12-10") };
const sym = { stationId: "place-symcl", name: "Symphony", lastSeen: new Date("2026-09-01") };
const today = new Date("2026-12-12");
expect(checkPair(fh, fh, today)?.status).toBe("same_station");
expect(checkPair(fh, sym, today)).toEqual({ status: "station_closed", stationName: "Symphony" });
expect(checkPair(fh, undefined, today)?.status).toBe("no_such_pair");
expect(checkPair(fh, { ...sym, stationId: "place-rugg", lastSeen: new Date("2026-12-10") }, today)).toBeNull();
```

- [ ] **Step 3: Run them.** `cd web && npm test`. Expected: FAIL.
- [ ] **Step 4: Implement** `grid.ts`, `answer.ts`, `db.ts`.
- [ ] **Step 5: Build the page.**
  - A server component reads the params, calls `checkPair`, then `answerAt`. `station_closed` renders as "No trains have stopped at {name} recently".
  - `TripForm` is a plain GET `<form>`, so it works without JavaScript: Orange/Green line tabs, From/To selects with campus stations listed first under a "Campus" group, a time input, and a day select.
  - `AnswerCard` renders each status. The ok copy follows the spec sketch: "Be at {from} by {time}", "to arrive by {by}, 9 times out of 10", "Plans for {bad} min (a bad day). Usually {usual} min is enough.", "Includes waiting for the train · based on {n} {daytype}s". When not-running days > 0, add "Trains weren't running at this time on {k} of the last {n+k} {daytype}s."
  - `Footer` has the exact Global Constraints text.
  - Mobile-first Tailwind; no MBTA colors used as branding. Plain line-color dots are fine.
- [ ] **Step 6: Run the tests** (`npm test`, expect pass) **and the app** with `npm run dev`. Check in the browser:
  - Forest Hills → Ruggles, 8:00 weekday shows a plausible answer.
  - A Symphony trip shows the closed message.
  - From = To shows the friendly message.
  - "00:45" gives that service day's late-night answer (or not running), never a wrong-day number.
- [ ] **Step 7: Commit** `git add -A && git commit -m "web: planning answer"` (and enable the web job in `ci.yml`).

---

### Task 9: Trend chart and How it works page

**Files:**
- Create: `web/src/components/TrendChart.tsx`, `web/src/app/how-it-works/page.tsx`
- Modify: `web/src/app/page.tsx`

**Interfaces:**
- Consumes: `getTrend`, `getLatestRuns` (Task 8)

- [ ] **Step 1: Build `TrendChart`** as a client component with Recharts. X is month; there are two lines, "usual" (p50) and "bad day" (p90), in minutes. The caption reads "Weekday mornings (7–10 AM arrivals), {from} → {to}". Months with fewer than 5 days are hidden. It goes under the answer on `/`.
- [ ] **Step 2: Build `/how-it-works`.** Plain-language sections:
  - where the data comes from;
  - what "time to allow" means;
  - the 90% rule;
  - not-running days;
  - how gaps are filled;
  - the nightly job;
  - a numbers table from the latest backfill and nightly runs: files read, rows read, rows kept, missing rate per line, run time, last updated;
  - links to the repo.
- [ ] **Step 3: Verify** with `npm run dev`. The chart renders for Forest Hills → Ruggles and shows 2019 onward (or 2022 onward under the fallback). The How it works numbers match `pipeline_runs`.
- [ ] **Step 4: Commit** `git commit -am "web: trend chart and how it works"`

---

### Task 10: Live mode and alerts

**Files:**
- Create: `web/src/lib/mbta.ts`, `web/src/lib/live.ts`, `web/src/app/api/live/route.ts`, `web/src/components/LivePanel.tsx`, `web/src/components/AlertBanner.tsx`
- Modify: `web/src/app/page.tsx`
- Test: `web/src/lib/live.test.ts`

**Interfaces:**
- Consumes: `serviceDayEpoch`, `dayTypeFor`, `getAnswerRow` (for `ridePerHourS`)
- Produces:
  - `mbta.ts` (`import "server-only"`):
    - `fetchPredictions(stationId: string, routes: string[]): Promise<V3Prediction[]>` calls `/predictions?filter[stop]=…&filter[route]=…&include=vehicle`.
    - `fetchAlerts(routes: string[]): Promise<V3Alert[]>` calls `/alerts?filter[route]=…&filter[datetime]=NOW`.
    - Both send header `x-api-key`, use `next: { revalidate: 20 }`, and throw `MbtaError` on non-2xx.
  - `live.ts`:
    - `type TripPrediction = { tripId: string; departO: number; arriveD: number; stoppedAtO: boolean }` (epoch seconds)
    - `pairTrips(atOrigin: V3Prediction[], atDest: V3Prediction[]): TripPrediction[]`: joins by trip id. Drops `schedule_relationship` CANCELED/SKIPPED, and drops origin predictions whose departure is null or past with no vehicle. Uses departure, falling back to arrival, at O, and arrival, falling back to departure, at D. Requires `arriveD > departO`. Sorted by `departO`.
    - `isLiveCovered(trips: TripPrediction[], arriveByS: number, marginS = 180): boolean`: true if any trip has `arriveD >= arriveByS − marginS`.
    - `pickTrains(trips: TripPrediction[], nowS: number, arriveByS: number, marginS = 180): { catchTrip: TripPrediction; safer: TripPrediction | null } | null`
    - `countdownLabel(secondsAway: number, stoppedAtO: boolean): string`: "Boarding" when stopped and ≤ 90 s, "Arriving" when ≤ 30 s, else "N min" with rounding half up.
    - `compareRide(liveS: number, usualS: number): string`: "about usual" within ±60 s, else "N min slower than usual" / "N min faster than usual".
    - `relevantAlerts(alerts: V3Alert[], line: "orange" | "green", stationIds: string[]): V3Alert[]`: keeps alerts whose informed entities hit any of the stations from O through D, or the whole route. Order: suspension, shuttle, station closure, then the rest by severity descending.
  - `GET /api/live?line&from&to&by` →
    ```
    { mode: "live", catchTrip, safer, rideNote, nextTrains: {label, tripId}[], alerts }
    | { mode: "planning", alerts, error?: true }
    ```
    `error: true` whenever MBTA calls fail or the key is missing (with a status 200 response).

- [ ] **Step 1: Write the failing tests**
  - `pairTrips` drops a CANCELED trip, drops a null-departure trip with no vehicle, and joins two stations by trip id.
  - With trips arriving D at by−600, by−240, and by−120, `pickTrains` returns the by−240 trip as `catchTrip` and the by−600 trip as `safer`.
  - `pickTrains` returns null when the only trip arrives at by−60.
  - `pickTrains` skips a trip whose `departO < now`.
  - `isLiveCovered` is false when the latest prediction arrives before by−180 and none after.
  - `countdownLabel`: (25, false) gives "Arriving", (80, true) gives "Boarding", (150, false) gives "3 min", (89, false) gives "1 min".
  - `compareRide`: (900, 860) gives "about usual"; (1080, 840) gives "4 min slower than usual".
  - `relevantAlerts` puts a SUSPENSION before a DELAY and drops an alert for an unrelated station.
  - The live route handler returns `{ mode: "planning", error: true }` when `fetchPredictions` rejects (mock `mbta.ts`).
- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Implement** `mbta.ts`, `live.ts`, and the route.
  - The route only checks live mode when `dayTypeFor(now)` equals the selected day and `by` is still ahead today.
  - Green uses all four Green routes (spec 6.2/6.5).
  - The usual ride for `rideNote` comes from `ridePerHourS[hour(departO) − 4]`.
- [ ] **Step 4: Run the tests.** Expected: pass.
- [ ] **Step 5: Build `LivePanel`** (client; fetches `/api/live` on load and every 30 s) and `AlertBanner` (above the answer, always shown when there are alerts).
  - Live copy: "Catch the train leaving in {min} min ({clock})", "Predicted at {to} {clock} ({ride} min ride, {rideNote})", "Safer: the train leaving in … ({clock}), predicted at {to} {clock}", "For reference: usually {usual} min is enough · bad day {bad} min". Then "Next trains" with `countdownLabel`s.
  - Planning mode keeps the server-rendered answer, and adds "Live train times show up here closer to your trip" unless `error`.
  - If the route returns no predictions at the origin at all: between 1:00 and 5:00 AM local, show "Service has ended for the day" (display guidelines). Otherwise show "No live predictions right now".
- [ ] **Step 6: Measure the prediction horizon.** With `npm run dev`, call `/api/live` for Forest Hills → Ruggles with `by` set 15, 30, 60, and 90 minutes ahead. Note where live mode stops, and record it in the README.
- [ ] **Step 7: Commit** `git commit -am "web: live mode and alerts"`

---

### Task 11: Deploy, verify, README

**Files:**
- Create/Modify: `README.md`; app name in `web/src/app/layout.tsx` metadata and the header

- [ ] **Step 1:** Set the final name chosen by the author.
- [ ] **Step 2: Import the repo in Vercel** with root directory `web` and env vars `DATABASE_URL` (pooled) and `MBTA_API_KEY` (the author enters them in the Vercel dashboard). Deploy. Expected: the build succeeds and the URL loads.
- [ ] **Step 3: End-to-end check on the deployed URL**, at desktop and 375 px width. For each, record pass/fail:
  - a campus trip in planning mode;
  - a trip in live mode (the next 30 minutes), with countdown labels;
  - an alert shown, if any is active;
  - Symphony shows the closed message;
  - From = To;
  - 00:45 arrival;
  - the How it works numbers;
  - the footer text;
  - and the nightly workflow's latest run is green.
- [ ] **Step 4: Write the README:**
  - what it is, plus a screenshot;
  - the live link;
  - architecture diagram (from the spec);
  - the data-intensive part with real numbers from `pipeline_runs`: files, rows, GB, runtime;
  - the core calculation in plain words;
  - gap filling and the not-running rule;
  - decisions and trade-offs (approaches A/B/C);
  - how to run the pipeline and site locally;
  - the prediction horizon finding;
  - what's next: transfers, the registration seat-fill tracker, measuring prediction accuracy;
  - data attribution.
- [ ] **Step 5: Commit and push** `git commit -am "docs: README" && git push`. Confirm Vercel redeploys and the live site still passes Step 3's checklist.
