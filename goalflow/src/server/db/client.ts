import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { env } from "@/lib/env";
import * as schema from "./schema";

export type DB = NodePgDatabase<typeof schema>;
export type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];
export type Executor = DB | Tx;

const globalForDb = globalThis as unknown as { __goalflowPool?: Pool; __goalflowDb?: DB };

export function db(): DB {
  if (globalForDb.__goalflowDb) return globalForDb.__goalflowDb;
  const url = env().DATABASE_URL;
  const pool =
    globalForDb.__goalflowPool ??
    new Pool({
      connectionString: url,
      // Pages run many small queries side by side; with too few connections they queue and each
      // queue step costs a round trip. A transaction pooler shares a few real connections among
      // many clients, so more client connections are cheap there.
      max: Number(process.env.DATABASE_POOL_MAX ?? (behindTransactionPooler(url) ? 20 : 10)),
      // Opening a connection takes several round trips (TCP, TLS, sign-in), which costs far more
      // than the queries on a page. pg's default closes idle connections after 10 seconds, so a
      // person who paused between clicks paid that cost again on almost every page. Keep them for
      // 5 minutes instead (DATABASE_IDLE_TIMEOUT_MS overrides), with TCP keep-alive so idle
      // connections aren't silently dropped by the network in between.
      idleTimeoutMillis: Number(process.env.DATABASE_IDLE_TIMEOUT_MS ?? 300_000),
      keepAlive: true,
      ssl: /sslmode=require|supabase\.(co|com)/.test(url) ? { rejectUnauthorized: false } : undefined,
    });
  globalForDb.__goalflowPool = pool;
  globalForDb.__goalflowDb = drizzle(pool, { schema });
  return globalForDb.__goalflowDb;
}

/**
 * Recognises connection strings that go through a transaction-mode pooler: Neon's pooled host
 * (its name contains "-pooler", PgBouncer behind it), Supabase's transaction pooler (port 6543),
 * or an explicit pgbouncer=true.
 */
export function behindTransactionPooler(url: string): boolean {
  try {
    const u = new URL(url);
    return u.hostname.includes("-pooler.") || u.port === "6543" || u.searchParams.get("pgbouncer") === "true";
  } catch {
    return false;
  }
}

export async function closeDb() {
  await globalForDb.__goalflowPool?.end();
  globalForDb.__goalflowPool = undefined;
  globalForDb.__goalflowDb = undefined;
}

export { schema };
