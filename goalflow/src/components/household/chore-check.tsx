"use client";

/** The chore tick on its own, so My Day doesn't load the rest of Household's controls. */
import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Check } from "lucide-react";
import { cn } from "@/components/ui";
import { celebrate } from "@/components/ui/celebrate";
import { completeChoreAction, undoChoreAction } from "@/server/actions/household";

/** The round tick for a chore: done for its current date (and on to the next), plus skip. */
export function ChoreCheck({ id, title, done }: { id: string; title: string; done?: boolean }) {
  const ref = useRef<HTMLButtonElement>(null);
  const router = useRouter();
  const [pending, start] = useTransition();
  const [, setError] = useState<string | null>(null);
  const act = (fn: () => Promise<{ ok: boolean; error?: string }>, after?: (r: { ok: boolean }) => void) =>
    start(async () => {
      const r = await fn();
      setError(r.ok ? null : (r.error ?? null));
      after?.(r);
      router.refresh();
    });
  if (done)
    return (
      <button type="button" disabled={pending} onClick={() => act(() => undoChoreAction(id))} className="pop-green goal-fill inline-flex size-9 shrink-0 items-center justify-center rounded-full text-white" aria-label={`Undo ${title}`} title="Undo">
        <Check size={18} strokeWidth={3} aria-hidden />
      </button>
    );
  return (
    <button
      ref={ref}
      type="button"
      disabled={pending}
      onClick={() => act(() => completeChoreAction(id), (r) => r.ok && celebrate(ref.current))}
      className={cn("inline-flex size-9 shrink-0 items-center justify-center rounded-full border-2 border-border text-transparent transition-colors hover:border-[var(--pop-green)] hover:text-[var(--pop-green)]", pending && "opacity-50")}
      aria-label={`Mark ${title} done`}
    >
      <Check size={18} strokeWidth={3} aria-hidden />
    </button>
  );
}
