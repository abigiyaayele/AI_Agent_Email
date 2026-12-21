import { registrationEndpoint, tokenPreflight } from "@/server/oauth/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const POST = registrationEndpoint;
export const OPTIONS = tokenPreflight;
