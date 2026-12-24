/** The authenticated client is only for application-relative API routes. */
export function isSafeApiRequestPath(value: unknown): value is string {
  if (typeof value !== "string" || !value.startsWith("/") || value.startsWith("//")) return false;
  if (/[\\\x00-\x1f\x7f]/.test(value) || /^\/(?:%2f|%5c)/i.test(value)) return false;
  // Prevent URL normalization from escaping the configured API base path.
  const pathname = value.split(/[?#]/, 1)[0] ?? "";
  return !pathname.split("/").some((part) => /^(?:\.|%2e){1,2}$/i.test(part));
}
