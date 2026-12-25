"use client";

import { CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";

/** Actual progress against the straight line from 0% at the start to 100% on the target date. */
export function ProgressVsPlanChart({ points }: { points: { label: string; pct: number; expected: number }[] }) {
  if (points.length < 2) return <p className="text-sm text-muted">The chart fills in as progress is recorded, with a point for every day.</p>;
  return (
    <div className="h-56 w-full" role="img" aria-label={`Progress over time: now ${points.at(-1)!.pct}%, plan ${points.at(-1)!.expected}%`}>
      <ResponsiveContainer>
        <LineChart data={points} margin={{ top: 8, right: 8, bottom: 0, left: -16 }}>
          <CartesianGrid stroke="var(--border)" strokeDasharray="3 3" />
          <XAxis dataKey="label" tick={{ fontSize: 11, fill: "var(--muted)" }} minTickGap={24} />
          <YAxis domain={[0, 100]} tick={{ fontSize: 11, fill: "var(--muted)" }} unit="%" />
          <Tooltip contentStyle={{ background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 8, fontSize: 12 }} formatter={(v, n) => [`${v}%`, n]} />
          <Legend wrapperStyle={{ fontSize: 12 }} />
          <Line name="Progress" type="monotone" dataKey="pct" stroke="var(--series-1)" strokeWidth={2} dot={false} />
          <Line name="Plan" type="linear" dataKey="expected" stroke="var(--muted)" strokeWidth={1.5} strokeDasharray="5 4" dot={false} />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}
