# Campus T Times: design

*Working title. Written 2026-12-12. Status: draft for approval.*

## 1. Intent and why

A web app that tells a Northeastern student when to be at a T station so they reach their destination on time, based on years of real MBTA train data rather than the schedule.

It is the project the author is submitting with their application to **Sandbox**, Northeastern's student software club, due **2026-12-15**. It has two jobs:

1. Be a working, live web app students would actually use.
2. Show **data-intensive programming**: processing a large real dataset (about 125 million train-at-station records since 2019) into answers people can trust.

The author is not writing the code. Claude builds it; the author reviews as it goes, has every part explained, and **approves every system design decision**. So the code and README must be easy to follow and explain in an interview. Pick clarity over cleverness.

## 2. Users and the two questions

Students riding the **Orange Line** or **Green Line E branch** to or from campus. Campus stations are featured in the UI:
- Orange: Ruggles (`place-rugg`), Massachusetts Avenue (`place-masta`)
- Green E: Prudential (`place-prmnl`), Symphony (`place-symcl`), Northeastern University (`place-nuniv`), Museum of Fine Arts (`place-mfa`), Longwood Medical Area (`place-lngmd`)

Any station → any station on the same line is allowed (for example campus → a co-op downtown).

The screen answers one of two questions, switching automatically:

**Planning ahead** (the arrival time is beyond what live predictions cover):
```
 From [Forest Hills ▾]  To [Ruggles ▾]  Arrive by [8:00 AM]  [Weekday ▾]

   Be at Forest Hills by 7:38
   to arrive by 8:00, 9 times out of 10

   Plans for 22 min (a bad day). Usually 14 min is enough.
   Includes waiting for the train · based on 59 weekdays since September
   Trains weren't running at this time on 2 of the last 61 weekdays.

   Live train times show up here closer to your trip.

   [How this trip has changed since 2019 ── chart ──]
```

**Leaving soon** (live predictions cover the arrival time):
```
   Catch the 7:42 from Forest Hills
   Predicted at Ruggles 7:57 (15 min ride, about usual)

   Safer: the 7:35, predicted at Ruggles 7:50
   For reference: usually 14 min is enough · bad day 22 min
```

Above either: any active MBTA service alert that affects the trip (shuttle buses, suspensions, station closures, delays).

## 3. Goals, non-goals, anti-goals

**Goals (v1, by 2026-12-15)**
- Live public URL on Vercel, public GitHub repo with a README that explains the data pipeline.
- History-based "be at the station by" answer for any station pair on Orange or Green E, by day type and arrival time to the minute.
- Live "leaving soon" mode from MBTA predictions, plus service alerts.
- A trend chart per station pair from 2019 to now.
- A "How it works" page with real numbers from the latest pipeline run (files read, records read and kept, missing-data rates, run time, last updated).
- A nightly job that keeps the answers fresh without anyone touching it.

**Non-goals (v1)**
- Transfers between lines, buses, commuter rail, Red/Blue lines, and Green B/C/D stations that aren't on the E route. B/C/D *trains* do count on the stretch they share with the E (see 6.2).
- Collecting our own data from the live feed (possible later).
- User accounts, saved trips, notifications.
- Walking time from home (the answer is "be at the station by").
- The registration seat-fill tracker (mentioned only as "what's next" in the README).

**Anti-goals: failures even if the code "works"**
- A confident answer built on thin or broken data. Always show how many days the answer is based on. Below a minimum, say "not enough recent data" instead of a number.
- Pretending history applies during a disruption. Active alerts are shown first. A station with no recent trains (Symphony right now) says so plainly.
- Missing records making trips look slower than they are. The data has gaps (see section 4), and naive handling inflates wait times.
- Presenting live predictions as certain. The leaving-soon pick keeps a safety margin and shows a safer option.
- Looking like an official MBTA or Northeastern product. No MBTA or Northeastern logos or branding. A footer says it's an independent student project using MBTA open data.
- A pipeline that only runs on one laptop. Everything must be reproducible from the repo.
- Broken on phones. Students will use this on their phones, so build for mobile first.

## 4. Verified data facts

From a sample of real files (2026-12-10 and 2020-10-14):

- **Source:** MBTA LAMP subway performance files, one Parquet file per service day.
  `https://performancedata.mbta.com/lamp/subway-on-time-performance-v1/YYYY-MM-DD-subway-on-time-performance-v1.parquet`
  Index: `.../subway-on-time-performance-v1/index.csv` (`size_bytes,last_modified,service_date,file_url`). It covers 2019-09-15 to yesterday (about 2,640 files). Each file is about 1–1.8 MB, and a new day's file appears around 08:30 UTC the next morning.
- **Size:** about 47,500 rows per day for all lines, about 125M rows and about 4.5 GB in total. Orange plus all Green branches are about 33,000 rows per day today.
- **Rows:** one row per (trip, stop) per service day. The useful columns are:
  `service_date` (int, YYYYMMDD) · `route_id` (`Orange`, `Green-E`) · `trip_id` · `direction` (`North`/`South`, `East`/`West`) · `direction_id` (bool) · `parent_station` (station ID such as `place-nuniv`, not a name) · `stop_id` (platform) · `stop_sequence` · `stop_timestamp` (POSIX seconds the train stopped at this station) · `move_timestamp` · `travel_time_seconds` · `headway_branch_seconds` · `scheduled_arrival_time` (seconds after midnight).
- **Columns are identical in 2020 and 2026 files.**
- **Gaps:** `stop_timestamp` is null for about 6.6% of Green-E rows today (0.9% in 2020) and about 0% for Orange.
- **Stations change:** Symphony had normal service in 2020 but has about 1 row per day now (closed or bypassed). The Green Line Extension stations (Medford/Tufts, Union Square, etc.) only exist from 2022. Some trips start or end at unusual stations (short turns).
- **Service days run past midnight:** the 2026-12-10 file has timestamps until 03:01 on Dec 11. Times are in America/New_York.
- **Live data:** MBTA V3 API (`api-v3.mbta.com`), free key, 1,000 requests/min with a key. Endpoints used: `/predictions`, `/alerts`.
- **License (read 2026-12-12):** MassDOT Developers License Agreement (2009, linked from mbta.com/developers). It grants the right to "use, reproduce, and redistribute the Data" and to combine it with other data, so storing derived statistics is fine. We must:
  - "Clearly acknowledge MassDOT as the provider of the Data."
  - Not represent ourselves as MassDOT/MBTA or a partner of theirs.
  - Not "make any representations, warranties, or guarantees to Third Parties with respect to the Data."
  - Not use MassDOT/MBTA logos or trademarks.
  - Not misrepresent the data or claim ownership of it.

  No caching rules.
- **Real-time display guidelines** (mbta.com/developers/real-time-display-guidelines): these are recommendations, not license terms, and we follow them where they fit:
  - Subway countdowns are shown in minutes, with "Arriving" at 30 seconds or less and "Boarding" when the train is stopped at the station.
  - Predictions with no departure time and no vehicle data are hidden.
  - Trips marked `CANCELED` or `SKIPPED` are hidden.
  - Alerts come first, with suspensions and station closures prioritized.
  - When there are no predictions, fall back to "Every 8–13 min" headways.
  - "Service has ended for the day" after the last train.

## 5. Approaches considered

| | Approach | Trade-off | Decision |
|---|---|---|---|
| **A** | Nightly job crunches history into a small table of precomputed answers; the site just looks answers up, and calls the live API itself. | Fast pages, free hosting, simple. Answers refresh daily; new kinds of questions need pipeline changes. | **Chosen by the author.** |
| B | Store the cleaned trip history in Postgres; the site computes answers on each request. | Flexible (any date range or confidence level), but the full history doesn't fit a free database, so the trend still needs precomputing; heavy queries per page view; database tuning under deadline. | Not chosen. |
| C | Our own always-on collector polling the live feed. | Shows streaming, but needs a paid always-on server, and 4 days of our own data is worse than the MBTA's 7 years. | Ruled out for v1. |

## 6. Design

### 6.1 Architecture

```
 LAMP daily Parquet files ──► pipeline (Python + DuckDB) ──► Postgres (Neon free tier)
     (GitHub Actions: one-time backfill, then nightly)          │
                                                                ▼
                         MBTA V3 API (predictions, alerts) ──► Next.js site on Vercel
```

Repo layout (monorepo): `pipeline/` (Python), `web/` (Next.js), `.github/workflows/`, `docs/`.

### 6.2 The core calculation

Definitions for one station pair (origin **O** → destination **D**, on one route, D after O in the direction of travel), one service day *d*, and a target arrival minute **T**:

- **Eligible trains:** trips on day *d* that stop at both O and D, with D after O.
  - Orange: Orange trips.
  - Green: trips on **any** Green branch (B, C, D, E). *Decided by the author.* On the shared stretch (Copley, Arlington, Boylston, Park Street, Government Center, Haymarket, North Station, Science Park/West End, Lechmere), riders take whichever Green train comes first. Elsewhere on the E route only E trains stop, so this one rule handles both cases.
- **Latest train:** the eligible train with the latest arrival at D that is still ≤ T.
- **Need to be at O:** that train's arrival time at O (`stop_timestamp` at O). Standing on the platform when it pulls in means you make it. *Claude's call:* at end-of-line stations (Forest Hills, Oak Grove, Heath Street, Medford/Tufts), trains can sit at the platform for minutes before leaving. There, use the departure time minus 1 minute instead, if the data supports it. The build starts by checking whether this distorts answers.
- **Time to allow** for day *d* = T − (need to be at O). This includes riding plus the slack that train spacing forces on you. It is what the UI calls "minutes".
- **Not running** (*decided by the author*): if the latest train arrived at D more than **60 minutes** before T, or no eligible train ran that day, then trains weren't running at that time on day *d*.
  - Typical causes: shuttle buses, service ended, a station bypassed.
  - That day is **left out** of the answer for T and **counted** separately. The UI then says "Trains weren't running at this time on N of the last M weekdays."
  - The answer therefore means "on days the trains were running." Ordinary bad delays, even 45 minutes, still count.
  - If trains weren't running on most days, for example after the last train, the UI says so instead of giving a number.
  - *Claude's call:* the 60-minute threshold.

Across the days in the window for that day type:
- **"Be at O by" (9 times out of 10)** = T − the 90th percentile of time to allow (the same as the 10th percentile of "need to be at O").
- **"Usually enough"** = the median time to allow. **"Bad day"** = the 90th percentile.
- **Sample size** = the number of days trains were running at that time. The "not running" count is stored alongside it.

Also computed, for the live comparison: the **median ride time** O→D by hour (arrival at D minus arrival at O, from complete trips).

**Decided with the author:** the 90% confidence level ("9 times out of 10"), that waiting is included, and that recent history drives the answer. **Claude's calls, open to the author's approval:**
- **Windows:** weekdays use the last 90 days, Saturdays and Sundays the last 180 days (weekends need longer to get enough days).
- **Minimum sample:** at least 15 days, or show "not enough recent data."
- **Holidays:** excluded from the weekday set.
- **Grid:** T runs at 1-minute steps across the service day, including after midnight.

### 6.3 Pipeline outputs (Postgres)

- **Answers:** one row per (route, O, D, day type), holding minute-by-minute arrays of "be at O by", "usually enough", "bad day", sample size, and not-running days, plus median ride time by hour. That's about 1,000 station pairs × 3 day types, about 30 MB. *(Claude's call: arrays keep the table small enough for the free tier. The exact schema is left to the builder.)*
- **Trend:** per (route, O, D, month): usual and bad-day time to allow for weekday arrivals between 7:00 and 10:00, plus sample size. Computed over the full history (about 1,000 pairs × about 88 months).
- **Stations:** ID, name, route, order along the line, campus flag, and whether it had trains recently.
- **Pipeline runs:** files read, rows read, rows kept, missing-data rates, run time, timestamp. These feed the "How it works" page.

**Loads are all-or-nothing** *(Claude's call)*: each run writes new tables and swaps them in within one transaction, so the site never sees half-loaded data. Running the same night twice gives the same result.

### 6.4 Pipeline runs

- **Backfill (once):** download all daily files (about 4.5 GB) and compute the trend over the full history plus the current answers. Runs on GitHub Actions, or on a laptop, from the same code.
- **Nightly (GitHub Actions cron, about 10:00 UTC):** download the last 180 days of files (about 300 MB), recompute the answers, recompute the current month's trend, and swap them in. No raw data is stored between runs.
- **Quality gate:** after computing, check sanity bounds (no negative times, time to allow under 3 hours, row counts within an expected range of the previous run, missing rate under a threshold). If any check fails, the run fails loudly and the old data stays live.

### 6.5 Site (Next.js + TypeScript + Tailwind + Prisma, matching Sandbox's Cooper stack)

- **`/`:** the form (from, to, arrive by, day type) and the answer. The query lives in the URL so a link can be shared. Below the answer is the trend chart.
- **`/how-it-works`:** a plain-language explanation of the pipeline with the numbers from the latest pipeline run, and a link to the repo.
- **Live mode** (a server route; the API key never reaches the browser):
  - Fetch predictions for O and D and match them by trip. Use all Green routes for Green pairs, following the same "stops at both" rule as 6.2.
  - **Catch:** the train with the latest predicted D arrival that is ≤ T − 3 min and leaves O after now. **Safer:** the train before it.
  - Compare the predicted ride time to the historical median ride time for that hour ("about usual", "3 min slower than usual").
  - **When to switch to live mode:** when predictions cover an arrival at D at or after T − 3 min. Otherwise show planning mode. How far ahead MBTA predictions reach will be measured early in the build.
  - Cache MBTA responses for about 20 seconds to stay well under rate limits.
- **Alerts:** active alerts for the route whose affected stops include O, D, or the stops between them, shown above the answer.
- **Footer:** "Data provided by MassDOT/MBTA. Independent student project, not affiliated with the MBTA, MassDOT, or Northeastern. Estimates from past data, not guarantees." This covers the license's attribution and no-guarantee terms.
- **Name:** the final name must not use MBTA/MassDOT trademarks (including the "T" logo). "Campus T Times" is a working title only; the author picks the final name.
- **Leaving-soon display:** "Catch the train leaving in 9 min (7:42)". That's minutes first, per the display guidelines, with the clock time added because the user planned around a clock time. The "Next trains" list uses minutes, Arriving, and Boarding as in the guidelines.

### 6.6 Testing

- **Core calculation:** tests on tiny hand-built days where the right answers can be worked out by hand: missing timestamps, short-turn trips, after-midnight trains, a station with no trains, a partial-day shutdown (the "not running" rule), and a D train serving a shared-stretch pair. Written test-first.
- **Live-mode train picking:** tests on hand-built prediction lists.
- **Quality gate:** runs on every pipeline run (section 6.4).
- **Before submitting:** an end-to-end check on the deployed site, covering both modes, a closed station, and a phone-sized screen.

## 7. Constraints

- **Deadline:** 2026-12-15. Target: deployed by the end of 2026-12-14, with the 15th as buffer.
- **Cost:** free tiers only (Vercel Hobby, Neon free, GitHub Actions free minutes).
- **Accounts the author must create:** GitHub (public repo), Vercel, Neon (through Vercel), and an MBTA V3 API key. Claude cannot create accounts.
- **The author approves system design decisions.** Anything that changes this document's design goes back to the author first.

## 8. Left to the builder

- The exact database schema and Prisma models.
- How to fill timestamp gaps. Suggested: estimate a missing station time from the neighboring stops on the same trip, and drop a pair's day when gaps are too heavy. Whatever is chosen must satisfy the "missing records must not make trips look slower" anti-goal, and must be explained in the README.
- How to tell a holiday from a regular weekday.
- Chart library, visual styling, and copy details beyond the sketches.
- The exact cron time and the quality-gate thresholds.
- How to measure the live prediction horizon.

## 9. Schedule

| Day | Work |
|---|---|
| Dec 12 | Plan approved; accounts and repo; pipeline core calculation with tests. |
| Dec 13 | Backfill run; answer, trend, and run tables loaded; site reads them. |
| Dec 14 | Live mode, alerts, How it works page; deploy; nightly job running. |
| Dec 15 | Buffer; README polish; submit. |

## 10. Risks

- **Backfill takes longer than expected or older files are messy.** Fallback: ship with a shorter trend (for example since 2022) and finish the full history after submission.
- **Prediction horizon turns out to be short (minutes).** Live mode then appears only close to departure. That's acceptable; planning mode covers everything else.
