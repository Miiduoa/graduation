const WINDOW_MS = 60_000;
const MAX_ORDERS = 6;
const MAX_ACCOUNTS = 4096;

/** Process-local backpressure; the database still enforces the open-order limit. */
export function createOrderRateLimiter(maxAccounts = MAX_ACCOUNTS) {
  const accounts = new Map<string, number[]>();
  let lastNow = -Infinity;

  return {
    allow(accountId: string, now: number): boolean {
      // Keep insertion order chronological even if the wall clock moves backwards.
      lastNow = Math.max(lastNow, now);
      const cutoff = lastNow - WINDOW_MS;
      // Entries are ordered by their most recent accepted request. Rejected
      // requests do not extend their lifetime or change their position.
      for (const [id, hits] of accounts) {
        if ((hits[hits.length - 1] ?? -Infinity) > cutoff) break;
        accounts.delete(id);
      }
      const recent = (accounts.get(accountId) ?? []).filter((stamp) => stamp > cutoff);
      if (recent.length >= MAX_ORDERS) return false;
      // Do not evict live accounts: doing so would reset their existing quota.
      if (!accounts.has(accountId) && accounts.size >= maxAccounts) return false;
      recent.push(lastNow);
      accounts.delete(accountId);
      accounts.set(accountId, recent);
      return true;
    },
    size: () => accounts.size,
  };
}
