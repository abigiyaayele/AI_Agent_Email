/**
 * Badges earned from habit streaks and check-in totals. Worked out from data GoalFlow already has,
 * so nothing is stored: a badge is earned once the habit's longest streak (or its total of good
 * days) reaches the badge's threshold, and it stays earned even if the streak later breaks.
 */

export type BadgeKind = "streak" | "total";

export type Badge = {
  id: string;
  kind: BadgeKind;
  emoji: string;
  name: string;
  /** Streak length (in the habit's unit) or number of good days needed. */
  threshold: number;
  /** "day" or "week" for streak badges; "day" for totals. */
  unit: "day" | "week";
};

const DAY_STREAKS: [number, string, string][] = [
  [3, "🌱", "Sprout"],
  [7, "🔥", "One week strong"],
  [14, "⭐", "Two-week star"],
  [30, "🏅", "Month master"],
  [60, "🥈", "Two months"],
  [100, "💯", "Hundred days"],
  [200, "🥇", "Two hundred days"],
  [365, "🏆", "Full year"],
];

const WEEK_STREAKS: [number, string, string][] = [
  [2, "🌱", "Sprout"],
  [4, "🔥", "One month strong"],
  [8, "⭐", "Two-month star"],
  [12, "🏅", "Quarter master"],
  [26, "🥇", "Half a year"],
  [52, "🏆", "Full year"],
];

const TOTALS: [number, string, string][] = [
  [10, "🎯", "First ten"],
  [50, "🎖️", "Fifty"],
  [100, "💎", "Hundred club"],
  [250, "🚀", "Two-fifty"],
  [500, "👑", "Five hundred"],
  [1000, "🌟", "Thousand"],
];

export function streakBadges(unit: "day" | "week"): Badge[] {
  return (unit === "week" ? WEEK_STREAKS : DAY_STREAKS).map(([threshold, emoji, name]) => ({ id: `streak-${unit}-${threshold}`, kind: "streak", emoji, name, threshold, unit }));
}

export const TOTAL_BADGES: Badge[] = TOTALS.map(([threshold, emoji, name]) => ({ id: `total-${threshold}`, kind: "total", emoji, name, threshold, unit: "day" }));

export type BadgeProgress = {
  earned: Badge[];
  /** Badges not yet earned, in the order they come. */
  locked: Badge[];
  /** The closest badge still to earn, and how far along it is (0 to 1). */
  next: { badge: Badge; have: number; pct: number } | null;
};

/** Every badge for one habit, given its longest streak and its total of good days. */
export function habitBadges(streak: { longest: number; current: number; unit: "day" | "week" }, total: number): BadgeProgress {
  const all = [...streakBadges(streak.unit), ...TOTAL_BADGES];
  const have = (b: Badge) => (b.kind === "streak" ? streak.longest : total);
  const earned = all.filter((b) => have(b) >= b.threshold);
  const locked = all.filter((b) => have(b) < b.threshold);
  // "Next" follows the live streak, so it shows what the person can earn by keeping it going.
  const candidates = locked.map((b) => {
    const now = b.kind === "streak" ? streak.current : total;
    return { badge: b, have: now, pct: Math.min(1, now / b.threshold) };
  });
  candidates.sort((a, b) => b.pct - a.pct || a.badge.threshold - b.badge.threshold);
  return { earned, locked, next: candidates[0] ?? null };
}

/** The streak badge a streak of exactly this length earns, if any (for a cheer on the day it lands). */
export function milestoneAt(current: number, unit: "day" | "week"): Badge | null {
  return streakBadges(unit).find((b) => b.threshold === current) ?? null;
}
