import type { GoalCategory, GoalColor, GoalIcon, GoalKind } from "@/lib/constants";

/**
 * Ready-made starting points for the "New goal" flow. They are plain data: picking one fills in
 * the form, and nothing is saved until the person finishes the steps, so every value can be changed.
 * Milestone dates are days from the start date.
 */
export type GoalTemplate = {
  id: string;
  name: string;
  blurb: string;
  kind: Exclude<GoalKind, "personal">;
  category: GoalCategory;
  icon: GoalIcon;
  color: GoalColor;
  title: string;
  purpose: string;
  successCriteria: string;
  metricType: "numeric" | "milestones" | "tasks";
  unit: string;
  startValue: number;
  targetValue: number | null;
  lessIsBetter: boolean;
  days: number;
  milestones: { title: string; day: number }[];
};

export const GOAL_TEMPLATES: readonly GoalTemplate[] = [
  {
    id: "first-home",
    name: "Save for a home",
    blurb: "Build a deposit together, one transfer at a time.",
    kind: "couple",
    category: "finances",
    icon: "home",
    color: "rose",
    title: "Save for our first home",
    purpose: "A place that's ours.",
    successCriteria: "The deposit is in our savings account.",
    metricType: "numeric",
    unit: "$",
    startValue: 0,
    targetValue: 20000,
    lessIsBetter: false,
    days: 365,
    milestones: [
      { title: "Emergency fund in place", day: 30 },
      { title: "A quarter of the deposit saved", day: 90 },
      { title: "Halfway there", day: 180 },
      { title: "Start viewing homes", day: 300 },
    ],
  },
  {
    id: "wedding",
    name: "Plan our wedding",
    blurb: "Venue, guests and the big day, split between you.",
    kind: "couple",
    category: "relationships",
    icon: "heart",
    color: "rose",
    title: "Plan our wedding",
    purpose: "A day that feels like us, without the stress.",
    successCriteria: "Everything is booked and paid for a week before the day.",
    metricType: "milestones",
    unit: "",
    startValue: 0,
    targetValue: null,
    lessIsBetter: false,
    days: 270,
    milestones: [
      { title: "Budget and guest list agreed", day: 14 },
      { title: "Venue booked", day: 45 },
      { title: "Invitations sent", day: 150 },
      { title: "Final fittings and menu", day: 240 },
    ],
  },
  {
    id: "debt-free",
    name: "Pay off debt together",
    blurb: "Watch the balance fall to zero.",
    kind: "couple",
    category: "finances",
    icon: "piggy-bank",
    color: "amber",
    title: "Become debt free",
    purpose: "More freedom and less worry.",
    successCriteria: "Every card and loan is at zero.",
    metricType: "numeric",
    unit: "$",
    startValue: 10000,
    targetValue: 0,
    lessIsBetter: true,
    days: 365,
    milestones: [
      { title: "Smallest debt cleared", day: 60 },
      { title: "Half paid off", day: 180 },
    ],
  },
  {
    id: "couple-5k",
    name: "Run a 5K together",
    blurb: "From the couch to the finish line, side by side.",
    kind: "couple",
    category: "fitness",
    icon: "dumbbell",
    color: "green",
    title: "Run a 5K together",
    purpose: "Get fit and spend more time outside together.",
    successCriteria: "We both cross the finish line of a 5K race.",
    metricType: "milestones",
    unit: "",
    startValue: 0,
    targetValue: null,
    lessIsBetter: false,
    days: 70,
    milestones: [
      { title: "Run 1 km without stopping", day: 14 },
      { title: "Run 3 km", day: 42 },
      { title: "Sign up for a race", day: 49 },
      { title: "Race day", day: 70 },
    ],
  },
  {
    id: "bible-year",
    name: "Read the Bible in a year",
    blurb: "A few chapters a day, read and talked through together.",
    kind: "shared",
    category: "faith",
    icon: "book",
    color: "violet",
    title: "Read the Bible together this year",
    purpose: "Grow in faith and keep each other going.",
    successCriteria: "All 1,189 chapters read.",
    metricType: "numeric",
    unit: "chapters",
    startValue: 0,
    targetValue: 1189,
    lessIsBetter: false,
    days: 365,
    milestones: [
      { title: "Finish the Gospels", day: 60 },
      { title: "Finish the New Testament", day: 120 },
      { title: "Finish the Psalms", day: 240 },
    ],
  },
  {
    id: "reading-challenge",
    name: "Reading challenge",
    blurb: "A book a month with friends or family.",
    kind: "shared",
    category: "education",
    icon: "book",
    color: "blue",
    title: "Read 12 books this year",
    purpose: "Read more and have something to talk about.",
    successCriteria: "Twelve books finished between us.",
    metricType: "numeric",
    unit: "books",
    startValue: 0,
    targetValue: 12,
    lessIsBetter: false,
    days: 365,
    milestones: [
      { title: "First book discussed", day: 31 },
      { title: "Six books read", day: 182 },
    ],
  },
  {
    id: "family-trip",
    name: "Family trip fund",
    blurb: "Save up for a holiday everyone chips in to.",
    kind: "shared",
    category: "finances",
    icon: "plane",
    color: "teal",
    title: "Save for our family trip",
    purpose: "Time away together, paid for before we go.",
    successCriteria: "The trip is booked and paid for.",
    metricType: "numeric",
    unit: "$",
    startValue: 0,
    targetValue: 5000,
    lessIsBetter: false,
    days: 180,
    milestones: [
      { title: "Destination chosen", day: 14 },
      { title: "Flights booked", day: 90 },
    ],
  },
  {
    id: "language",
    name: "Learn a language as friends",
    blurb: "Short daily practice and a weekly chat in the new language.",
    kind: "shared",
    category: "education",
    icon: "graduation-cap",
    color: "blue",
    title: "Learn conversational Spanish",
    purpose: "Hold a real conversation on our next trip.",
    successCriteria: "A 15-minute conversation with no English.",
    metricType: "tasks",
    unit: "",
    startValue: 0,
    targetValue: null,
    lessIsBetter: false,
    days: 90,
    milestones: [
      { title: "Introduce yourself", day: 21 },
      { title: "Order a meal", day: 45 },
      { title: "15-minute conversation", day: 90 },
    ],
  },
  {
    id: "side-project",
    name: "Launch a side project",
    blurb: "Ship something small with a friend.",
    kind: "shared",
    category: "business",
    icon: "code",
    color: "violet",
    title: "Launch our side project",
    purpose: "Learn by building something real.",
    successCriteria: "The first ten people are using it.",
    metricType: "milestones",
    unit: "",
    startValue: 0,
    targetValue: null,
    lessIsBetter: false,
    days: 120,
    milestones: [
      { title: "Idea and name agreed", day: 7 },
      { title: "First working version", day: 45 },
      { title: "Friends try it", day: 75 },
      { title: "Public launch", day: 120 },
    ],
  },
];

export function findTemplate(id: string | null | undefined): GoalTemplate | undefined {
  return id ? GOAL_TEMPLATES.find((t) => t.id === id) : undefined;
}

function addDays(iso: string, days: number) {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** The form values a template fills in, with dates counted from `start`. */
export function applyTemplate(t: GoalTemplate, start: string) {
  return {
    kind: t.kind,
    title: t.title,
    purpose: t.purpose,
    category: t.category,
    icon: t.icon,
    color: t.color,
    metricType: t.metricType,
    unit: t.unit,
    startValue: String(t.startValue),
    targetValue: t.targetValue === null ? "" : String(t.targetValue),
    lessIsBetter: t.lessIsBetter,
    successCriteria: t.successCriteria,
    startDate: start,
    targetDate: addDays(start, t.days),
    milestones: t.milestones.map((m) => ({ title: m.title, dueDate: addDays(start, Math.min(m.day, t.days)) })),
  };
}
