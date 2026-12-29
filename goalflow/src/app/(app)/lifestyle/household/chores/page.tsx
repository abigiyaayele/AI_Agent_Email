import Link from "next/link";
import { Card, CardHeader, EmptyState, cn } from "@/components/ui";
import { AssignSelect, ChoreButton, ChoreCheck, ChoreMenu, PersonDot, PresetChoresButton, SplitChoresButton } from "@/components/household/household-client";
import { ChoreLine, HouseholdHeader, choreValues, peopleOf } from "@/components/household/household-bits";
import { CHORE_CATEGORIES, CHORE_CATEGORY_LABEL } from "@/lib/constants";
import { choreState, timesPerWeek } from "@/lib/domain/household";
import { choreHabitIds, listChores } from "@/server/services/household";
import { needHousehold } from "../_lib/need";

export const metadata = { title: "Chores · Household" };

type SP = { who?: string; cat?: string; show?: string };

const GROUPS = [
  { key: "overdue", title: "Overdue", subtitle: "Do them now or skip to the next time." },
  { key: "today", title: "Today" },
  { key: "upcoming", title: "This week" },
  { key: "later", title: "Later" },
  { key: "done", title: "Done", subtitle: "One-off chores that are finished." },
] as const;

export default async function ChoresPage({ searchParams }: { searchParams: Promise<SP> }) {
  const sp = await searchParams;
  const { user, today } = await needHousehold();
  const archived = sp.show === "archived";
  const [{ ctx, chores }, habits] = await Promise.all([listChores(user.id, { archived }), choreHabitIds(user.id)]);
  const habitState = (c: (typeof chores)[number]) => (habits.has(c.id) ? "tracked" : c.nextDue && c.repeatEvery === 1 && (c.repeatUnit === "day" || c.repeatUnit === "week") ? "can" : null);
  const people = peopleOf(ctx);
  const filtered = chores.filter(
    (c) => (!sp.who || (sp.who === "anyone" ? !c.assigneeId : sp.who === "me" ? c.assigneeId === ctx.me.id : c.assigneeId === sp.who)) && (!sp.cat || c.category === sp.cat),
  );
  const load = people.map((p) => ({
    p,
    minutes: Math.round(
      chores.filter((c) => c.assigneeId === p.id && c.nextDue).reduce((n, c) => n + (c.estimatedMinutes ?? 15) * (c.repeatUnit ? timesPerWeek({ unit: c.repeatUnit, every: c.repeatEvery, weekdays: c.weekdays }) : 0), 0),
    ),
  }));
  const maxLoad = Math.max(1, ...load.map((l) => l.minutes));
  const href = (patch: Partial<SP>) => {
    const q = new URLSearchParams(Object.entries({ ...sp, ...patch }).filter(([, v]) => v) as [string, string][]);
    return `/lifestyle/household/chores${q.size ? `?${q}` : ""}`;
  };
  const chip = (active: boolean) => cn("rounded-full border px-3 py-1 text-sm transition-colors", active ? "border-transparent bg-accent text-accent-fg" : "border-border hover:bg-surface-2");

  return (
    <div className="space-y-5">
      <HouseholdHeader
        title="Chores"
        subtitle="Any chore, on any schedule, shared between everyone at home."
        actions={
          <>
            <SplitChoresButton people={people} />
            <ChoreButton people={people} today={today} />
          </>
        }
      />

      <div className="grid gap-5 lg:grid-cols-4">
        <div className="space-y-5 lg:col-span-3">
          <nav aria-label="Filter chores" className="flex flex-wrap gap-1.5">
            <Link href={href({ who: undefined })} className={chip(!sp.who)}>
              Everyone
            </Link>
            <Link href={href({ who: "me" })} className={chip(sp.who === "me")}>
              Mine
            </Link>
            {people
              .filter((p) => !p.me)
              .map((p) => (
                <Link key={p.id} href={href({ who: p.id })} className={cn(chip(sp.who === p.id), "inline-flex items-center gap-1.5")}>
                  <PersonDot p={p} size="sm" /> {p.name}
                </Link>
              ))}
            <Link href={href({ who: "anyone" })} className={chip(sp.who === "anyone")}>
              Not assigned
            </Link>
          </nav>
          <nav aria-label="Filter by category" className="flex flex-wrap gap-1.5">
            <Link href={href({ cat: undefined })} className={chip(!sp.cat)}>
              All kinds
            </Link>
            {CHORE_CATEGORIES.filter((k) => chores.some((c) => c.category === k)).map((k) => (
              <Link key={k} href={href({ cat: k })} className={chip(sp.cat === k)}>
                <span aria-hidden>{CHORE_CATEGORY_LABEL[k].emoji}</span> {CHORE_CATEGORY_LABEL[k].label}
              </Link>
            ))}
          </nav>

          {!chores.length && !archived ? (
            <Card>
              <EmptyState title="No chores yet" action={<PresetChoresButton existing={[]} />}>
                Pick from common chores like dishes, laundry, vacuuming and taking out the trash, or add your own with any schedule: daily, on chosen weekdays, every few weeks, monthly or yearly.
              </EmptyState>
            </Card>
          ) : !filtered.length ? (
            <Card>
              <EmptyState title={archived ? "Nothing archived" : "No chores match"}>{archived ? "Archived chores show here." : "Try another person or kind."}</EmptyState>
            </Card>
          ) : (
            GROUPS.map((g) => {
              const rows = filtered.filter((c) => choreState(c.nextDue, today) === g.key);
              if (!rows.length) return null;
              return (
                <Card key={g.key}>
                  <CardHeader title={`${g.title} · ${rows.length}`} subtitle={"subtitle" in g ? g.subtitle : undefined} />
                  <ul className="divide-y divide-border">
                    {rows.map((c) => (
                      <ChoreLine
                        key={c.id}
                        c={c}
                        today={today}
                        people={people}
                        check={c.nextDue && !archived ? <ChoreCheck id={c.id} title={c.title} /> : null}
                        actions={
                          <>
                            {people.length > 1 && !archived ? <AssignSelect id={c.id} title={c.title} value={c.assigneeId} people={people} /> : null}
                            <ChoreButton v={choreValues(c)} people={people} today={today} />
                            <ChoreMenu id={c.id} title={c.title} repeating={Boolean(c.repeatUnit && c.nextDue)} archived={archived} habit={habitState(c)} />
                          </>
                        }
                      />
                    ))}
                  </ul>
                </Card>
              );
            })
          )}
          <p className="text-sm">
            <Link className="text-muted underline" href={href({ show: archived ? undefined : "archived" })}>
              {archived ? "Back to current chores" : "Show archived chores"}
            </Link>
          </p>
        </div>

        <aside className="space-y-5">
          <Card>
            <CardHeader title="Who does what" subtitle="Minutes of repeating chores a week." />
            <ul className="space-y-3">
              {load.map(({ p, minutes }) => (
                <li key={p.id}>
                  <div className="mb-1 flex items-center gap-2 text-sm">
                    <PersonDot p={p} size="sm" />
                    <span className="flex-1 truncate">
                      {p.name}
                      {p.me ? " (you)" : ""}
                    </span>
                    <span className="tabular-nums text-muted">{minutes >= 60 ? `${Math.floor(minutes / 60)}h ${minutes % 60}m` : `${minutes}m`}</span>
                  </div>
                  <div className="h-1.5 overflow-hidden rounded-full bg-surface-2">
                    <div className={cn("goal-fill h-full rounded-full", `pop-${p.color}`)} style={{ width: `${(minutes / maxLoad) * 100}%` }} />
                  </div>
                </li>
              ))}
            </ul>
            {people.length < 2 ? (
              <p className="mt-3 text-xs text-muted">
                <Link href="/lifestyle/household/people" className="underline">
                  Invite or add people
                </Link>{" "}
                to share chores.
              </p>
            ) : null}
          </Card>
          <Card>
            <CardHeader title="Quick add" subtitle="Common chores with sensible schedules." />
            <PresetChoresButton existing={chores.map((c) => c.title)} />
          </Card>
        </aside>
      </div>
    </div>
  );
}
