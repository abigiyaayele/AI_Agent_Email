import { cn } from "@/components/ui";
import type { HabitColor } from "@/lib/constants";

export type Person = { id: string; name: string; color: HabitColor; hasAccount: boolean; me: boolean; role: "owner" | "member" };

/** A person's initial in their colour; a dashed "?" when a chore is anyone's. */
export function PersonDot({ p, size = "md" }: { p: Pick<Person, "name" | "color"> | null; size?: "sm" | "md" }) {
  if (!p) return <span className={cn("inline-flex shrink-0 items-center justify-center rounded-full border border-dashed border-border text-muted", size === "sm" ? "size-5 text-[10px]" : "size-7 text-xs")} title="Anyone" aria-hidden>?</span>;
  return (
    <span className={cn("goal-fill inline-flex shrink-0 items-center justify-center rounded-full font-semibold text-white", `pop-${p.color}`, size === "sm" ? "size-5 text-[10px]" : "size-7 text-xs")} title={p.name} aria-hidden>
      {p.name.slice(0, 1).toUpperCase()}
    </span>
  );
}
