import {
  authorizationServerMetadataResponse,
  metadataPreflight,
} from "@/server/oauth/http";

export const dynamic = "force-dynamic";
/** RFC 8414 Authorization Server Metadata. */
export const GET = authorizationServerMetadataResponse;
export const OPTIONS = metadataPreflight;
