import type { ActivityKind } from "@/lib/constants";
import { DateTime } from "luxon";

type Payload = Record<string, unknown>;

const str = (v: unknown) => (typeof v === "string" && v.trim() ? v : null);
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);

function amount(v: number, unit: string) {
  const n = v.toLocaleString("en", { maximumFractionDigits: 2 });
  if (!unit) return n;
  return unit.length <= 2 && /[^a-z]/i.test(unit) ? `${unit}${n}` : `${n} ${unit}`;
}

/**
 * One line describing a feed event, without the person's name (the feed shows that in bold in
 * front). `title` may already have been hidden by the goal's privacy setting.
 */
export function describeActivity(kind: ActivityKind, payload: Payload): string {
  const title = str(payload.title);
  switch (kind) {
    case "task_completed":
      return title ? `finished “${title}”` : "finished a task";
    case "task_added": {
      const n = Array.isArray(payload.assignees) ? payload.assignees.length : 1;
      const what = title ? `“${title}”` : "a task";
      if (payload.joint) return `added ${what} for ${n === 2 ? "both of you" : `${n} people`} to do together`;
      return `added ${what}`;
    }
    case "milestone_reached":
      if (payload.objective) return title ? `hit the monthly objective “${title}”` : "hit a monthly objective";
      return title ? `reached the milestone “${title}”` : "reached a milestone";
    case "progress_updated": {
      const from = num(payload.from);
      const to = num(payload.to);
      const unit = str(payload.unit) ?? "";
      if (from !== null && to !== null) {
        const diff = to - from;
        if (diff > 0) return `added ${amount(diff, unit)} (now ${amount(to, unit)})`;
        if (diff < 0) return `corrected the total to ${amount(to, unit)}`;
        return `confirmed the total is ${amount(to, unit)}`;
      }
      return "updated the progress";
    }
    case "participant_joined":
      return "joined the goal";
    case "participant_left":
      return payload.removed ? "is no longer part of the goal" : "left the goal";
    case "goal_completed":
      return "marked the goal complete 🎉";
  }
}

/** Events worth a celebratory look in the feed. */
export function isMilestoneMoment(kind: ActivityKind): boolean {
  return kind === "milestone_reached" || kind === "goal_completed";
}

/**
 * Consecutive days, ending today (or yesterday, so a streak isn't lost before today's work is done),
 * on which someone finished at least one task. `days` are local ISO dates.
 */
export function activeStreak(days: Iterable<string>, today: string): number {
  const set = new Set(days);
  let d = DateTime.fromISO(today);
  if (!set.has(today)) d = d.minus({ days: 1 });
  let n = 0;
  while (set.has(d.toISODate()!)) {
    n++;
    d = d.minus({ days: 1 });
  }
  return n;
}

/** "just now", "5 min ago", "3 h ago", "yesterday", then a short date. */
export function timeAgo(at: Date, now: Date, tz: string): string {
  const mins = Math.floor((now.getTime() - at.getTime()) / 60_000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins} min ago`;
  const local = DateTime.fromJSDate(at, { zone: tz });
  const today = DateTime.fromJSDate(now, { zone: tz }).startOf("day");
  if (local >= today) return `${Math.floor(mins / 60)} h ago`;
  if (local >= today.minus({ days: 1 })) return `yesterday, ${local.toFormat("HH:mm")}`;
  return local.year === today.year ? local.toFormat("d LLL, HH:mm") : local.toFormat("d LLL yyyy");
}
