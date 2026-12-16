if (typeof window !== 'undefined') throw new Error('Server only');

import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { ExecutionError } from './types';
import type { RunState } from './types';

export const DEFAULT_RUN_TOKEN_TTL_MS = 15 * 60 * 1000;
export const MAX_RUN_TOKEN_LENGTH = 32 * 1024;
// Own signing domain: confirmation and undo tokens can never be replayed as run tokens.
const RUN_DOMAIN = 'run.v1';

export type RunTokenBinding = { userId: string; schoolId: string };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function requireSecret(secret: string): void {
  if (typeof secret !== 'string' || secret.length === 0) throw new Error('A signing secret is required');
}

function owner(binding: RunTokenBinding): string {
  return createHash('sha256')
    .update(JSON.stringify(['run-owner', binding.userId, binding.schoolId]))
    .digest('hex');
}

function sign(body: string, secret: string): string {
  return createHmac('sha256', secret).update(`${RUN_DOMAIN}:${body}`).digest('base64url');
}

function safeEqual(left: string, right: string): boolean {
  const a = Buffer.from(left, 'utf8');
  const b = Buffer.from(right, 'utf8');
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

function isStep(value: unknown): boolean {
  if (!isRecord(value)) return false;
  const dependsOn = value.dependsOn;
  return (
    typeof value.stepId === 'string' &&
    typeof value.actionId === 'string' &&
    isRecord(value.args) &&
    (dependsOn === undefined || (Array.isArray(dependsOn) && dependsOn.every((d) => typeof d === 'string')))
  );
}

function isRunState(value: unknown): value is RunState {
  if (!isRecord(value) || typeof value.runId !== 'string') return false;
  const plan = value.plan;
  const completed = value.completed;
  const cursor = value.cursor;
  if (!isRecord(plan) || !isRecord(completed)) return false;
  const steps = plan.steps;
  if (plan.runId !== value.runId || !Array.isArray(steps) || !steps.every(isStep)) return false;
  return typeof cursor === 'number' && Number.isInteger(cursor) && cursor >= 0 && cursor <= steps.length;
}

/**
 * Seals a run snapshot into an opaque, HMAC-signed token bound to the user and school.
 * The raw RunState never leaves the server any other way.
 */
export function sealRunState(
  state: RunState,
  binding: RunTokenBinding,
  secret: string,
  now: number,
  ttlMs: number = DEFAULT_RUN_TOKEN_TTL_MS,
): string {
  requireSecret(secret);
  if (!Number.isFinite(now)) throw new RangeError('now must be finite');
  if (!Number.isFinite(ttlMs) || ttlMs <= 0) throw new RangeError('ttlMs must be a positive number');
  let json: string;
  try {
    json = JSON.stringify({ k: 'run', o: owner(binding), st: state, iat: now, exp: now + ttlMs });
  } catch {
    throw new ExecutionError({ code: 'run_state_invalid', message: '執行紀錄無法保存' });
  }
  const body = Buffer.from(json, 'utf8').toString('base64url');
  const token = `${body}.${sign(body, secret)}`;
  if (token.length > MAX_RUN_TOKEN_LENGTH) {
    throw new ExecutionError({ code: 'run_state_too_large', message: '執行紀錄過大，無法接續' });
  }
  return token;
}

/** Opens a run token. Throws ExecutionError 'run_token_invalid' or 'run_token_expired'. */
export function openRunState(
  token: unknown,
  expected: RunTokenBinding,
  secret: string,
  now: number,
): RunState {
  requireSecret(secret);
  const invalid = () => new ExecutionError({ code: 'run_token_invalid', message: '執行憑證無效' });
  if (typeof token !== 'string' || token.length === 0 || token.length > MAX_RUN_TOKEN_LENGTH) throw invalid();
  const parts = token.split('.');
  if (parts.length !== 2) throw invalid();
  const [body, signature] = parts;
  if (!body || !signature) throw invalid();
  if (!safeEqual(signature, sign(body, secret))) throw invalid();
  let payload: unknown;
  try {
    payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
  } catch {
    throw invalid();
  }
  if (
    !isRecord(payload) ||
    payload.k !== 'run' ||
    typeof payload.o !== 'string' ||
    typeof payload.exp !== 'number' ||
    !Number.isFinite(payload.exp)
  ) {
    throw invalid();
  }
  if (!safeEqual(payload.o, owner(expected))) throw invalid();
  if (now >= payload.exp) {
    throw new ExecutionError({ code: 'run_token_expired', message: '執行憑證已過期，請重新開始', retryable: false });
  }
  if (!isRunState(payload.st)) throw invalid();
  return payload.st;
}
