import { reportError } from "./server/monitoring/report";
import { runDueAiRoutines } from "./server/services/ai-routines";
import { runCollabJobs } from "./server/services/goal-progress";
import { processDueReminders } from "./server/services/reminders";

const g = globalThis as typeof globalThis & { __gfScheduler?: NodeJS.Timeout; __gfRoutinesBusy?: boolean };

export function startScheduler() {
  if (g.__gfScheduler) return;
  g.__gfScheduler = setInterval(() => {
    processDueReminders({ limit: 500 })
      .then(() => runCollabJobs())
      .catch((err) => reportError(err, { source: "scheduler" }));
    // AI routines can take a while; never start a second batch while one is running.
    if (!g.__gfRoutinesBusy) {
      g.__gfRoutinesBusy = true;
      runDueAiRoutines()
        .catch((err) => reportError(err, { source: "scheduler:ai-routines" }))
        .finally(() => (g.__gfRoutinesBusy = false));
    }
  }, 30_000);
  console.log("[scheduler] in-process reminder scheduler started");
}
