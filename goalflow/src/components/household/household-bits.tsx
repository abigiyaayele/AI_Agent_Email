import type { ReactNode } from "react";
import { Bell, Clock } from "lucide-react";
import { Badge, cn } from "@/components/ui";
import { SectionHeader } from "@/components/lifestyle/section-header";
import { CHORE_CATEGORY_LABEL } from "@/lib/constants";
import { choreState } from "@/lib/domain/household";
import { dueLabel } from "@/lib/domain/money";
import { formatDate } from "@/lib/domain/periods";
import { describeRepeat } from "@/lib/domain/repeat";
import type * as s from "@/server/db/schema";
import type { HouseholdCtx } from "@/server/services/household";
import type { ChoreValues } from "./household-client";
import { PersonDot, type Person } from "./person-dot";

export const HOUSEHOLD_TABS = [
  { href: "/lifestyle/household", label: "Overview" },
  { href: "/lifestyle/household/chores", label: "Chores" },
  { href: "/lifestyle/household/shopping", label: "Shopping" },
  { href: "/lifestyle/household/inventory", label: "Inventory" },
  { href: "/lifestyle/household/spending", label: "Spending" },
  { href: "/lifestyle/household/people", label: "People" },
];

export function HouseholdHeader(props: { title: ReactNode; subtitle?: ReactNode; actions?: ReactNode }) {
  return <SectionHeader emoji="🏡" tone="sky" tabs={HOUSEHOLD_TABS} root="/lifestyle/household" {...props} />;
}

export function peopleOf(ctx: HouseholdCtx): Person[] {
  return ctx.members.map((m) => ({ id: m.id, name: m.name, color: m.color, hasAccount: Boolean(m.userId), me: m.id === ctx.me.id, role: m.role }));
}

export function choreValues(c: s.Chore): ChoreValues & { id: string } {
  return {
    id: c.id,
    title: c.title,
    description: c.description,
    category: c.category,
    priority: c.priority,
    estimatedMinutes: c.estimatedMinutes,
    startDate: c.startDate,
    dueTime: c.dueTime,
    repeatUnit: c.repeatUnit,
    repeatEvery: c.repeatEvery,
    weekdays: c.weekdays ?? [],
    monthDay: c.monthDay,
    endDate: c.endDate,
    assigneeId: c.assigneeId,
    remind: c.remind,
    notes: c.notes,
  };
}

export function choreSchedule(c: s.Chore) {
  return c.repeatUnit ? describeRepeat({ unit: c.repeatUnit, every: c.repeatEvery, weekdays: c.weekdays, monthDay: c.monthDay }) : "Once";
}

/** One chore line: tick, icon, title, schedule and who, then the caller's controls. */
export function ChoreLine({ c, today, people, check, actions }: { c: s.Chore; today: string; people: Person[]; check?: ReactNode; actions?: ReactNode }) {
  const cat = CHORE_CATEGORY_LABEL[c.category];
  const st = choreState(c.nextDue, today);
  const who = people.find((p) => p.id === c.assigneeId) ?? null;
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-2 py-3">
      {check}
      <span className={cn("goal-tint inline-flex size-9 shrink-0 items-center justify-center rounded-xl", `pop-${cat.tone}`)} aria-hidden>
        {cat.emoji}
      </span>
      <div className="min-w-0 flex-1 basis-44">
        <div className="flex flex-wrap items-center gap-1.5">
          <p className="font-medium">{c.title}</p>
          {c.priority === "high" ? <Badge tone="danger">high</Badge> : null}
        </div>
        <p className="flex flex-wrap items-center gap-x-2 text-xs text-muted">
          <span>{choreSchedule(c)}</span>
          {c.estimatedMinutes ? (
            <span className="inline-flex items-center gap-0.5">
              <Clock size={11} aria-hidden /> {c.estimatedMinutes} min
            </span>
          ) : null}
          {c.dueTime ? <span>by {c.dueTime}</span> : null}
          {c.remind ? <Bell size={11} aria-label="Reminder on" /> : null}
        </p>
      </div>
      <div className="flex items-center gap-2 text-right text-xs">
        {c.nextDue ? (
          <span className={cn(st === "overdue" ? "font-medium text-danger" : st === "today" ? "font-medium text-accent" : "text-muted")}>
            {dueLabel(c.nextDue, today).replace("Due today", "Today").replace("Due tomorrow", "Tomorrow")}
            {st === "later" || st === "upcoming" ? ` · ${formatDate(c.nextDue, "ccc d LLL")}` : ""}
          </span>
        ) : (
          <span className="text-muted">Done</span>
        )}
        <PersonDot p={who} />
      </div>
      {actions ? <div className="flex items-center gap-1">{actions}</div> : null}
    </li>
  );
}
