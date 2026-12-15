// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { DEFAULT_RATE_RULES, RateLimiter } from './rateLimit';

function setup(options: ConstructorParameters<typeof RateLimiter>[0] = {}) {
  const clock = { t: 0 };
  const limiter = new RateLimiter({ now: () => clock.t, ...options });
  return { clock, limiter };
}

describe('RateLimiter', () => {
  it('uses the documented per-risk defaults', () => {
    expect(DEFAULT_RATE_RULES.R0.limit).toBe(60);
    expect(DEFAULT_RATE_RULES.R1.limit).toBe(20);
    expect(DEFAULT_RATE_RULES.R2.limit).toBe(10);
    expect(DEFAULT_RATE_RULES.R3.limit).toBe(3);
  });

  it('allows up to the limit and then blocks with a retry hint', () => {
    const { limiter } = setup();
    for (let i = 0; i < 3; i += 1) expect(limiter.consume('u1', 'R3')).toEqual({ allowed: true });
    expect(limiter.consume('u1', 'R3')).toEqual({ allowed: false, retryAfterMs: 20_000 });
  });

  it('refills over time', () => {
    const { limiter, clock } = setup();
    for (let i = 0; i < 3; i += 1) limiter.consume('u1', 'R3');
    clock.t = 19_999;
    expect(limiter.consume('u1', 'R3').allowed).toBe(false);
    clock.t = 20_000;
    expect(limiter.consume('u1', 'R3').allowed).toBe(true);
    expect(limiter.consume('u1', 'R3').allowed).toBe(false);
  });

  it('never refills beyond capacity', () => {
    const { limiter, clock } = setup();
    limiter.consume('u1', 'R3');
    clock.t = 10 * 60_000;
    for (let i = 0; i < 3; i += 1) expect(limiter.consume('u1', 'R3').allowed).toBe(true);
    expect(limiter.consume('u1', 'R3').allowed).toBe(false);
  });

  it('keeps users and risk levels separate', () => {
    const { limiter } = setup();
    for (let i = 0; i < 3; i += 1) limiter.consume('u1', 'R3');
    expect(limiter.consume('u1', 'R3').allowed).toBe(false);
    expect(limiter.consume('u2', 'R3').allowed).toBe(true);
    expect(limiter.consume('u1', 'R2').allowed).toBe(true);
  });

  it('check does not spend budget', () => {
    const { limiter } = setup({ rules: { R2: { limit: 1, windowMs: 60_000 } } });
    for (let i = 0; i < 5; i += 1) expect(limiter.check('u1', 'R2').allowed).toBe(true);
    expect(limiter.consume('u1', 'R2').allowed).toBe(true);
    expect(limiter.check('u1', 'R2').allowed).toBe(false);
  });

  it('applies per-tool overrides on top of the risk bucket', () => {
    const { limiter } = setup({ toolRules: { club_post_publish: { limit: 1, windowMs: 60_000 } } });
    expect(limiter.consume('u1', 'R2', 'club_post_publish').allowed).toBe(true);
    expect(limiter.consume('u1', 'R2', 'club_post_publish').allowed).toBe(false);
    expect(limiter.consume('u1', 'R2', 'other_action').allowed).toBe(true);
  });

  it('does not spend any bucket when one of them is empty', () => {
    const { limiter } = setup({
      rules: { R2: { limit: 2, windowMs: 60_000 } },
      toolRules: { club_post_publish: { limit: 1, windowMs: 60_000 } },
    });
    expect(limiter.consume('u1', 'R2', 'club_post_publish').allowed).toBe(true);
    expect(limiter.consume('u1', 'R2', 'club_post_publish').allowed).toBe(false);
    // The blocked attempt must not have used the second risk token.
    expect(limiter.consume('u1', 'R2', 'other_action').allowed).toBe(true);
    expect(limiter.consume('u1', 'R2', 'other_action').allowed).toBe(false);
  });

  it('rejects invalid rules', () => {
    expect(() => new RateLimiter({ rules: { R1: { limit: 0, windowMs: 1000 } } })).toThrow();
    expect(() => new RateLimiter({ toolRules: { x: { limit: 1, windowMs: 0 } } })).toThrow();
  });
});
