import { describe, expect, it } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

const dir = path.resolve(import.meta.dirname, "../../drizzle");
const journal = JSON.parse(readFileSync(path.join(dir, "meta/_journal.json"), "utf8")) as {
  entries: { idx: number; when: number; tag: string }[];
};

describe("migration journal", () => {
  it("lists migrations with strictly increasing timestamps, so none is skipped on an already-migrated database", () => {
    // Drizzle applies only migrations newer than the last one recorded in the database.
    // A migration merged with an older timestamp than one already applied would be skipped silently.
    for (let i = 1; i < journal.entries.length; i++) {
      expect(journal.entries[i]!.when, `${journal.entries[i]!.tag} must be newer than ${journal.entries[i - 1]!.tag}`).toBeGreaterThan(journal.entries[i - 1]!.when);
    }
  });

  it("has a SQL file for every entry and unique numbers", () => {
    for (const e of journal.entries) expect(existsSync(path.join(dir, `${e.tag}.sql`)), e.tag).toBe(true);
    const nums = journal.entries.map((e) => e.tag.slice(0, 4));
    expect(new Set(nums).size).toBe(nums.length);
  });
});
