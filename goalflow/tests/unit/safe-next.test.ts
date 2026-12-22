import { describe, expect, it } from "vitest";
import { safeNext } from "@/lib/safe-next";

describe("safeNext", () => {
  it("keeps same-site paths, including the OAuth approval page", () => {
    expect(safeNext("/tasks")).toBe("/tasks");
    expect(safeNext("/oauth/authorize?client_id=x&state=y")).toBe(
      "/oauth/authorize?client_id=x&state=y",
    );
  });
  it("refuses anything a browser could read as another site", () => {
    for (const bad of [
      "//evil.example",
      "/\\evil.example",
      "/\\/evil.example",
      "https://evil.example",
      "/\tx",
      "",
      null,
    ]) {
      expect(safeNext(bad)).toBe("/dashboard");
    }
  });
});
