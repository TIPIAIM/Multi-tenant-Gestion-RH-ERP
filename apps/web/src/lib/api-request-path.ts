/** The authenticated client is only for application-relative API routes. */
export function isSafeApiRequestPath(value: unknown): value is string {
  if (typeof value !== "string" || !value.startsWith("/") || value.startsWith("//")) return false;
  if (Array.from(value).some((character) => {
    const code = character.charCodeAt(0);
    return code < 32 || code === 127 || character === "\\";
  }) || /^\/(?:%2f|%5c)/i.test(value)) return false;
  // Prevent URL normalization from escaping the configured API base path.
  const pathname = value.split(/[?#]/, 1)[0] ?? "";
  return !pathname.split("/").some((part) => /^(?:\.|%2e){1,2}$/i.test(part));
}
