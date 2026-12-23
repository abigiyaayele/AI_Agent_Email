import Link from "next/link";
import { notFound } from "next/navigation";
import { CalendarClock, CheckCircle2, Circle, Plus, Quote, Settings, Target, UserPlus, Users } from "lucide-react";
import { ProgressChart } from "@/components/goals/goal-client";
import { PaceBadge } from "@/components/goals/goal-bits";
import {
  DeleteSharedGoalButton,
  InvitePanel,
  LeaveGoalButton,
  PeopleManager,
  RevokeInviteButton,
  SharedMilestones,
} from "@/components/together/goal-client";
import { Avatar, GOAL_ICON_LABEL, GoalIcon, KindBadge, PersonRow, ProgressRing, RoleBadge } from "@/components/together/visuals";
import { ActionForm, FieldError, SubmitButton } from "@/components/ui/action-form";
import { Badge, Card, CardHeader, cn, EmptyState, Field, Input, LinkButton, Select, Textarea } from "@/components/ui";
import {
  GOAL_CATEGORIES,
  GOAL_COLORS,
  GOAL_ICONS,
  GOAL_STATUSES,
  GOAL_VISIBILITIES,
  GOAL_VISIBILITY_LABEL,
  METRIC_TYPE_LABEL,
  TASK_STATUS_LABEL,
} from "@/lib/constants";
import { formatDate, formatInstant, todayIn } from "@/lib/domain/periods";
import { can } from "@/lib/domain/shared-goals";
import { titleCase } from "@/lib/format";
import { requireAuth } from "@/server/auth/session";
import { recordSharedProgressAction, updateSharedGoalAction } from "@/server/actions/together";
import { getSharedGoalDetail, SharedGoalError, type SharedGoalDetail } from "@/server/services/shared-goals";
import { getSharedBoard } from "@/server/services/shared-tasks";
import { getContributions, getFeed } from "@/server/services/collaboration";
import { ActivityTab } from "@/components/together/activity-tab";
import { TasksTab } from "@/components/together/tasks-tab";
import { MilestonesTab } from "@/components/together/milestones-tab";
import { MuteGoalToggle } from "@/components/together/mute-toggle";
import { getMilestonesView } from "@/server/services/goal-progress";
import { BoardQuerySchema } from "@/lib/validation/shared-goal";

export const metadata = { title: "Shared goal" };

type Tab = "overview" | "tasks" | "milestones" | "activity" | "people" | "settings";

export default async function SharedGoalPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ tab?: string; joined?: string; invite?: string; view?: string; date?: string; add?: string }> }) {
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  const { user, prefs } = await requireAuth();
  const tz = prefs.timezone;
  let d: SharedGoalDetail;
  try {
    d = await getSharedGoalDetail(user.id, id, todayIn(tz));
  } catch (err) {
    if (err instanceof SharedGoalError) notFound();
    throw err;
  }
  const g = d.goal;
  const manage = can(d.role, "edit_settings");
  const tab: Tab =
    sp.tab === "people"
      ? "people"
      : sp.tab === "tasks"
        ? "tasks"
        : sp.tab === "milestones"
          ? "milestones"
          : sp.tab === "activity"
            ? "activity"
            : sp.tab === "settings" && manage
              ? "settings"
              : "overview";
  const today = todayIn(tz);
  const q = BoardQuerySchema.parse({ view: sp.view, date: sp.date });
  const board = tab === "tasks" ? await getSharedBoard(user.id, g.id, { view: q.view, date: q.date ?? today, tz, weekStartsOn: prefs.weekStartsOn }) : null;
  const now = new Date();
  const [feed, contributions] =
    tab === "activity"
      ? await Promise.all([getFeed(user.id, g.id), getContributions(user.id, g.id, { today, tz, weekStartsOn: prefs.weekStartsOn })])
      : [null, null];
  const milestonesView = tab === "milestones" ? await getMilestonesView(user.id, g.id, { today, tz }) : null;
  const tabs: [Tab, string][] = [
    ["overview", "Overview"],
    ["tasks", "Tasks"],
    ["milestones", "Milestones"],
    ["activity", "Activity"],
    ["people", `People (${d.people.length})`],
    ...(manage ? ([["settings", "Settings"]] as [Tab, string][]) : []),
  ];

  return (
    <div className="space-y-5">
      <nav aria-label="Breadcrumb" className="text-sm text-muted">
        <Link href="/together" className="hover:underline">
          Together
        </Link>
      </nav>
      <header className={`goal-${g.color} flex flex-wrap items-start gap-4 rounded-2xl border border-border bg-surface p-4 sm:p-5`}>
        <GoalIcon icon={g.icon} color={g.color} size="lg" />
        <div className="min-w-0 flex-1 basis-48">
          <h1 className="text-xl font-semibold sm:text-2xl">{g.title}</h1>
          <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-sm text-muted">
            <KindBadge kind={g.kind} />
            <PaceBadge pace={d.pace} />
            {g.status !== "active" ? <Badge>{titleCase(g.status)}</Badge> : null}
            <span className="flex items-center gap-1">
              <CalendarClock size={14} aria-hidden />
              {formatDate(g.startDate, "d LLL")} – {formatDate(g.targetDate, "d LLL yyyy")} ·{" "}
              {d.daysLeft >= 0 ? `${d.daysLeft} days left` : `${-d.daysLeft} days past the target date`}
            </span>
          </div>
        </div>
        <div className="flex w-full flex-wrap gap-2 sm:w-auto">
          <LinkButton size="sm" href={`/together/${g.id}?tab=tasks&add=1`}>
            <Plus size={14} /> Add a task
          </LinkButton>
          {can(d.role, "invite") ? (
            <LinkButton size="sm" variant="primary" href={`/together/${g.id}?tab=people&invite=1`}>
              <UserPlus size={14} /> Invite
            </LinkButton>
          ) : null}
        </div>
      </header>

      {sp.joined ? (
        <p role="status" className="goal-pop rounded-xl bg-ok-soft p-3 text-sm">
          Welcome aboard! You're now part of “{g.title}”. Add your first task to get going.
        </p>
      ) : null}

      <div role="tablist" aria-label="Goal sections" className="-mx-1 flex gap-1 overflow-x-auto border-b border-border px-1">
        {tabs.map(([key, label]) => (
          <Link
            key={key}
            role="tab"
            aria-selected={tab === key}
            href={key === "overview" ? `/together/${g.id}` : `/together/${g.id}?tab=${key}`}
            className={cn("-mb-px shrink-0 border-b-2 px-3 py-2 text-sm whitespace-nowrap", tab === key ? "border-accent font-medium text-accent" : "border-transparent text-muted hover:text-fg")}
          >
            {label}
          </Link>
        ))}
      </div>

      <div role="tabpanel">
        {tab === "overview" ? <Overview d={d} tz={tz} me={user.id} /> : null}
        {board ? <TasksTab b={board} me={user.id} today={today} openAdd={Boolean(sp.add)} /> : null}
        {milestonesView ? <MilestonesTab v={milestonesView} today={today} me={user.id} /> : null}
        {feed && contributions ? <ActivityTab goalId={g.id} kind={g.kind} me={user.id} tz={tz} now={now} feed={feed} contributions={contributions} /> : null}
        {tab === "people" ? <People d={d} me={user.id} tz={tz} showInvite={Boolean(sp.invite)} /> : null}
        {tab === "settings" ? <SettingsTab d={d} /> : null}
      </div>
    </div>
  );
}

function Overview({ d, tz, me }: { d: SharedGoalDetail; tz: string; me: string }) {
  const g = d.goal;
  const mine = d.tasks.filter((t) => t.mine && t.status !== "done");
  const others = d.tasks.filter((t) => !t.mine);
  const totalDone = d.people.reduce((s, p) => s + p.done, 0);
  // Daily automatic snapshots (no note) feed the chart, not the list of updates.
  const recent = [...d.snapshots].reverse().filter((x) => x.source === "manual" || x.note).slice(0, 6);
  return (
    <div className="grid gap-5 lg:grid-cols-3">
      <div className="space-y-5 lg:col-span-2">
        {g.purpose ? (
          <blockquote className="flex gap-3 rounded-2xl border border-border bg-surface p-4 text-sm">
            <Quote size={18} className="goal-ink shrink-0" aria-hidden />
            <p className="whitespace-pre-wrap">{g.purpose}</p>
          </blockquote>
        ) : null}

        <Card>
          <CardHeader title="Progress" subtitle={METRIC_TYPE_LABEL[g.metricType]} />
          <div className="flex flex-wrap items-center gap-5">
            <ProgressRing pct={d.progress.pct} color={g.color} size={104} label={`${g.title}: ${d.progress.pct}% complete`} />
            <div className="min-w-0 flex-1 space-y-1 text-sm">
              {g.metricType === "numeric" && g.targetValue !== null ? (
                <p className="text-2xl font-semibold tabular-nums">
                  {g.currentValue.toLocaleString()} <span className="text-base font-normal text-muted">of {g.targetValue.toLocaleString()} {g.unit}</span>
                </p>
              ) : null}
              <p>{d.progress.explanation}</p>
              <p className="text-muted">Expected by today: {d.expected}%</p>
              <p className="text-muted">
                {d.milestonesDone} of {d.milestonesTotal} milestones · {totalDone} tasks done together
              </p>
            </div>
          </div>
          {g.metricType === "numeric" ? (
            <ActionForm action={recordSharedProgressAction.bind(null, g.id)} resetOnSuccess className="mt-4 flex flex-wrap items-end gap-2 border-t border-border pt-4">
              <Field label={`New total${g.unit ? ` (${g.unit})` : ""}`} htmlFor="value">
                <Input id="value" name="value" type="number" step="any" defaultValue={g.currentValue} className="w-36" />
                <FieldError name="value" />
              </Field>
              <Field label="What happened? (optional)" htmlFor="note" className="min-w-40 flex-1">
                <Input id="note" name="note" maxLength={500} placeholder="e.g. Added this month's savings" />
              </Field>
              <SubmitButton>Update progress</SubmitButton>
            </ActionForm>
          ) : null}
          {d.snapshots.length > 1 ? (
            <div className="mt-4 border-t border-border pt-4">
              <ProgressChart unit={g.unit} points={d.snapshots.map((x) => ({ at: formatInstant(x.capturedAt, tz, "d LLL"), pct: x.progressPct, value: x.value }))} />
            </div>
          ) : null}
        </Card>

        <Card>
          <CardHeader
            title="Your tasks for this goal"
            subtitle="What you can do next to move it forward."
            action={
              <LinkButton size="sm" href={`/together/${g.id}?tab=tasks&add=1`}>
                <Plus size={14} /> Add
              </LinkButton>
            }
          />
          {mine.length ? <TaskList tasks={mine} tz={tz} linkable /> : <EmptyState title="Nothing on your list for this goal">Add a task and it shows up in My Day too.</EmptyState>}
        </Card>

        <Card>
          <CardHeader title="Everyone's tasks" subtitle={d.tasksHidden ? "This goal shows each person's totals only." : undefined} />
          {d.tasksHidden ? (
            <p className="text-sm text-muted">The owner chose to keep task names private. See each person's totals under Team.</p>
          ) : others.length ? (
            <TaskList tasks={others} tz={tz} />
          ) : (
            <p className="text-sm text-muted">Nobody else has added tasks yet.</p>
          )}
        </Card>
      </div>

      <div className="space-y-5">
        <Card>
          <CardHeader title="Team" subtitle="Everyone's part of the work so far." action={<Users size={16} className="text-muted" aria-hidden />} />
          <ul className="space-y-3">
            {d.people.map((p) => (
              <PersonRow key={p.userId} p={p} total={totalDone} />
            ))}
          </ul>
        </Card>
        <Card>
          <CardHeader
            title="Milestones"
            subtitle={d.nextMilestone ? `Next: ${d.nextMilestone.title}` : undefined}
            action={
              <Link href={`/together/${g.id}?tab=milestones`} className="text-sm text-accent hover:underline">
                Timeline
              </Link>
            }
          />
          <SharedMilestones
            goalId={g.id}
            canManage={can(d.role, "manage_milestones")}
            items={d.milestones
              .filter((m) => m.kind === "milestone")
              .map((m) => ({
                id: m.id,
                title: m.title,
                dueDate: m.dueDate,
                dueLabel: m.dueDate ? formatDate(m.dueDate, "d LLL yyyy") : null,
                done: Boolean(m.completedAt),
                locked: Boolean(m.assigneeId && m.assigneeId !== me && !can(d.role, "manage_milestones")),
              }))}
          />
        </Card>
        {g.successCriteria ? (
          <Card>
            <CardHeader title="Done when" action={<Target size={16} className="text-muted" aria-hidden />} />
            <p className="text-sm whitespace-pre-wrap">{g.successCriteria}</p>
          </Card>
        ) : null}
        <Card>
          <CardHeader
            title="Recent updates"
            action={
              <Link href={`/together/${g.id}?tab=activity`} className="text-sm text-accent hover:underline">
                See all
              </Link>
            }
          />
          {recent.length ? (
            <ul className="space-y-2 text-sm">
              {recent.map((x) => (
                <li key={x.id} className="flex gap-2">
                  <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-accent" aria-hidden />
                  <span>
                    <span className="font-medium">{x.userId === me ? "You" : (x.byName ?? "Someone")}</span>{" "}
                    {x.note ? <span>· {x.note}</span> : <span className="text-muted">updated progress to {x.progressPct}%</span>}
                    <span className="block text-xs text-muted">{formatInstant(x.capturedAt, tz, "d LLL, HH:mm")}</span>
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted">No updates yet.</p>
          )}
        </Card>
      </div>
    </div>
  );
}

function TaskList({ tasks, tz, linkable }: { tasks: SharedGoalDetail["tasks"]; tz: string; linkable?: boolean }) {
  return (
    <ul className="divide-y divide-border">
      {tasks.slice(0, 50).map((t) => {
        const when = t.scheduledStart ?? t.dueAt;
        const overdue = t.status !== "done" && t.dueAt && t.dueAt < new Date();
        return (
          <li key={t.id} className="flex items-center gap-3 py-2">
            {t.status === "done" ? <CheckCircle2 size={16} className="shrink-0 text-ok" aria-label="Done" /> : <Circle size={16} className="shrink-0 text-muted" aria-label={TASK_STATUS_LABEL[t.status]} />}
            <div className="min-w-0 flex-1">
              {linkable ? (
                <Link href={`/tasks/${t.id}`} className={cn("block truncate text-sm hover:underline", t.status === "done" && "text-muted line-through")}>
                  {t.title}
                </Link>
              ) : (
                <p className={cn("truncate text-sm", t.status === "done" && "text-muted line-through")}>{t.title}</p>
              )}
              <p className="text-xs text-muted">
                {!linkable ? `${t.ownerName} · ` : ""}
                {when ? formatInstant(when, tz, "EEE d LLL") : "No date"}
                {overdue ? <span className="text-danger"> · overdue</span> : null}
              </p>
            </div>
            {!linkable ? <Avatar id={t.userId} name={t.ownerName} size={24} /> : null}
          </li>
        );
      })}
    </ul>
  );
}

function People({ d, me, tz, showInvite }: { d: SharedGoalDetail; me: string; tz: string; showInvite: boolean }) {
  const g = d.goal;
  const inviting = can(d.role, "invite");
  return (
    <div className="grid gap-5 lg:grid-cols-5">
      <div className="space-y-5 lg:col-span-3">
        <Card>
          <CardHeader title="People in this goal" subtitle={`Your role: ${titleCase(d.role)}`} action={<RoleBadge role={d.role} />} />
          <PeopleManager goalId={g.id} me={me} myRole={d.role} people={d.people.map((p) => ({ userId: p.userId, name: p.name, email: p.email, role: p.role }))} />
        </Card>
        {inviting && d.invites.length ? (
          <Card>
            <CardHeader title="Waiting to join" />
            <ul className="divide-y divide-border">
              {d.invites.map((i) => (
                <li key={i.id} className="flex flex-wrap items-center gap-2 py-2 text-sm">
                  <div className="min-w-0 flex-1">
                    <p className="truncate">{i.kind === "link" ? `Invitation link (${i.uses}/${i.maxUses} used)` : i.email}</p>
                    <p className="text-xs text-muted">
                      {titleCase(i.role)} · invited by {i.inviterName} · expires {formatInstant(i.expiresAt, tz, "d LLL")}
                    </p>
                  </div>
                  <RevokeInviteButton goalId={g.id} inviteId={i.id} label={i.email ?? "this link"} />
                </li>
              ))}
            </ul>
          </Card>
        ) : null}
        <Card>
          <CardHeader title="Your notifications" subtitle="Only changes what you get. Everyone else keeps their own choices." />
          <MuteGoalToggle goalId={g.id} muted={d.muted} />
          <p className="mt-2 text-sm text-muted">
            Choose what reaches you right away and what waits for your daily summary in{" "}
            <Link href="/settings#shared-notifications" className="text-accent hover:underline">
              Settings
            </Link>
            .
          </p>
        </Card>
        <Card>
          <CardHeader title="Leave or hand over" />
          {d.role === "owner" ? (
            <p className="text-sm text-muted">You own this goal. To leave, first make someone else the owner with the crown button next to their name.</p>
          ) : (
            <LeaveGoalButton goalId={g.id} title={g.title} />
          )}
        </Card>
      </div>
      <div className="lg:col-span-2">
        {inviting ? (
          <Card id="invite" className={showInvite ? "ring-2 ring-accent" : undefined}>
            <CardHeader title={g.kind === "couple" ? "Invite your partner" : "Invite people"} subtitle="Only people you invite can see this goal." />
            {g.kind === "couple" && d.people.length >= 2 ? (
              <p className="text-sm text-muted">This couples goal already has both of you.</p>
            ) : (
              <InvitePanel goalId={g.id} title={g.title} isOwner={d.role === "owner"} couple={g.kind === "couple"} />
            )}
          </Card>
        ) : (
          <Card>
            <CardHeader title="Want to add someone?" />
            <p className="text-sm text-muted">Ask the owner or an admin to send them an invitation.</p>
          </Card>
        )}
      </div>
    </div>
  );
}

function SettingsTab({ d }: { d: SharedGoalDetail }) {
  const g = d.goal;
  return (
    <div className="grid gap-5 lg:grid-cols-3">
      <Card className="lg:col-span-2">
        <CardHeader title="Goal settings" subtitle="Everyone in the goal sees these changes." action={<Settings size={16} className="text-muted" aria-hidden />} />
        <ActionForm action={updateSharedGoalAction.bind(null, g.id)} className="space-y-4">
          <input type="hidden" name="version" value={g.version} />
          <Field label="Goal" htmlFor="s-title">
            <Input id="s-title" name="title" defaultValue={g.title} maxLength={200} required />
            <FieldError name="title" />
          </Field>
          <Field label="Why it matters" htmlFor="s-purpose">
            <Textarea id="s-purpose" name="purpose" rows={2} defaultValue={g.purpose} maxLength={2000} />
          </Field>
          <Field label="Done when" htmlFor="s-success">
            <Textarea id="s-success" name="successCriteria" rows={2} defaultValue={g.successCriteria} maxLength={2000} />
          </Field>
          <Field label="Notes" htmlFor="s-description">
            <Textarea id="s-description" name="description" rows={2} defaultValue={g.description} maxLength={5000} />
          </Field>
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="Category" htmlFor="s-category">
              <Select id="s-category" name="category" defaultValue={g.category}>
                {GOAL_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {titleCase(c)}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Icon" htmlFor="s-icon">
              <Select id="s-icon" name="icon" defaultValue={g.icon}>
                {GOAL_ICONS.map((c) => (
                  <option key={c} value={c}>
                    {GOAL_ICON_LABEL[c]}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Colour" htmlFor="s-color">
              <Select id="s-color" name="color" defaultValue={g.color}>
                {GOAL_COLORS.map((c) => (
                  <option key={c} value={c}>
                    {titleCase(c)}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="Start" htmlFor="s-start">
              <Input id="s-start" name="startDate" type="date" defaultValue={g.startDate} />
            </Field>
            <Field label="Target date" htmlFor="s-target">
              <Input id="s-target" name="targetDate" type="date" defaultValue={g.targetDate} />
              <FieldError name="targetDate" />
            </Field>
            <Field label="Status" htmlFor="s-status">
              <Select id="s-status" name="status" defaultValue={g.status}>
                {GOAL_STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {titleCase(s)}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="Track progress by" htmlFor="s-metric">
              <Select id="s-metric" name="metricType" defaultValue={g.metricType}>
                <option value="numeric">A number</option>
                <option value="milestones">Milestones</option>
                <option value="tasks">Tasks done</option>
              </Select>
            </Field>
            <Field label="Unit" htmlFor="s-unit">
              <Input id="s-unit" name="unit" defaultValue={g.unit} maxLength={40} />
            </Field>
            <Field label="Direction" htmlFor="s-direction">
              <Select id="s-direction" name="direction" defaultValue={g.direction}>
                <option value="increase">More is better</option>
                <option value="decrease">Less is better</option>
              </Select>
            </Field>
            <Field label="Starting value" htmlFor="s-startValue">
              <Input id="s-startValue" name="startValue" type="number" step="any" defaultValue={g.startValue} />
            </Field>
            <Field label="Target value" htmlFor="s-targetValue">
              <Input id="s-targetValue" name="targetValue" type="number" step="any" defaultValue={g.targetValue ?? ""} />
              <FieldError name="targetValue" />
            </Field>
          </div>
          <fieldset>
            <legend className="mb-1 text-sm font-medium">What people see</legend>
            {GOAL_VISIBILITIES.map((v) => (
              <label key={v} className="flex items-center gap-2 py-1 text-sm">
                <input type="radio" name="visibility" value={v} defaultChecked={g.visibility === v} /> {GOAL_VISIBILITY_LABEL[v]}
              </label>
            ))}
          </fieldset>
          <SubmitButton>Save settings</SubmitButton>
        </ActionForm>
      </Card>
      <Card>
        <CardHeader title="Danger zone" />
        {d.role === "owner" ? (
          <DeleteSharedGoalButton goalId={g.id} title={g.title} people={d.people.length} />
        ) : (
          <p className="text-sm text-muted">Only the owner can delete this goal.</p>
        )}
      </Card>
    </div>
  );
}
