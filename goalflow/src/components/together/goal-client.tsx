"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Crown, Flag, Link2, LogOut, Trash2, UserMinus, UserPlus } from "lucide-react";
import { ActionForm, FieldError, SubmitButton, useFormResult } from "@/components/ui/action-form";
import { ConfirmButton, Dialog } from "@/components/ui/dialog";
import { Button, cn, Field, Input, Select, Textarea } from "@/components/ui";
import type { ActionResult } from "@/lib/validation/common";
import {
  acceptInviteAction,
  addSharedMilestoneAction,
  changeRoleAction,
  createInviteLinkAction,
  declineInviteAction,
  deleteSharedGoalAction,
  deleteSharedMilestoneAction,
  inviteAction,
  leaveGoalAction,
  removeParticipantAction,
  revokeInviteAction,
  shareGoalAction,
  toggleSharedMilestoneAction,
  transferOwnershipAction,
  type InviteResult,
} from "@/server/actions/together";
import { ShareLinks } from "./share-links";

/** Runs a server action and keeps its error (or success message) for display. */
function useAction() {
  const [pending, start] = useTransition();
  const [result, setResult] = useState<ActionResult | null>(null);
  const run = (fn: () => Promise<ActionResult>) =>
    new Promise<void>((resolve) =>
      start(async () => {
        setResult(await fn());
        resolve();
      }),
    );
  const message =
    result && !result.ok ? (
      <p role="alert" className="mt-2 rounded-lg bg-danger-soft p-2 text-sm text-danger">
        {result.error}
      </p>
    ) : result?.ok && result.message ? (
      <p role="status" className="mt-2 text-sm text-ok">
        {result.message}
      </p>
    ) : null;
  return { pending, run, message };
}

// ---------------------------------------------------------------- milestones

export function SharedMilestones({
  goalId,
  items,
  canManage,
}: {
  goalId: string;
  items: { id: string; title: string; dueDate: string | null; dueLabel: string | null; done: boolean; locked?: boolean }[];
  canManage: boolean;
}) {
  const { pending, run, message } = useAction();
  return (
    <div>
      {items.length ? (
        <ol className="divide-y divide-border">
          {items.map((m) => (
            <li key={m.id} className="py-2">
              <div className="flex items-start gap-2">
                <label className="flex min-w-0 flex-1 cursor-pointer items-start gap-2">
                  <input
                    type="checkbox"
                    className="mt-0.5 h-4 w-4"
                    checked={m.done}
                    disabled={pending || m.locked}
                    onChange={(e) => run(() => toggleSharedMilestoneAction(goalId, m.id, e.target.checked))}
                  />
                  <span className="min-w-0">
                    <span className={cn("block text-sm", m.done && "text-muted line-through")}>{m.title}</span>
                    {m.dueLabel ? <span className="block text-xs text-muted">{m.done ? "Reached" : `By ${m.dueLabel}`}</span> : null}
                  </span>
                </label>
                {canManage ? (
                  <ConfirmButton title={`Delete milestone “${m.title}”?`} onConfirm={() => run(() => deleteSharedMilestoneAction(goalId, m.id))}>
                    <Trash2 size={14} aria-label={`Delete milestone ${m.title}`} />
                  </ConfirmButton>
                ) : null}
              </div>
            </li>
          ))}
        </ol>
      ) : (
        <p className="flex items-center gap-2 text-sm text-muted">
          <Flag size={14} aria-hidden /> No milestones yet.
        </p>
      )}
      {message}
      {canManage ? (
        <ActionForm action={addSharedMilestoneAction.bind(null, goalId)} resetOnSuccess className="mt-4 flex flex-wrap items-end gap-2 border-t border-border pt-3">
          <Field label="New milestone" htmlFor="ms-title" className="min-w-40 flex-1">
            <Input id="ms-title" name="title" maxLength={200} placeholder="e.g. Halfway there" />
            <FieldError name="title" />
          </Field>
          <Field label="By" htmlFor="ms-due">
            <Input id="ms-due" name="dueDate" type="date" className="w-40" />
          </Field>
          <SubmitButton size="md" variant="secondary">
            Add
          </SubmitButton>
        </ActionForm>
      ) : null}
    </div>
  );
}

// ---------------------------------------------------------------- people

type Person = { userId: string; name: string; email: string; role: "owner" | "admin" | "member" };

export function PeopleManager({ goalId, people, me, myRole }: { goalId: string; people: Person[]; me: string; myRole: Person["role"] }) {
  const { pending, run, message } = useAction();
  return (
    <div>
      <ul className="divide-y divide-border">
        {people.map((p) => {
          const isMe = p.userId === me;
          const canRemove = !isMe && p.role !== "owner" && (myRole === "owner" || (myRole === "admin" && p.role === "member"));
          return (
            <li key={p.userId} className="flex flex-wrap items-center gap-3 py-2.5">
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium">
                  {p.name || p.email} {isMe ? <span className="text-muted">(you)</span> : null}
                </p>
                <p className="truncate text-xs text-muted">{p.email}</p>
              </div>
              {myRole === "owner" && !isMe && p.role !== "owner" ? (
                <Select
                  aria-label={`Role for ${p.name || p.email}`}
                  className="h-8 w-auto text-sm"
                  value={p.role}
                  disabled={pending}
                  onChange={(e) => run(() => changeRoleAction(goalId, p.userId, e.target.value))}
                >
                  <option value="admin">Admin</option>
                  <option value="member">Member</option>
                </Select>
              ) : (
                <span className="text-xs text-muted capitalize">{p.role}</span>
              )}
              {myRole === "owner" && !isMe ? (
                <ConfirmButton
                  variant="ghost"
                  title={`Make ${p.name || p.email} the owner?`}
                  description="They get full control of the goal, including deleting it. You stay on as an admin."
                  confirmLabel="Transfer ownership"
                  onConfirm={() => run(() => transferOwnershipAction(goalId, p.userId))}
                >
                  <Crown size={14} aria-label={`Make ${p.name || p.email} the owner`} />
                </ConfirmButton>
              ) : null}
              {canRemove ? (
                <ConfirmButton
                  title={`Remove ${p.name || p.email}?`}
                  description="They'll lose access right away. Tasks they finished and progress they recorded stay in the goal."
                  confirmLabel="Remove"
                  onConfirm={() => run(() => removeParticipantAction(goalId, p.userId))}
                >
                  <UserMinus size={14} aria-label={`Remove ${p.name || p.email}`} />
                </ConfirmButton>
              ) : null}
            </li>
          );
        })}
      </ul>
      {message}
    </div>
  );
}

export function LeaveGoalButton({ goalId, title }: { goalId: string; title: string }) {
  const { run, message } = useAction();
  return (
    <div>
      <ConfirmButton
        variant="secondary"
        title={`Leave “${title}”?`}
        description="You'll stop seeing this goal. Your finished tasks and recorded progress stay for everyone else. Someone can invite you back later."
        confirmLabel="Leave goal"
        onConfirm={() => run(() => leaveGoalAction(goalId))}
      >
        <LogOut size={14} /> Leave goal
      </ConfirmButton>
      {message}
    </div>
  );
}

export function DeleteSharedGoalButton({ goalId, title, people }: { goalId: string; title: string; people: number }) {
  const { run, message } = useAction();
  return (
    <div>
      <ConfirmButton
        variant="secondary"
        title={`Delete “${title}” for everyone?`}
        description={`This removes the goal, its milestones and its history for all ${people} ${people === 1 ? "person" : "people"}. Tasks stay on each person's list, unlinked. This can't be undone.`}
        confirmLabel="Delete goal"
        onConfirm={() => run(() => deleteSharedGoalAction(goalId))}
      >
        <Trash2 size={14} /> Delete goal
      </ConfirmButton>
      {message}
    </div>
  );
}

// ---------------------------------------------------------------- invitations

function InviteFormBody({ isOwner, couple }: { isOwner: boolean; couple: boolean }) {
  const res = useFormResult() as InviteResult | null;
  return (
    <>
      <Field label={couple ? "Your partner's email" : "Email addresses"} htmlFor="emails" hint={couple ? undefined : "Separate several with commas or new lines."}>
        <Textarea id="emails" name="emails" rows={couple ? 1 : 2} placeholder={couple ? "partner@example.com" : "friend@example.com, sister@example.com"} />
        <FieldError name="emails" />
      </Field>
      <div className="flex flex-wrap items-end gap-2">
        {isOwner && !couple ? (
          <Field label="Role" htmlFor="role">
            <Select id="role" name="role" defaultValue="member" className="w-auto">
              <option value="member">Member: does tasks, records progress</option>
              <option value="admin">Admin: also manages people and settings</option>
            </Select>
          </Field>
        ) : null}
        <SubmitButton pendingText="Inviting…">Send invitation</SubmitButton>
      </div>
      {res?.ok && res.data ? (
        <div className="space-y-2">
          {res.data.sent.length ? <ShareLinks title="" links={res.data.sent.map((x) => ({ label: x.email, url: x.url, hint: "Works once, for this person, for 7 days" }))} /> : null}
          {res.data.skipped.map((s) => (
            <p key={s.email} className="text-xs text-muted">
              {s.email}: {s.reason}
            </p>
          ))}
        </div>
      ) : null}
    </>
  );
}

export function InvitePanel({ goalId, title, isOwner, couple }: { goalId: string; title: string; isOwner: boolean; couple: boolean }) {
  const [link, setLink] = useState<{ url: string; expiresAt: string; maxUses: number } | null>(null);
  const [maxUses, setMaxUses] = useState(couple ? 1 : 10);
  const [days, setDays] = useState(7);
  const { pending, run, message } = useAction();
  return (
    <div className="space-y-5">
      <ActionForm action={inviteAction.bind(null, goalId)} className="space-y-3">
        <InviteFormBody isOwner={isOwner} couple={couple} />
      </ActionForm>
      <div className="border-t border-border pt-4">
        <h3 className="flex items-center gap-2 text-sm font-medium">
          <Link2 size={14} aria-hidden /> Invite with a link
        </h3>
        <p className="mt-0.5 text-xs text-muted">Anyone with a GoalFlow account who opens the link can join as a member. Send it through any app you like.</p>
        <div className="mt-2 flex flex-wrap items-end gap-2">
          {!couple ? (
            <Field label="People who can use it" htmlFor="link-uses">
              <Input id="link-uses" type="number" min={1} max={100} value={maxUses} onChange={(e) => setMaxUses(Number(e.target.value))} className="w-24" />
            </Field>
          ) : null}
          <Field label="Works for" htmlFor="link-days">
            <Select id="link-days" value={days} onChange={(e) => setDays(Number(e.target.value))} className="w-auto">
              <option value={1}>1 day</option>
              <option value={7}>7 days</option>
              <option value={14}>14 days</option>
              <option value={30}>30 days</option>
            </Select>
          </Field>
          <Button
            disabled={pending}
            onClick={() =>
              run(async () => {
                const r = await createInviteLinkAction(goalId, { maxUses, days });
                if (r.ok && r.data) setLink(r.data);
                return r;
              })
            }
          >
            Create link
          </Button>
        </div>
        {message}
        {link ? (
          <div className="mt-3">
            <ShareLinks
              title={title}
              links={[{ label: "Invitation link", url: link.url, hint: `Up to ${link.maxUses} ${link.maxUses === 1 ? "person" : "people"}, until ${new Date(link.expiresAt).toLocaleDateString()}` }]}
            />
          </div>
        ) : null}
      </div>
    </div>
  );
}

export function RevokeInviteButton({ goalId, inviteId, label }: { goalId: string; inviteId: string; label: string }) {
  const { run, message } = useAction();
  return (
    <>
      <ConfirmButton title={`Withdraw the invitation for ${label}?`} description="The link stops working straight away." confirmLabel="Withdraw" onConfirm={() => run(() => revokeInviteAction(goalId, inviteId))}>
        Withdraw
      </ConfirmButton>
      {message}
    </>
  );
}

/** Accept or decline buttons for an invitation addressed to you. */
export function InvitationActions({ inviteId }: { inviteId: string }) {
  const router = useRouter();
  const { pending, run, message } = useAction();
  return (
    <div>
      <div className="flex gap-2">
        <Button
          variant="primary"
          size="sm"
          disabled={pending}
          onClick={() =>
            run(async () => {
              const r = await acceptInviteAction({ inviteId });
              if (r.ok && r.data) router.push(`/together/${r.data.goalId}?joined=1`);
              return r;
            })
          }
        >
          Join goal
        </Button>
        <Button size="sm" disabled={pending} onClick={() => run(() => declineInviteAction(inviteId))}>
          Decline
        </Button>
      </div>
      {message}
    </div>
  );
}

/** The button on an invitation link page. */
export function AcceptLinkButton({ token }: { token: string }) {
  const router = useRouter();
  const { pending, run, message } = useAction();
  return (
    <div>
      <Button
        variant="primary"
        disabled={pending}
        onClick={() =>
          run(async () => {
            const r = await acceptInviteAction({ token });
            if (r.ok && r.data) router.push(`/together/${r.data.goalId}?joined=1`);
            return r;
          })
        }
      >
        {pending ? "Joining…" : "Join this goal"}
      </Button>
      {message}
    </div>
  );
}

/** "Invite someone" on a personal goal's page. */
export function ShareGoalButton({ goalId }: { goalId: string }) {
  const { pending, run, message } = useAction();
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState<"shared" | "couple">("shared");
  return (
    <>
      <Button size="sm" onClick={() => setOpen(true)}>
        <UserPlus size={14} /> Invite someone
      </Button>
      <Dialog open={open} onClose={() => setOpen(false)} title="Work on this goal with someone?">
        <div className="space-y-2 text-sm">
          <p className="text-muted">The goal moves to Together, where you can invite people. You stay the owner, and your tasks and history come along.</p>
          <label className="flex items-center gap-2">
            <input type="radio" name="share-kind" checked={kind === "shared"} onChange={() => setKind("shared")} /> With friends or family
          </label>
          <label className="flex items-center gap-2">
            <input type="radio" name="share-kind" checked={kind === "couple"} onChange={() => setKind("couple")} /> With my partner
          </label>
        </div>
        {message}
        <div className="mt-4 flex justify-end gap-2">
          <Button onClick={() => setOpen(false)}>Cancel</Button>
          <Button variant="primary" disabled={pending} onClick={() => run(() => shareGoalAction(goalId, kind))}>
            {pending ? "Sharing…" : "Share and invite"}
          </Button>
        </div>
      </Dialog>
    </>
  );
}
