/** Friendly words, moods and prompts that make GoalFlow feel like a happy place. */

/** Short daily nudges, one per day in turn. Written for GoalFlow. */
export const DAILY_NUDGES = [
  "Small steps every day add up to big years.",
  "Progress, not perfection.",
  "You don't have to do it all today. Just the next thing.",
  "Be proud of how far you've come, and kind about how far there is to go.",
  "A tiny habit done today beats a big plan done someday.",
  "Your future self is cheering for you.",
  "Rest is part of the plan too.",
  "Show up for five minutes. That's how streaks start.",
  "Celebrate the wins, even the small ones.",
  "Today is a fresh page. Write something good on it.",
  "Focus on what you can do, not on what you can't.",
  "Every check-in is a vote for the person you want to become.",
  "Slow progress is still progress.",
  "Make it easy, make it fun, make it yours.",
  "You planned for this. You've got this.",
  "One goal, one day, one step.",
  "Missed a day? Start again. That's the whole trick.",
  "Do it for the feeling after.",
  "Little by little, a little becomes a lot.",
  "The best time to start was yesterday. The next best is now.",
  "Be the kind of busy that makes you happy.",
  "Your pace is the right pace.",
  "Dream big, plan small, act today.",
  "Notice one good thing today and write it down.",
  "Consistency beats intensity.",
  "Done is better than perfect.",
  "Give today your best, and let tomorrow handle itself.",
  "Your goals are allowed to grow with you.",
  "A good day is built one choice at a time.",
  "Breathe. Smile. Begin.",
  "You are allowed to be both a work in progress and proud of yourself.",
] as const;

/** Day number since the epoch, so the same date always shows the same nudge. */
function dayIndex(date: string) {
  return Math.floor(Date.parse(`${date}T00:00:00Z`) / 86_400_000);
}

export function nudgeFor(date: string) {
  const i = dayIndex(date);
  return DAILY_NUDGES[((i % DAILY_NUDGES.length) + DAILY_NUDGES.length) % DAILY_NUDGES.length]!;
}

/** Greeting and emoji for the local hour. */
export function greetingFor(hour: number) {
  if (hour < 5) return { word: "Good night", emoji: "🌙" };
  if (hour < 12) return { word: "Good morning", emoji: "☀️" };
  if (hour < 18) return { word: "Good afternoon", emoji: "🌤️" };
  return { word: "Good evening", emoji: "🌆" };
}

/** Mood scale for the daily journal, 1 (awful) to 5 (great). */
export const MOODS = [
  { value: 1, emoji: "😣", label: "Awful", color: "var(--pop-coral)" },
  { value: 2, emoji: "😕", label: "Low", color: "var(--pop-orange)" },
  { value: 3, emoji: "😐", label: "Okay", color: "var(--pop-sun)" },
  { value: 4, emoji: "🙂", label: "Good", color: "var(--pop-teal)" },
  { value: 5, emoji: "😄", label: "Great", color: "var(--pop-green)" },
] as const;

export type MoodValue = (typeof MOODS)[number]["value"];

export function moodOf(value: number | null | undefined) {
  return MOODS.find((m) => m.value === value) ?? null;
}

/** Journal prompts. Each day shows a few, in turn, so the page is never blank. */
export const JOURNAL_PROMPTS = [
  "Three things I'm grateful for today:",
  "What made me smile today?",
  "One win from today, big or small:",
  "What drained my energy, and what gave me energy?",
  "What did I learn today?",
  "How did today move me closer to my goals?",
  "What would make tomorrow great?",
  "Something kind I did, or someone did for me:",
  "What am I looking forward to?",
  "If today had a title, it would be:",
  "What do I want to let go of?",
  "A moment I want to remember:",
  "How am I really feeling, and why?",
  "Who do I want to thank, and for what?",
  "What habit felt easiest today? Which felt hardest?",
] as const;

export function promptsFor(date: string, count = 3) {
  const start = ((dayIndex(date) * count) % JOURNAL_PROMPTS.length + JOURNAL_PROMPTS.length) % JOURNAL_PROMPTS.length;
  return Array.from({ length: count }, (_, i): string => JOURNAL_PROMPTS[(start + i) % JOURNAL_PROMPTS.length]!);
}

export { HABIT_COLORS, HABIT_EMOJIS, type HabitColor } from "@/lib/constants";
