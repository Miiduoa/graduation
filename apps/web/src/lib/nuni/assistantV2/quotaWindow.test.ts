// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  GROQ_URL,
  PROVIDER_ATTEMPT_MS,
  claimQuota,
  createProviderModel,
  emptyQuotaBucket,
  refundQuota,
  resetProviderCircuits,
  settleQuota,
} from './groq';

const groqKey = 'synthetic-provider-key';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  resetProviderCircuits();
});

describe('assistant v2 quota windows', () => {
  it('settles actual usage in the same minute and day', () => {
    vi.stubEnv('CAMPUS_ASSISTANT_V2_GEMINI_MINUTE_TOKENS', '4000');
    const bucket = emptyQuotaBucket();
    const ticket = claimQuota(bucket, 'gemini', 0, 3000);
    expect(ticket).toEqual({ minute: 0, day: 0, reserved: 3000 });
    settleQuota(bucket, ticket!, 500);
    expect(bucket).toMatchObject({
      minute: 0,
      day: 0,
      requests: 1,
      tokens: 500,
      dailyRequests: 1,
      dailyTokens: 500,
    });
  });

  it('does not let a late settle from the previous minute credit the new window', () => {
    vi.stubEnv('CAMPUS_ASSISTANT_V2_GEMINI_MINUTE_TOKENS', '4000');
    const bucket = emptyQuotaBucket();
    const previous = claimQuota(bucket, 'gemini', 0, 3000);
    expect(previous).toBeDefined();
    const current = claimQuota(bucket, 'gemini', 60_000, 1000);
    expect(current).toEqual({ minute: 1, day: 0, reserved: 1000 });
    expect(bucket.tokens).toBe(1000);
    expect(bucket.requests).toBe(1);
    settleQuota(bucket, previous!, 500);
    expect(bucket.tokens).toBe(1000);
    expect(bucket.dailyTokens).toBe(1500);
    expect(claimQuota(bucket, 'gemini', 60_000, 4000)).toBeUndefined();
    expect(bucket.tokens).toBe(1000);
  });

  it('does not let a late refund from the previous minute clear the new window', () => {
    vi.stubEnv('CAMPUS_ASSISTANT_V2_GEMINI_MINUTE_TOKENS', '4000');
    const bucket = emptyQuotaBucket();
    const previous = claimQuota(bucket, 'gemini', 0, 3000);
    const current = claimQuota(bucket, 'gemini', 60_000, 1000);
    expect(current).toBeDefined();
    refundQuota(bucket, previous!);
    expect(bucket.requests).toBe(1);
    expect(bucket.tokens).toBe(1000);
    expect(bucket.dailyRequests).toBe(1);
    expect(bucket.dailyTokens).toBe(1000);
  });

  it('does not let a late settle or refund from the previous UTC day credit the new day', () => {
    vi.stubEnv('CAMPUS_ASSISTANT_V2_GEMINI_MINUTE_TOKENS', '100000');
    vi.stubEnv('CAMPUS_ASSISTANT_V2_GEMINI_DAILY_TOKENS', '5000');
    const bucket = emptyQuotaBucket();
    const previous = claimQuota(bucket, 'gemini', 0, 3000);
    const current = claimQuota(bucket, 'gemini', 86_400_000, 1000);
    expect(current).toEqual({ minute: 1440, day: 1, reserved: 1000 });
    expect(bucket.dailyTokens).toBe(1000);
    expect(bucket.dailyRequests).toBe(1);
    settleQuota(bucket, previous!, 500);
    expect(bucket.dailyTokens).toBe(1000);
    expect(bucket.tokens).toBe(1000);
    refundQuota(bucket, previous!);
    expect(bucket.dailyRequests).toBe(1);
    expect(bucket.dailyTokens).toBe(1000);
    expect(claimQuota(bucket, 'gemini', 86_400_000, 4500)).toBeUndefined();
  });

  it('keeps overlapping reservations on their own windows when two claims race across a minute', () => {
    vi.stubEnv('CAMPUS_ASSISTANT_V2_GEMINI_MINUTE_TOKENS', '4000');
    const bucket = emptyQuotaBucket();
    const first = claimQuota(bucket, 'gemini', 59_000, 3000);
    const second = claimQuota(bucket, 'gemini', 61_000, 1000);
    expect(first?.minute).toBe(0);
    expect(second?.minute).toBe(1);
    expect(bucket.tokens).toBe(1000);
    settleQuota(bucket, first!, 500);
    expect(bucket.tokens).toBe(1000);
    refundQuota(bucket, first!);
    expect(bucket.requests).toBe(1);
    expect(bucket.tokens).toBe(1000);
    settleQuota(bucket, second!, 400);
    expect(bucket.tokens).toBe(400);
    expect(bucket.requests).toBe(1);
  });

  it('does not refund a timed-out Groq attempt that already left the process', async () => {
    vi.stubEnv('GROQ_API_KEY', groqKey);
    vi.stubEnv('CAMPUS_ASSISTANT_V2_MINUTE_REQUESTS', '1');
    vi.useFakeTimers();
    const hits: string[] = [];
    const model = createProviderModel(async (url) => {
      hits.push(String(url));
      return new Promise(() => {});
    });
    const pending = model({
      messages: [{ role: 'user', content: '下一堂在哪' }],
      max_completion_tokens: 32,
      signal: new AbortController().signal,
    });
    const rejected = expect(pending).rejects.toMatchObject({ code: 'PROVIDER_TIMEOUT' });
    await vi.advanceTimersByTimeAsync(PROVIDER_ATTEMPT_MS);
    await rejected;
    await expect(
      model({
        messages: [{ role: 'user', content: '下一堂在哪' }],
        max_completion_tokens: 32,
        signal: new AbortController().signal,
      }),
    ).rejects.toMatchObject({ code: 'LOCAL_QUOTA_EXCEEDED', status: 429 });
    expect(hits).toEqual([GROQ_URL]);
  });

  it('does not refund a Groq 403 that already reached the provider', async () => {
    vi.stubEnv('GROQ_API_KEY', groqKey);
    vi.stubEnv('CAMPUS_ASSISTANT_V2_MINUTE_REQUESTS', '1');
    const hits: string[] = [];
    const model = createProviderModel(async (url) => {
      hits.push(String(url));
      return new Response('Access denied. Please check your network settings.', { status: 403 });
    });
    await expect(
      model({
        messages: [{ role: 'user', content: '下一堂在哪' }],
        max_completion_tokens: 8,
        signal: new AbortController().signal,
      }),
    ).rejects.toMatchObject({ code: 'PROVIDER_EGRESS_DENIED' });
    await expect(
      model({
        messages: [{ role: 'user', content: '下一堂在哪' }],
        max_completion_tokens: 8,
        signal: new AbortController().signal,
      }),
    ).rejects.toMatchObject({ code: 'LOCAL_QUOTA_EXCEEDED', status: 429 });
    expect(hits).toEqual([GROQ_URL]);
  });
});
