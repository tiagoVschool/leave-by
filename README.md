# Leave By

**When to be at the station so you make it on time**, for the Orange Line and the Green Line around Northeastern, based on seven years of real train data rather than the schedule.

**Live site:** [leave-by-seven.vercel.app](https://leave-by-seven.vercel.app)

![Leave By: "Be at Forest Hills by 7:47 AM to arrive by 8:00 AM, 9 times out of 10"](docs/screenshot.jpg)

- **Planning ahead.** "Be at Forest Hills by 7:47 AM to arrive by 8:00 AM, 9 times out of 10. Plans for 13 min (a bad day). Usually 9 min is enough." The answer includes waiting for the train and comes from every comparable day in recent history.
- **Leaving soon.** When live MBTA predictions reach your arrival time, the page switches to "Catch the train leaving in 7 min (6:18 PM), predicted at Ruggles 6:26 (8 min ride, about usual)", with a safer earlier train and active service alerts.
- **How has this trip changed?** A monthly chart since 2019. For example, Forest Hills → Ruggles bad-day times rose during the 2022–2023 slow zones and have improved since late 2024.

## The data-intensive part

The MBTA publishes one Parquet file per day recording when every subway train actually stopped at every station ([LAMP](https://performancedata.mbta.com)). This project processes all of it:

| | Full history (one-time backfill) | Every night |
|---|---|---|
| Daily files | 2,612 (Sept 2019 to today; empty days skipped) | 365 (the last year) |
| Data downloaded | 3.24 GB | ~0.5 GB |
| Train-at-station records read | **98,082,144** | ~14.7 million |
| Records kept (Orange + Green, our 45 stations) | 36,699,838 | ~5.9 million |
| Run time (laptop / GitHub Actions) | ~11 min (5 min with files cached) | ~2–3 min plus download |

The output is small on purpose. There are **2,940 rows**, one per station pair (about 1,000) and day type (weekday, Saturday, Sunday). Each row holds **minute-by-minute arrays** for every arrival time from 4:00 AM to 2:59 AM: usual and bad-day time to allow, and how many days the answer rests on. The website only looks answers up; it never crunches data on a page view.

```
 LAMP daily Parquet files ──► pipeline (Python + DuckDB) ──► Postgres (Neon)
     GitHub Actions: one-time backfill, then nightly          │
                                                              ▼
                       MBTA V3 API (predictions, alerts) ──► Next.js site on Vercel
```

### The core calculation

For a station pair O → D, an arrival time T and one past day:

1. Find the latest train that stopped at O and then reached D by T.
2. **Need to be at O** = when that train was at O. At end-of-line stations, where trains wait with doors open, it's the minute before it left.
3. **Time to allow** = T − need to be at O. That is riding plus the wait that train spacing forces on you.

Across recent days (the last 90 for weekdays, a year for weekends), "usually" is the median day and "be at O by" uses the **90th-percentile** day ("9 times out of 10"). DuckDB computes this for every minute of the day at once with an **ASOF join** ("for each T, the latest train at or before T"), one origin station at a time so memory stays under 4 GB even on a year of data. See [`pipeline/reliability/answers.py`](pipeline/reliability/answers.py).

**Days the trains weren't running.** If no train got there within an hour of T (shuttle buses, service ended, a bypassed station), that day is left out of the estimate and counted separately. The page then says, for example, "Trains weren't running at this time on 2 of the last 61 weekdays." Ordinary bad delays, even 45 minutes, still count.

### Real data is messy

All of these were found on the real files, and each has a regression test:

- **Missing timestamps** (about 3% of Green Line rows recently). A gap mid-trip is filled by straight-line interpolation between the stops before and after it, by stop sequence. Missing first or last stops are dropped. A line-day with over 20% unfillable gaps is dropped entirely.
- **Reused trip IDs.** The same `trip_id` appears on two Green branches for different trains, so a trip is identified by (route, trip ID). Some "added" trips reuse one ID all day: legs with a negative or over-2-hour ride are ignored.
- **Duplicate rows** for one station in one trip: the row that has a timestamp wins.
- **Empty daily files** (3 KB) and closed stations (Symphony gets a stray record or two a day): a station counts as served only on days with at least 20 trains.
- **A quality gate** runs before publishing:
  - every pair is present;
  - no negative or over-3-hour times;
  - missing-data rates are sane;
  - at least 95% of the window's files were read;
  - a known-busy trip has enough data.

  If any check fails, nothing is published and yesterday's answers stay up. Publishing itself is **all-or-nothing**: new tables are filled, then swapped in within one Postgres transaction.

## Decisions and trade-offs

| Approach | Trade-off | |
|---|---|---|
| **Precompute answers nightly; the site looks them up** | Fast pages, free hosting, simple. Answers refresh daily, and new kinds of questions need pipeline changes. | **Chosen** |
| Store cleaned history; compute per request | Flexible (any date range or confidence level), but the full history doesn't fit a free database and every page view runs a heavy query. | Not chosen |
| Our own always-on collector polling the live feed | Shows streaming, but needs a paid always-on server, and a few days of our own data is worse than the MBTA's seven years. | Later, maybe |

Other calls:
- Green Line trips on the shared Copley–Lechmere stretch count trains of **any** branch, because riders take whichever comes first.
- **Weekends use a year of history.** On 10 of 23 Saturdays between late June and mid-December 2026, no Green Line trains ran through Park Street, Copley or Northeastern (weekend track work). A 180-day window then held only 13 normal Saturdays, under the 15-day minimum, so most Green Line Saturday trips had no answer. A year holds about 38.
- Live mode keeps a **3-minute** margin and always shows a safer train. MBTA predictions reach about **45–60 minutes** ahead, so live mode appears close to departure and the history-based answer covers everything else.
- Live data follows the MBTA's [real-time display guidelines](https://www.mbta.com/developers/real-time-display-guidelines): minutes, "Arriving", "Boarding", canceled and skipped trips hidden, and suspensions and closures shown first. Informational alerts (severity under 3) are left out.
- **Holidays aren't guessed.** The day picker defaults to the schedule the MBTA says it runs that day, from its published service calendar (the V3 API's `/services`). Lines differ: on MLK Day 2027 the Orange Line runs a Saturday schedule and the E branch a normal weekday one. When it differs from the calendar the page says so ("Christmas Day: Orange Line trains run a Sunday schedule."). The calendar is published a few months ahead; past that, or if the API doesn't answer, the plain calendar is used. See [`web/src/lib/schedule.ts`](web/src/lib/schedule.ts).
- **After midnight**, an arrival time that has already passed tonight means the coming morning: at 2 AM, "arrive by 8:00 AM" plans for today's 8:00 AM, not last night's.

## Known limits

- **Holidays in the history.** The pipeline leaves out 12 holidays a year from a standard Massachusetts list instead of checking which schedule the MBTA actually ran. Using the MBTA's archived schedules would let those days count as the Saturday or Sunday they really were, and catch special days the list misses, like New Year's Eve.
- **A station reopening after a long closure** (Symphony, expected 2029) would at first count its closed weeks as days without trains, so for several weeks the page would say trains usually aren't running there. The fix is to note when a station reopens and use only the days since then for trips through it.

## Run it locally

**Pipeline** (Python 3.12+):

```bash
cd pipeline
python -m venv .venv && .venv/Scripts/pip install -e ".[dev]"   # .venv/bin/pip on macOS/Linux
.venv/Scripts/python -m pytest -q                                 # 44 tests
.venv/Scripts/python -m reliability nightly --dry-run             # downloads 365 days, prints sample answers
```

Put `DATABASE_URL=` (a direct, unpooled Postgres URL) in `pipeline/.env` to publish. Use `python -m reliability backfill` for the full history.

On Windows, keep the virtual environment in a short path: psycopg's DLL fails to load under very long paths.

**Website** (Node 24):

```bash
cd web
npm install          # also generates the Prisma client
npm test             # 86 tests
npm run dev
```

`web/.env.local` needs `DATABASE_URL` (pooled) and, optionally, `MBTA_API_KEY` (without one the MBTA API allows 20 requests a minute).

**Scheduled jobs:** `.github/workflows/nightly.yml` runs every day at 10:00 UTC with the `DATABASE_URL` repository secret. GitHub pauses scheduled workflows in public repos after 60 days without commits; re-enable it from the Actions tab if that happens. The site stays up and keeps serving the last answers.

## What's next

- The two fixes under Known limits.
- Trips with a transfer, for example Red Line to Orange Line, by combining two trips' variability.
- Measuring how accurate the MBTA's own predictions are, by logging them and comparing with what happened.
- A registration seat-fill tracker: how fast each course section fills, from snapshots taken during registration.

## Stack

Python, DuckDB, psycopg, pytest · Next.js 16 (App Router, Cache Components), TypeScript, Tailwind, Prisma 7 (read-only), Recharts, Vitest · Neon Postgres · Vercel (with Web Analytics: anonymous visit counts, no cookies) · GitHub Actions.

## Data and attribution

Data provided by MassDOT/MBTA under the [MassDOT Developers License Agreement](https://www.mbta.com/developers). This is an independent student project, not affiliated with the MBTA, MassDOT, or Northeastern University. Answers are estimates from past data, not guarantees.
