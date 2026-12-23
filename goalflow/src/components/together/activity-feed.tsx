"use client";

import { useRouter } from "next/navigation";
import { useId, useState, useTransition } from "react";
import { Award, CheckCircle2, Flag, MessageCircle, PartyPopper, Plus, SmilePlus, Trash2, TrendingUp, UserMinus, UserPlus } from "lucide-react";
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { ActionForm, FieldError, SubmitButton } from "@/components/ui/action-form";
import { Button, cn, Textarea } from "@/components/ui";
import { COMMENT_MAX, REACTION_EMOJIS, REACTION_LABEL, type ActivityKind, type ReactionEmoji } from "@/lib/constants";
import { describeActivity, isMilestoneMoment, timeAgo } from "@/lib/domain/activity";
import { deleteCommentAction, loadOlderFeedAction, postCommentAction, toggleReactionAction } from "@/server/actions/together";
import type { FeedComment, FeedEntry, FeedReaction } from "@/server/services/collaboration";
import { Avatar } from "./visuals";

const KIND_ICON: Record<ActivityKind, typeof CheckCircle2> = {
  task_added: Plus,
  task_completed: CheckCircle2,
  milestone_reached: Flag,
  progress_updated: TrendingUp,
  participant_joined: UserPlus,
  participant_left: UserMinus,
  goal_completed: Award,
};

const CHEERS = ["Great job! 👏", "Keep going, you've got this 💪", "So proud of us ❤️", "Nice streak! 🔥"];

type Ctx = { goalId: string; me: string; tz: string; now: Date };

// ---------------------------------------------------------------- composer

/** Post to the feed, or send a quick cheer with one tap. */
export function FeedComposer({ goalId, partnerName }: { goalId: string; partnerName?: string | null }) {
  const router = useRouter();
  const uid = useId();
  const [pending, start] = useTransition();
  const [sent, setSent] = useState<string | null>(null);
  const cheer = (text: string) =>
    start(async () => {
      const fd = new FormData();
      fd.set("body", text);
      const r = await postCommentAction(goalId, null, true, null, fd);
      setSent(r.ok ? "Cheer sent!" : r.error);
      router.refresh();
    });
  return (
    <div className="space-y-3">
      <ActionForm action={postCommentAction.bind(null, goalId, null, false)} resetOnSuccess onSuccess={() => router.refresh()} className="space-y-2" showMessage={false}>
        <label htmlFor={`${uid}-post`} className="sr-only">
          Write an update
        </label>
        <Textarea id={`${uid}-post`} name="body" rows={2} maxLength={COMMENT_MAX} placeholder={partnerName ? `Write something for ${partnerName}…` : "Share an update or say something nice…"} />
        <FieldError name="body" />
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Quick cheers">
            {CHEERS.map((c) => (
              <button
                key={c}
                type="button"
                disabled={pending}
                onClick={() => cheer(c)}
                className="rounded-full border border-border px-2.5 py-1 text-xs hover:border-accent hover:bg-accent-soft disabled:opacity-60"
              >
                {c}
              </button>
            ))}
          </div>
          <SubmitButton>Post</SubmitButton>
        </div>
      </ActionForm>
      {sent ? (
        <p role="status" className="text-sm text-ok">
          {sent}
        </p>
      ) : null}
    </div>
  );
}

// ---------------------------------------------------------------- feed

export function ActivityFeed({ goalId, me, tz, nowIso, entries, nextBefore }: { goalId: string; me: string; tz: string; nowIso: string; entries: FeedEntry[]; nextBefore: string | null }) {
  const [older, setOlder] = useState<FeedEntry[]>([]);
  const [cursor, setCursor] = useState(nextBefore);
  const [pending, start] = useTransition();
  const [err, setErr] = useState<string | null>(null);
  const ctx: Ctx = { goalId, me, tz, now: new Date(nowIso) };
  const all = [...entries, ...older.filter((o) => !entries.some((e) => e.id === o.id))];
  if (!all.length) {
    return <p className="py-6 text-center text-sm text-muted">Nothing here yet. Finished tasks, milestones and progress updates show up here, and you can cheer each other on.</p>;
  }
  return (
    <div>
      <ol className="space-y-1">
        {all.map((e) => (
          <li key={e.id}>{e.type === "activity" ? <ActivityItem e={e} ctx={ctx} /> : <PostItem e={e} ctx={ctx} />}</li>
        ))}
      </ol>
      {cursor ? (
        <div className="mt-3 text-center">
          <Button
            size="sm"
            disabled={pending}
            onClick={() =>
              start(async () => {
                const r = await loadOlderFeedAction(goalId, cursor);
                if (!r.ok) return setErr(r.error);
                setOlder((o) => [...o, ...r.data!.entries.map((x) => ({ ...x, at: new Date(x.at) }))]);
                setCursor(r.data!.nextBefore);
              })
            }
          >
            {pending ? "Loading…" : "Show older"}
          </Button>
          {err ? (
            <p role="alert" className="mt-1 text-sm text-danger">
              {err}
            </p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function PostItem({ e, ctx }: { e: Extract<FeedEntry, { type: "post" }>; ctx: Ctx }) {
  return (
    <article className={cn("flex gap-3 rounded-xl p-3", e.isCheer ? "bg-accent-soft/60" : "hover:bg-surface-2/50")}>
      <Avatar id={e.author.id} name={e.author.name} size={32} />
      <div className="min-w-0 flex-1">
        <p className="text-sm">
          <span className="font-semibold">{e.author.id === ctx.me ? "You" : e.author.name}</span>
          {e.isCheer ? (
            <span className="ml-1.5 inline-flex items-center gap-1 text-xs text-accent">
              <PartyPopper size={12} aria-hidden /> cheer
            </span>
          ) : null}
          <span className="ml-1.5 text-xs text-muted">{timeAgo(new Date(e.at), ctx.now, ctx.tz)}</span>
        </p>
        <p className="mt-0.5 text-sm whitespace-pre-wrap break-words">{e.body}</p>
      </div>
      {e.canDelete ? <DeleteComment id={e.id} goalId={ctx.goalId} /> : null}
    </article>
  );
}

function ActivityItem({ e, ctx }: { e: Extract<FeedEntry, { type: "activity" }>; ctx: Ctx }) {
  const [commenting, setCommenting] = useState(false);
  const Icon = KIND_ICON[e.kind];
  const moment = isMilestoneMoment(e.kind);
  const who = e.actor ? (e.actor.id === ctx.me ? "You" : e.actor.name) : "Someone";
  const note = e.kind === "progress_updated" && typeof e.payload.note === "string" && e.payload.note ? e.payload.note : null;
  return (
    <article className={cn("rounded-xl p-3", moment ? "goal-pop border border-accent/40 bg-accent-soft/50" : "hover:bg-surface-2/50")}>
      <div className="flex gap-3">
        <span className="relative h-8 w-8 shrink-0">
          {e.actor ? <Avatar id={e.actor.id} name={e.actor.name} size={32} /> : <span className="inline-block h-8 w-8 rounded-full bg-surface-2" aria-hidden />}
          <span className={cn("absolute -right-1 -bottom-1 flex h-4 w-4 items-center justify-center rounded-full ring-2 ring-surface", e.kind === "task_completed" || moment ? "bg-ok text-surface" : "bg-surface-2 text-muted")} aria-hidden>
            <Icon size={10} />
          </span>
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-sm">
            <span className="font-semibold">{who}</span> {describeActivity(e.kind, e.payload)}
            <span className="ml-1.5 text-xs whitespace-nowrap text-muted">{timeAgo(new Date(e.at), ctx.now, ctx.tz)}</span>
          </p>
          {note ? <p className="mt-0.5 text-sm text-muted">“{note}”</p> : null}
          <div className="mt-1.5 flex flex-wrap items-center gap-1">
            <Reactions activityId={e.id} goalId={ctx.goalId} reactions={e.reactions} />
            <button type="button" onClick={() => setCommenting((c) => !c)} className="ml-1 inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs text-muted hover:bg-surface-2 hover:text-fg" aria-expanded={commenting}>
              <MessageCircle size={12} aria-hidden /> {e.comments.length ? `${e.comments.length} comment${e.comments.length === 1 ? "" : "s"}` : "Comment"}
            </button>
          </div>
          {e.comments.length || commenting ? (
            <div className="mt-2 space-y-2 border-l-2 border-border pl-3">
              {e.comments.map((c) => (
                <CommentRow key={c.id} c={c} ctx={ctx} />
              ))}
              {commenting ? <CommentForm activityId={e.id} goalId={ctx.goalId} onDone={() => setCommenting(false)} /> : null}
            </div>
          ) : null}
        </div>
      </div>
    </article>
  );
}

function CommentRow({ c, ctx }: { c: FeedComment; ctx: Ctx }) {
  return (
    <div className="flex items-start gap-2">
      <Avatar id={c.author.id} name={c.author.name} size={22} />
      <p className="min-w-0 flex-1 text-sm break-words">
        <span className="font-medium">{c.author.id === ctx.me ? "You" : c.author.name}</span> <span className="whitespace-pre-wrap">{c.body}</span>
        <span className="ml-1.5 text-xs text-muted">{timeAgo(new Date(c.createdAt), ctx.now, ctx.tz)}</span>
      </p>
      {c.canDelete ? <DeleteComment id={c.id} goalId={ctx.goalId} /> : null}
    </div>
  );
}

function CommentForm({ activityId, goalId, onDone }: { activityId: string; goalId: string; onDone: () => void }) {
  const router = useRouter();
  const uid = useId();
  return (
    <ActionForm
      action={postCommentAction.bind(null, goalId, activityId, false)}
      resetOnSuccess
      onSuccess={() => {
        onDone();
        router.refresh();
      }}
      className="flex items-start gap-2"
      showMessage={false}
    >
      <label htmlFor={`${uid}-c`} className="sr-only">
        Your comment
      </label>
      <div className="min-w-0 flex-1">
        <Textarea id={`${uid}-c`} name="body" rows={1} maxLength={COMMENT_MAX} placeholder="Say something…" autoFocus />
        <FieldError name="body" />
      </div>
      <SubmitButton>Send</SubmitButton>
    </ActionForm>
  );
}

function DeleteComment({ id, goalId }: { id: string; goalId: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <button
      type="button"
      disabled={pending}
      onClick={() =>
        start(async () => {
          await deleteCommentAction(id, goalId);
          router.refresh();
        })
      }
      className="rounded-md p-1 text-muted hover:bg-surface-2 hover:text-danger"
      aria-label="Delete comment"
    >
      <Trash2 size={13} />
    </button>
  );
}

/** Reactions already given are shown with counts; the rest appear when you open the picker. */
function Reactions({ activityId, goalId, reactions }: { activityId: string; goalId: string; reactions: FeedReaction[] }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [picker, setPicker] = useState(false);
  const [local, setLocal] = useState<FeedReaction[] | null>(null);
  const shown = local ?? reactions;
  const toggle = (emoji: ReactionEmoji) => {
    setPicker(false);
    const cur = shown.find((r) => r.emoji === emoji);
    const next: FeedReaction[] = cur
      ? shown.map((r) => (r.emoji === emoji ? { ...r, mine: !r.mine, count: r.count + (r.mine ? -1 : 1) } : r)).filter((r) => r.count > 0)
      : [...shown, { emoji, count: 1, mine: true, names: ["You"] }];
    setLocal(next);
    start(async () => {
      await toggleReactionAction(activityId, goalId, emoji);
      setLocal(null);
      router.refresh();
    });
  };
  return (
    <>
      {shown.map((r) => (
        <button
          key={r.emoji}
          type="button"
          disabled={pending}
          onClick={() => toggle(r.emoji)}
          aria-pressed={r.mine}
          title={r.names.join(", ")}
          aria-label={`${REACTION_LABEL[r.emoji]}: ${r.count}${r.mine ? ", including you" : ""}`}
          className={cn("inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs", r.mine ? "border-accent bg-accent-soft" : "border-border hover:bg-surface-2")}
        >
          <span aria-hidden>{r.emoji}</span>
          <span className="tabular-nums">{r.count}</span>
        </button>
      ))}
      <span className="relative">
        <button type="button" onClick={() => setPicker((p) => !p)} className="inline-flex items-center rounded-full px-2 py-0.5 text-xs text-muted hover:bg-surface-2 hover:text-fg" aria-expanded={picker} aria-label="Add a reaction">
          <SmilePlus size={14} aria-hidden />
        </button>
        {picker ? (
          <span role="group" aria-label="Reactions" className="absolute top-6 left-0 z-10 flex gap-0.5 rounded-full border border-border bg-surface p-1 shadow-lg">
            {REACTION_EMOJIS.map((emoji) => (
              <button key={emoji} type="button" onClick={() => toggle(emoji)} className="rounded-full px-1.5 py-0.5 text-base hover:bg-surface-2" aria-label={REACTION_LABEL[emoji]}>
                {emoji}
              </button>
            ))}
          </span>
        ) : null}
      </span>
    </>
  );
}

// ---------------------------------------------------------------- contributions chart

const SERIES = ["var(--series-1)", "var(--series-2)", "var(--series-3)", "var(--goal-rose)", "var(--goal-violet)", "var(--goal-amber)"];

export function ContributionChart({ weeks, people }: { weeks: Record<string, string | number>[]; people: { userId: string; name: string }[] }) {
  const any = weeks.some((w) => people.some((p) => Number(w[p.userId]) > 0));
  if (!any) return <p className="text-sm text-muted">The chart fills in as people finish tasks.</p>;
  return (
    <div className="h-52 w-full" role="img" aria-label={`Finished tasks per week for the last ${weeks.length} weeks, by person`}>
      <ResponsiveContainer>
        <BarChart data={weeks} margin={{ top: 8, right: 4, bottom: 0, left: -24 }}>
          <CartesianGrid stroke="var(--border)" strokeDasharray="3 3" vertical={false} />
          <XAxis dataKey="week" tick={{ fontSize: 11, fill: "var(--muted)" }} />
          <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: "var(--muted)" }} />
          <Tooltip cursor={{ fill: "var(--surface-2)" }} contentStyle={{ background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 8, fontSize: 12 }} />
          <Legend wrapperStyle={{ fontSize: 12 }} />
          {people.map((p, i) => (
            <Bar key={p.userId} dataKey={p.userId} name={p.name} stackId="done" fill={SERIES[i % SERIES.length]} radius={i === people.length - 1 ? [3, 3, 0, 0] : 0} />
          ))}
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
