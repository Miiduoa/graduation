// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_CONFIRMATION_TTL_MS,
  canonicalJson,
  hashArgs,
  issueConfirmation,
  issueUndoToken,
  verifyConfirmation,
  verifyUndoToken,
} from './confirmation';

const SECRET = 'confirmation-test-secret';
const BASE = {
  userId: 'user-1',
  runId: 'run-1',
  stepId: 's1',
  actionId: 'club_post_publish',
  argsHash: hashArgs({ text: 'hello' }),
};

describe('hashArgs', () => {
  it('ignores key order at every depth', () => {
    expect(hashArgs({ a: 1, b: { c: 2, d: [1, { e: 3, f: 4 }] } })).toBe(
      hashArgs({ b: { d: [1, { f: 4, e: 3 }], c: 2 }, a: 1 }),
    );
  });

  it('changes when a value changes and keeps array order significant', () => {
    expect(hashArgs({ a: 1 })).not.toBe(hashArgs({ a: 2 }));
    expect(hashArgs({ a: [1, 2] })).not.toBe(hashArgs({ a: [2, 1] }));
  });

  it('omits undefined object values', () => {
    expect(canonicalJson({ a: 1, b: undefined })).toBe('{"a":1}');
  });

  it('returns a sha256 hex digest', () => {
    expect(hashArgs({})).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe('issueConfirmation / verifyConfirmation', () => {
  it('round-trips a valid token', () => {
    const token = issueConfirmation({ ...BASE, issuedAt: 1000 }, SECRET);
    expect(verifyConfirmation(token, BASE, SECRET, 1000)).toEqual({ ok: true });
  });

  it('does not put the raw user id in the token', () => {
    const token = issueConfirmation(BASE, SECRET);
    const payload = Buffer.from(token.split('.')[0] ?? '', 'base64url').toString('utf8');
    expect(payload).not.toContain('user-1');
  });

  it('expires after the default 5 minute ttl', () => {
    const token = issueConfirmation({ ...BASE, issuedAt: 1000 }, SECRET);
    expect(verifyConfirmation(token, BASE, SECRET, 1000 + DEFAULT_CONFIRMATION_TTL_MS - 1)).toEqual({ ok: true });
    expect(verifyConfirmation(token, BASE, SECRET, 1000 + DEFAULT_CONFIRMATION_TTL_MS)).toEqual({
      ok: false,
      error: 'expired',
    });
  });

  it('honours a custom ttl and rejects invalid ones', () => {
    const token = issueConfirmation({ ...BASE, issuedAt: 0, ttlMs: 10 }, SECRET);
    expect(verifyConfirmation(token, BASE, SECRET, 10)).toEqual({ ok: false, error: 'expired' });
    expect(() => issueConfirmation({ ...BASE, ttlMs: 0 }, SECRET)).toThrow();
  });

  it.each([
    ['userId', { userId: 'someone-else' }],
    ['runId', { runId: 'run-2' }],
    ['stepId', { stepId: 's2' }],
    ['actionId', { actionId: 'other_action' }],
    ['argsHash', { argsHash: hashArgs({ text: 'changed' }) }],
  ])('rejects a token whose %s does not match', (_field, change) => {
    const token = issueConfirmation({ ...BASE, issuedAt: 1000 }, SECRET);
    expect(verifyConfirmation(token, { ...BASE, ...change }, SECRET, 1000)).toEqual({
      ok: false,
      error: 'mismatch',
    });
  });

  it('rejects a token signed with another secret', () => {
    const token = issueConfirmation({ ...BASE, issuedAt: 1000 }, 'another-secret');
    expect(verifyConfirmation(token, BASE, SECRET, 1000)).toEqual({ ok: false, error: 'bad_signature' });
  });

  it('rejects a tampered signature', () => {
    const token = issueConfirmation({ ...BASE, issuedAt: 1000 }, SECRET);
    const tampered = token.slice(0, -1) + (token.endsWith('A') ? 'B' : 'A');
    expect(verifyConfirmation(tampered, BASE, SECRET, 1000)).toEqual({ ok: false, error: 'bad_signature' });
  });

  it('rejects a forged payload carrying the old signature', () => {
    const token = issueConfirmation({ ...BASE, issuedAt: 1000 }, SECRET);
    const [body, signature] = token.split('.');
    const payload = JSON.parse(Buffer.from(body ?? '', 'base64url').toString('utf8')) as { exp: number };
    payload.exp += 1_000_000;
    const forged = `${Buffer.from(JSON.stringify(payload)).toString('base64url')}.${signature}`;
    expect(verifyConfirmation(forged, BASE, SECRET, 1000)).toEqual({ ok: false, error: 'bad_signature' });
  });

  it.each(['', 'not-a-token', 'a.b.c', '.', 'abc.', '.abc'])('treats %j as malformed', (token) => {
    expect(verifyConfirmation(token, BASE, SECRET, 1000)).toEqual({ ok: false, error: 'malformed' });
  });

  it('treats non-string tokens as malformed', () => {
    expect(verifyConfirmation(undefined, BASE, SECRET, 1000)).toEqual({ ok: false, error: 'malformed' });
    expect(verifyConfirmation({ token: 'x' }, BASE, SECRET, 1000)).toEqual({ ok: false, error: 'malformed' });
  });

  it('requires a secret', () => {
    expect(() => issueConfirmation(BASE, '')).toThrow();
    expect(() => verifyConfirmation('a.b', BASE, '', 0)).toThrow();
  });

  it('does not accept an undo token as a confirmation', () => {
    const undo = issueUndoToken({ ...BASE, inner: 'x', issuedAt: 1000 }, SECRET);
    expect(verifyConfirmation(undo, BASE, SECRET, 1000)).toEqual({ ok: false, error: 'bad_signature' });
  });
});

describe('undo tokens', () => {
  const claims = { ...BASE, inner: 'handler-token', issuedAt: 5000 };

  it('round-trips the claims', () => {
    const token = issueUndoToken(claims, SECRET);
    expect(verifyUndoToken(token, { userId: 'user-1', actionId: BASE.actionId }, SECRET)).toEqual({
      ok: true,
      runId: 'run-1',
      stepId: 's1',
      argsHash: BASE.argsHash,
      inner: 'handler-token',
      issuedAt: 5000,
    });
  });

  it('rejects other users, other actions and forged tokens', () => {
    const token = issueUndoToken(claims, SECRET);
    expect(verifyUndoToken(token, { userId: 'user-2', actionId: BASE.actionId }, SECRET)).toEqual({
      ok: false,
      error: 'mismatch',
    });
    expect(verifyUndoToken(token, { userId: 'user-1', actionId: 'other' }, SECRET)).toEqual({
      ok: false,
      error: 'mismatch',
    });
    expect(verifyUndoToken(token, { userId: 'user-1', actionId: BASE.actionId }, 'nope')).toEqual({
      ok: false,
      error: 'bad_signature',
    });
    expect(verifyUndoToken('garbage', { userId: 'user-1', actionId: BASE.actionId }, SECRET)).toEqual({
      ok: false,
      error: 'malformed',
    });
  });
});
