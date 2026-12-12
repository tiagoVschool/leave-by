// Active MBTA alerts for this trip, shown above the answer (most disruptive first).
// Status color always comes with an icon and a text label, never color alone.
import type { AlertOut } from "@/app/api/live/route";

const LABEL: Record<string, string> = {
  SUSPENSION: "Service suspended",
  SHUTTLE: "Shuttle buses",
  STATION_CLOSURE: "Station closed",
  DELAY: "Delays",
  DETOUR: "Detour",
};

export function AlertBanner({ alerts }: { alerts: AlertOut[] }) {
  return (
    <section role="status" className="flex flex-col gap-2 rounded-2xl border border-amber-500/60 bg-amber-500/10 p-4 text-sm">
      {alerts.slice(0, 3).map((a) => (
        <p key={a.id}>
          <span aria-hidden>⚠️ </span>
          <strong>{LABEL[a.effect] ?? "MBTA alert"}:</strong> {a.header}
        </p>
      ))}
      {alerts.length > 3 && <p className="text-neutral-500">+{alerts.length - 3} more MBTA alerts for this line</p>}
    </section>
  );
}
