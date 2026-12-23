"use server";

import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { redirect } from "next/navigation";
import { z } from "zod";
import { COLLAB_EVENTS } from "@/lib/constants";
import { fieldErrors, formToObject, type ActionResult } from "@/lib/validation/common";
import { ProgressUpdateSchema } from "@/lib/validation/goal";
import {
  CollabPreferencesSchema,
  CommentSchema,
  SharedMilestoneSchema,
  InviteLinkSchema,
  InviteSchema,
  ReactionSchema,
  SharedGoalSettingsSchema,
  SharedTaskEditSchema,
  SharedTaskSchema,
  TogetherGoalSchema,
} from "@/lib/validation/shared-goal";
import { requireAuth } from "@/server/auth/session";
import {
  acceptInvite,
  addSharedMilestone,
  changeRole,
  createInviteLink,
  createTogetherGoal,
  declineInvite,
  deleteSharedGoal,
  deleteSharedMilestone,
  inviteParticipants,
  leaveGoal,
  recordSharedProgress,
  removeParticipant,
  revokeInvite,
  searchConnections,
  shareGoal,
  SharedGoalError,
  toggleSharedMilestone,
  transferOwnership,
  updateSharedGoal,
  type SentInvite,
} from "@/server/services/shared-goals";
import { deliverDuePushes, saveCollabPreferences, setGoalMuted } from "@/server/services/collab-notify";
import { deleteComment, getFeed, postComment, toggleReaction, type FeedEntry } from "@/server/services/collaboration";
import { createSharedTask, deleteSharedTask, reassignSharedTask, setSharedTaskDone, updateSharedTask } from "@/server/services/shared-tasks";

const id = z.string().uuid();

function fail<T = unknown>(err: unknown): ActionResult<T> {
  if (err instanceof SharedGoalError) return { ok: false, error: err.message, fieldErrors: err.field ? { [err.field]: err.message } : undefined };
  throw err;
}

function refresh(goalId?: string) {
  // Pushes saved inside a transaction (milestones, finished goals) go out once the response is sent.
  after(() => deliverDuePushes(new Date(), 20).catch((err) => console.error("[together] push flush failed", err)));
  revalidatePath("/together", "layout");
  if (goalId) revalidatePath(`/together/${goalId}`);
}

export type CreateTogetherResult = ActionResult<{ goalId: string; kind: string; invites: SentInvite[]; skipped: { email: string; reason: string }[] }>;

/** Final step of the guided flow. The client sends the whole draft as one object. */
export async function createTogetherGoalAction(input: unknown): Promise<CreateTogetherResult> {
  const { user } = await requireAuth();
  const parsed = TogetherGoalSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "Some details need another look.", fieldErrors: fieldErrors(parsed.error) };
  try {
    const res = await createTogetherGoal(user.id, parsed.data);
    refresh();
    revalidatePath("/goals", "layout");
    return { ok: true, data: { goalId: res.goal.id, kind: res.goal.kind, invites: res.sent, skipped: res.skipped } };
  } catch (err) {
    return fail(err);
  }
}

export async function updateSharedGoalAction(goalId: string, _prev: unknown, fd: FormData): Promise<ActionResult> {
  const { user } = await requireAuth();
  const parsed = SharedGoalSettingsSchema.safeParse(formToObject(fd));
  if (!parsed.success) return { ok: false, error: "Please fix the highlighted fields.", fieldErrors: fieldErrors(parsed.error) };
  try {
    await updateSharedGoal(user.id, id.parse(goalId), parsed.data);
  } catch (err) {
    return fail(err);
  }
  refresh(goalId);
  return { ok: true, message: "Goal settings saved." };
}

export async function deleteSharedGoalAction(goalId: string): Promise<ActionResult> {
  const { user } = await requireAuth();
  try {
    await deleteSharedGoal(user.id, id.parse(goalId));
  } catch (err) {
    return fail(err);
  }
  refresh();
  redirect("/together");
}

export async function recordSharedProgressAction(goalId: string, _prev: unknown, fd: FormData): Promise<ActionResult> {
  const { user } = await requireAuth();
  const parsed = ProgressUpdateSchema.safeParse(formToObject(fd));
  if (!parsed.success) return { ok: false, error: "Enter a valid number.", fieldErrors: fieldErrors(parsed.error) };
  try {
    await recordSharedProgress(user.id, id.parse(goalId), parsed.data.value, parsed.data.note);
  } catch (err) {
    return fail(err);
  }
  refresh(goalId);
  return { ok: true, message: "Progress recorded." };
}

export async function addSharedMilestoneAction(goalId: string, _prev: unknown, fd: FormData): Promise<ActionResult> {
  const { user } = await requireAuth();
  const parsed = SharedMilestoneSchema.safeParse(formToObject(fd));
  if (!parsed.success) return { ok: false, error: "Please fix the highlighted fields.", fieldErrors: fieldErrors(parsed.error) };
  try {
    await addSharedMilestone(user.id, id.parse(goalId), parsed.data);
  } catch (err) {
    return fail(err);
  }
  refresh(goalId);
  return { ok: true, message: parsed.data.kind === "objective" ? "Objective added." : "Milestone added." };
}

export async function toggleSharedMilestoneAction(goalId: string, milestoneId: string, done: boolean): Promise<ActionResult> {
  const { user } = await requireAuth();
  try {
    await toggleSharedMilestone(user.id, id.parse(milestoneId), done);
  } catch (err) {
    return fail(err);
  }
  refresh(goalId);
  return { ok: true };
}

export async function deleteSharedMilestoneAction(goalId: string, milestoneId: string): Promise<ActionResult> {
  const { user } = await requireAuth();
  try {
    await deleteSharedMilestone(user.id, id.parse(milestoneId));
  } catch (err) {
    return fail(err);
  }
  refresh(goalId);
  return { ok: true };
}

export type InviteResult = ActionResult<{ sent: SentInvite[]; skipped: { email: string; reason: string }[] }>;

export async function inviteAction(goalId: string, _prev: unknown, fd: FormData): Promise<InviteResult> {
  const { user } = await requireAuth();
  const raw = formToObject(fd);
  const parsed = InviteSchema.safeParse({ emails: raw.emails, role: raw.role || undefined });
  if (!parsed.success) return { ok: false, error: "Check the email addresses.", fieldErrors: fieldErrors(parsed.error) };
  try {
    const res = await inviteParticipants(user.id, id.parse(goalId), parsed.data.emails, parsed.data.role);
    refresh(goalId);
    const message = res.sent.length
      ? `Invitation${res.sent.length > 1 ? "s" : ""} ready for ${res.sent.map((x) => x.email).join(", ")}.`
      : "No new invitations were needed.";
    return { ok: true, message, data: res };
  } catch (err) {
    return fail(err);
  }
}

export async function createInviteLinkAction(goalId: string, opts: unknown): Promise<ActionResult<{ url: string; expiresAt: string; maxUses: number }>> {
  const { user } = await requireAuth();
  const parsed = InviteLinkSchema.safeParse(opts ?? {});
  if (!parsed.success) return { ok: false, error: "Choose how long the link works and how many people can use it." };
  try {
    const link = await createInviteLink(user.id, id.parse(goalId), parsed.data);
    refresh(goalId);
    return { ok: true, data: { url: link.url, expiresAt: link.expiresAt.toISOString(), maxUses: link.maxUses } };
  } catch (err) {
    return fail(err);
  }
}

export async function revokeInviteAction(goalId: string, inviteId: string): Promise<ActionResult> {
  const { user } = await requireAuth();
  try {
    await revokeInvite(user.id, id.parse(inviteId));
  } catch (err) {
    return fail(err);
  }
  refresh(goalId);
  return { ok: true, message: "Invitation withdrawn." };
}

export async function acceptInviteAction(ref: { token: string } | { inviteId: string }): Promise<ActionResult<{ goalId: string }>> {
  const { user } = await requireAuth();
  const parsed = z.union([z.object({ token: z.string().min(20).max(200) }), z.object({ inviteId: id })]).safeParse(ref);
  if (!parsed.success) return { ok: false, error: "Invitation not found." };
  try {
    const res = await acceptInvite(user.id, parsed.data);
    refresh(res.goalId);
    revalidatePath("/notifications");
    return { ok: true, data: { goalId: res.goalId } };
  } catch (err) {
    return fail(err);
  }
}

export async function declineInviteAction(inviteId: string): Promise<ActionResult> {
  const { user } = await requireAuth();
  try {
    await declineInvite(user.id, id.parse(inviteId));
  } catch (err) {
    return fail(err);
  }
  refresh();
  return { ok: true, message: "Invitation declined." };
}

export async function changeRoleAction(goalId: string, userId: string, role: string): Promise<ActionResult> {
  const { user } = await requireAuth();
  try {
    await changeRole(user.id, id.parse(goalId), id.parse(userId), z.enum(["admin", "member"]).parse(role));
  } catch (err) {
    return fail(err);
  }
  refresh(goalId);
  return { ok: true, message: "Role updated." };
}

export async function removeParticipantAction(goalId: string, userId: string): Promise<ActionResult> {
  const { user } = await requireAuth();
  try {
    await removeParticipant(user.id, id.parse(goalId), id.parse(userId));
  } catch (err) {
    return fail(err);
  }
  refresh(goalId);
  return { ok: true, message: "Removed from the goal." };
}

export async function leaveGoalAction(goalId: string): Promise<ActionResult> {
  const { user } = await requireAuth();
  try {
    await leaveGoal(user.id, id.parse(goalId));
  } catch (err) {
    return fail(err);
  }
  refresh();
  redirect("/together");
}

export async function transferOwnershipAction(goalId: string, userId: string): Promise<ActionResult> {
  const { user } = await requireAuth();
  try {
    await transferOwnership(user.id, id.parse(goalId), id.parse(userId));
  } catch (err) {
    return fail(err);
  }
  refresh(goalId);
  return { ok: true, message: "Ownership transferred. You're now an admin." };
}

/** "Invite someone" on a personal goal: make it shared, then open its People tab. */
export async function shareGoalAction(goalId: string, kind: string): Promise<ActionResult> {
  const { user } = await requireAuth();
  try {
    await shareGoal(user.id, id.parse(goalId), z.enum(["shared", "couple"]).parse(kind));
  } catch (err) {
    return fail(err);
  }
  refresh(goalId);
  revalidatePath("/goals", "layout");
  redirect(`/together/${goalId}?tab=people&invite=1`);
}

export async function searchConnectionsAction(q: string) {
  const { user } = await requireAuth();
  return searchConnections(user.id, z.string().max(100).parse(q));
}

// ---------------------------------------------------------------- shared tasks

function refreshTasks(goalId?: string) {
  refresh(goalId);
  // Shared tasks belong to the people doing them, so their own views change too.
  for (const path of ["/today", "/tasks", "/dashboard", "/plan", "/calendar"]) revalidatePath(path, "layout");
}

export async function createSharedTaskAction(goalId: string, _prev: unknown, fd: FormData): Promise<ActionResult> {
  const { user, prefs } = await requireAuth();
  const parsed = SharedTaskSchema.safeParse(formToObject(fd));
  if (!parsed.success) return { ok: false, error: "Please fix the highlighted fields.", fieldErrors: fieldErrors(parsed.error) };
  let count: number;
  try {
    count = (await createSharedTask(user.id, prefs, id.parse(goalId), parsed.data)).length;
  } catch (err) {
    return fail(err);
  }
  refreshTasks(goalId);
  const others = parsed.data.assignees.filter((a) => a !== user.id).length;
  return { ok: true, message: count > 1 ? "Added the task for everyone you picked." : others ? "Task added and they've been told." : "Task added to your list." };
}

export async function updateSharedTaskAction(taskId: string, goalId: string, _prev: unknown, fd: FormData): Promise<ActionResult> {
  const { user, prefs } = await requireAuth();
  const parsed = SharedTaskEditSchema.safeParse(formToObject(fd));
  if (!parsed.success) return { ok: false, error: "Please fix the highlighted fields.", fieldErrors: fieldErrors(parsed.error) };
  try {
    await updateSharedTask(user.id, prefs, id.parse(taskId), parsed.data);
  } catch (err) {
    return fail(err);
  }
  refreshTasks(goalId);
  return { ok: true, message: "Task saved." };
}

export async function reassignSharedTaskAction(taskId: string, goalId: string, toUserId: string): Promise<ActionResult> {
  const { user } = await requireAuth();
  try {
    await reassignSharedTask(user.id, id.parse(taskId), id.parse(toUserId));
  } catch (err) {
    return fail(err);
  }
  refreshTasks(goalId);
  return { ok: true, message: "Task moved." };
}

export async function deleteSharedTaskAction(taskId: string, goalId: string, scope: "one" | "series" = "one"): Promise<ActionResult> {
  const { user } = await requireAuth();
  try {
    await deleteSharedTask(user.id, id.parse(taskId), z.enum(["one", "series"]).parse(scope));
  } catch (err) {
    return fail(err);
  }
  refreshTasks(goalId);
  return { ok: true, message: scope === "series" ? "It won't repeat any more." : "Task deleted." };
}

export async function setSharedTaskDoneAction(taskId: string, goalId: string, done: boolean): Promise<ActionResult> {
  const { user, prefs } = await requireAuth();
  try {
    await setSharedTaskDone(user.id, prefs, id.parse(taskId), z.boolean().parse(done));
  } catch (err) {
    return fail(err);
  }
  refreshTasks(goalId);
  return { ok: true };
}

// ---------------------------------------------------------------- activity, comments and reactions

/** Post to the goal's feed (a cheer when `cheer` is set), or comment on one update with `activityId`. */
export async function postCommentAction(goalId: string, activityId: string | null, cheer: boolean, _prev: unknown, fd: FormData): Promise<ActionResult> {
  const { user } = await requireAuth();
  const parsed = CommentSchema.safeParse(formToObject(fd));
  if (!parsed.success) return { ok: false, error: "Please fix the highlighted fields.", fieldErrors: fieldErrors(parsed.error) };
  try {
    await postComment(user.id, id.parse(goalId), { body: parsed.data.body, activityId: activityId ? id.parse(activityId) : null, isCheer: Boolean(cheer) });
  } catch (err) {
    return fail(err);
  }
  refresh(goalId);
  revalidatePath("/together/couple");
  return { ok: true, message: cheer ? "Cheer sent!" : undefined };
}

export async function deleteCommentAction(commentId: string, goalId: string): Promise<ActionResult> {
  const { user } = await requireAuth();
  try {
    await deleteComment(user.id, id.parse(commentId));
  } catch (err) {
    return fail(err);
  }
  refresh(goalId);
  return { ok: true };
}

export async function toggleReactionAction(activityId: string, goalId: string, emoji: string): Promise<ActionResult<{ on: boolean }>> {
  const { user } = await requireAuth();
  const e = ReactionSchema.safeParse(emoji);
  if (!e.success) return { ok: false, error: "That reaction isn't available." };
  try {
    const on = await toggleReaction(user.id, id.parse(activityId), e.data);
    refresh(goalId);
    revalidatePath("/together/couple");
    return { ok: true, data: { on } };
  } catch (err) {
    return fail(err);
  }
}

/** The next page of a goal's feed, for "Show older". */
export async function loadOlderFeedAction(goalId: string, before: string): Promise<ActionResult<{ entries: FeedEntry[]; nextBefore: string | null }>> {
  const { user } = await requireAuth();
  const at = z.string().datetime().safeParse(before);
  if (!at.success) return { ok: false, error: "Couldn't load older updates." };
  try {
    const f = await getFeed(user.id, id.parse(goalId), { before: new Date(at.data) });
    return { ok: true, data: { entries: f.entries, nextBefore: f.nextBefore?.toISOString() ?? null } };
  } catch (err) {
    return fail(err);
  }
}

// ---------------------------------------------------------------- notification choices

/** Save how you hear about each kind of shared-goal event (Settings). */
export async function saveCollabPreferencesAction(_prev: unknown, fd: FormData): Promise<ActionResult> {
  const { user } = await requireAuth();
  const raw = formToObject(fd) as Record<string, unknown>;
  const parsed = CollabPreferencesSchema.safeParse(Object.fromEntries(COLLAB_EVENTS.filter((e) => typeof raw[e] === "string").map((e) => [e, raw[e]])));
  if (!parsed.success) return { ok: false, error: "Please pick an option for each line." };
  await saveCollabPreferences(user.id, parsed.data);
  revalidatePath("/settings");
  return { ok: true, message: "Notification choices saved." };
}

/** Turn notifications about one goal off or back on, for yourself. */
export async function muteGoalAction(goalId: string, muted: boolean): Promise<ActionResult> {
  const { user } = await requireAuth();
  const ok = await setGoalMuted(user.id, id.parse(goalId), muted);
  if (!ok) return { ok: false, error: "You're not part of this goal." };
  revalidatePath(`/together/${goalId}`);
  return { ok: true, message: muted ? "Muted. You won't get notifications about this goal." : "Notifications are back on for this goal." };
}
