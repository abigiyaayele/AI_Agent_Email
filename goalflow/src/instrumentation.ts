import type { Instrumentation } from "next";

/**
 * Optional in-process reminder scheduler for single-server deployments (INPROCESS_SCHEDULER=true).
 * Serverless hosts should use /api/cron/reminders or `npm run worker` instead.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    if (process.env.INPROCESS_SCHEDULER === "true") {
      const { startScheduler } = await import("./instrumentation-node");
      startScheduler();
    }
  }
}

/** Every uncaught error in a page, route handler, server action or middleware ends up here. */
export const onRequestError: Instrumentation.onRequestError = async (err, request, context) => {
  if (process.env.NEXT_RUNTIME !== "nodejs") {
    // The edge runtime (middleware) has no Node APIs; a plain log line is still searchable.
    console.error(`[error] ${context.routeType} ${context.routePath}: ${err instanceof Error ? err.name : "error"}`);
    return;
  }
  const { reportError } = await import("./server/monitoring/report");
  await reportError(err, {
    source: `request:${context.routeType}`,
    path: request.path,
    method: request.method,
    route: context.routePath,
  });
};
