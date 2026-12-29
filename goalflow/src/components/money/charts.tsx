"use client";

/** Money charts load after the page shows (the charting library is large); placeholders keep the layout still. */
import dynamic from "next/dynamic";
import { ChartPlaceholder } from "@/components/charts/chart-placeholder";

export const CashflowChart = dynamic(() => import("./charts-impl").then((m) => m.CashflowChart), { ssr: false, loading: () => <ChartPlaceholder height={240} /> });
export const SpendingDonut = dynamic(() => import("./charts-impl").then((m) => m.SpendingDonut), { ssr: false, loading: () => <ChartPlaceholder height={200} /> });
export const DailySpendChart = dynamic(() => import("./charts-impl").then((m) => m.DailySpendChart), { ssr: false, loading: () => <ChartPlaceholder height={200} /> });
export const AreaSpendChart = dynamic(() => import("./charts-impl").then((m) => m.AreaSpendChart), { ssr: false, loading: () => <ChartPlaceholder height={240} /> });
