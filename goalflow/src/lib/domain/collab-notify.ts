import { DateTime } from "luxon";
import { COLLAB_DEFAULTS, type CollabEvent, type CollabFrequency } from "@/lib/constants";

/** The person's setting for one event kind, or the default. */
export function frequencyFor(saved: { eventKind: CollabEvent; frequency: CollabFrequency }[], event: CollabEvent): CollabFrequency {
  return saved.find((p) => p.eventKind === event)?.frequency ?? COLLAB_DEFAULTS[event];
}

function at(day: DateTime, hhmm: string) {
  const [h, m] = hhmm.split(":").map(Number);
  return day.set({ hour: h ?? 0, minute: m ?? 0, second: 0, millisecond: 0 });
}

/**
 * If `now` falls in the person's sleep window (their quiet hours), the moment it ends; otherwise
 * null. Handles windows that cross midnight (23:00 to 07:00) and ones that don't (13:00 to 14:00).
 */
export function quietUntil(now: Date, tz: string, sleepStart: string, sleepEnd: string): Date | null {
  if (sleepStart === sleepEnd) return null;
  const local = DateTime.fromJSDate(now, { zone: tz });
  const day = local.startOf("day");
  const start = at(day, sleepStart);
  const end = at(day, sleepEnd);
  if (start < end) {
    return local >= start && local < end ? end.toJSDate() : null;
  }
  // Crosses midnight: quiet from start until midnight, and from midnight until end.
  if (local >= start) return at(day.plus({ days: 1 }), sleepEnd).toJSDate();
  if (local < end) return end.toJSDate();
  return null;
}

/** Whether today's summary is due: the local time has reached the person's evening review time. */
export function digestDue(now: Date, tz: string, reviewTime: string): boolean {
  const local = DateTime.fromJSDate(now, { zone: tz });
  return local >= at(local.startOf("day"), reviewTime);
}

/** Title and body of the daily summary. Shows the first few items and counts the rest. */
export function digestText(items: { title: string; body: string }[], show = 4): { title: string; body: string } {
  const n = items.length;
  const lines = items.slice(0, show).map((i) => (i.body ? `${i.title}: ${i.body}` : i.title));
  if (n > show) lines.push(`…and ${n - show} more.`);
  return { title: n === 1 ? "1 update from your shared goals" : `${n} updates from your shared goals`, body: lines.join("\n") };
}
