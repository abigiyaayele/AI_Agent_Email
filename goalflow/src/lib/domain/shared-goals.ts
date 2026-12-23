import type { GoalLevel, ParticipantRole } from "@/lib/constants";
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
  | "manage_milestones";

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
