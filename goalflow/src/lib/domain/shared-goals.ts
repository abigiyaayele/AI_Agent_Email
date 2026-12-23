import type { GoalKind, GoalLevel, JointMode, ParticipantRole } from "@/lib/constants";
import { DateTime } from "luxon";

/** Things a participant can do in a shared goal. Checked on the server for every action. */
export type Capability =
  | "view"
  | "edit_settings"
  | "invite"
  | "manage_people"
  | "change_roles"
  | "transfer"
  | "delete"
  | "record_progress"
  | "manage_milestones"
  | "assign_tasks";

const MATRIX: Record<Capability, readonly ParticipantRole[]> = {
  view: ["owner", "admin", "member"],
  edit_settings: ["owner", "admin"],
  invite: ["owner", "admin"],
  manage_people: ["owner", "admin"],
  change_roles: ["owner"],
  transfer: ["owner"],
  delete: ["owner"],
  record_progress: ["owner", "admin", "member"],
  manage_milestones: ["owner", "admin"],
  assign_tasks: ["owner", "admin"],
};

export function can(role: ParticipantRole | null | undefined, capability: Capability): boolean {
  return role ? MATRIX[capability].includes(role) : false;
}

/** Owners may remove anyone but themselves; admins may remove members only. */
export function canRemove(actor: ParticipantRole, target: ParticipantRole): boolean {
  if (target === "owner") return false;
  if (actor === "owner") return true;
  return actor === "admin" && target === "member";
}

/** The goal level that matches a date range, so shared goals still fit the planning views. */
export function levelForRange(startDate: string, targetDate: string): GoalLevel {
  const days = DateTime.fromISO(targetDate).diff(DateTime.fromISO(startDate), "days").days + 1;
  if (days <= 7) return "week";
  if (days <= 31) return "month";
  if (days <= 92) return "quarter";
  if (days <= 183) return "half";
  return "year";
}

/** Whole days from `today` to the target date (negative when the date has passed). */
export function daysLeft(targetDate: string, today: string): number {
  return Math.round(DateTime.fromISO(targetDate).diff(DateTime.fromISO(today), "days").days);
}

export type InviteLike = {
  status: "pending" | "accepted" | "declined" | "revoked";
  expiresAt: Date;
  uses: number;
  maxUses: number;
};
export type InviteState = "valid" | "expired" | "used_up" | "revoked" | "accepted" | "declined";

/** Whether an invitation can still be accepted, and if not, why. */
export function inviteState(i: InviteLike, now: Date = new Date()): InviteState {
  if (i.status === "revoked") return "revoked";
  if (i.status === "declined") return "declined";
  if (i.status === "accepted") return "accepted";
  if (i.expiresAt.getTime() <= now.getTime()) return "expired";
  if (i.uses >= i.maxUses) return "used_up";
  return "valid";
}

export const INVITE_STATE_MESSAGE: Record<Exclude<InviteState, "valid">, string> = {
  expired: "This invitation has expired. Ask for a new one.",
  used_up: "This invitation link has been used as many times as allowed. Ask for a new one.",
  revoked: "This invitation was withdrawn.",
  accepted: "This invitation has already been used.",
  declined: "This invitation was declined.",
};

/** Two-letter initials for avatars. */
export function initials(name: string, email = ""): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return (parts[0]![0]! + parts[parts.length - 1]![0]!).toUpperCase();
  if (parts.length === 1) return parts[0]!.slice(0, 2).toUpperCase();
  return email.slice(0, 2).toUpperCase() || "?";
}

// ---------------------------------------------------------------- shared tasks

/**
 * Who may give tasks to other people. Owners and admins can; in a couple goal both partners can,
 * because a couple plans together as equals. Everyone can always add tasks for themselves.
 */
export function canAssign(role: ParticipantRole | null | undefined, kind: GoalKind): boolean {
  if (!role) return false;
  return kind === "couple" || can(role, "assign_tasks");
}

/** Edit, move or delete a task in a shared goal: the person doing it, whoever assigned it, or an owner or admin. */
export function canManageTask(
  viewer: { userId: string; role: ParticipantRole | null | undefined; kind: GoalKind },
  task: { userId: string; assignedBy: string | null },
): boolean {
  if (!viewer.role) return false;
  if (task.userId === viewer.userId || task.assignedBy === viewer.userId) return true;
  return canAssign(viewer.role, viewer.kind);
}

export type JointPart = { userId: string; done: boolean };

/** Whether a joint task is finished: everyone's part for "all", anyone's for "any". */
export function jointState(mode: JointMode, parts: JointPart[]): { done: number; total: number; complete: boolean } {
  const done = parts.filter((p) => p.done).length;
  const total = parts.length;
  return { done, total, complete: total > 0 && (mode === "any" ? done > 0 : done === total) };
}

export const REPEAT_OPTIONS = ["none", "daily", "weekdays", "weekly"] as const;
export type RepeatOption = (typeof REPEAT_OPTIONS)[number];
export const REPEAT_LABEL: Record<RepeatOption, string> = {
  none: "Doesn't repeat",
  daily: "Every day",
  weekdays: "Every weekday (Mon–Fri)",
  weekly: "Every week on…",
};

/** The recurring-rule fields for a repeat choice (ISO weekdays, Monday = 1). */
export function repeatRule(repeat: RepeatOption, days: number[], date: string): { freq: "daily" | "weekly"; byWeekday: number[] | null } | null {
  if (repeat === "none") return null;
  if (repeat === "daily") return { freq: "daily", byWeekday: null };
  if (repeat === "weekdays") return { freq: "weekly", byWeekday: [1, 2, 3, 4, 5] };
  const picked = [...new Set(days)].filter((d) => d >= 1 && d <= 7).sort((a, b) => a - b);
  return { freq: "weekly", byWeekday: picked.length ? picked : [DateTime.fromISO(date).weekday] };
}

/** The seven dates of the week that contains `date`, starting on `weekStartsOn` (1 = Monday, 7 = Sunday). */
export function weekOf(date: string, weekStartsOn = 1): string[] {
  const d = DateTime.fromISO(date);
  const back = (d.weekday - weekStartsOn + 7) % 7;
  const start = d.minus({ days: back });
  return Array.from({ length: 7 }, (_, i) => start.plus({ days: i }).toISODate()!);
}

/** Share of finished work, rounded, or null when there is nothing to finish. */
export function completionPct(done: number, total: number): number | null {
  return total ? Math.round((done / total) * 100) : null;
}
