// Shows the history-based answer ("planning ahead" mode, design doc section 2).
import type { Answer } from "@/lib/answer";
import { type DayType, formatClock } from "@/lib/grid";

const DAYS: Record<DayType, string> = { weekday: "weekdays", saturday: "Saturdays", sunday: "Sundays" };

export function AnswerCard({ answer, fromName, byMin, day }: { answer: Answer; fromName: string; byMin: number; day: DayType }) {
  const box = "rounded-2xl border border-black/10 p-5 dark:border-white/15";
  switch (answer.status) {
    case "ok": {
      const total = answer.daysRunning + answer.daysNotRunning;
      return (
        <section className={box}>
          <p className="text-2xl font-semibold leading-tight">Be at {fromName} by {formatClock(answer.beAtMin)}</p>
          <p className="mt-1 text-neutral-600 dark:text-neutral-300">to arrive by {formatClock(byMin)}, 9 times out of 10</p>
          <p className="mt-4">
            Plans for {answer.badMin} min (a bad day). Usually {answer.usualMin} min is enough.
          </p>
          <p className="mt-2 text-sm text-neutral-500">
            Includes waiting for the train · based on {answer.daysRunning} {DAYS[day]}
          </p>
          {answer.daysNotRunning > 0 && (
            <p className="mt-1 text-sm text-neutral-500">
              Trains weren&apos;t running at this time on {answer.daysNotRunning} of the last {total} {DAYS[day]}.
            </p>
          )}
        </section>
      );
    }
    case "not_enough_data":
      return <section className={box}>Not enough recent data for this time ({answer.daysRunning} {DAYS[day]} with trains).
        Try another time or day.</section>;
    case "not_running":
      return <section className={box}>Trains usually aren&apos;t running at this time: on {answer.daysNotRunning} of the
        last {answer.daysRunning + answer.daysNotRunning} {DAYS[day]} there was no train within an hour.</section>;
    case "station_closed":
      return <section className={box}>No trains have stopped at {answer.stationName} recently. It may be closed or
        bypassed; check MBTA service alerts.</section>;
    case "same_station":
      return <section className={box}>Pick two different stations.</section>;
    case "out_of_range":
      return <section className={box}>Pick an arrival time between 4:00 AM and 2:59 AM.</section>;
    case "no_such_pair":
      return <section className={box}>Pick both stations from the list for this line.</section>;
  }
}
