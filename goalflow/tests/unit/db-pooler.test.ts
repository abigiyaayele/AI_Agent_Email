import { describe, expect, it } from "vitest";
import { behindTransactionPooler } from "@/server/db/client";

describe("transaction pooler detection", () => {
  it("recognises Neon pooled hosts, Supabase's transaction pooler and pgbouncer=true", () => {
    expect(behindTransactionPooler("postgresql://u:p@ep-cool-name-123456-pooler.us-east-2.aws.neon.tech/db?sslmode=require")).toBe(true);
    expect(behindTransactionPooler("postgres://u:p@aws-0-eu-central-1.pooler.supabase.com:6543/postgres")).toBe(true);
    expect(behindTransactionPooler("postgres://u:p@db.example.com:5432/app?pgbouncer=true")).toBe(true);
  });

  it("treats direct and session connections as direct", () => {
    expect(behindTransactionPooler("postgresql://u:p@ep-cool-name-123456.us-east-2.aws.neon.tech/db?sslmode=require")).toBe(false);
    expect(behindTransactionPooler("postgres://u:p@aws-0-eu-central-1.pooler.supabase.com:5432/postgres")).toBe(false);
    expect(behindTransactionPooler("postgres://goalflow:goalflow@localhost:5432/goalflow")).toBe(false);
    expect(behindTransactionPooler("not a url")).toBe(false);
  });
});
