import Link from "next/link";
import { CalendarDays, ChevronLeft, ChevronRight, EyeOff, Inbox, ListTodo } from "lucide-react";
import { Card, CardHeader, cn, EmptyState } from "@/components/ui";
import { addDays, formatDate } from "@/lib/domain/periods";
import type { BoardItem, SharedBoard } from "@/server/services/shared-tasks";
import { AddSharedTaskButton, BoardTaskRow } from "./tasks-board";
import { Avatar, ProgressRing } from "./visuals";

/** The goal's Tasks tab: who does what today or this week, with everyone's completion. */
export function TasksTab({ b, me, today, openAdd }: { b: SharedBoard; me: string; today: string; openAdd: boolean }) {
  const g = b.goal;
  const base = `/together/${g.id}?tab=tasks`;
  const step = b.view === "week" ? 7 : 1;
  const href = (view: string, date: string) => `${base}&view=${view}${date === today ? "" : `&date=${date}`}`;
  const isCurrent = b.days.includes(today);
  const heading =
    b.view === "day"
      ? b.date === today
        ? `Today, ${formatDate(b.date, "EEEE d LLLL")}`
        : formatDate(b.date, "EEEE d LLLL yyyy")
      : `${formatDate(b.days[0]!, "d LLL")} – ${formatDate(b.days[6]!, "d LLL yyyy")}`;
  const people = b.people.map((p) => ({ userId: p.userId, name: p.name, email: p.email }));
  const ordered = [...b.people].sort((a, c) => (a.userId === me ? -1 : c.userId === me ? 1 : 0));
  const rowProps = { me, goalId: g.id, people, milestones: b.milestones, canAssign: b.canAssign };
  const period = b.view === "day" ? (b.date === today ? "today" : "that day") : isCurrent ? "this week" : "that week";

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <div role="group" aria-label="View" className="flex rounded-lg border border-border p-0.5 text-sm">
          {(["day", "week"] as const).map((v) => (
            <Link
              key={v}
              href={href(v, b.date)}
              aria-current={b.view === v ? "page" : undefined}
              className={cn("rounded-md px-3 py-1", b.view === v ? "bg-accent text-accent-fg" : "text-muted hover:text-fg")}
            >
              {v === "day" ? "Day" : "Week"}
            </Link>
          ))}
        </div>
        <div className="flex items-center gap-1">
          <Link href={href(b.view, addDays(b.date, -step))} className="rounded-md p-1.5 text-muted hover:bg-surface-2 hover:text-fg" aria-label={b.view === "day" ? "Previous day" : "Previous week"}>
            <ChevronLeft size={18} />
          </Link>
          <Link href={href(b.view, addDays(b.date, step))} className="rounded-md p-1.5 text-muted hover:bg-surface-2 hover:text-fg" aria-label={b.view === "day" ? "Next day" : "Next week"}>
            <ChevronRight size={18} />
          </Link>
          {!isCurrent ? (
            <Link href={href(b.view, today)} className="rounded-md px-2 py-1 text-sm text-accent hover:underline">
              Today
            </Link>
          ) : null}
        </div>
        <h2 className="order-last basis-full text-base font-semibold sm:order-none sm:min-w-0 sm:flex-1 sm:basis-auto">{heading}</h2>
        <span className="flex-1 sm:hidden" aria-hidden />
        <AddSharedTaskButton goalId={g.id} me={me} people={people} canAssign={b.canAssign} kind={g.kind} milestones={b.milestones} defaultDate={b.view === "day" ? b.date : isCurrent ? today : b.days[0]!} defaultOpen={openAdd} />
      </div>

      <Card>
        <div className="flex flex-wrap items-center gap-5">
          <ProgressRing pct={b.team.pct ?? 0} color={g.color} size={84} label={`${b.team.done} of ${b.team.total} done ${period}`} />
          <div className="min-w-48 flex-1">
            <p className="text-lg font-semibold">{b.team.total ? `${b.team.done} of ${b.team.total} done ${period}` : `Nothing planned ${period} yet`}</p>
            <p className="text-sm text-muted">{b.team.total && b.team.done === b.team.total ? "All done. Nice work, everyone!" : "Tick off your own tasks; everyone sees the progress."}</p>
          </div>
          <ul className="flex w-full flex-wrap gap-x-5 gap-y-3 sm:w-auto" aria-label="Each person's progress">
            {ordered.map((p) => (
              <li key={p.userId} className="flex items-center gap-2">
                <Avatar id={p.userId} name={p.name} email={p.email} size={30} />
                <div className="text-sm">
                  <p className="font-medium">{p.userId === me ? "You" : p.name}</p>
                  <p className="text-xs text-muted tabular-nums">{p.total ? `${p.done}/${p.total} done` : "nothing yet"}</p>
                  {p.total ? (
                    <span className="mt-0.5 block h-1.5 w-20 overflow-hidden rounded-full bg-surface-2" aria-hidden>
                      <span className={`goal-${g.color} goal-fill block h-full rounded-full`} style={{ width: `${p.pct ?? 0}%` }} />
                    </span>
                  ) : null}
                </div>
              </li>
            ))}
          </ul>
        </div>
      </Card>

      {!b.showAll ? (
        <p className="flex items-center gap-2 rounded-xl bg-surface-2 p-3 text-sm text-muted">
          <EyeOff size={14} aria-hidden /> The owner keeps task names private, so you see your own tasks and the ones you share. Everyone's totals are above.
        </p>
      ) : null}

      {b.earlier.length ? (
        <Card>
          <CardHeader title="Still open from before" subtitle="Finish them or move them to a new day." />
          <ul className="divide-y divide-border">
            {b.earlier.map((i) => (
              <BoardTaskRow key={i.key} item={i} {...rowProps} showDay />
            ))}
          </ul>
        </Card>
      ) : null}

      {b.view === "day" ? <DayView b={b} ordered={ordered} rowProps={rowProps} /> : <WeekView b={b} today={today} rowProps={rowProps} />}

      {b.anytime.length ? (
        <Card>
          <CardHeader title="Any time" subtitle="Tasks without a day." action={<Inbox size={16} className="text-muted" aria-hidden />} />
          <ul className="divide-y divide-border">
            {b.anytime.map((i) => (
              <BoardTaskRow key={i.key} item={i} {...rowProps} />
            ))}
          </ul>
        </Card>
      ) : null}
    </div>
  );
}

type RowProps = { me: string; goalId: string; people: { userId: string; name: string; email: string }[]; milestones: { id: string; title: string }[]; canAssign: boolean };

function DayView({ b, ordered, rowProps }: { b: SharedBoard; ordered: SharedBoard["people"]; rowProps: RowProps }) {
  const joint = b.items.filter((i) => i.joint);
  const byPerson = (userId: string) => b.items.filter((i) => !i.joint && i.owner.id === userId);
  const gone = b.items.filter((i) => !i.joint && !b.people.some((p) => p.userId === i.owner.id));
  if (!b.items.length) {
    return (
      <Card>
        <EmptyState title="Nothing planned for this day">Add a task for yourself{b.canAssign ? " or someone else" : ""}, or look at the week to see what's coming.</EmptyState>
      </Card>
    );
  }
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      {joint.length ? (
        <Section title={b.goal.kind === "couple" ? "Together" : "Shared tasks"} subtitle="Done together, one copy each." items={joint} rowProps={rowProps} wide />
      ) : null}
      {ordered.map((p) => {
        const items = byPerson(p.userId);
        if (!items.length && b.people.length > 2) return null;
        return (
          <Section
            key={p.userId}
            title={p.userId === rowProps.me ? "Your tasks" : `${p.name}'s tasks`}
            avatar={{ id: p.userId, name: p.name, email: p.email }}
            subtitle={items.length ? `${items.filter((i) => i.complete).length} of ${items.length} done` : "Nothing for this day."}
            items={items}
            rowProps={rowProps}
          />
        );
      })}
      {gone.length ? <Section title="From people who left" items={gone} rowProps={rowProps} /> : null}
    </div>
  );
}

function Section({
  title,
  subtitle,
  items,
  rowProps,
  avatar,
  wide,
}: {
  title: string;
  subtitle?: string;
  items: BoardItem[];
  rowProps: RowProps;
  avatar?: { id: string; name: string; email: string };
  wide?: boolean;
}) {
  return (
    <Card className={wide ? "lg:col-span-2" : undefined}>
      <div className="mb-1 flex items-center gap-2">
        {avatar ? <Avatar id={avatar.id} name={avatar.name} email={avatar.email} size={26} /> : <ListTodo size={18} className="text-muted" aria-hidden />}
        <div>
          <h3 className="text-sm font-semibold">{title}</h3>
          {subtitle ? <p className="text-xs text-muted">{subtitle}</p> : null}
        </div>
      </div>
      {items.length ? (
        <ul className="divide-y divide-border">
          {items.map((i) => (
            <BoardTaskRow key={i.key} item={i} {...rowProps} />
          ))}
        </ul>
      ) : null}
    </Card>
  );
}

function WeekView({ b, today, rowProps }: { b: SharedBoard; today: string; rowProps: RowProps }) {
  return (
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-7">
      {b.perDay.map((d) => {
        const items = b.items.filter((i) => i.day === d.date);
        const isToday = d.date === today;
        return (
          <section
            key={d.date}
            aria-label={formatDate(d.date, "EEEE d LLLL")}
            className={cn("min-w-0 rounded-xl border bg-surface p-3", isToday ? "border-accent ring-1 ring-accent" : "border-border")}
          >
            <header className="mb-1 flex items-baseline justify-between gap-2">
              <Link href={`/together/${b.goal.id}?tab=tasks&view=day${isToday ? "" : `&date=${d.date}`}`} className="text-sm font-semibold hover:underline">
                {formatDate(d.date, "EEE d")}
                {isToday ? <span className="ml-1 text-xs font-normal text-accent">today</span> : null}
              </Link>
              {d.total ? (
                <span className={cn("text-xs tabular-nums", d.done === d.total ? "text-ok" : "text-muted")} title={`${d.done} of ${d.total} done`}>
                  {d.done}/{d.total}
                </span>
              ) : null}
            </header>
            {items.length ? (
              <ul className="divide-y divide-border">
                {items.map((i) => (
                  <BoardTaskRow key={i.key} item={i} {...rowProps} compact />
                ))}
              </ul>
            ) : (
              <p className="py-1 text-xs text-muted">
                <CalendarDays size={12} className="mr-1 inline" aria-hidden />
                Free
              </p>
            )}
          </section>
        );
      })}
    </div>
  );
}
