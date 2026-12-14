"use client";

import { useRouter } from "next/navigation";
import { Bar, BarChart, CartesianGrid, ComposedChart, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";

const axis = { fontSize: 11, fill: "var(--muted)" };
const tooltipStyle = { background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 8, fontSize: 12, color: "var(--fg)" };
const legendStyle = { fontSize: 12, color: "var(--muted)" };

type PeriodRow = { label: string; done: number; pending: number; pct: number | null; completed: number; href?: string };

/**
 * Completed vs pending planned tasks per period (stacked bars) with the completion rate (line,
 * right axis). Periods with nothing planned show no rate rather than 0%.
 */
export function PeriodProgressChart({ data, ariaLabel, height = 256 }: { data: PeriodRow[]; ariaLabel: string; height?: number }) {
  const router = useRouter();
  return (
    <div className="w-full" style={{ height }} role="img" aria-label={ariaLabel}>
      <ResponsiveContainer>
        <ComposedChart
          data={data}
          margin={{ top: 8, right: 0, bottom: 0, left: -16 }}
          onClick={(e) => {
            const d = data[Number(e?.activeTooltipIndex ?? -1)];
            if (d?.href) router.push(d.href);
          }}
        >
          <CartesianGrid stroke="var(--border)" vertical={false} />
          <XAxis dataKey="label" tick={axis} tickLine={false} axisLine={{ stroke: "var(--border)" }} interval="preserveStartEnd" minTickGap={8} />
          <YAxis yAxisId="n" allowDecimals={false} tick={axis} tickLine={false} axisLine={false} width={44} />
          <YAxis yAxisId="pct" orientation="right" domain={[0, 100]} unit="%" tick={axis} tickLine={false} axisLine={false} width={44} />
          <Tooltip
            contentStyle={tooltipStyle}
            cursor={{ fill: "var(--surface-2)" }}
            formatter={(v, name) => (name === "Completion rate" ? [v === null || v === undefined ? "nothing planned" : `${v}%`, name] : [v, name])}
          />
          <Legend wrapperStyle={legendStyle} />
          <Bar yAxisId="n" dataKey="done" name="Completed" stackId="t" fill="var(--series-3)" maxBarSize={32} cursor={data.some((d) => d.href) ? "pointer" : undefined} />
          <Bar yAxisId="n" dataKey="pending" name="Not completed" stackId="t" fill="var(--muted)" fillOpacity={0.3} radius={[4, 4, 0, 0]} maxBarSize={32} />
          <Line yAxisId="pct" dataKey="pct" name="Completion rate" stroke="var(--series-1)" strokeWidth={2} dot={{ r: 3, fill: "var(--surface)" }} connectNulls={false} type="linear" isAnimationActive={false} />
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  );
}

/** Tasks completed per day with a 7-day rolling average to show the trend. */
export function TrendChart({ data }: { data: { label: string; completed: number; avg: number }[] }) {
  return (
    <div className="h-64 w-full" role="img" aria-label="Tasks completed per day with 7-day average">
      <ResponsiveContainer>
        <ComposedChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: -16 }}>
          <CartesianGrid stroke="var(--border)" vertical={false} />
          <XAxis dataKey="label" tick={axis} tickLine={false} axisLine={{ stroke: "var(--border)" }} interval="preserveStartEnd" minTickGap={16} />
          <YAxis allowDecimals={false} tick={axis} tickLine={false} axisLine={false} width={44} />
          <Tooltip contentStyle={tooltipStyle} cursor={{ fill: "var(--surface-2)" }} />
          <Legend wrapperStyle={legendStyle} />
          <Bar dataKey="completed" name="Completed" fill="var(--series-1)" fillOpacity={0.35} radius={[3, 3, 0, 0]} maxBarSize={18} />
          <Line dataKey="avg" name="7-day average" stroke="var(--series-1)" strokeWidth={2.5} dot={false} type="monotone" isAnimationActive={false} />
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  );
}

/** Average tasks completed by weekday. */
export function WeekdayChart({ data }: { data: { label: string; avg: number }[] }) {
  return (
    <div className="h-44 w-full" role="img" aria-label="Average tasks completed by weekday">
      <ResponsiveContainer>
        <BarChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: -16 }}>
          <CartesianGrid stroke="var(--border)" vertical={false} />
          <XAxis dataKey="label" tick={axis} tickLine={false} axisLine={{ stroke: "var(--border)" }} />
          <YAxis tick={axis} tickLine={false} axisLine={false} width={44} />
          <Tooltip contentStyle={tooltipStyle} cursor={{ fill: "var(--surface-2)" }} formatter={(v) => [v, "Average completed"]} />
          <Bar dataKey="avg" fill="var(--series-1)" radius={[4, 4, 0, 0]} maxBarSize={32} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

/** Habit consistency per week (share of expected check-ins achieved). */
export function ConsistencyChart({ data, ariaLabel = "Habit consistency per week" }: { data: { label: string; pct: number | null; done: number; expected: number }[]; ariaLabel?: string }) {
  return (
    <div className="h-56 w-full" role="img" aria-label={ariaLabel}>
      <ResponsiveContainer>
        <LineChart data={data} margin={{ top: 8, right: 12, bottom: 0, left: -8 }}>
          <CartesianGrid stroke="var(--border)" vertical={false} />
          <XAxis dataKey="label" tick={axis} tickLine={false} axisLine={{ stroke: "var(--border)" }} interval="preserveStartEnd" minTickGap={12} />
          <YAxis domain={[0, 100]} tick={axis} tickLine={false} axisLine={false} unit="%" width={44} />
          <Tooltip
            contentStyle={tooltipStyle}
            formatter={(v, _n, item) => {
              const p = item?.payload as { done: number; expected: number };
              return [v === null || v === undefined ? "nothing due" : `${v}% (${p.done} of ${p.expected})`, "Consistency"];
            }}
          />
          <Line dataKey="pct" stroke="var(--series-3)" strokeWidth={2} dot={{ r: 3, fill: "var(--surface)" }} activeDot={{ r: 5 }} connectNulls={false} type="linear" isAnimationActive={false} />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}
