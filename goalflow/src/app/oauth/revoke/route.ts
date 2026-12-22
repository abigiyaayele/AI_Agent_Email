import { revocationEndpoint, tokenPreflight } from "@/server/oauth/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const POST = revocationEndpoint;
export const OPTIONS = tokenPreflight;
