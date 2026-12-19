import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { Footer } from "@/components/Footer";
import { getLatestRuns, type Run } from "@/lib/db";

export const metadata: Metadata = { title: "How it works · Leave By" };

const REPO_URL = process.env.NEXT_PUBLIC_REPO_URL;

export default function HowItWorks() {
  return (
    <main className="mx-auto flex w-full max-w-xl flex-col gap-5 px-4 py-8 leading-relaxed">
      <Link href="/" className="text-sm underline">← Back</Link>
      <h1 className="text-xl font-bold">How it works</h1>

      <Section title="Where the data comes from">
        Every day the MBTA publishes a file recording when each subway train actually stopped at each station.
        This site uses every one of those files since September 2019 for the Orange Line and the Green Line.
      </Section>

      <Section title="What &quot;time to allow&quot; means">
        For a trip and an arrival time, we look at each past day: which was the last train that got you there in
        time, and when did it leave your station? The gap between that and your arrival time is the time you
        needed to allow that day: riding plus waiting for the train.
      </Section>

      <Section title="The 9-out-of-10 rule">
        &quot;Be there by&quot; uses the 90th-percentile day from recent history (the last 90 days for weekdays,
        a full year for weekends, which have fewer days and more planned shutdowns). &quot;Usually&quot; is the
        median day. At end-of-line stations, where trains wait with
        the doors open, you only need to be there a minute before the train leaves.
      </Section>

      <Section title="Days the trains weren't running">
        If no train got there within an hour (shuttle buses, service ended, a station being bypassed), that day
        is left out of the estimate and counted separately, so the page can say how often it happened.
        Today&apos;s disruptions show up as live MBTA alerts instead.
      </Section>

      <Section title="Messy data">
        Some records are missing a time; a gap in the middle of a trip is filled in from the stops before and
        after it. Some trip IDs are reused for different trains, and some trips list a station twice; those are
        separated or de-duplicated, and impossible rides (negative or over two hours) are ignored. Every run
        checks the results before publishing; if something looks wrong, yesterday&apos;s answers stay up.
      </Section>

      <Section title="Every night">
        A scheduled job downloads the last year of MBTA files (about 500 MB, roughly 15 million records),
        recomputes every answer for about 1,000 station pairs minute by minute, updates this month&apos;s trend,
        and swaps it all into the database in a single step.
      </Section>

      <Suspense fallback={<p className="text-neutral-500">Loading numbers…</p>}>
        <Numbers />
      </Suspense>

      {REPO_URL && <p>Source code: <a className="underline" href={REPO_URL}>{REPO_URL}</a></p>}
      <Footer />
    </main>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section>
      <h2 className="font-semibold">{title}</h2>
      <p className="mt-1 text-neutral-700 dark:text-neutral-300">{children}</p>
    </section>
  );
}

const fmt = (n: number) => n.toLocaleString("en-US");
const pct = (r: number | undefined) => (r === undefined ? "–" : `${(r * 100).toFixed(1)}%`);
const day = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : "–");

async function Numbers() {
  let runs: { backfill: Run | null; nightly: Run | null };
  try {
    runs = await getLatestRuns();
  } catch {
    return null;
  }
  const cols = [runs.backfill, runs.nightly].filter((r): r is Run => r !== null);
  if (cols.length === 0) return null;
  const rows: [string, (r: Run) => string][] = [
    ["Days of data (files)", (r) => fmt(r.filesRead)],
    ["Data downloaded", (r) => `${(r.bytesRead / 1e9).toFixed(2)} GB`],
    ["Train-at-station records read", (r) => fmt(r.rowsRead)],
    ["Records kept (our stations)", (r) => fmt(r.rowsKept)],
    ["Missing times, Orange Line", (r) => pct(r.missingRate.orange)],
    ["Missing times, Green Line", (r) => pct(r.missingRate.green)],
    ["Dates covered", (r) => `${day(r.windowStart)} to ${day(r.windowEnd)}`],
    ["Run time", (r) => `${Math.round(r.seconds / 60)} min`],
    ["Finished", (r) => r.finishedAt.toISOString().replace("T", " ").slice(0, 16) + " UTC"],
  ];
  return (
    <section>
      <h2 className="font-semibold">The numbers</h2>
      <table className="mt-2 w-full text-left text-sm">
        <thead>
          <tr><th />{cols.map((r) => <th key={r.kind} className="capitalize">{r.kind === "backfill" ? "Full history" : "Latest nightly"}</th>)}</tr>
        </thead>
        <tbody>
          {rows.map(([label, f]) => (
            <tr key={label} className="border-t border-black/10 dark:border-white/10">
              <td className="py-1 pr-2 text-neutral-500">{label}</td>
              {cols.map((r) => <td key={r.kind} className="py-1">{f(r)}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
