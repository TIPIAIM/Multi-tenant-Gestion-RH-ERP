/** Keep normal refresh cadence; reduce retries during outages / saturation.
 * Query errorUpdateCount is lifetime-scoped. Successful fetches immediately
 * restore the normal cadence; repeated errors never exceed one minute.
 */
export function notificationPollingInterval(
  state: { error: unknown; errorUpdateCount: number },
  normalMs: number,
): number | false {
  const status = (state.error as { response?: { status?: number } } | null)?.response?.status;
  if (status === 401 || status === 403) return false;
  if (!state.error) return normalMs;
  return Math.min(60_000, Math.max(15_000, normalMs * 2 ** Math.min(state.errorUpdateCount, 4)));
}
