import { redirect } from "next/navigation";
import { todayIn } from "@/lib/domain/periods";
import { requireAuth } from "@/server/auth/session";
import { myHousehold } from "@/server/services/household";

/** The signed-in person, today, and their household; sends them to set one up when they have none. */
export async function needHousehold() {
  const { user, prefs } = await requireAuth();
  const ctx = await myHousehold(user.id);
  if (!ctx) redirect("/lifestyle/household");
  return { user, prefs, ctx, today: todayIn(prefs.timezone) };
}
