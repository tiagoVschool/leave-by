import { io } from "next/cache";
import Link from "next/link";
import { Suspense } from "react";
import { AnswerCard } from "@/components/AnswerCard";
import { Footer } from "@/components/Footer";
import { LiveSection } from "@/components/LiveSection";
import { TrendChart } from "@/components/TrendChart";
import { TripForm } from "@/components/TripForm";
import { type Answer, answerAt, checkPair, dataAsOf } from "@/lib/answer";
import { getAnswerRow, getStations, getTrend, type Line, type TrendPoint } from "@/lib/db";
import { DAY_TYPES, type DayType, dayTypeOf, formatClock, parseArriveBy, planDate, serviceDate } from "@/lib/grid";
import { routesForTrip } from "@/lib/live";
import { fetchSchedule } from "@/lib/mbta";
import { scheduleNote } from "@/lib/schedule";

const DEFAULT_PAIR: Record<Line, [string, string]> = {
  orange: ["place-forhl", "place-rugg"],
  green: ["place-pktrm", "place-nuniv"],
};

type SearchParams = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

export default function Page({ searchParams }: PageProps<"/">) {
  return (
    <main className="mx-auto flex w-full max-w-xl flex-col gap-6 px-4 py-8">
      <header>
        <h1 className="text-xl font-bold">Leave By</h1>
        <p className="mt-1 text-sm text-neutral-600 dark:text-neutral-300">
          When to be at the station so you make it on time, based on years of real train data.{" "}
          <Link href="/how-it-works" className="underline">How it works</Link>
        </p>
      </header>
      {/* Reads the URL and the database, so it renders per request (Cache Components needs Suspense here). */}
      <Suspense fallback={<p className="text-neutral-500">Loading…</p>}>
        <Trip searchParams={searchParams as Promise<SearchParams>} />
      </Suspense>
      <Footer />
    </main>
  );
}

async function Trip({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const sp = await searchParams;
  const line: Line = one(sp.line) === "green" ? "green" : "orange";
  await io(); // tells Next.js the current time is read per request, not baked into the static shell
  const now = new Date();
  const fromId = one(sp.from) ?? DEFAULT_PAIR[line][0];
  const toId = one(sp.to) ?? DEFAULT_PAIR[line][1];
  const by = one(sp.by) ?? "08:00";
  const byMin = parseArriveBy(by);
  // After midnight, "8:00 AM" means the coming morning, so default to that day.
  const planned = byMin === null ? serviceDate(now) : planDate(now, byMin);

  let stations, schedule;
  try {
    // The MBTA's own calendar says which schedule runs that day (Sunday on Christmas);
    // fetchSchedule never throws, null means unknown and the plain calendar is used.
    [stations, schedule] = await Promise.all([getStations(line), fetchSchedule(routesForTrip(line, fromId, toId), planned)]);
  } catch {
    return <p>Couldn&apos;t load data right now. Please try again in a minute.</p>;
  }
  const calendarType = dayTypeOf(planned);
  const dayParam = one(sp.day) as DayType | undefined;
  const day: DayType = dayParam && DAY_TYPES.includes(dayParam) ? dayParam : (schedule?.dayType ?? calendarType);
  const scheduleNoteText = scheduleNote(schedule, calendarType, line === "orange" ? "Orange Line" : "Green Line");
  if (stations.length === 0) return <p>No data loaded yet.</p>;

  const from = stations.find((s) => s.stationId === fromId);
  const to = stations.find((s) => s.stationId === toId);
  let answer: Answer;
  if (byMin === null) answer = { status: "out_of_range" };
  else {
    const closed = checkPair(from, to, dataAsOf(stations) ?? now);
    if (closed) answer = closed;
    else {
      try {
        answer = answerAt(await getAnswerRow(line, fromId, toId, day), byMin);
      } catch {
        return <p>Couldn&apos;t load data right now. Please try again in a minute.</p>;
      }
    }
  }

  const trend: TrendPoint[] =
    from && to && from.stationId !== to.stationId ? await getTrend(line, fromId, toId).catch(() => []) : [];

  return (
    <>
      <TripForm line={line} stations={stations} from={from?.stationId ?? DEFAULT_PAIR[line][0]}
        to={to?.stationId ?? DEFAULT_PAIR[line][1]} by={by} day={day} />
      {scheduleNoteText && <p className="-mt-2 text-sm text-neutral-600 dark:text-neutral-300">{scheduleNoteText}</p>}
      {from && to && from.stationId !== to.stationId && byMin !== null && answer.status !== "out_of_range" ? (
        <LiveSection
          query={new URLSearchParams({ line, from: fromId, to: toId, by, day }).toString()}
          toName={to.name}
          byLabel={formatClock(byMin)}
          usualMin={answer.status === "ok" ? answer.usualMin : null}
          badMin={answer.status === "ok" ? answer.badMin : null}
        >
          <AnswerCard answer={answer} fromName={from.name} byMin={byMin} day={day} />
        </LiveSection>
      ) : (
        <AnswerCard answer={answer} fromName={from?.name ?? ""} byMin={byMin ?? 0} day={day} />
      )}
      {from && to && <TrendChart points={trend} fromName={from.name} toName={to.name} />}
    </>
  );
}
