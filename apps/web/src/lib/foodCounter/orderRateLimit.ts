const WINDOW_MS = 60_000;
const MAX_ORDERS_PER_ACCOUNT = 6;
const MAX_ORDERS_PER_IP = 20;
const MAX_KEYS = 4096;

function prune(keys: Map<string, number[]>, now: number) {
  const cutoff = now - WINDOW_MS;
  for (const [key, hits] of keys) {
    if ((hits[hits.length - 1] ?? -Infinity) > cutoff) break;
    keys.delete(key);
  }
}

function recentHits(keys: Map<string, number[]>, id: string, now: number): number[] {
  return (keys.get(id) ?? []).filter((stamp) => stamp > now - WINDOW_MS);
}

function record(keys: Map<string, number[]>, id: string, now: number, recent: number[]) {
  recent.push(now);
  keys.delete(id);
  keys.set(id, recent);
}

/** Process-local backpressure; the database still enforces the open-order limit. */
export function createOrderRateLimiter(maxAccounts = MAX_KEYS) {
  const accounts = new Map<string, number[]>();
  const ips = new Map<string, number[]>();
  let lastNow = -Infinity;

  return {
    allow(accountId: string, now: number, ip = 'unknown'): boolean {
      lastNow = Math.max(lastNow, now);
      prune(accounts, lastNow);
      prune(ips, lastNow);
      const accountHits = recentHits(accounts, accountId, lastNow);
      const ipKey = ip || 'unknown';
      const ipHits = recentHits(ips, ipKey, lastNow);
      if (accountHits.length >= MAX_ORDERS_PER_ACCOUNT || ipHits.length >= MAX_ORDERS_PER_IP) return false;
      if (!accounts.has(accountId) && accounts.size >= maxAccounts) return false;
      if (!ips.has(ipKey) && ips.size >= maxAccounts) return false;
      record(accounts, accountId, lastNow, accountHits);
      record(ips, ipKey, lastNow, ipHits);
      return true;
    },
    size: () => accounts.size,
    ipSize: () => ips.size,
  };
}
