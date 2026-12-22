import Link from "next/link";
import {
  Book,
  Briefcase,
  CalendarClock,
  Code,
  Dumbbell,
  Flag,
  GraduationCap,
  Heart,
  House,
  PiggyBank,
  Plane,
  Sparkles,
  Sun,
  Target,
  Users,
  type LucideIcon,
} from "lucide-react";
import { Badge, cn } from "@/components/ui";
import { PaceBadge } from "@/components/goals/goal-bits";
import { GOAL_KIND_LABEL, PARTICIPANT_ROLE_LABEL, type GoalColor, type GoalIcon as GoalIconKey, type GoalKind, type ParticipantRole } from "@/lib/constants";
import { formatDate } from "@/lib/domain/periods";
import { initials } from "@/lib/domain/shared-goals";
import type { GoalWithProgress } from "@/server/services/goals";
import type { PersonSummary, SharedGoalCard } from "@/server/services/shared-goals";

export const GOAL_ICON_COMPONENT: Record<GoalIconKey, LucideIcon> = {
  target: Target,
  heart: Heart,
  "piggy-bank": PiggyBank,
  book: Book,
  dumbbell: Dumbbell,
  briefcase: Briefcase,
  "graduation-cap": GraduationCap,
  plane: Plane,
  home: House,
  sparkles: Sparkles,
  code: Code,
  sun: Sun,
};

export const GOAL_ICON_LABEL: Record<GoalIconKey, string> = {
  target: "Target",
  heart: "Heart",
  "piggy-bank": "Savings",
  book: "Reading",
  dumbbell: "Fitness",
  briefcase: "Work",
  "graduation-cap": "Learning",
  plane: "Travel",
  home: "Home",
  sparkles: "Sparkles",
  code: "Code",
  sun: "Daily routine",
};

/** Rounded tile with the goal's icon on its colour. */
export function GoalIcon({ icon, color, size = "md" }: { icon: GoalIconKey; color: GoalColor; size?: "sm" | "md" | "lg" }) {
  const Icon = GOAL_ICON_COMPONENT[icon] ?? Target;
  const box = size === "lg" ? "h-14 w-14 rounded-2xl" : size === "sm" ? "h-8 w-8 rounded-lg" : "h-11 w-11 rounded-xl";
  return (
    <span className={cn(`goal-${color} goal-tint goal-ink inline-flex shrink-0 items-center justify-center`, box)} aria-hidden>
      <Icon size={size === "lg" ? 28 : size === "sm" ? 16 : 22} />
    </span>
  );
}

/** Circular progress indicator. The number in the middle is the accessible value. */
export function ProgressRing({ pct, color, size = 64, label }: { pct: number; color: GoalColor; size?: number; label: string }) {
  const stroke = size >= 80 ? 8 : 6;
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const v = Math.max(0, Math.min(100, pct));
  return (
    <div
      className={`goal-${color} relative shrink-0`}
      style={{ width: size, height: size }}
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(v)}
      aria-label={label}
    >
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="-rotate-90" aria-hidden>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" strokeWidth={stroke} className="stroke-surface-2" />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeDasharray={c}
          strokeDashoffset={c - (v / 100) * c}
          className="goal-stroke transition-[stroke-dashoffset] duration-500"
        />
      </svg>
      <span className={cn("absolute inset-0 flex items-center justify-center font-semibold tabular-nums", size >= 80 ? "text-lg" : "text-sm")}>
        {Math.round(v)}%
      </span>
    </div>
  );
}

const AVATAR_TONES = ["goal-teal", "goal-blue", "goal-violet", "goal-rose", "goal-amber", "goal-green"];
function toneFor(id: string) {
  let h = 0;
  for (const ch of id) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return AVATAR_TONES[h % AVATAR_TONES.length]!;
}

export function Avatar({ id, name, email, size = 32 }: { id: string; name: string; email?: string; size?: number }) {
  return (
    <span
      className={cn(toneFor(id), "goal-tint inline-flex shrink-0 items-center justify-center rounded-full font-semibold text-fg ring-2 ring-surface")}
      style={{ width: size, height: size, fontSize: size * 0.38 }}
      title={name || email}
      aria-hidden
    >
      {initials(name, email)}
    </span>
  );
}

export function AvatarStack({ people, max = 4 }: { people: { userId: string; name: string; email: string }[]; max?: number }) {
  const shown = people.slice(0, max);
  const rest = people.length - shown.length;
  return (
    <span className="flex items-center" aria-label={`${people.length} ${people.length === 1 ? "person" : "people"}: ${people.map((p) => p.name || p.email).join(", ")}`}>
      {shown.map((p, i) => (
        <span key={p.userId} className={i ? "-ml-2" : ""}>
          <Avatar id={p.userId} name={p.name} email={p.email} size={28} />
        </span>
      ))}
      {rest > 0 ? <span className="-ml-2 inline-flex h-7 min-w-7 items-center justify-center rounded-full bg-surface-2 px-1 text-xs ring-2 ring-surface">+{rest}</span> : null}
    </span>
  );
}

export function KindBadge({ kind }: { kind: GoalKind }) {
  if (kind === "couple")
    return (
      <Badge tone="danger" className="bg-[color-mix(in_srgb,var(--goal-rose)_14%,transparent)] text-fg">
        <Heart size={12} aria-hidden /> Couple
      </Badge>
    );
  if (kind === "shared")
    return (
      <Badge tone="info">
        <Users size={12} aria-hidden /> Shared
      </Badge>
    );
  return <Badge>{GOAL_KIND_LABEL.personal}</Badge>;
}

export function RoleBadge({ role }: { role: ParticipantRole }) {
  return <Badge tone={role === "owner" ? "accent" : role === "admin" ? "info" : "neutral"}>{PARTICIPANT_ROLE_LABEL[role]}</Badge>;
}

function daysLabel(days: number) {
  if (days < 0) return `${-days} day${days === -1 ? "" : "s"} overdue`;
  if (days === 0) return "Due today";
  return `${days} day${days === 1 ? "" : "s"} left`;
}

/** Card for a shared or couple goal on the Together dashboard. */
export function SharedGoalTile({ card }: { card: SharedGoalCard }) {
  const g = card.goal;
  return (
    <Link
      href={`/together/${g.id}`}
      className="goal-pop group flex flex-col gap-3 rounded-2xl border border-border bg-surface p-4 transition-shadow hover:shadow-md focus-visible:outline-2 focus-visible:outline-accent"
    >
      <div className="flex items-start gap-3">
        <GoalIcon icon={g.icon} color={g.color} />
        <div className="min-w-0 flex-1">
          <p className="truncate font-semibold group-hover:underline">{g.title}</p>
          <div className="mt-1 flex flex-wrap items-center gap-1.5">
            <KindBadge kind={g.kind} />
            <PaceBadge pace={card.pace} />
          </div>
        </div>
        <ProgressRing pct={card.progress.pct} color={g.color} size={56} label={`${g.title}: ${card.progress.pct}% complete`} />
      </div>
      <div className="flex items-center justify-between gap-2 text-sm">
        <AvatarStack people={card.people} />
        <span className="flex items-center gap-1 text-xs text-muted">
          <CalendarClock size={13} aria-hidden /> {daysLabel(card.daysLeft)}
        </span>
      </div>
      <p className="flex items-center gap-1.5 truncate border-t border-border pt-2.5 text-xs text-muted">
        <Flag size={13} aria-hidden />
        {card.nextMilestone ? (
          <>
            Next: <span className="truncate text-fg">{card.nextMilestone.title}</span>
            {card.nextMilestone.dueDate ? <span>· {formatDate(card.nextMilestone.dueDate, "d LLL")}</span> : null}
          </>
        ) : card.milestonesTotal ? (
          "All milestones reached"
        ) : (
          "No milestones yet"
        )}
      </p>
    </Link>
  );
}

/** Card for one of your own top-level goals. */
export function PersonalGoalTile({ goal }: { goal: GoalWithProgress }) {
  return (
    <Link
      href={`/goals/${goal.id}`}
      className="goal-pop group flex items-center gap-3 rounded-2xl border border-border bg-surface p-4 transition-shadow hover:shadow-md focus-visible:outline-2 focus-visible:outline-accent"
    >
      <GoalIcon icon={goal.icon} color={goal.color} />
      <div className="min-w-0 flex-1">
        <p className="truncate font-semibold group-hover:underline">{goal.title}</p>
        <div className="mt-1 flex flex-wrap items-center gap-1.5">
          <PaceBadge pace={goal.pace} />
          <span className="text-xs text-muted">until {formatDate(goal.targetDate, "d LLL yyyy")}</span>
        </div>
      </div>
      <ProgressRing pct={goal.progress.pct} color={goal.color} size={56} label={`${goal.title}: ${goal.progress.pct}% complete`} />
    </Link>
  );
}

/** One person's share of the work, shown as a contribution (never a ranking). */
export function PersonRow({ p, total }: { p: PersonSummary; total: number }) {
  const share = total ? Math.round((p.done / total) * 100) : 0;
  return (
    <li className="flex items-center gap-3">
      <Avatar id={p.userId} name={p.name} email={p.email} />
      <div className="min-w-0 flex-1">
        <p className="flex flex-wrap items-center gap-1.5 text-sm font-medium">
          <span className="truncate">{p.name || p.email}</span>
          {p.role !== "member" ? <RoleBadge role={p.role} /> : null}
        </p>
        <p className="text-xs text-muted">
          {p.done} done · {p.open} to do{p.overdue ? <span className="text-danger"> · {p.overdue} overdue</span> : null}
        </p>
      </div>
      <span className="text-xs text-muted tabular-nums" title="Share of finished tasks">
        {share}%
      </span>
    </li>
  );
}
