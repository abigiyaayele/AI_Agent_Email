"use client";

import Link from "next/link";
import { useOptimistic, useTransition } from "react";
import { cn } from "@/components/ui";
import { celebrate } from "@/components/ui/celebrate";
import { MOODS } from "@/lib/cheer";
import { setMoodAction } from "@/server/actions/notes";

/** "How was today?" Five faces; tap one to set the day's mood, tap it again to clear it. */
export function MoodPicker({ noteId, mood: initial }: { noteId: string; mood: number | null }) {
  const [mood, setMood] = useOptimistic(initial);
  const [, start] = useTransition();
  const pick = (value: number, el: Element) =>
    start(async () => {
      const next = mood === value ? null : value;
      if (next && next >= 4) celebrate(el, { message: next === 5 ? "Love that!" : "Nice day!" });
      setMood(next);
      await setMoodAction(noteId, next);
    });
  return (
    <fieldset>
      <legend className="mb-2 text-sm font-medium">How was today?</legend>
      <div className="flex flex-wrap gap-2">
        {MOODS.map((m) => {
          const on = mood === m.value;
          return (
            <button
              key={m.value}
              type="button"
              aria-pressed={on}
              onClick={(e) => pick(m.value, e.currentTarget)}
              className={cn(
                "flex w-16 flex-col items-center gap-0.5 rounded-xl border-2 px-1 py-1.5 text-xs transition-all hover:-translate-y-0.5 active:scale-95",
                on ? "pop-in font-semibold" : "border-transparent bg-surface-2 text-muted grayscale-[40%] hover:grayscale-0",
              )}
              style={on ? { borderColor: m.color, background: `color-mix(in srgb, ${m.color} 16%, transparent)` } : undefined}
            >
              <span className="text-2xl leading-none" aria-hidden>
                {m.emoji}
              </span>
              {m.label}
            </button>
          );
        })}
      </div>
    </fieldset>
  );
}

/**
 * The last few weeks of moods as a row of coloured dots, one per day, newest on the right.
 * Each dot links to that day's journal.
 */
export function MoodStrip({ days, moods }: { days: { date: string; label: string }[]; moods: Record<string, number> }) {
  return (
    <div className="flex flex-wrap gap-1" role="list" aria-label="Mood by day">
      {days.map((d) => {
        const m = MOODS.find((x) => x.value === moods[d.date]);
        return (
          <Link
            key={d.date}
            role="listitem"
            href={`/notes/journal?date=${d.date}`}
            title={`${d.label}: ${m ? m.label : "no mood logged"}`}
            aria-label={`${d.label}: ${m ? m.label : "no mood logged"}`}
            className="flex size-7 items-center justify-center rounded-lg text-sm transition-transform hover:scale-110"
            style={{ background: m ? `color-mix(in srgb, ${m.color} 28%, transparent)` : "var(--surface-2)" }}
          >
            <span aria-hidden>{m ? m.emoji : ""}</span>
          </Link>
        );
      })}
    </div>
  );
}
