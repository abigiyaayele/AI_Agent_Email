/** Same-size box shown while a chart's code downloads, so the page doesn't jump when it appears. */
export function ChartPlaceholder({ height }: { height: number }) {
  return <div className="w-full animate-pulse rounded-lg bg-surface-2" style={{ height }} aria-hidden />;
}
