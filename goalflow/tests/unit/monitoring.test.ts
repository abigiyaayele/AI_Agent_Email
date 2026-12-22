import { afterEach, describe, expect, it, vi } from "vitest";
import { alertText, buildReport, cleanPath, reportError, scrub, shouldAlert } from "@/server/monitoring/report";

afterEach(() => vi.restoreAllMocks());

describe("error reports", () => {
  it("strip query strings from paths", () => {
    expect(cleanPath("/reset-password?token=abc123#x")).toBe("/reset-password");
    expect(cleanPath(undefined)).toBeUndefined();
  });

  it("scrub connection strings, tokens and email addresses", () => {
    const text = scrub(
      'connect failed postgres://goalflow:hunter2@db.example.com:5432/app for jo@example.com with Bearer abc.def token=xyz gfm_AAAAAAAAAAAAAAAAAAAAAAAA',
    );
    expect(text).not.toMatch(/hunter2|jo@example\.com|abc\.def|xyz|gfm_A/);
    expect(text).toContain("postgres://[redacted]");
    expect(text).toContain("[email]");
  });

  it("carry where it happened but not the query string", () => {
    const err = Object.assign(new Error("boom for a@b.co"), { digest: "123" });
    const r = buildReport(err, { source: "request:route", path: "/api/x?secret=1", method: "POST", route: "/api/x" }, new Date("2026-12-22T00:00:00Z"));
    expect(r).toMatchObject({ level: "error", time: "2026-12-22T00:00:00.000Z", path: "/api/x", digest: "123", message: "boom for [email]" });
    expect(alertText(r)).toContain("error in /api/x (POST)");
  });

  it("alert once per error kind within the cooldown", () => {
    const r = buildReport(new Error("db down"), { source: "cron:reminders", route: "/api/cron/reminders" });
    const t = 1_000_000_000_000;
    expect(shouldAlert(r, t)).toBe(true);
    expect(shouldAlert(r, t + 60_000)).toBe(false);
    expect(shouldAlert(buildReport(new Error("other"), { source: "cron:reminders" }), t + 60_000)).toBe(true);
    expect(shouldAlert(r, t + 6 * 60_000)).toBe(true);
  });

  it("log one JSON line and never throw", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(reportError("plain string", { source: "worker" })).resolves.toBeUndefined();
    const line = JSON.parse(log.mock.calls[0]?.[0] as string);
    expect(line).toMatchObject({ level: "error", source: "worker", message: "plain string" });
  });
});
