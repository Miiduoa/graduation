// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { createCampusLoginHandoffStore, CAMPUS_LOGIN_HANDOFF_COLLECTION } from './campusLoginHandoff';
import type { RateLimitFirestore } from './loginRateLimit';

const state = 'b'.repeat(43);
const browserFlow = 'f'.repeat(43);
const handle = 'ps_' + 'a'.repeat(43);
const now = Date.parse('2026-12-04T00:00:00Z');

function fixture() {
  const rows = new Map<string, Record<string, unknown>>();
  let queue = Promise.resolve();
  const db: RateLimitFirestore = {
    doc: path => ({ path }),
    runTransaction: work => {
      const result = queue.then(() => work({
        get: async ref => ({ exists: rows.has(ref.path!), data: () => rows.get(ref.path!)! }),
        set: (ref, value, options) => rows.set(ref.path!, {
          ...(options?.merge ? rows.get(ref.path!) : {}), ...value,
        }),
      }));
      queue = result.then(() => {}, () => {});
      return result;
    },
  };
  return { rows, db, store: createCampusLoginHandoffStore(db) };
}

function attempt(f: ReturnType<typeof fixture>) {
  return [...f.rows].find(([key]) => /\/[0-9a-f]{64}$/.test(key))!;
}

describe('one-time campus login delivery ledger', () => {
  it('stores only hashes and expiry, and never persists the opaque session or browser state', async () => {
    const f = fixture();
    await f.store.begin(browserFlow, state, now);
    await f.store.create(state, handle, now + 60_000, browserFlow);
    const [key, value] = attempt(f);
    expect(key).toMatch(new RegExp(`^${CAMPUS_LOGIN_HANDOFF_COLLECTION}/[0-9a-f]{64}$`));
    expect(value).toEqual({ sessionHash: expect.stringMatching(/^[0-9a-f]{64}$/),
      browserHash: expect.stringMatching(/^[0-9a-f]{64}$/), consumed: false, expiresAt: new Date(now + 60_000) });
    expect(JSON.stringify([...f.rows])).not.toContain(handle);
    expect(JSON.stringify([...f.rows])).not.toContain(state);
    expect(JSON.stringify([...f.rows])).not.toContain(browserFlow);
  });

  it('accepts one transaction consumer and rejects replay without extending expiry', async () => {
    const f = fixture();
    await f.store.begin(browserFlow, state, now);
    await f.store.create(state, handle, now + 60_000, browserFlow);
    await f.store.consume(state, handle, now, browserFlow);
    await expect(f.store.consume(state, handle, now, browserFlow)).rejects.toMatchObject({ code: 'CAMPUS_LOGIN_EXPIRED' });
    expect(attempt(f)[1]).toMatchObject({ consumed: true, expiresAt: new Date(now + 60_000) });
  });

  it('allows only one simultaneous consumer of the same shared ledger entry', async () => {
    const f = fixture();
    await f.store.begin(browserFlow, state, now);
    await f.store.create(state, handle, now + 60_000, browserFlow);
    const results = await Promise.allSettled([
      f.store.consume(state, handle, now, browserFlow), f.store.consume(state, handle, now, browserFlow),
    ]);
    expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1);
    expect(results.filter(result => result.status === 'rejected')).toHaveLength(1);
  });

  it('does not consume an entry for a different handle, an expired entry, or a missing entry', async () => {
    const f = fixture();
    await f.store.begin(browserFlow, state, now);
    await f.store.create(state, handle, now + 60_000, browserFlow);
    await expect(f.store.consume(state, 'ps_' + 'c'.repeat(43), now, browserFlow)).rejects.toMatchObject({ code: 'CAMPUS_LOGIN_EXPIRED' });
    await expect(f.store.consume(state, handle, now + 60_000, browserFlow)).rejects.toMatchObject({ code: 'CAMPUS_LOGIN_EXPIRED' });
    await expect(f.store.consume('z'.repeat(43), handle, now, browserFlow)).rejects.toMatchObject({ code: 'CAMPUS_LOGIN_EXPIRED' });
    await expect(f.store.consume(state, handle, now, 'z'.repeat(43))).rejects.toMatchObject({ code: 'CAMPUS_LOGIN_EXPIRED' });
    expect(attempt(f)[1].consumed).toBe(false);
  });

  it('does not overwrite an existing handoff, even after it has been consumed', async () => {
    const f = fixture();
    await f.store.begin(browserFlow, state, now);
    await f.store.create(state, handle, now + 60_000, browserFlow);
    await f.store.consume(state, handle, now, browserFlow);
    await expect(f.store.create(state, handle, now + 120_000, browserFlow)).rejects.toMatchObject({ code: 'CAMPUS_LOGIN_EXPIRED' });
  });

  it('fails closed when the shared store cannot execute its transaction', async () => {
    const f = fixture();
    f.db.runTransaction = async () => { throw new Error('unavailable'); };
    await expect(f.store.consume(state, handle, now, browserFlow)).rejects.toThrow('unavailable');
    await expect(f.store.create(state, handle, now + 60_000, browserFlow)).rejects.toThrow('unavailable');
    await expect(f.store.begin(browserFlow, state, now)).rejects.toThrow('unavailable');
    await expect(f.store.claimDelivery(browserFlow, state, now)).rejects.toThrow('unavailable');
  });

  it('rejects an older completed authentication if another attempt became current', async () => {
    const f = fixture();
    await f.store.begin(browserFlow, state, now);
    await f.store.begin(browserFlow, 'z'.repeat(43), now);
    await expect(f.store.create(state, handle, now + 60_000, browserFlow))
      .rejects.toMatchObject({ code: 'CAMPUS_LOGIN_EXPIRED' });
  });

  it('does not let an older delayed begin overwrite a newer intent timestamp', async () => {
    const f = fixture();
    const newer = 'z'.repeat(43);
    await f.store.begin(browserFlow, newer, now + 100);
    await expect(f.store.begin(browserFlow, state, now)).rejects.toMatchObject({ code: 'SESSION_CHANGED' });
    await f.store.create(newer, handle, now + 60_100, browserFlow);
    await f.store.consume(newer, handle, now + 100, browserFlow);
    await f.store.claimDelivery(browserFlow, newer, now + 100);
  });

  it('retires an in-flight delivery when a newer state for this browser is registered', async () => {
    const f = fixture();
    await f.store.begin(browserFlow, state, now);
    await f.store.create(state, handle, now + 60_000, browserFlow);
    await f.store.consume(state, handle, now, browserFlow);
    const later = 'z'.repeat(43);
    await f.store.begin(browserFlow, later, now);
    await f.store.create(later, handle, now + 60_000, browserFlow);
    await f.store.consume(later, handle, now, browserFlow);
    await f.store.claimDelivery(browserFlow, later, now);
    await expect(f.store.claimDelivery(browserFlow, state, now)).rejects.toMatchObject({ code: 'SESSION_CHANGED' });
    await expect(f.store.claimDelivery(browserFlow, later, now)).rejects.toMatchObject({ code: 'SESSION_CHANGED' });
  });

  it('does not invalidate an independent browser and cannot claim after expiry', async () => {
    const f = fixture();
    await f.store.begin(browserFlow, state, now);
    await f.store.create(state, handle, now + 60_000, browserFlow);
    await expect(f.store.claimDelivery(browserFlow, state, now)).rejects.toMatchObject({ code: 'SESSION_CHANGED' });
    await f.store.consume(state, handle, now, browserFlow);
    await f.store.begin('g'.repeat(43), 'z'.repeat(43), now);
    await f.store.claimDelivery(browserFlow, state, now);
    const later = 'z'.repeat(43);
    await f.store.begin(browserFlow, later, now);
    await f.store.create(later, handle, now + 60_000, browserFlow);
    await f.store.consume(later, handle, now, browserFlow);
    await expect(f.store.claimDelivery(browserFlow, later, now + 60_000)).rejects.toMatchObject({ code: 'SESSION_CHANGED' });
  });

  it('keeps two independent browser handoffs isolated through concurrent delivery', async () => {
    const f = fixture();
    const otherBrowser = 'g'.repeat(43);
    const otherState = 'z'.repeat(43);
    const otherHandle = 'ps_' + 'c'.repeat(43);
    await Promise.all([
      f.store.begin(browserFlow, state, now),
      f.store.begin(otherBrowser, otherState, now),
    ]);
    await Promise.all([
      f.store.create(state, handle, now + 60_000, browserFlow),
      f.store.create(otherState, otherHandle, now + 60_000, otherBrowser),
    ]);
    await Promise.all([
      f.store.consume(state, handle, now, browserFlow),
      f.store.consume(otherState, otherHandle, now, otherBrowser),
    ]);
    await expect(f.store.claimDelivery(otherBrowser, state, now)).rejects.toMatchObject({ code: 'SESSION_CHANGED' });
    await expect(f.store.claimDelivery(browserFlow, otherState, now)).rejects.toMatchObject({ code: 'SESSION_CHANGED' });
    await Promise.all([
      f.store.claimDelivery(browserFlow, state, now),
      f.store.claimDelivery(otherBrowser, otherState, now),
    ]);
    await expect(f.store.claimDelivery(browserFlow, state, now)).rejects.toMatchObject({ code: 'SESSION_CHANGED' });
    await expect(f.store.claimDelivery(otherBrowser, otherState, now)).rejects.toMatchObject({ code: 'SESSION_CHANGED' });
  });

  it('allows exactly one simultaneous delivery claim after consumption', async () => {
    const f = fixture();
    await f.store.begin(browserFlow, state, now);
    await f.store.create(state, handle, now + 60_000, browserFlow);
    await f.store.consume(state, handle, now, browserFlow);
    const claims = await Promise.allSettled([
      f.store.claimDelivery(browserFlow, state, now),
      f.store.claimDelivery(browserFlow, state, now),
    ]);
    expect(claims.filter(result => result.status === 'fulfilled')).toHaveLength(1);
    expect(claims.filter(result => result.status === 'rejected')).toEqual([
      expect.objectContaining({ reason: expect.objectContaining({ code: 'SESSION_CHANGED' }) }),
    ]);
  });
});
