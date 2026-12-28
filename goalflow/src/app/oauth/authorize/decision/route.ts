import { NextResponse } from "next/server";
import type { McpScope } from "@/lib/constants";
import { rateLimit } from "@/server/auth/rate-limit";
import { getFreshAuth } from "@/server/auth/session";
import { issuer } from "@/server/oauth/config";
import {
  approveAuthorization,
  AUTHORIZE_PARAMS,
  checkAuthorizeRequest,
  denyAuthorization,
  type AuthorizeParams,
} from "@/server/oauth/service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const seeOther = (location: string) =>
  new NextResponse(null, {
    status: 303,
    headers: { location, "cache-control": "no-store" },
  });

/**
 * The approval form posts here. Everything is checked again from scratch: the hidden fields are
 * only the app's original request, and the signed-in person comes from the session cookie.
 */
export async function POST(req: Request) {
  // Only GoalFlow's own approval page may post a decision (no cross-site form posts).
  const origin = req.headers.get("origin");
  if (!origin || (origin !== new URL(req.url).origin && origin !== issuer())) {
    return NextResponse.json(
      { error: "Cross-site request refused." },
      { status: 403 },
    );
  }
  const auth = await getFreshAuth();
  if (!auth) return seeOther(`${issuer()}/login`);

  const fd = await req.formData();
  const params: AuthorizeParams = {};
  for (const k of AUTHORIZE_PARAMS) {
    const v = fd.get(k);
    if (typeof v === "string") params[k] = v;
  }
  const check = await checkAuthorizeRequest(params);
  if (check.kind === "error") return seeOther(check.redirectTo);
  if (check.kind === "fatal")
    return seeOther(
      `${issuer()}/oauth/authorize?${new URLSearchParams(params as Record<string, string>)}`,
    );

  if (fd.get("decision") !== "approve")
    return seeOther(denyAuthorization(check.request));
  if (!(await rateLimit(`oauth:approve:${auth.user.id}`, 30, 3600))) {
    return NextResponse.json(
      { error: "Too many approvals this hour. Try again later." },
      { status: 429 },
    );
  }
  const granted: McpScope[] =
    fd.get("propose") === "1"
      ? ["goalflow.read", "goalflow.propose"]
      : ["goalflow.read"];
  return seeOther(
    await approveAuthorization(auth.user.id, check.request, granted),
  );
}
