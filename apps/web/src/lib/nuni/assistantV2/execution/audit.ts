if (typeof window !== 'undefined') throw new Error('Server only');

import { createHmac } from 'node:crypto';
import type { ActionRisk } from '../registry';

export type AuditOutcome = 'ok' | 'replay' | 'failed' | 'denied' | 'pending' | 'undone';

const OUTCOMES: ReadonlySet<string> = new Set(['ok', 'replay', 'failed', 'denied', 'pending', 'undone']);
const RISKS: ReadonlySet<string> = new Set(['R0', 'R1', 'R2', 'R3', 'unknown']);
const ERROR_CODE_PATTERN = /^[A-Za-z][A-Za-z0-9_.:-]{0,63}$/;

/** Everything the executor knows. Only the whitelisted subset ever reaches a sink output. */
export type AuditInput = {
  userId: string;
  runId: string;
  stepId: string;
  actionId: string;
  risk: ActionRisk | 'unknown';
  outcome: AuditOutcome;
  argsHash: string;
  confirmed: boolean;
  durationMs: number;
  errorCode?: string;
};

export type AuditRecord = {
  runId: string;
  stepId: string;
  actionId: string;
  risk: ActionRisk | 'unknown';
  outcome: AuditOutcome;
  argsHash: string;
  confirmed: boolean;
  durationMs: number;
  errorCode?: string;
  /** HMAC pseudonym of the user id. Never the raw id. */
  actor: string;
};

export interface AuditSink {
  record(input: AuditInput): void | Promise<void>;
}

export type AuditLogFn = (event: string, fields: Record<string, unknown>) => void;

export const AUDIT_EVENT = 'assistant.action';

function clip(value: unknown, max: number): string {
  return String(value ?? '').slice(0, max);
}

export function pseudonymizeActor(userId: string, secret: string): string {
  if (!secret) throw new Error('An audit secret is required');
  return createHmac('sha256', secret).update(`assistant.actor:${userId}`).digest('hex').slice(0, 24);
}

/**
 * Builds the output record from an explicit whitelist. Arguments, results, sessions and raw user
 * ids are never copied, even if a caller passes extra properties.
 */
export function buildAuditRecord(input: AuditInput, actorSecret: string): AuditRecord {
  const duration = Number.isFinite(input.durationMs) ? Math.max(0, Math.round(input.durationMs)) : 0;
  const record: AuditRecord = {
    runId: clip(input.runId, 128),
    stepId: clip(input.stepId, 128),
    actionId: clip(input.actionId, 128),
    risk: RISKS.has(input.risk) ? input.risk : 'unknown',
    outcome: OUTCOMES.has(input.outcome) ? input.outcome : 'failed',
    argsHash: clip(input.argsHash, 64),
    confirmed: input.confirmed === true,
    durationMs: duration,
    actor: pseudonymizeActor(input.userId, actorSecret),
  };
  if (input.errorCode !== undefined) {
    record.errorCode = ERROR_CODE_PATTERN.test(input.errorCode) ? input.errorCode : 'invalid_code';
  }
  return record;
}

/** Writes one structured 'assistant.action' record per call. */
export function createLogAuditSink(log: AuditLogFn, options: { actorSecret: string }): AuditSink {
  return {
    record(input) {
      log(AUDIT_EVENT, { ...buildAuditRecord(input, options.actorSecret) });
    },
  };
}

/** Keeps whitelisted records in memory. For tests. */
export class MemoryAuditSink implements AuditSink {
  readonly records: AuditRecord[] = [];

  constructor(private readonly actorSecret: string = 'memory-audit-secret') {}

  record(input: AuditInput): void {
    this.records.push(buildAuditRecord(input, this.actorSecret));
  }
}
