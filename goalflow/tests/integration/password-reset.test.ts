import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { closeDb, db } from "@/server/db/client";
import * as s from "@/server/db/schema";
import { AccountError, authenticate, requestPasswordReset, resetPassword } from "@/server/services/account";
import { makeUser, resetDb } from "./helpers";

beforeEach(resetDb);
afterAll(closeDb);

describe("password reset", () => {
  it("returns nothing for unknown emails", async () => {
    expect(await requestPasswordReset("nobody@example.com")).toBeNull();
  });

  it("sets a new password once, signs out every session, and stores only a hash", async () => {
    const u = await makeUser();
    await db().insert(s.sessions).values({ userId: u.id, tokenHash: "x".repeat(64), expiresAt: new Date(Date.now() + 86_400_000) });
    const reset = await requestPasswordReset(u.email.toUpperCase());
    expect(reset).not.toBeNull();
    const rows = await db().select().from(s.passwordResetTokens).where(eq(s.passwordResetTokens.userId, u.id));
    expect(rows).toHaveLength(1);
    expect(rows[0]!.tokenHash).not.toBe(reset!.token);

    await resetPassword(reset!.token, "a-brand-new-password");
    expect(await authenticate(u.email, "correct-horse-battery")).toBeNull();
    expect(await authenticate(u.email, "a-brand-new-password")).not.toBeNull();
    expect(await db().select().from(s.sessions).where(eq(s.sessions.userId, u.id))).toHaveLength(0);

    await expect(resetPassword(reset!.token, "yet-another-password")).rejects.toBeInstanceOf(AccountError);
  });

  it("rejects expired tokens and replaces older links with the newest", async () => {
    const u = await makeUser();
    const old = await requestPasswordReset(u.email, new Date(Date.now() - 2 * 3600_000));
    await expect(resetPassword(old!.token, "a-brand-new-password")).rejects.toBeInstanceOf(AccountError);

    const first = await requestPasswordReset(u.email);
    const second = await requestPasswordReset(u.email);
    await expect(resetPassword(first!.token, "a-brand-new-password")).rejects.toBeInstanceOf(AccountError);
    await resetPassword(second!.token, "a-brand-new-password");
    expect(await authenticate(u.email, "a-brand-new-password")).not.toBeNull();
  });

  it("rejects made-up tokens", async () => {
    await makeUser();
    await expect(resetPassword("not-a-real-token-at-all-000000", "a-brand-new-password")).rejects.toBeInstanceOf(AccountError);
  });
});
