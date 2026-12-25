"use client";

import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";

// ---------------------------------------------------------------- contributions chart

const SERIES = ["var(--series-1)", "var(--series-2)", "var(--series-3)", "var(--goal-rose)", "var(--goal-violet)", "var(--goal-amber)"];

export function ContributionChart({ weeks, people }: { weeks: Record<string, string | number>[]; people: { userId: string; name: string }[] }) {
  const any = weeks.some((w) => people.some((p) => Number(w[p.userId]) > 0));
  if (!any) return <p className="text-sm text-muted">The chart fills in as people finish tasks.</p>;
  return (
    <div className="h-52 w-full" role="img" aria-label={`Finished tasks per week for the last ${weeks.length} weeks, by person`}>
      <ResponsiveContainer>
        <BarChart data={weeks} margin={{ top: 8, right: 4, bottom: 0, left: -24 }}>
          <CartesianGrid stroke="var(--border)" strokeDasharray="3 3" vertical={false} />
          <XAxis dataKey="week" tick={{ fontSize: 11, fill: "var(--muted)" }} />
          <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: "var(--muted)" }} />
          <Tooltip cursor={{ fill: "var(--surface-2)" }} contentStyle={{ background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 8, fontSize: 12 }} />
          <Legend wrapperStyle={{ fontSize: 12 }} />
          {people.map((p, i) => (
            <Bar key={p.userId} dataKey={p.userId} name={p.name} stackId="done" fill={SERIES[i % SERIES.length]} radius={i === people.length - 1 ? [3, 3, 0, 0] : 0} />
          ))}
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
