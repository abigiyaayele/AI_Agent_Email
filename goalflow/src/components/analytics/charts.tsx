"use client";

/** The charting library is large, so the charts load in the background after the page shows (see progress/charts.tsx). */
import dynamic from "next/dynamic";
import { ChartPlaceholder } from "@/components/charts/chart-placeholder";

export const FocusChart = dynamic(() => import("./charts-impl").then((m) => m.FocusChart), { ssr: false, loading: () => <ChartPlaceholder height={256} /> });
export const CompletionChart = dynamic(() => import("./charts-impl").then((m) => m.CompletionChart), { ssr: false, loading: () => <ChartPlaceholder height={224} /> });
export const HourChart = dynamic(() => import("./charts-impl").then((m) => m.HourChart), { ssr: false, loading: () => <ChartPlaceholder height={192} /> });
const GoalHistoryChartImpl = dynamic(() => import("./charts-impl").then((m) => m.GoalHistoryChart), { ssr: false, loading: () => <ChartPlaceholder height={224} /> });

export function GoalHistoryChart(props: { data: { at: string; pct: number; value: number | null }[]; unit: string }) {
  if (props.data.length < 2) return <p className="text-sm text-muted">This goal needs at least two progress updates to draw a trend.</p>;
  return <GoalHistoryChartImpl {...props} />;
}
