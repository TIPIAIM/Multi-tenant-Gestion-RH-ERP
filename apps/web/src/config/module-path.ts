/** Canonical top-level module path for navigation, permissions and labels. */
export function modulePath(pathname: string): string {
  return "/" + (pathname.split(/[?#]/, 1)[0]!.split("/").filter(Boolean)[0] ?? "").toLowerCase();
}
