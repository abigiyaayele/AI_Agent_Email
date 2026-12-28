"use client";

import { useState, useTransition } from "react";
import { Pencil, Plus, Sparkles, X } from "lucide-react";
import { Button, Field, Input, Textarea, cn } from "@/components/ui";
import { celebrate } from "@/components/ui/celebrate";
import { HABIT_COLORS, MAX_VISION_ITEMS, type HabitColor } from "@/lib/constants";
import { saveYearVisionAction } from "@/server/actions/vision";

export type VisionData = { word: string; intention: string; color: HabitColor; items: { emoji: string; text: string }[] };

const TILE_EMOJIS = ["✨", "❤️", "📚", "🏃", "🧘", "💪", "🏡", "✈️", "💰", "🎓", "💼", "🎨", "🌱", "🍎", "😴", "👨‍👩‍👧", "🐶", "🎸", "🌍", "☀️"];

const IDEAS = ["Bloom", "Brave", "Calm", "Growth", "Joy", "Focus", "Balance", "Courage", "Health", "Create"];

/** The word of the year, the intention behind it, and a vision board of emoji tiles. Editable in place. */
export function YearVision({ year, initial, compact }: { year: number; initial: VisionData | null; compact?: boolean }) {
  const [data, setData] = useState<VisionData>(initial ?? { word: "", intention: "", color: "violet", items: [] });
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<VisionData>(data);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const empty = !data.word && !data.items.length && !data.intention;

  const open = () => {
    setDraft({ ...data, items: data.items.length ? data.items : [{ emoji: "✨", text: "" }] });
    setError(null);
    setEditing(true);
  };
  const save = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const button = (e.nativeEvent as SubmitEvent).submitter;
    start(async () => {
      const clean = { ...draft, items: draft.items.filter((i) => i.text.trim()) };
      const res = await saveYearVisionAction(year, clean);
      if (!res.ok) return setError(res.error);
      if (!data.word && clean.word) celebrate(button, { big: true, message: `${year}: ${clean.word}!` });
      setData(clean);
      setEditing(false);
    });
  };

  if (editing) {
    const setItem = (i: number, patch: Partial<VisionData["items"][number]>) => setDraft({ ...draft, items: draft.items.map((it, j) => (j === i ? { ...it, ...patch } : it)) });
    return (
      <form onSubmit={save} className={cn("space-y-4 rounded-2xl border border-border bg-surface p-5", `pop-${draft.color}`)}>
        <div className="flex items-center justify-between">
          <h2 className="text-base font-semibold">Your {year}</h2>
          <Button size="sm" variant="ghost" onClick={() => setEditing(false)} aria-label="Cancel">
            <X size={16} />
          </Button>
        </div>
        <Field label="Word of the year" htmlFor="vision-word" hint="One word to guide the year. It shows on your dashboard.">
          <Input id="vision-word" value={draft.word} maxLength={40} onChange={(e) => setDraft({ ...draft, word: e.target.value })} placeholder="e.g. Bloom" autoFocus />
          <div className="mt-1.5 flex flex-wrap gap-1">
            {IDEAS.map((w) => (
              <button key={w} type="button" onClick={() => setDraft({ ...draft, word: w })} className="goal-tint goal-ink rounded-full px-2 py-0.5 text-xs font-medium">
                {w}
              </button>
            ))}
          </div>
        </Field>
        <Field label="Why this word" htmlFor="vision-intention" hint="Optional. What you want this year to feel like.">
          <Textarea id="vision-intention" rows={2} maxLength={600} value={draft.intention} onChange={(e) => setDraft({ ...draft, intention: e.target.value })} />
        </Field>
        <fieldset>
          <legend className="mb-1 text-sm font-medium">Colour</legend>
          <div className="flex flex-wrap gap-1.5">
            {HABIT_COLORS.map((c) => (
              <button
                key={c}
                type="button"
                aria-label={c}
                aria-pressed={draft.color === c}
                onClick={() => setDraft({ ...draft, color: c })}
                className={cn("goal-fill size-7 rounded-full ring-offset-2 ring-offset-surface", `pop-${c}`, draft.color === c && "ring-2 ring-fg/70")}
              />
            ))}
          </div>
        </fieldset>
        <fieldset className="space-y-2">
          <legend className="mb-1 text-sm font-medium">Vision board</legend>
          <p className="text-xs text-muted">Short tiles for what you want this year to bring.</p>
          {draft.items.map((it, i) => (
            <div key={i} className="flex items-center gap-2">
              <select aria-label={`Tile ${i + 1} icon`} value={it.emoji} onChange={(e) => setItem(i, { emoji: e.target.value })} className="h-10 rounded-lg border border-border bg-surface px-1 text-lg">
                {TILE_EMOJIS.map((em) => (
                  <option key={em} value={em}>
                    {em}
                  </option>
                ))}
              </select>
              <Input aria-label={`Tile ${i + 1}`} value={it.text} maxLength={80} onChange={(e) => setItem(i, { text: e.target.value })} placeholder="e.g. Run a half marathon" />
              <Button size="sm" variant="ghost" aria-label={`Remove tile ${i + 1}`} onClick={() => setDraft({ ...draft, items: draft.items.filter((_, j) => j !== i) })}>
                <X size={14} />
              </Button>
            </div>
          ))}
          {draft.items.length < MAX_VISION_ITEMS ? (
            <Button size="sm" onClick={() => setDraft({ ...draft, items: [...draft.items, { emoji: TILE_EMOJIS[draft.items.length % TILE_EMOJIS.length]!, text: "" }] })}>
              <Plus size={14} /> Add a tile
            </Button>
          ) : null}
        </fieldset>
        {error ? (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        ) : null}
        <div className="flex justify-end gap-2">
          <Button onClick={() => setEditing(false)}>Cancel</Button>
          <Button type="submit" variant="primary" disabled={pending}>
            Save
          </Button>
        </div>
      </form>
    );
  }

  if (empty) {
    return (
      <div className="hero-wash flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border p-5">
        <div>
          <p className="text-sm font-medium text-muted">{year}</p>
          <h2 className="text-lg font-semibold">Pick a word for your year ✨</h2>
          <p className="text-sm text-muted">A word of the year and a little vision board keep your goals pointed at what matters.</p>
        </div>
        <Button variant="primary" onClick={open}>
          <Sparkles size={14} /> Set my word
        </Button>
      </div>
    );
  }

  return (
    <section className={cn("relative overflow-hidden rounded-2xl border border-border bg-surface p-5", `pop-${data.color}`)} aria-label={`Your ${year}`}>
      <div className="goal-tint pointer-events-none absolute inset-0" aria-hidden />
      <div className="relative flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-sm font-medium text-muted">My word for {year}</p>
          <p className={cn("goal-ink font-extrabold tracking-tight", compact ? "text-3xl" : "text-4xl sm:text-5xl")}>{data.word || "…"}</p>
          {data.intention ? <p className="mt-1 max-w-2xl text-sm text-fg/80">{data.intention}</p> : null}
        </div>
        <Button size="sm" onClick={open}>
          <Pencil size={14} /> Edit
        </Button>
      </div>
      {data.items.length ? (
        <ul className={cn("relative mt-4 grid gap-2", compact ? "grid-cols-2 sm:grid-cols-3" : "grid-cols-2 sm:grid-cols-3 lg:grid-cols-6")}>
          {data.items.map((it, i) => (
            <li
              key={i}
              className={cn("lift flex flex-col items-center gap-1 rounded-xl border border-border bg-surface/90 p-3 text-center", i % 2 ? "-rotate-1" : "rotate-1")}
            >
              <span className="text-3xl" aria-hidden>
                {it.emoji}
              </span>
              <span className="text-sm font-medium">{it.text}</span>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
