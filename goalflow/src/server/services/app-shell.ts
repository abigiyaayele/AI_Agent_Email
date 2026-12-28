import { sql } from "drizzle-orm";
import { db } from "@/server/db/client";
import * as s from "@/server/db/schema";

/**
 * The two badge counts shown on every page (unread notifications, pending suggestions) in one
 * query, so the page frame uses one database connection for them instead of two.
 */
export async function shellCounts(userId: string): Promise<{ unread: number; suggestions: number }> {
  const [row] = await db().execute<{ unread: number; suggestions: number }>(sql`
    select
      (select count(*)::int from ${s.notifications} n where n.user_id = ${userId} and n.read_at is null and n.dismissed_at is null) as unread,
      (select count(*)::int from ${s.aiSuggestions} a where a.user_id = ${userId} and a.status = 'pending') as suggestions
  `).then((r) => r.rows);
  return { unread: row?.unread ?? 0, suggestions: row?.suggestions ?? 0 };
}
