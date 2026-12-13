"use client";
// "How has this trip changed?" Monthly usual vs bad-day time to allow for
// weekday morning arrivals, from the pipeline's `trend` table.
// Colors: validated categorical slots 1-2 (blue, orange) for light and dark;
// light orange is under 3:1 contrast, so lines carry end labels + a table view.
import { CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { TrendPoint } from "@/lib/db";

const MIN_DAYS_PER_MONTH = 5;

export function TrendChart({ points, fromName, toName }: { points: TrendPoint[]; fromName: string; toName: string }) {
  const data = points.filter((p) => p.days >= MIN_DAYS_PER_MONTH);
  if (data.length < 3) return null;
  const last = data[data.length - 1];
  return (
    <section className="flex flex-col gap-2">
      <h2 className="font-semibold">How this trip has changed</h2>
      <p className="text-sm text-neutral-500">
        Weekday mornings (7–10 AM arrivals), {fromName} → {toName}. Minutes to allow, including the wait.
      </p>
      <div className="h-64 w-full text-xs [--series-1:#257de0] [--series-2:#f47230] dark:[--series-1:#338ced] dark:[--series-2:#e76624]">
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={data} margin={{ top: 8, right: 56, bottom: 0, left: -16 }}>
            <CartesianGrid vertical={false} stroke="currentColor" strokeOpacity={0.1} />
            <XAxis dataKey="month" tickFormatter={(m: string) => m.slice(0, 4)} interval="preserveStartEnd"
              minTickGap={32} stroke="currentColor" strokeOpacity={0.4} tickLine={false} />
            <YAxis allowDecimals={false} stroke="currentColor" strokeOpacity={0.4} tickLine={false} axisLine={false} />
            <Tooltip
              cursor={{ stroke: "currentColor", strokeOpacity: 0.3 }}
              contentStyle={{ background: "var(--background)", border: "1px solid rgba(127,127,127,.3)", borderRadius: 8 }}
              formatter={(v, name) => [`${v} min`, name]}
            />
            <Legend position="top" height={24} iconType="plainline" />
            <Line name="Usually" dataKey="usualMin" stroke="var(--series-1)" strokeWidth={2} dot={false} isAnimationActive={false}
              label={endLabel(data.length, "Usually")} />
            <Line name="Bad day" dataKey="badMin" stroke="var(--series-2)" strokeWidth={2} dot={false} isAnimationActive={false}
              label={endLabel(data.length, "Bad day")} />
          </LineChart>
        </ResponsiveContainer>
      </div>
      <details className="text-sm">
        <summary className="cursor-pointer text-neutral-500">Show as a table</summary>
        <table className="mt-2 w-full text-left">
          <thead><tr><th>Month</th><th>Usually</th><th>Bad day</th><th>Days</th></tr></thead>
          <tbody>
            {[...data].reverse().map((p) => (
              <tr key={p.month}><td>{p.month}</td><td>{p.usualMin} min</td><td>{p.badMin} min</td><td>{p.days}</td></tr>
            ))}
          </tbody>
        </table>
      </details>
      <p className="text-xs text-neutral-500">Latest: {last.month}, usually {last.usualMin} min, bad day {last.badMin} min.</p>
    </section>
  );
}

/** Label only the last point of a line with its name (direct labeling, never a number on every point). */
function endLabel(count: number, text: string) {
  function EndLabel(props: { x?: number | string; y?: number | string; index?: number }) {
    if (props.index !== count - 1) return null;
    return (
      <text x={Number(props.x) + 6} y={Number(props.y)} dy={4} fontSize={11} fill="currentColor">
        {text}
      </text>
    );
  }
  return EndLabel;
}
