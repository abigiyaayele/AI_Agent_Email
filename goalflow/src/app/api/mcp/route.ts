import { handleMcpRequest } from "@/server/mcp/server";

/**
 * MCP endpoint (Streamable HTTP). Authorized by a bearer token on every request, not by the
 * session cookie, so the in-app chat and, later, outside MCP clients go through the same checks.
 */
export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export const GET = handleMcpRequest;
export const POST = handleMcpRequest;
export const DELETE = handleMcpRequest;
