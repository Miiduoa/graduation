// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { MemoryIdempotencyStore, deriveIdempotencyKey } from './idempotency';

describe('MemoryIdempotencyStore', () => {
  it('stores and returns records', async () => {
    const clock = { t: 100 };
    const store = new MemoryIdempotencyStore({ now: () => clock.t });
    expect(await store.get('k')).toBeUndefined();
    await store.set('k', { result: { id: 1 }, undoToken: 'u' });
    expect(await store.get('k')).toEqual({ result: { id: 1 }, undoToken: 'u', storedAt: 100 });
  });

  it('expires entries after the ttl', async () => {
    const clock = { t: 0 };
    const store = new MemoryIdempotencyStore({ ttlMs: 1000, now: () => clock.t });
    await store.set('k', { result: 1 });
    clock.t = 999;
    expect(await store.get('k')).toBeDefined();
    clock.t = 1000;
    expect(await store.get('k')).toBeUndefined();
    expect(store.size).toBe(0);
  });

  it('does not extend expiry when an entry is read', async () => {
    const clock = { t: 0 };
    const store = new MemoryIdempotencyStore({ ttlMs: 1000, now: () => clock.t });
    await store.set('k', { result: 1 });
    clock.t = 999;
    expect(await store.get('k')).toBeDefined();
    clock.t = 1000;
    expect(await store.get('k')).toBeUndefined();
    expect(store.size).toBe(0);
  });

  it('evicts the least recently used entry beyond maxEntries', async () => {
    const store = new MemoryIdempotencyStore({ maxEntries: 2 });
    await store.set('a', { result: 'a' });
    await store.set('b', { result: 'b' });
    await store.get('a');
    await store.set('c', { result: 'c' });
    expect(await store.get('b')).toBeUndefined();
    expect(await store.get('a')).toBeDefined();
    expect(await store.get('c')).toBeDefined();
    expect(store.size).toBe(2);
  });

  it('rejects invalid options', () => {
    expect(() => new MemoryIdempotencyStore({ maxEntries: 0 })).toThrow();
    expect(() => new MemoryIdempotencyStore({ ttlMs: 0 })).toThrow();
  });
});

describe('deriveIdempotencyKey', () => {
  const input = { userId: 'u1', actionId: 'a1', argsHash: 'h1', runId: 'r1', stepId: 's1' };

  it('returns no key for "none"', () => {
    expect(deriveIdempotencyKey('none', input)).toBeUndefined();
  });

  it('is stable for identical input', () => {
    for (const strategy of ['mutationId', 'derived', 'natural', 'client-doc-id'] as const) {
      expect(deriveIdempotencyKey(strategy, input)).toBe(deriveIdempotencyKey(strategy, { ...input }));
    }
  });

  it('separates strategies from each other', () => {
    const keys = (['mutationId', 'derived', 'natural', 'client-doc-id'] as const).map((s) =>
      deriveIdempotencyKey(s, input),
    );
    expect(new Set(keys).size).toBe(4);
  });

  it('scopes run-based keys to user, run, step and arguments', () => {
    const base = deriveIdempotencyKey('mutationId', input);
    expect(deriveIdempotencyKey('mutationId', { ...input, userId: 'u2' })).not.toBe(base);
    expect(deriveIdempotencyKey('mutationId', { ...input, runId: 'r2' })).not.toBe(base);
    expect(deriveIdempotencyKey('mutationId', { ...input, stepId: 's2' })).not.toBe(base);
    expect(deriveIdempotencyKey('mutationId', { ...input, argsHash: 'h2' })).not.toBe(base);
  });

  it('natural keys ignore the run and step but not the user or arguments', () => {
    const base = deriveIdempotencyKey('natural', input);
    expect(deriveIdempotencyKey('natural', { ...input, runId: 'r2', stepId: 's9' })).toBe(base);
    expect(deriveIdempotencyKey('natural', { ...input, userId: 'u2' })).not.toBe(base);
    expect(deriveIdempotencyKey('natural', { ...input, argsHash: 'h2' })).not.toBe(base);
  });

  it('client-doc-id keys are 32 hex characters', () => {
    expect(deriveIdempotencyKey('client-doc-id', input)).toMatch(/^[0-9a-f]{32}$/);
  });
});
