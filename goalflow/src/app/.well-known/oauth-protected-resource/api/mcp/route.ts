import {
  metadataPreflight,
  protectedResourceMetadataResponse,
} from "@/server/oauth/http";

export const dynamic = "force-dynamic";
/** RFC 9728 Protected Resource Metadata for /api/mcp. */
export const GET = protectedResourceMetadataResponse;
export const OPTIONS = metadataPreflight;
