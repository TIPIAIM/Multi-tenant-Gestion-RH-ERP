// Only coarse, non-identifying device families are retained in the security journal.
export function deviceLabel(agent?: string): string {
  const ua = (agent ?? "").slice(0, 500);
  const os = /iPhone|iPad|iPod/i.test(ua) ? "iOS" : /Android/i.test(ua) ? "Android" : /Windows/i.test(ua) ? "Windows" : /Macintosh|Mac OS/i.test(ua) ? "macOS" : /Linux/i.test(ua) ? "Linux" : "Appareil inconnu";
  const browser = /Edg(e|A|iOS)?\//i.test(ua) ? "Edge" : /OPR\/|Opera/i.test(ua) ? "Opera" : /Firefox\/|FxiOS\//i.test(ua) ? "Firefox" : /Chrome\/|CriOS\//i.test(ua) ? "Chrome" : /Safari\//i.test(ua) ? "Safari" : "Navigateur inconnu";
  return `${os} · ${browser}`;
}
export function isUnusualDevice(previous: string | undefined, current: string): boolean {
  return Boolean(previous && !/inconnu/i.test(previous) && !/inconnu/i.test(current) && previous !== current);
}
