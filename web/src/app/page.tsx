import { io } from "next/cache";
import Link from "next/link";
import { Suspense } from "react";
import { AnswerCard } from "@/components/AnswerCard";
import { Footer } from "@/components/Footer";
import { TripForm } from "@/components/TripForm";
import { type Answer, answerAt, checkPair } from "@/lib/answer";
import { getAnswerRow, getStations, type Line } from "@/lib/db";
import { DAY_TYPES, type DayType, dayTypeFor, parseArriveBy } from "@/lib/grid";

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
        <h1 className="text-xl font-bold">Campus Trip Times</h1>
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
  const dayParam = one(sp.day) as DayType | undefined;
  const day: DayType = dayParam && DAY_TYPES.includes(dayParam) ? dayParam : dayTypeFor(now);
  const fromId = one(sp.from) ?? DEFAULT_PAIR[line][0];
  const toId = one(sp.to) ?? DEFAULT_PAIR[line][1];
  const by = one(sp.by) ?? "08:00";
  const byMin = parseArriveBy(by);

  let stations;
  try {
    stations = await getStations(line);
  } catch {
    return <p>Couldn&apos;t load data right now. Please try again in a minute.</p>;
  }
  if (stations.length === 0) return <p>No data loaded yet.</p>;

  const from = stations.find((s) => s.stationId === fromId);
  const to = stations.find((s) => s.stationId === toId);
  let answer: Answer;
  if (byMin === null) answer = { status: "out_of_range" };
  else answer = checkPair(from, to, now) ?? answerAt(await getAnswerRow(line, fromId, toId, day), byMin);

  return (
    <>
      <TripForm line={line} stations={stations} from={from?.stationId ?? DEFAULT_PAIR[line][0]}
        to={to?.stationId ?? DEFAULT_PAIR[line][1]} by={by} day={day} />
      <AnswerCard answer={answer} fromName={from?.name ?? ""} byMin={byMin ?? 0} day={day} />
    </>
  );
}
