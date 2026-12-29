"use client";

import { Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, Legend, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { formatMoney } from "@/lib/domain/money";

const axis = { fontSize: 11, fill: "var(--muted)" };
const tooltipStyle = { background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 8, fontSize: 12, color: "var(--fg)" };
const legendStyle = { fontSize: 12, color: "var(--muted)" };
const compact = (v: number) => new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 }).format(v);

/** Income and spending side by side for each of the last months. */
export function CashflowChart({ data, currency }: { data: { label: string; income: number; expense: number }[]; currency: string }) {
  return (
    <div className="h-60 w-full" role="img" aria-label={`Income and spending per month: ${data.map((d) => `${d.label} ${formatMoney(d.income, currency)} in, ${formatMoney(d.expense, currency)} out`).join("; ")}`}>
      <ResponsiveContainer>
        <BarChart data={data} margin={{ top: 8, right: 4, bottom: 0, left: -8 }} barGap={3}>
          <CartesianGrid stroke="var(--border)" vertical={false} />
          <XAxis dataKey="label" tick={axis} tickLine={false} axisLine={{ stroke: "var(--border)" }} />
          <YAxis tick={axis} tickLine={false} axisLine={false} width={48} tickFormatter={compact} />
          <Tooltip contentStyle={tooltipStyle} cursor={{ fill: "var(--surface-2)" }} formatter={(v) => formatMoney(Number(v), currency)} />
          <Legend wrapperStyle={legendStyle} />
          <Bar dataKey="income" name="Income" fill="var(--series-3)" radius={[4, 4, 0, 0]} maxBarSize={22} />
          <Bar dataKey="expense" name="Spending" fill="var(--series-2)" radius={[4, 4, 0, 0]} maxBarSize={22} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

/** Share of the month's spending per category, in each category's own colour. */
export function SpendingDonut({ data, currency }: { data: { name: string; value: number; color: string }[]; currency: string }) {
  const total = data.reduce((n, d) => n + d.value, 0);
  return (
    <div className="relative h-50 w-full" role="img" aria-label={`Spending by category: ${data.map((d) => `${d.name} ${formatMoney(d.value, currency)}`).join(", ")}`}>
      <ResponsiveContainer>
        <PieChart>
          <Pie data={data} dataKey="value" nameKey="name" innerRadius="62%" outerRadius="92%" paddingAngle={data.length > 1 ? 2 : 0} stroke="var(--surface)" strokeWidth={2} isAnimationActive={false}>
            {data.map((d) => (
              <Cell key={d.name} fill={`var(--pop-${d.color})`} />
            ))}
          </Pie>
          <Tooltip contentStyle={tooltipStyle} formatter={(v) => formatMoney(Number(v), currency)} />
        </PieChart>
      </ResponsiveContainer>
      <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
        <span className="text-xs text-muted">Spent</span>
        <span className="text-lg font-semibold tabular-nums">{formatMoney(total, currency, { compact: true })}</span>
      </div>
    </div>
  );
}

/** Running total of the month's spending day by day, against an even pace to the budget. */
export function DailySpendChart({ data, currency, budget }: { data: { label: string; total: number; pace?: number }[]; currency: string; budget: number | null }) {
  return (
    <div className="h-50 w-full" role="img" aria-label={`Spending so far this month: ${formatMoney(data.at(-1)?.total ?? 0, currency)}${budget ? ` of a ${formatMoney(budget, currency)} budget` : ""}`}>
      <ResponsiveContainer>
        <AreaChart data={data} margin={{ top: 8, right: 4, bottom: 0, left: -8 }}>
          <defs>
            <linearGradient id="spendFill" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="var(--series-2)" stopOpacity={0.35} />
              <stop offset="100%" stopColor="var(--series-2)" stopOpacity={0.02} />
            </linearGradient>
          </defs>
          <CartesianGrid stroke="var(--border)" vertical={false} />
          <XAxis dataKey="label" tick={axis} tickLine={false} axisLine={{ stroke: "var(--border)" }} interval="preserveStartEnd" minTickGap={12} />
          <YAxis tick={axis} tickLine={false} axisLine={false} width={48} tickFormatter={compact} />
          <Tooltip contentStyle={tooltipStyle} formatter={(v, n) => [formatMoney(Number(v), currency), n]} labelFormatter={(l) => `Day ${l}`} />
          {budget ? <Area dataKey="pace" name="Even pace" stroke="var(--muted)" strokeDasharray="4 4" fill="none" isAnimationActive={false} dot={false} /> : null}
          <Area dataKey="total" name="Spent so far" stroke="var(--series-2)" strokeWidth={2} fill="url(#spendFill)" type="monotone" isAnimationActive={false} dot={false} />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}

/** Household spending per month, stacked by area (groceries, cleaning, maintenance). */
export function AreaSpendChart({ data, currency }: { data: { label: string; groceries: number; cleaning: number; maintenance: number }[]; currency: string }) {
  return (
    <div className="h-60 w-full" role="img" aria-label={`Household spending per month: ${data.map((d) => `${d.label} ${formatMoney(d.groceries + d.cleaning + d.maintenance, currency)}`).join("; ")}`}>
      <ResponsiveContainer>
        <BarChart data={data} margin={{ top: 8, right: 4, bottom: 0, left: -8 }}>
          <CartesianGrid stroke="var(--border)" vertical={false} />
          <XAxis dataKey="label" tick={axis} tickLine={false} axisLine={{ stroke: "var(--border)" }} />
          <YAxis tick={axis} tickLine={false} axisLine={false} width={48} tickFormatter={compact} />
          <Tooltip contentStyle={tooltipStyle} cursor={{ fill: "var(--surface-2)" }} formatter={(v) => formatMoney(Number(v), currency)} />
          <Legend wrapperStyle={legendStyle} />
          <Bar dataKey="groceries" name="Groceries" stackId="a" fill="var(--series-3)" maxBarSize={26} />
          <Bar dataKey="cleaning" name="Cleaning & supplies" stackId="a" fill="var(--series-1)" maxBarSize={26} />
          <Bar dataKey="maintenance" name="Maintenance & home" stackId="a" fill="var(--pop-violet)" radius={[4, 4, 0, 0]} maxBarSize={26} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
