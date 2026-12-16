if (typeof window !== 'undefined') throw new Error('Server only');

import { createHmac } from 'node:crypto';
import type { Model } from '../contracts';
// The existing provider module; its file name predates this engine.
import { createProviderModel, withProviderSession } from '../groq';
import { createLogAuditSink } from './audit';
import type { AuditSink } from './audit';
import { createHandlerRegistry } from './handlers';
import { MemoryIdempotencyStore } from './idempotency';
import { RateLimiter } from './rateLimit';
import type { ActionHandler } from './types';

/**
 * Process-wide execution singletons.
 *
 * Idempotency records, rate limits and the undo replay guard live only in this Node process.
 * With several machines each keeps its own memory, and a restart forgets everything. Domain
 * handlers must therefore also be idempotent on their own (compare-and-swap revisions, natural
 * keys, or honouring the idempotency key passed to the API) so a replay never duplicates a write.
 */
export type ExecutionRuntime = {
  store: MemoryIdempotencyStore;
  limiter: RateLimiter;
  /** Question planning budget, separate from the per-risk action budget. */
  planLimiter: RateLimiter;
  audit: AuditSink;
  handlers: ReadonlyMap<string, ActionHandler>;
};

let runtime: ExecutionRuntime | undefined;
let model: Model | undefined;

/** Audit pseudonyms use their own key domain derived from the server secret. */
function auditActorSecret(secret: string): string {
  return createHmac('sha256', secret).update('assistant.audit.actor.v1').digest('hex');
}

export function executionRuntime(secret: string): ExecutionRuntime {
  if (runtime) return runtime;
  if (!secret) throw new Error('A server secret is required');
  runtime = {
    store: new MemoryIdempotencyStore(),
    limiter: new RateLimiter(),
    planLimiter: new RateLimiter({ rules: { R0: { limit: 12, windowMs: 60_000 } } }),
    audit: createLogAuditSink(
      (event, fields) => console.info(JSON.stringify({ event, version: 2, ...fields })),
      { actorSecret: auditActorSecret(secret) },
    ),
    // Throws on the first request if a domain registered an invalid handler.
    handlers: createHandlerRegistry(process.env),
  };
  return runtime;
}

export function plannerModel(): Model {
  model ??= createProviderModel();
  return model;
}

export function withPlannerSession<T>(
  work: () => Promise<T>,
  options: { deadlineAt: number; signal: AbortSignal },
): Promise<T> {
  return withProviderSession(work, options);
}
