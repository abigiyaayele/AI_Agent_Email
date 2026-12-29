import { z } from "zod";
import { BOOKING_KINDS, CURRENCIES, DESTINATION_STATUSES, DOC_KINDS, PACK_CATEGORIES, PAYMENT_METHODS, TRIP_ITEM_KINDS } from "@/lib/constants";
import { checkbox, hhmm, isoDate, optionalNumber, optionalUuid, trimmed } from "./common";

const optionalDate = isoDate.optional().nullable().or(z.literal("")).transform((v) => v || null);
const optionalMoney = optionalNumber.refine((v) => v === null || (v >= 0 && v < 1e12), "Must be 0 or more").transform((v) => (v === null ? null : Math.round(v * 100) / 100));
const imageUrl = z
  .string()
  .trim()
  .max(1000)
  .optional()
  .nullable()
  .transform((v) => v || null)
  .refine((v) => v === null || /^https:\/\/[^\s"'<>]+$/i.test(v), "Use an https:// image link");

export const DestinationSchema = z.object({
  name: trimmed(120).min(1, "Name the place"),
  country: trimmed(80).default(""),
  emoji: trimmed(16).default("✈️").transform((v) => v || "✈️"),
  imageUrl,
  status: z.enum(DESTINATION_STATUSES).default("dream"),
  bestTime: trimmed(80).default(""),
  estimatedCost: optionalMoney,
  currency: z.enum(CURRENCIES).default("ETB"),
  notes: trimmed(2000).default(""),
  visitedOn: optionalDate,
  shared: checkbox,
});
export type DestinationInput = z.infer<typeof DestinationSchema>;

export const TripSchema = z
  .object({
    title: trimmed(120).min(1, "Name the trip"),
    emoji: trimmed(16).default("✈️").transform((v) => v || "✈️"),
    destinationId: optionalUuid,
    startDate: isoDate,
    endDate: isoDate,
    travelers: z.coerce.number().int("Whole number").min(1, "At least 1").max(50, "At most 50").default(1),
    currency: z.enum(CURRENCIES).default("ETB"),
    budget: optionalMoney,
    notes: trimmed(2000).default(""),
    shared: checkbox,
  })
  .refine((t) => t.endDate >= t.startDate, { path: ["endDate"], message: "Ends before it starts" });
export type TripInput = z.infer<typeof TripSchema>;

const ITEM_CATEGORIES = [...new Set<string>([...PACK_CATEGORIES, ...DOC_KINDS, ...BOOKING_KINDS])] as [string, ...string[]];

export const TripItemSchema = z.object({
  kind: z.enum(TRIP_ITEM_KINDS),
  title: trimmed(160).min(1, "Add a name"),
  category: z.enum(ITEM_CATEGORIES).default("other"),
  date: optionalDate,
  time: hhmm.optional().nullable().or(z.literal("")).transform((v) => v || null),
  location: trimmed(200).default(""),
  cost: optionalMoney,
  expiresOn: optionalDate,
  done: checkbox,
  notes: trimmed(1000).default(""),
});
export type TripItemInput = z.infer<typeof TripItemSchema>;

export const TripExpenseSchema = z.object({
  amount: z.coerce.number({ message: "Enter an amount" }).positive("Enter an amount").max(1e12),
  currency: z.enum(CURRENCIES),
  date: isoDate,
  title: trimmed(120).min(1, "What was it?"),
  paymentMethod: z.enum(PAYMENT_METHODS).optional().nullable().or(z.literal("")).transform((v) => v || null),
});
export type TripExpenseInput = z.infer<typeof TripExpenseSchema>;
