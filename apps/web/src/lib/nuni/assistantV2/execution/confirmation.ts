if (typeof window !== 'undefined') throw new Error('Server only');

import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

export const DEFAULT_CONFIRMATION_TTL_MS = 5 * 60 * 1000;

const MAX_TOKEN_LENGTH = 16_384;
// Separate signing domains so a confirmation token can never be replayed as an undo token.
const CONFIRM_DOMAIN = 'confirm.v1';
const UNDO_DOMAIN = 'undo.v1';

export type ConfirmationError = 'expired' | 'mismatch' | 'bad_signature' | 'malformed';
export type ConfirmationVerification = { ok: true } | { ok: false; error: ConfirmationError };

export type ConfirmationBinding = {
  userId: string;
  runId: string;
  stepId: string;
  actionId: string;
  argsHash: string;
};

export type IssueConfirmationInput = ConfirmationBinding & {
  /** Defaults to 5 minutes. */
  ttlMs?: number;
  /** Epoch ms; defaults to Date.now(). Injectable for tests. */
  issuedAt?: number;
};

/** Deterministic JSON: object keys sorted recursively, undefined object values omitted. */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    const encoded = JSON.stringify(value);
    return encoded === undefined ? 'null' : encoded;
  }
  if (Array.isArray(value)) return `[${value.map((item) => canonicalJson(item)).join(',')}]`;
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record)
    .filter((key) => record[key] !== undefined)
    .sort();
  return `{${keys.map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`).join(',')}}`;
}

/** sha256 (hex) of the canonical JSON of the arguments. */
export function hashArgs(args: unknown): string {
  return createHash('sha256').update(canonicalJson(args)).digest('hex');
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function requireSecret(secret: string): void {
  if (typeof secret !== 'string' || secret.length === 0) {
    throw new Error('A signing secret is required');
  }
}

function digestUser(userId: string): string {
  return createHash('sha256').update(`user:${userId}`).digest('hex');
}

function sign(domain: string, body: string, secret: string): string {
  return createHmac('sha256', secret).update(`${domain}:${body}`).digest('base64url');
}

function safeEqual(left: string, right: string): boolean {
  const a = Buffer.from(left, 'utf8');
  const b = Buffer.from(right, 'utf8');
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

function seal(domain: string, payload: Record<string, unknown>, secret: string): string {
  const body = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  return `${body}.${sign(domain, body, secret)}`;
}

type Opened =
  | { ok: true; payload: Record<string, unknown> }
  | { ok: false; error: 'malformed' | 'bad_signature' };

function open(domain: string, token: unknown, secret: string): Opened {
  if (typeof token !== 'string' || token.length === 0 || token.length > MAX_TOKEN_LENGTH) {
    return { ok: false, error: 'malformed' };
  }
  const parts = token.split('.');
  const body = parts[0];
  const signature = parts[1];
  if (parts.length !== 2 || !body || !signature) return { ok: false, error: 'malformed' };
  if (!safeEqual(signature, sign(domain, body, secret))) return { ok: false, error: 'bad_signature' };
  let payload: unknown;
  try {
    payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
  } catch {
    return { ok: false, error: 'malformed' };
  }
  if (!isRecord(payload)) return { ok: false, error: 'malformed' };
  return { ok: true, payload };
}

/**
 * Issue a signed confirmation token (base64url payload "." base64url HMAC-SHA256).
 * The token binds user, run, step, action and the hash of the exact arguments shown on the card.
 * Confirmation only ever comes from a user-submitted token; model text never counts.
 */
export function issueConfirmation(input: IssueConfirmationInput, secret: string): string {
  requireSecret(secret);
  const ttlMs = input.ttlMs ?? DEFAULT_CONFIRMATION_TTL_MS;
  if (!Number.isFinite(ttlMs) || ttlMs <= 0) throw new RangeError('ttlMs must be a positive number');
  const issuedAt = input.issuedAt ?? Date.now();
  return seal(
    CONFIRM_DOMAIN,
    {
      k: 'confirm',
      u: digestUser(input.userId),
      r: input.runId,
      s: input.stepId,
      a: input.actionId,
      h: input.argsHash,
      iat: issuedAt,
      exp: issuedAt + ttlMs,
    },
    secret,
  );
}

export function verifyConfirmation(
  token: unknown,
  expected: ConfirmationBinding,
  secret: string,
  now: number = Date.now(),
): ConfirmationVerification {
  requireSecret(secret);
  const opened = open(CONFIRM_DOMAIN, token, secret);
  if (!opened.ok) return { ok: false, error: opened.error };
  const p = opened.payload;
  if (
    p.k !== 'confirm' ||
    typeof p.u !== 'string' ||
    typeof p.r !== 'string' ||
    typeof p.s !== 'string' ||
    typeof p.a !== 'string' ||
    typeof p.h !== 'string' ||
    typeof p.exp !== 'number' ||
    !Number.isFinite(p.exp)
  ) {
    return { ok: false, error: 'malformed' };
  }
  if (now >= p.exp) return { ok: false, error: 'expired' };
  if (
    p.u !== digestUser(expected.userId) ||
    p.r !== expected.runId ||
    p.s !== expected.stepId ||
    p.a !== expected.actionId ||
    p.h !== expected.argsHash
  ) {
    return { ok: false, error: 'mismatch' };
  }
  return { ok: true };
}

export type UndoTokenClaims = {
  userId: string;
  actionId: string;
  runId: string;
  stepId: string;
  argsHash: string;
  /** The handler's own opaque undo token. */
  inner: string;
  issuedAt: number;
};

export type UndoTokenError = Exclude<ConfirmationError, 'expired'>;

export type UndoTokenVerification =
  | { ok: true; runId: string; stepId: string; argsHash: string; inner: string; issuedAt: number }
  | { ok: false; error: UndoTokenError };

/** Wraps a handler undo token so the undo window and owner can be enforced by the server. */
export function issueUndoToken(claims: UndoTokenClaims, secret: string): string {
  requireSecret(secret);
  return seal(
    UNDO_DOMAIN,
    {
      k: 'undo',
      u: digestUser(claims.userId),
      a: claims.actionId,
      r: claims.runId,
      s: claims.stepId,
      h: claims.argsHash,
      t: claims.inner,
      at: claims.issuedAt,
    },
    secret,
  );
}

export function verifyUndoToken(
  token: unknown,
  expected: { userId: string; actionId: string },
  secret: string,
): UndoTokenVerification {
  requireSecret(secret);
  const opened = open(UNDO_DOMAIN, token, secret);
  if (!opened.ok) return { ok: false, error: opened.error };
  const p = opened.payload;
  if (
    p.k !== 'undo' ||
    typeof p.u !== 'string' ||
    typeof p.a !== 'string' ||
    typeof p.r !== 'string' ||
    typeof p.s !== 'string' ||
    typeof p.h !== 'string' ||
    typeof p.t !== 'string' ||
    typeof p.at !== 'number' ||
    !Number.isFinite(p.at)
  ) {
    return { ok: false, error: 'malformed' };
  }
  if (p.u !== digestUser(expected.userId) || p.a !== expected.actionId) {
    return { ok: false, error: 'mismatch' };
  }
  return { ok: true, runId: p.r, stepId: p.s, argsHash: p.h, inner: p.t, issuedAt: p.at };
}
