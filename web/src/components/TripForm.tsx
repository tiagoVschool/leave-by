// The trip picker. A plain GET form: works without JavaScript, and the URL it
// produces (?line=&from=&to=&by=&day=) can be shared.
import Link from "next/link";
import type { Line, Station } from "@/lib/db";
import type { DayType } from "@/lib/grid";

const LINE_LABEL: Record<Line, string> = { orange: "Orange Line", green: "Green Line" };
const LINE_DOT: Record<Line, string> = { orange: "bg-orange-500", green: "bg-green-700" };

function StationSelect({ name, label, stations, value }: { name: string; label: string; stations: Station[]; value: string }) {
  const campus = stations.filter((s) => s.isCampus);
  return (
    <label className="flex flex-col gap-1 text-sm">
      <span className="font-medium">{label}</span>
      <select name={name} defaultValue={value}
        className="rounded-lg border border-black/15 bg-transparent px-3 py-2 text-base dark:border-white/20">
        <optgroup label="Campus">
          {campus.map((s) => <option key={`c-${s.stationId}`} value={s.stationId}>{s.name}</option>)}
        </optgroup>
        <optgroup label="All stations">
          {stations.map((s) => <option key={s.stationId} value={s.stationId}>{s.name}</option>)}
        </optgroup>
      </select>
    </label>
  );
}

export function TripForm(props: { line: Line; stations: Station[]; from: string; to: string; by: string; day: DayType }) {
  const { line, stations, from, to, by, day } = props;
  return (
    <section className="flex flex-col gap-4">
      <nav className="flex gap-2" aria-label="Line">
        {(["orange", "green"] as Line[]).map((l) => (
          <Link key={l} href={`/?line=${l}`}
            className={`flex items-center gap-2 rounded-full border px-4 py-1.5 text-sm ${
              l === line ? "border-current font-semibold" : "border-black/15 text-neutral-500 dark:border-white/20"}`}>
            <span className={`h-2.5 w-2.5 rounded-full ${LINE_DOT[l]}`} aria-hidden />
            {LINE_LABEL[l]}
          </Link>
        ))}
      </nav>
      <form method="get" action="/" className="grid grid-cols-2 gap-3">
        <input type="hidden" name="line" value={line} />
        <StationSelect name="from" label="From" stations={stations} value={from} />
        <StationSelect name="to" label="To" stations={stations} value={to} />
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-medium">Arrive by</span>
          <input type="time" name="by" defaultValue={by} required
            className="rounded-lg border border-black/15 bg-transparent px-3 py-2 text-base dark:border-white/20" />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-medium">Day</span>
          <select name="day" defaultValue={day}
            className="rounded-lg border border-black/15 bg-transparent px-3 py-2 text-base dark:border-white/20">
            <option value="weekday">Weekday</option>
            <option value="saturday">Saturday</option>
            <option value="sunday">Sunday</option>
          </select>
        </label>
        <button type="submit"
          className="col-span-2 rounded-lg bg-neutral-900 px-4 py-2.5 font-medium text-white dark:bg-white dark:text-neutral-900">
          Show
        </button>
      </form>
    </section>
  );
}
