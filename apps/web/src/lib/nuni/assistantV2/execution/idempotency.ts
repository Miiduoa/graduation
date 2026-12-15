if (typeof window !== 'undefined') throw new Error('Server only');

import { createHash } from 'node:crypto';
import type { IdempotencyStrategy } from '../registry';

export type IdempotencyRecord = {
  result: unknown;
  /** Already-wrapped (signed) undo token, so a replay does not extend the undo window. */
  undoToken?: string;
  storedAt: number;
};

export type IdempotencyRecordInput = Omit<IdempotencyRecord, 'storedAt'>;

export interface IdempotencyStore {
  get(key: string): Promise<IdempotencyRecord | undefined>;
  set(key: string, record: IdempotencyRecordInput): Promise<void>;
}

export type MemoryIdempotencyStoreOptions = {
  /** Default 15 minutes. */
  ttlMs?: number;
  /** Default 1000 entries; the least recently used entry is evicted first. */
  maxEntries?: number;
  now?: () => number;
};

type Entry = { record: IdempotencyRecord; expiresAt: number };

/**
 * Process-local store. This only protects a single Node process; real durability must come
 * from the API or data layer honouring the key we pass to the handler.
 */
export class MemoryIdempotencyStore implements IdempotencyStore {
  private readonly entries = new Map<string, Entry>();
  private readonly ttlMs: number;
  private readonly maxEntries: number;
  private readonly now: () => number;

  constructor(options: MemoryIdempotencyStoreOptions = {}) {
    this.ttlMs = options.ttlMs ?? 15 * 60 * 1000;
    this.maxEntries = options.maxEntries ?? 1000;
    this.now = options.now ?? Date.now;
    if (!(this.ttlMs > 0)) throw new RangeError('ttlMs must be positive');
    if (!Number.isInteger(this.maxEntries) || this.maxEntries < 1) {
      throw new RangeError('maxEntries must be a positive integer');
    }
  }

  get size(): number {
    return this.entries.size;
  }

  async get(key: string): Promise<IdempotencyRecord | undefined> {
    const entry = this.entries.get(key);
    if (!entry) return undefined;
    if (this.now() >= entry.expiresAt) {
      this.entries.delete(key);
      return undefined;
    }
    // Touch: Map keeps insertion order, so re-inserting makes this the most recent entry.
    this.entries.delete(key);
    this.entries.set(key, entry);
    return entry.record;
  }

  async set(key: string, record: IdempotencyRecordInput): Promise<void> {
    const storedAt = this.now();
    this.entries.delete(key);
    this.entries.set(key, { record: { ...record, storedAt }, expiresAt: storedAt + this.ttlMs });
    while (this.entries.size > this.maxEntries) {
      const oldest = this.entries.keys().next();
      if (oldest.done) break;
      this.entries.delete(oldest.value);
    }
  }

  clear(): void {
    this.entries.clear();
  }
}

export type IdempotencyKeyInput = {
  userId: string;
  actionId: string;
  argsHash: string;
  runId: string;
  stepId: string;
};

function digest(label: string, parts: readonly string[]): string {
  return createHash('sha256').update(JSON.stringify([label, ...parts])).digest('hex');
}

/**
 * Stable, sha256-based keys. Every key is scoped to the user and the exact arguments.
 *
 * - none:          no key (R0 reads only).
 * - mutationId:    one key per run step: the step's mutation id, passed to the API for de-duplication.
 * - derived:       same inputs, separate domain; handlers derive sub-keys from it
 *                  (for example `${key}:quote`, `${key}:order`) for two-phase APIs.
 * - natural:       independent of run and step: the same user doing the same thing yields the same
 *                  key, for actions that are naturally idempotent (join group, mark read).
 * - client-doc-id: 32 hex chars, usable as a Firestore document id so creates become
 *                  "create if absent" instead of an auto-id add.
 */
export function deriveIdempotencyKey(
  strategy: IdempotencyStrategy,
  input: IdempotencyKeyInput,
): string | undefined {
  const { userId, actionId, argsHash, runId, stepId } = input;
  switch (strategy) {
    case 'none':
      return undefined;
    case 'mutationId':
      return digest('mutationId', [userId, actionId, runId, stepId, argsHash]);
    case 'derived':
      return digest('derived', [userId, actionId, runId, stepId, argsHash]);
    case 'natural':
      return digest('natural', [userId, actionId, argsHash]);
    case 'client-doc-id':
      return digest('client-doc-id', [userId, actionId, runId, stepId, argsHash]).slice(0, 32);
    default: {
      const unreachable: never = strategy;
      throw new Error(`Unknown idempotency strategy: ${String(unreachable)}`);
    }
  }
}
