if (typeof window !== 'undefined') throw new Error('Server only');

import type { ActionRisk } from '../registry';

export type RateRule = {
  /** Bucket capacity and the number of calls allowed per window. */
  limit: number;
  windowMs: number;
};

export type RateDecision = { allowed: true } | { allowed: false; retryAfterMs: number };

export const DEFAULT_RATE_RULES: Readonly<Record<ActionRisk, RateRule>> = {
  R0: { limit: 60, windowMs: 60_000 },
  R1: { limit: 20, windowMs: 60_000 },
  R2: { limit: 10, windowMs: 60_000 },
  R3: { limit: 3, windowMs: 60_000 },
};

export type RateLimiterOptions = {
  now?: () => number;
  /** Overrides per risk level. */
  rules?: Partial<Record<ActionRisk, RateRule>>;
  /** Extra per-action buckets, applied in addition to the risk bucket. */
  toolRules?: Record<string, RateRule>;
  /** Evicting a bucket resets that user to a full bucket; keep this comfortably large. */
  maxBuckets?: number;
};

type Bucket = { tokens: number; updatedAt: number };
type Entry = { key: string; rule: RateRule };

const EPSILON = 1e-9;

function assertRule(rule: RateRule, label: string): void {
  if (!Number.isFinite(rule.limit) || rule.limit <= 0 || !Number.isFinite(rule.windowMs) || rule.windowMs <= 0) {
    throw new RangeError(`Invalid rate rule for ${label}`);
  }
}

/**
 * Token buckets keyed by user + risk (and optionally user + action).
 * Process-local only: with several machines each one counts separately.
 */
export class RateLimiter {
  private readonly buckets = new Map<string, Bucket>();
  private readonly now: () => number;
  private readonly rules: Record<ActionRisk, RateRule>;
  private readonly toolRules: Record<string, RateRule>;
  private readonly maxBuckets: number;

  constructor(options: RateLimiterOptions = {}) {
    this.now = options.now ?? Date.now;
    this.rules = { ...DEFAULT_RATE_RULES, ...options.rules };
    this.toolRules = { ...options.toolRules };
    this.maxBuckets = options.maxBuckets ?? 10_000;
    for (const [risk, rule] of Object.entries(this.rules)) assertRule(rule, risk);
    for (const [tool, rule] of Object.entries(this.toolRules)) assertRule(rule, tool);
  }

  /** Would a call be allowed right now? Does not spend budget. */
  check(userId: string, risk: ActionRisk, actionId?: string): RateDecision {
    return this.evaluate(userId, risk, actionId, false);
  }

  /** Spend one call from every applicable bucket, or none if any bucket is empty. */
  consume(userId: string, risk: ActionRisk, actionId?: string): RateDecision {
    return this.evaluate(userId, risk, actionId, true);
  }

  private evaluate(
    userId: string,
    risk: ActionRisk,
    actionId: string | undefined,
    commit: boolean,
  ): RateDecision {
    const now = this.now();
    const entries: Entry[] = [{ key: `${userId}|risk|${risk}`, rule: this.rules[risk] }];
    const toolRule =
      actionId !== undefined && Object.prototype.hasOwnProperty.call(this.toolRules, actionId)
        ? this.toolRules[actionId]
        : undefined;
    if (actionId !== undefined && toolRule) {
      entries.push({ key: `${userId}|tool|${actionId}`, rule: toolRule });
    }

    const loaded = entries.map((entry) => ({ ...entry, bucket: this.refilled(entry, now) }));
    let retryAfterMs = 0;
    for (const { rule, bucket } of loaded) {
      if (bucket.tokens < 1 - EPSILON) {
        const wait = Math.ceil(((1 - bucket.tokens) * rule.windowMs) / rule.limit);
        retryAfterMs = Math.max(retryAfterMs, wait);
      }
    }
    if (retryAfterMs > 0) return { allowed: false, retryAfterMs };

    if (commit) {
      for (const { key, bucket } of loaded) {
        bucket.tokens -= 1;
        this.save(key, bucket);
      }
    }
    return { allowed: true };
  }

  private refilled({ key, rule }: Entry, now: number): Bucket {
    const existing = this.buckets.get(key);
    if (!existing) return { tokens: rule.limit, updatedAt: now };
    const elapsed = Math.max(0, now - existing.updatedAt);
    return {
      tokens: Math.min(rule.limit, existing.tokens + (elapsed * rule.limit) / rule.windowMs),
      updatedAt: now,
    };
  }

  private save(key: string, bucket: Bucket): void {
    this.buckets.delete(key);
    this.buckets.set(key, bucket);
    while (this.buckets.size > this.maxBuckets) {
      const oldest = this.buckets.keys().next();
      if (oldest.done) break;
      this.buckets.delete(oldest.value);
    }
  }
}
