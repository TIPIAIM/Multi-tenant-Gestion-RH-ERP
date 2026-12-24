export const SESSION_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

export function activeSessionFilter(now = new Date()) {
  return {
    revokedAt: null,
    expiresAt: { $gt: now },
    createdAt: { $gt: new Date(now.getTime() - SESSION_MAX_AGE_MS) },
  };
}

export function renewedSessionExpiration(createdAt: Date, rollingMs: number, now = Date.now()): Date {
  return new Date(Math.min(now + rollingMs, createdAt.getTime() + SESSION_MAX_AGE_MS));
}
