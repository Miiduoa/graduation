// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { issueConfirmation } from './confirmation';
import { MAX_RUN_TOKEN_LENGTH, openRunState, sealRunState } from './runToken';
import { ExecutionError } from './types';
import type { RunState } from './types';

const SECRET = 'run-token-test-secret';
const NOW = 1_700_000_000_000;
const BINDING = { userId: 'acct-1', schoolId: 'pu' };

const state: RunState = {
  runId: 'run-1',
  plan: {
    runId: 'run-1',
    steps: [
      { stepId: 's1', actionId: 'personal_event_create', args: { title: '讀書' } },
      { stepId: 's2', actionId: 'club_post_publish', args: { text: 'hi' }, dependsOn: ['s1'] },
    ],
  },
  cursor: 1,
  completed: { s1: { id: 'evt-1' } },
};

function codeOf(run: () => unknown): string {
  try {
    run();
  } catch (error) {
    if (error instanceof ExecutionError) return error.code;
    throw error;
  }
  throw new Error('expected an error');
}

describe('run tokens', () => {
  it('round-trips a run state', () => {
    const token = sealRunState(state, BINDING, SECRET, NOW);
    expect(token).toMatch(/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
    expect(openRunState(token, BINDING, SECRET, NOW + 1000)).toEqual(state);
  });

  it('is bound to the user and the school', () => {
    const token = sealRunState(state, BINDING, SECRET, NOW);
    expect(codeOf(() => openRunState(token, { ...BINDING, userId: 'acct-2' }, SECRET, NOW))).toBe('run_token_invalid');
    expect(codeOf(() => openRunState(token, { ...BINDING, schoolId: 'other' }, SECRET, NOW))).toBe('run_token_invalid');
  });

  it('expires after the ttl', () => {
    const token = sealRunState(state, BINDING, SECRET, NOW, 1000);
    expect(openRunState(token, BINDING, SECRET, NOW + 999)).toEqual(state);
    expect(codeOf(() => openRunState(token, BINDING, SECRET, NOW + 1000))).toBe('run_token_expired');
    const defaultTtl = sealRunState(state, BINDING, SECRET, NOW);
    expect(codeOf(() => openRunState(defaultTtl, BINDING, SECRET, NOW + 15 * 60 * 1000))).toBe('run_token_expired');
  });

  it('rejects tampering, other secrets and other token kinds', () => {
    const token = sealRunState(state, BINDING, SECRET, NOW);
    const [body, signature] = token.split('.') as [string, string];
    const flipped = `${body.slice(0, -1)}${body.endsWith('A') ? 'B' : 'A'}.${signature}`;
    expect(codeOf(() => openRunState(flipped, BINDING, SECRET, NOW))).toBe('run_token_invalid');
    const badSig = `${body}.${signature.slice(0, -1)}${signature.endsWith('A') ? 'B' : 'A'}`;
    expect(codeOf(() => openRunState(badSig, BINDING, SECRET, NOW))).toBe('run_token_invalid');
    expect(codeOf(() => openRunState(token, BINDING, 'another-secret', NOW))).toBe('run_token_invalid');
    const confirmation = issueConfirmation(
      { userId: 'acct-1', runId: 'run-1', stepId: 's1', actionId: 'a', argsHash: 'h', issuedAt: NOW },
      SECRET,
    );
    expect(codeOf(() => openRunState(confirmation, BINDING, SECRET, NOW))).toBe('run_token_invalid');
  });

  it('rejects malformed and oversized input', () => {
    for (const bad of [undefined, null, 42, '', 'abc', 'a.b.c', '.x', 'x.', 'a'.repeat(MAX_RUN_TOKEN_LENGTH + 1)]) {
      expect(codeOf(() => openRunState(bad, BINDING, SECRET, NOW))).toBe('run_token_invalid');
    }
  });

  it('refuses to seal a state larger than the cap', () => {
    const big: RunState = { ...state, completed: { s1: 'x'.repeat(MAX_RUN_TOKEN_LENGTH) } };
    expect(codeOf(() => sealRunState(big, BINDING, SECRET, NOW))).toBe('run_state_too_large');
  });
});
