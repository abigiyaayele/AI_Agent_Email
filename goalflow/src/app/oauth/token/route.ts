import { tokenEndpoint, tokenPreflight } from "@/server/oauth/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const POST = tokenEndpoint;
export const OPTIONS = tokenPreflight;
