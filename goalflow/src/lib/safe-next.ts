/**
 * Where to send someone after signing in: only a path on this site. Browsers treat "/\host" like
 * "//host", so backslashes and control characters are refused as well as "//". Sign-in for
 * outside apps sends people to /login?next=/oauth/authorize?..., so this check matters.
 */
export function safeNext(
  next: string | null | undefined,
  fallback = "/dashboard",
): string {
  if (
    !next ||
    !next.startsWith("/") ||
    next.startsWith("//") ||
    next.length > 4000
  )
    return fallback;
  if (/[\\\u0000-\u001f\u007f]/.test(next)) return fallback;
  return next;
}
