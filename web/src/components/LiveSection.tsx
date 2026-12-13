"use client";
// Wraps the history-based answer (passed in as children). Every 30 seconds it
// asks /api/live; when live predictions cover the trip it switches to
// "leaving soon" mode (design doc section 2), otherwise it keeps the answer
// and adds a short note. Alerts always show on top.
import { useEffect, useState } from "react";
import type { LiveResponse, TrainOut } from "@/app/api/live/route";
import { nowServiceMinute } from "@/lib/grid";
import { AlertBanner } from "./AlertBanner";

type Props = {
  query: string;          // line=&from=&to=&by=&day=
  toName: string;
  byLabel: string;        // "8:00 AM"
  usualMin: number | null;
  badMin: number | null;
  children: React.ReactNode;
};

const ERROR: LiveResponse = { mode: "planning", alerts: [], checkedLive: false, nextTrains: [], error: true };

export function LiveSection({ query, toName, byLabel, usualMin, badMin, children }: Props) {
  const [data, setData] = useState<LiveResponse | null>(null);

  useEffect(() => {
    let stopped = false;
    const load = async () => {
      try {
        const res = await fetch(`/api/live?${query}`, { cache: "no-store" });
        const body = (await res.json()) as LiveResponse;
        if (!stopped) setData(body);
      } catch {
        if (!stopped) setData(ERROR);
      }
    };
    load();
    const timer = setInterval(load, 30_000);
    return () => { stopped = true; clearInterval(timer); };
  }, [query]);

  const nextTrains = data && data.nextTrains.length > 0 && (
    <p className="text-sm">Next trains: {data.nextTrains.map((t) => t.label).join(" · ")}</p>
  );
  const reference = usualMin !== null && badMin !== null && (
    <p className="text-sm text-neutral-500">For reference: usually {usualMin} min is enough · bad day {badMin} min</p>
  );

  return (
    <>
      {data && data.alerts.length > 0 && <AlertBanner alerts={data.alerts} />}
      {data?.mode === "live" ? (
        <section className="flex flex-col gap-2 rounded-2xl border border-black/10 p-5 dark:border-white/15">
          {data.catchTrip ? (
            <>
              <p className="text-2xl font-semibold leading-tight">Catch the train {leaving(data.catchTrip)}</p>
              <p>
                Predicted at {toName} {data.catchTrip.arriveClock} ({data.catchTrip.rideMin} min ride
                {data.rideNote && `, ${data.rideNote}`})
              </p>
              {data.safer && (
                <p className="text-neutral-600 dark:text-neutral-300">
                  Safer: the train {leaving(data.safer)}, predicted at {toName} {data.safer.arriveClock}
                </p>
              )}
            </>
          ) : (
            <p className="text-lg font-semibold">
              No train is predicted to get you to {toName} by {byLabel} with a few minutes to spare.
            </p>
          )}
          {reference}
          {nextTrains}
          <p className="text-xs text-neutral-500">Live MBTA predictions · updates every 30 seconds</p>
        </section>
      ) : (
        <>
          {children}
          {data && !data.error && (
            <div className="flex flex-col gap-1 text-sm text-neutral-500">
              {nextTrains}
              <p>{planningNote(data)}</p>
            </div>
          )}
        </>
      )}
    </>
  );
}

function leaving(t: TrainOut): string {
  return t.departIn === 0 ? `leaving now (${t.departClock})` : `leaving in ${t.departIn} min (${t.departClock})`;
}

function planningNote(data: LiveResponse): string {
  if (data.mode === "planning" && data.passed) return "That arrival time has already passed today.";
  if (data.mode !== "planning" || !data.checkedLive) return "Live train times show up here closer to your trip.";
  if (data.nextTrains.length > 0) return "Live predictions don't reach your arrival time yet.";
  const m = nowServiceMinute(new Date());
  return m >= 1500 || m < 300 ? "Service has ended for the day." : "No live predictions right now.";
}
