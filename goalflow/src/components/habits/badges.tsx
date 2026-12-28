import Link from "next/link";
import { cn } from "@/components/ui";
import type { Badge, BadgeProgress } from "@/lib/domain/badges";

function describe(b: Badge) {
  return b.kind === "streak" ? `${b.threshold}-${b.unit} streak` : `${b.threshold} good days`;
}

/** One badge as a round medal: bright when earned, faded with a lock look when not. */
export function Medal({ badge, earned, size = "md" }: { badge: Badge; earned: boolean; size?: "sm" | "md" }) {
  return (
    <div className={cn("flex flex-col items-center gap-1 text-center", size === "sm" ? "w-16" : "w-20")} title={`${badge.name}: ${describe(badge)}${earned ? " (earned)" : ""}`}>
      <span
        className={cn(
          "relative inline-flex items-center justify-center rounded-full",
          size === "sm" ? "size-10 text-xl" : "size-14 text-3xl",
          earned ? "bg-gradient-to-br from-[var(--pop-sun)] via-[var(--pop-orange)] to-[var(--pop-pink)] shadow-md" : "bg-surface-2 opacity-60 grayscale",
        )}
      >
        <span className={cn("inline-flex items-center justify-center rounded-full bg-surface", size === "sm" ? "size-8" : "size-11")} aria-hidden>
          {badge.emoji}
        </span>
      </span>
      <span className={cn("text-[11px] leading-tight", earned ? "font-medium" : "text-muted")}>{badge.name}</span>
      <span className="text-[10px] leading-tight text-muted">{describe(badge)}</span>
      <span className="sr-only">{earned ? "Earned" : "Not earned yet"}</span>
    </div>
  );
}

/** Progress towards the next badge, as a sentence and a bar. */
export function NextBadge({ next }: { next: NonNullable<BadgeProgress["next"]> }) {
  const left = next.badge.threshold - next.have;
  const unit = next.badge.kind === "streak" ? next.badge.unit : "good day";
  return (
    <div className="min-w-0 flex-1">
      <p className="text-sm">
        <span aria-hidden>{next.badge.emoji}</span> <span className="font-medium">{next.badge.name}</span>{" "}
        <span className="text-muted">
          in {left} more {unit}
          {left === 1 ? "" : "s"}
        </span>
      </p>
      <div className="mt-1 h-2 overflow-hidden rounded-full bg-surface-2" role="progressbar" aria-label={`Progress to ${next.badge.name}`} aria-valuemin={0} aria-valuemax={next.badge.threshold} aria-valuenow={next.have}>
        <div className="h-full rounded-full bg-gradient-to-r from-[var(--pop-sun)] to-[var(--pop-pink)]" style={{ width: `${Math.round(next.pct * 100)}%` }} />
      </div>
    </div>
  );
}

/** Every badge for one habit: earned first, then the ones still to come. */
export function BadgeShelf({ progress }: { progress: BadgeProgress }) {
  return (
    <div className="space-y-4">
      {progress.next ? <NextBadge next={progress.next} /> : <p className="text-sm font-medium">Every badge earned. Legendary! 🎉</p>}
      <div className="flex flex-wrap gap-2">
        {progress.earned.map((b) => (
          <Medal key={b.id} badge={b} earned />
        ))}
        {progress.locked.map((b) => (
          <Medal key={b.id} badge={b} earned={false} />
        ))}
      </div>
    </div>
  );
}

/** Across all habits: how many badges are earned, the best one per habit, and the closest ones to come. */
export function TrophyShelf({ habits }: { habits: { id: string; title: string; emoji: string; progress: BadgeProgress }[] }) {
  const total = habits.reduce((n, h) => n + h.progress.earned.length, 0);
  const best = habits
    .map((h) => ({ h, top: [...h.progress.earned].filter((b) => b.kind === "streak").pop() ?? h.progress.earned.at(-1) }))
    .filter((x): x is { h: (typeof habits)[number]; top: Badge } => Boolean(x.top));
  const upcoming = habits
    .filter((h) => h.progress.next)
    .sort((a, b) => b.progress.next!.pct - a.progress.next!.pct)
    .slice(0, 3);
  return (
    <div className="grid gap-5 lg:grid-cols-2">
      <div>
        <p className="mb-2 text-sm text-muted">
          {total ? `${total} badge${total === 1 ? "" : "s"} earned. Here's the best one for each habit.` : "Keep a streak for 3 days to earn your first badge."}
        </p>
        <div className="flex flex-wrap gap-2">
          {best.map(({ h, top }) => (
            <Link key={h.id} href={`/habits/${h.id}`} className="rounded-xl p-1 hover:bg-surface-2" aria-label={`${h.title}: ${top.name}`}>
              <Medal badge={top} earned size="sm" />
              <span className="block max-w-16 truncate text-center text-[10px] text-muted">
                {h.emoji} {h.title}
              </span>
            </Link>
          ))}
        </div>
      </div>
      {upcoming.length ? (
        <div>
          <p className="mb-2 text-sm font-medium">Next up</p>
          <ul className="space-y-3">
            {upcoming.map((h) => (
              <li key={h.id} className="flex items-center gap-3">
                <span className="text-xl" aria-hidden>
                  {h.emoji}
                </span>
                <div className="min-w-0 flex-1">
                  <Link href={`/habits/${h.id}`} className="truncate text-xs text-muted hover:underline">
                    {h.title}
                  </Link>
                  <NextBadge next={h.progress.next!} />
                </div>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
