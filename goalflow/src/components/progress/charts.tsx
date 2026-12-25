"use client";

/**
 * The charting library is large, so the charts load in the background after the page shows.
 * Each placeholder has the chart's height, so nothing moves when it arrives.
 */
import dynamic from "next/dynamic";
import { ChartPlaceholder } from "@/components/charts/chart-placeholder";

export const PeriodProgressChart = dynamic(() => import("./charts-impl").then((m) => m.PeriodProgressChart), {
  ssr: false,
  loading: () => <ChartPlaceholder height={256} />,
});
export const TrendChart = dynamic(() => import("./charts-impl").then((m) => m.TrendChart), { ssr: false, loading: () => <ChartPlaceholder height={256} /> });
export const WeekdayChart = dynamic(() => import("./charts-impl").then((m) => m.WeekdayChart), { ssr: false, loading: () => <ChartPlaceholder height={176} /> });
export const ConsistencyChart = dynamic(() => import("./charts-impl").then((m) => m.ConsistencyChart), { ssr: false, loading: () => <ChartPlaceholder height={224} /> });
