import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { env } from "@/lib/env";
import { handleMcpRequest } from "./server";

/**
 * MCP client for the in-app assistant. It speaks the real protocol over HTTP semantics with a
 * bearer token, and each request goes through the same `/api/mcp` gate and handler. The request is
 * dispatched in-process instead of over the network, so it works the same on preview deployments
 * where APP_URL points elsewhere; there is no shortcut around authorization.
 */
export async function connectMcp(token: string) {
  const url = new URL("/api/mcp", env().APP_URL);
  const transport = new StreamableHTTPClientTransport(url, {
    authProvider: { token: async () => token },
    fetch: (input, init) => handleMcpRequest(new Request(input, init)),
  });
  const client = new Client({ name: "goalflow-chat", version: "1.0.0" }, { versionNegotiation: { mode: "auto" } });
  await client.connect(transport);
  return client;
}

export type McpClient = Awaited<ReturnType<typeof connectMcp>>;
