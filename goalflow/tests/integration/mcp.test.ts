import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { closeDb, db } from "@/server/db/client";
import * as s from "@/server/db/schema";
import { connectMcp } from "@/server/mcp/client";
import { handleMcpRequest } from "@/server/mcp/server";
import { getPreferences } from "@/server/services/account";
import { issueMcpToken, revokeMcpToken, verifyMcpToken } from "@/server/services/mcp-tokens";
import { acceptSuggestion, dismissSuggestion, getSuggestion, SuggestionError } from "@/server/services/suggestions";
import { ConflictError, quickAddTask } from "@/server/services/tasks";
import { makeUser, resetDb } from "./helpers";

beforeEach(resetDb);
afterAll(closeDb);

const tasksOf = (userId: string) => db().select().from(s.tasks).where(eq(s.tasks.userId, userId));
const parse = (r: { content: unknown; structuredContent?: unknown }) => r.structuredContent as Record<string, any>;

describe("MCP tokens", () => {
  it("verifies only live, unrevoked tokens", async () => {
    const u = await makeUser();
    const t = await issueMcpToken(u.id, "test", ["goalflow.read"]);
    expect((await verifyMcpToken(t.token))?.userId).toBe(u.id);
    expect(await verifyMcpToken(t.token, new Date(Date.now() + 10 * 60_000))).toBeNull();
    expect(await verifyMcpToken("gfm_nope")).toBeNull();
    await revokeMcpToken(t.id);
    expect(await verifyMcpToken(t.token)).toBeNull();
  });
});

describe("/api/mcp", () => {
  it("refuses requests without a valid bearer token", async () => {
    const body = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} });
    const headers = { "content-type": "application/json", accept: "application/json, text/event-stream" };
    const none = await handleMcpRequest(new Request("http://x/api/mcp", { method: "POST", body, headers }));
    expect(none.status).toBe(401);
    const bad = await handleMcpRequest(new Request("http://x/api/mcp", { method: "POST", body, headers: { ...headers, authorization: "Bearer gfm_forged" } }));
    expect(bad.status).toBe(401);
    const u = await makeUser();
    const t = await issueMcpToken(u.id, "test", ["goalflow.read"]);
    await revokeMcpToken(t.id);
    const revoked = await handleMcpRequest(new Request("http://x/api/mcp", { method: "POST", body, headers: { ...headers, authorization: `Bearer ${t.token}` } }));
    expect(revoked.status).toBe(401);
  });

  it("lists read tools, and propose_tasks only with the propose scope", async () => {
    const u = await makeUser();
    const read = await connectMcp((await issueMcpToken(u.id, "test", ["goalflow.read"])).token);
    const names = (await read.listTools()).tools.map((t) => t.name);
    expect(names).toContain("get_today");
    expect(names).not.toContain("propose_tasks");
    await read.close();
    const both = await connectMcp((await issueMcpToken(u.id, "test", ["goalflow.read", "goalflow.propose"])).token);
    const tools = (await both.listTools()).tools;
    expect(tools.find((t) => t.name === "propose_tasks")?.annotations?.readOnlyHint).toBe(false);
    expect(tools.find((t) => t.name === "get_today")?.annotations?.readOnlyHint).toBe(true);
    await both.close();
  });

  it("reads only the token owner's data", async () => {
    const a = await makeUser();
    const b = await makeUser();
    const prefs = await getPreferences(a.id);
    const mine = await quickAddTask(a.id, prefs, { title: "A's secret task", date: null, time: null, estimatedMinutes: null, goalId: null, priority: "medium" });
    const client = await connectMcp((await issueMcpToken(b.id, "test", ["goalflow.read"])).token);
    const list = parse(await client.callTool({ name: "list_tasks", arguments: { view: "all" } }));
    expect(list.tasks).toEqual([]);
    const got = await client.callTool({ name: "get_task", arguments: { id: mine.id } });
    expect(got.isError).toBe(true);
    const today = parse(await client.callTool({ name: "get_today", arguments: {} }));
    expect(today.timezone).toBe("UTC");
    await client.close();
  });

  it("propose_tasks saves a pending suggestion and creates nothing until accepted", async () => {
    const u = await makeUser();
    const client = await connectMcp((await issueMcpToken(u.id, "test", ["goalflow.read", "goalflow.propose"])).token);
    const res = await client.callTool({
      name: "propose_tasks",
      arguments: {
        tasks: [
          { title: "Study NestJS", date: "2030-01-02", time: "09:00", estimatedMinutes: 120 },
          { title: "Overlapping review", date: "2030-01-02", time: "10:00", estimatedMinutes: 30 },
          { title: "Read 20 pages", date: "2030-01-02" },
        ],
      },
    });
    expect(res.isError).toBeFalsy();
    const out = parse(res);
    expect(out.status).toBe("pending");
    expect(out.warnings.join(" ")).toMatch(/overlaps “Study NestJS”/);
    expect(await tasksOf(u.id)).toHaveLength(0);
    await client.close();

    // The overlap makes accepting fail as a whole: nothing is half-applied.
    await expect(acceptSuggestion(u.id, out.suggestionId, "UTC")).rejects.toBeInstanceOf(ConflictError);
    expect(await tasksOf(u.id)).toHaveLength(0);
    expect((await getSuggestion(u.id, out.suggestionId))!.status).toBe("pending");
    await dismissSuggestion(u.id, out.suggestionId);
  });

  it("accepting a task proposal creates the tasks once", async () => {
    const u = await makeUser();
    const other = await makeUser();
    const client = await connectMcp((await issueMcpToken(u.id, "test", ["goalflow.read", "goalflow.propose"])).token);
    const out = parse(
      await client.callTool({
        name: "propose_tasks",
        arguments: { tasks: [{ title: "Gym", date: "2030-01-02", time: "18:00", estimatedMinutes: 60, priority: "high" }, { title: "Read", date: null }] },
      }),
    );
    await client.close();
    await expect(acceptSuggestion(other.id, out.suggestionId, "UTC")).rejects.toBeInstanceOf(SuggestionError);
    const res = await acceptSuggestion(u.id, out.suggestionId, "UTC");
    expect(res).toMatchObject({ kind: "tasks", tasks: 2 });
    const rows = await tasksOf(u.id);
    expect(rows.map((r) => r.title).sort()).toEqual(["Gym", "Read"]);
    expect(rows.find((r) => r.title === "Gym")!.scheduledStart?.toISOString()).toBe("2030-01-02T18:00:00.000Z");
    await expect(acceptSuggestion(u.id, out.suggestionId, "UTC")).rejects.toBeInstanceOf(SuggestionError);
    expect(await tasksOf(u.id)).toHaveLength(2);
  });
});
