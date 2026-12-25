"use client";

import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";

export function ProgressChart({ points, unit }: { points: { at: string; pct: number; value: number | null }[]; unit: string }) {
  if (points.length < 2) return <p className="text-sm text-muted">Progress history appears after you record progress a few times.</p>;
  return (
    <div className="h-48 w-full" role="img" aria-label="Progress over time">
      <ResponsiveContainer>
        <LineChart data={points} margin={{ top: 8, right: 8, bottom: 0, left: -16 }}>
          <CartesianGrid stroke="var(--border)" strokeDasharray="3 3" />
          <XAxis dataKey="at" tick={{ fontSize: 11, fill: "var(--muted)" }} />
          <YAxis domain={[0, 100]} tick={{ fontSize: 11, fill: "var(--muted)" }} unit="%" />
          <Tooltip
            contentStyle={{ background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 8, fontSize: 12 }}
            formatter={(v, _n, item) => {
              const val = (item?.payload as { value: number | null } | undefined)?.value;
              return [`${v}%${val !== null && val !== undefined ? ` (${val} ${unit})` : ""}`, "Progress"];
            }}
          />
          <Line type="monotone" dataKey="pct" stroke="var(--accent)" strokeWidth={2} dot={{ r: 2 }} />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}
