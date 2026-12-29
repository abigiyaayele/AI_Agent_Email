"use client";

import { useState } from "react";
import { Field, Input, Select, cn } from "@/components/ui";
import { HABIT_COLORS, REPEAT_UNITS, type HabitColor, type RepeatUnit } from "@/lib/constants";
import { describeRepeat, REPEAT_PRESETS } from "@/lib/domain/repeat";
import { WEEKDAYS } from "@/lib/format";

/** Emoji and colour for a Lifestyle item, with a live preview tile. Posts `emoji` and `color`. */
export function LookPicker({ emojis, emoji: e0, color: c0, colors = HABIT_COLORS }: { emojis: readonly string[]; emoji: string; color: HabitColor; colors?: readonly HabitColor[] }) {
  const [emoji, setEmoji] = useState(e0);
  const [color, setColor] = useState<HabitColor>(c0);
  return (
    <div className="flex gap-3">
      <span className={cn("goal-tint pop-in inline-flex size-12 shrink-0 items-center justify-center rounded-2xl text-2xl", `pop-${color}`)} key={`${emoji}-${color}`} aria-hidden>
        {emoji}
      </span>
      <div className="min-w-0 flex-1 space-y-2">
        <fieldset>
          <legend className="mb-1 text-sm font-medium">Colour</legend>
          <div className="flex flex-wrap gap-1.5">
            {colors.map((c) => (
              <label key={c} className="cursor-pointer" title={c}>
                <input type="radio" name="color" value={c} checked={color === c} onChange={() => setColor(c)} className="peer sr-only" aria-label={c} />
                <span className={cn("goal-fill block size-6 rounded-full ring-offset-2 ring-offset-surface transition-transform peer-checked:scale-110 peer-checked:ring-2 peer-checked:ring-fg/70 peer-focus-visible:ring-2 peer-focus-visible:ring-accent", `pop-${c}`)} />
              </label>
            ))}
          </div>
        </fieldset>
        <fieldset>
          <legend className="mb-1 text-sm font-medium">Icon</legend>
          <div className="grid grid-cols-8 gap-1 sm:grid-cols-12">
            {emojis.map((x) => (
              <label key={x} className="cursor-pointer">
                <input type="radio" name="emoji" value={x} checked={emoji === x} onChange={() => setEmoji(x)} className="peer sr-only" aria-label={x} />
                <span className={cn("flex aspect-square items-center justify-center rounded-lg text-base transition-transform hover:scale-110 peer-checked:bg-[color-mix(in_srgb,var(--gc)_18%,transparent)] peer-checked:ring-2 peer-checked:ring-[var(--gc)] peer-focus-visible:ring-2 peer-focus-visible:ring-accent", `pop-${color}`)}>
                  {x}
                </span>
              </label>
            ))}
          </div>
        </fieldset>
      </div>
    </div>
  );
}

export type RepeatValue = { unit: RepeatUnit; every: number; weekdays: number[]; monthDay: number | null; start: string; end: string | null };

const UNIT_LABEL: Record<RepeatUnit, string> = { day: "day(s)", week: "week(s)", month: "month(s)", year: "year(s)" };

/**
 * Any repeat a person wants: a preset (every day, every 2 weeks, every 6 months…) or a custom
 * "every N days/weeks/months/years", with weekdays, a day of the month, a start and an optional end.
 * Posts `repeatUnit`, `repeatEvery`, `weekdays[]`, `monthDay`, `startDate` and `endDate`.
 */
export function RepeatPicker({ value, startLabel = "First due date", allowEnd = true, allowOnce = false }: { value: RepeatValue & { once?: boolean }; startLabel?: string; allowEnd?: boolean; allowOnce?: boolean }) {
  const [once, setOnce] = useState(Boolean(allowOnce && value.once));
  const [unit, setUnit] = useState<RepeatUnit>(value.unit);
  const [every, setEvery] = useState(value.every);
  const [weekdays, setWeekdays] = useState<number[]>(value.weekdays);
  const [monthDay, setMonthDay] = useState<number | null>(value.monthDay);
  const [ends, setEnds] = useState(Boolean(value.end));
  const presetIdx = REPEAT_PRESETS.findIndex((p) => p.unit === unit && p.every === every);
  const [custom, setCustom] = useState(presetIdx < 0);
  return (
    <fieldset className="space-y-3 rounded-xl border border-border p-3">
      <legend className="px-1 text-sm font-medium">Repeats</legend>
      <div className="flex flex-wrap gap-1.5">
        {allowOnce ? (
          <button type="button" onClick={() => setOnce(true)} className={cn("rounded-full border px-2.5 py-1 text-xs", once ? "border-accent bg-accent-soft font-medium text-accent" : "border-border hover:bg-surface-2")} aria-pressed={once}>
            Just once
          </button>
        ) : null}
        {REPEAT_PRESETS.map((p, i) => (
          <button
            key={p.label}
            type="button"
            onClick={() => {
              setUnit(p.unit);
              setEvery(p.every);
              setCustom(false);
              setOnce(false);
            }}
            className={cn("rounded-full border px-2.5 py-1 text-xs", !once && !custom && presetIdx === i ? "border-accent bg-accent-soft font-medium text-accent" : "border-border hover:bg-surface-2")}
            aria-pressed={!once && !custom && presetIdx === i}
          >
            {p.label}
          </button>
        ))}
        <button type="button" onClick={() => (setCustom(true), setOnce(false))} className={cn("rounded-full border px-2.5 py-1 text-xs", !once && custom ? "border-accent bg-accent-soft font-medium text-accent" : "border-border hover:bg-surface-2")} aria-pressed={!once && custom}>
          Custom…
        </button>
      </div>
      <input type="hidden" name="repeatUnit" value={once ? "" : unit} />
      <input type="hidden" name="repeatEvery" value={every} />
      {!once && custom ? (
        <div className="flex flex-wrap items-end gap-2">
          <Field label="Every" htmlFor="repeat-every" className="w-24">
            <Input id="repeat-every" type="number" min={1} max={365} value={every} onChange={(e) => setEvery(Math.max(1, Number(e.target.value) || 1))} />
          </Field>
          <Field label="Unit" htmlFor="repeat-unit" className="w-32">
            <Select id="repeat-unit" value={unit} onChange={(e) => setUnit(e.target.value as RepeatUnit)}>
              {REPEAT_UNITS.map((u) => (
                <option key={u} value={u}>
                  {UNIT_LABEL[u]}
                </option>
              ))}
            </Select>
          </Field>
        </div>
      ) : null}
      {!once && unit === "week" ? (
        <fieldset>
          <legend className="mb-1 text-xs text-muted">On these days (leave empty for the start date&apos;s weekday)</legend>
          <div className="flex flex-wrap gap-1">
            {WEEKDAYS.map((d) => (
              <label key={d.value} className="cursor-pointer">
                <input
                  type="checkbox"
                  name="weekdays[]"
                  value={d.value}
                  checked={weekdays.includes(d.value)}
                  onChange={(e) => setWeekdays((w) => (e.target.checked ? [...w, d.value] : w.filter((x) => x !== d.value)))}
                  className="peer sr-only"
                />
                <span className="inline-flex h-8 min-w-10 items-center justify-center rounded-lg border border-border px-2 text-xs peer-checked:border-accent peer-checked:bg-accent-soft peer-checked:font-medium peer-checked:text-accent peer-focus-visible:ring-2 peer-focus-visible:ring-accent">
                  {d.short}
                </span>
              </label>
            ))}
          </div>
        </fieldset>
      ) : null}
      {!once && unit === "month" ? (
        <Field label="Day of the month" htmlFor="repeat-monthday" hint="Short months use their last day. Leave empty to use the start date's day." className="max-w-48">
          <Input id="repeat-monthday" name="monthDay" type="number" min={1} max={31} value={monthDay ?? ""} onChange={(e) => setMonthDay(e.target.value ? Number(e.target.value) : null)} />
        </Field>
      ) : null}
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={once ? "Due date" : startLabel} htmlFor="repeat-start">
          <Input id="repeat-start" name="startDate" type="date" defaultValue={value.start} required />
        </Field>
        {allowEnd && !once ? (
          <div>
            <label className="mb-1 flex items-center gap-2 text-sm font-medium">
              <input type="checkbox" checked={ends} onChange={(e) => setEnds(e.target.checked)} /> Ends on a date
            </label>
            {ends ? <Input name="endDate" type="date" defaultValue={value.end ?? ""} aria-label="End date" /> : <p className="pt-2 text-sm text-muted">Repeats until you stop it.</p>}
          </div>
        ) : null}
      </div>
      <p className="text-xs text-muted" aria-live="polite">
        {once ? "Doesn't repeat" : describeRepeat({ unit, every, weekdays: unit === "week" ? weekdays : null, monthDay: unit === "month" ? monthDay : null })}
      </p>
    </fieldset>
  );
}
