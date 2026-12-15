// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { estimateTokens, type Message } from './contracts';
import {
  GEMINI_CHAT_URL,
  GROQ_URL,
  PROVIDER_ATTEMPT_MS,
  claimQuota,
  createProviderModel,
  emptyQuotaBucket,
  fallbackUrl,
  parseCompletion,
  providerReservation,
  refundQuota,
  resetProviderCircuits,
  settleQuota,
  withProviderSession,
} from './groq';
import { run } from './runner';
import { fixtureAdapter, fixtureBinding as binding, FIXTURE_NOW as now, FIXTURE_SECRET as secret } from './fixtures';

const groqKey = 'synthetic-provider-key';
const geminiKey = 'synthetic-gemini-key';

function hangUntilAbort(init?: RequestInit) {
  return new Promise<Response>((_, reject) => {
    const signal = init?.signal;
    if (!signal) {
      reject(new Error('missing-signal'));
      return;
    }
    if (signal.aborted) {
      reject(new Error('aborted'));
      return;
    }
    signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
  });
}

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
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const hits: string[] = [];
    const model = createProviderModel(async (url, init) => {
      hits.push(String(url));
      return hangUntilAbort(init);
    });
    const pending = model({
      messages: [{ role: 'user', content: '下一堂在哪' }],
      max_completion_tokens: 32,
      signal: new AbortController().signal,
    });
    const failed = pending.then(
      () => undefined,
      (error: unknown) => error,
    );
    vi.advanceTimersByTime(PROVIDER_ATTEMPT_MS);
    await expect(failed).resolves.toMatchObject({ code: 'PROVIDER_TIMEOUT' });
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

function stubGemini() {
  vi.stubEnv('CAMPUS_ASSISTANT_V2_GEMINI_API_KEY', geminiKey);
  vi.stubEnv('CAMPUS_ASSISTANT_V2_GEMINI_MODEL', 'gemini-3.8-flash');
}
function choice(content: string) {
  return { choices: [{ message: { role: 'assistant', content }, finish_reason: 'stop' }] };
}
function geminiAsk(
  model: ReturnType<typeof createProviderModel>,
  max_completion_tokens: number,
) {
  return model({
    messages: [{ role: 'user', content: '下一堂在哪' }],
    max_completion_tokens,
    signal: new AbortController().signal,
  });
}
function reservationFromPayload(payload: Record<string, unknown>): number {
  return providerReservation({
    messages: payload.messages as Message[],
    tools: payload.tools as Parameters<typeof providerReservation>[0]['tools'],
    max_completion_tokens: Number(payload.max_completion_tokens),
    signal: new AbortController().signal,
  });
}

describe('assistant v2 usage settlement', () => {
  it('marks missing usage as reservation and does not treat the prompt estimate as measured', () => {
    const parsed = parseCompletion(JSON.stringify(choice('OK')), 40);
    expect(parsed.usageSource).toBe('reservation');
    expect(parsed.usage).toEqual({
      prompt_tokens: 40,
      completion_tokens: 4,
      total_tokens: 44,
    });
  });

  it('marks incomplete usage as reservation when total does not equal prompt plus completion', () => {
    const parsed = parseCompletion(
      JSON.stringify({
        ...choice('OK'),
        usage: { prompt_tokens: 10, completion_tokens: 4, total_tokens: 99 },
      }),
      40,
    );
    expect(parsed.usageSource).toBe('reservation');
    expect(parsed.usage.prompt_tokens).toBe(40);
  });

  it('keeps complete provider usage and marks it as measured', () => {
    const parsed = parseCompletion(
      JSON.stringify({
        ...choice('OK'),
        usage: { prompt_tokens: 1400, completion_tokens: 1402, total_tokens: 2802 },
      }),
      40,
    );
    expect(parsed.usageSource).toBe('provider');
    expect(parsed.usage).toEqual({
      prompt_tokens: 1400,
      completion_tokens: 1402,
      total_tokens: 2802,
    });
  });

  it('keeps the reservation when Gemini omits usage so a second 3000-token claim is rejected', async () => {
    stubGemini();
    vi.stubEnv('CAMPUS_ASSISTANT_V2_GEMINI_MINUTE_TOKENS', '4000');
    const input = {
      messages: [{ role: 'user', content: '下一堂在哪' }],
      max_completion_tokens: 2800,
      signal: new AbortController().signal,
    };
    const reserved = providerReservation(input);
    expect(reserved).toBeGreaterThan(2500);
    expect(reserved * 2).toBeGreaterThan(4000);
    const hits: string[] = [];
    const model = createProviderModel(async (url) => {
      hits.push(String(url));
      return Response.json(choice('OK'));
    });
    const first = await model(input);
    expect(first.usageSource).toBe('reservation');
    expect(first.usage.prompt_tokens).toBe(
      Math.max(1, estimateTokens({ messages: input.messages })),
    );
    await expect(model(input)).rejects.toMatchObject({ code: 'LOCAL_QUOTA_EXCEEDED', status: 429 });
    expect(hits).toEqual([GEMINI_CHAT_URL]);
  });

  it('keeps the reservation when Gemini usage is incomplete so a second 3000-token claim is rejected', async () => {
    stubGemini();
    vi.stubEnv('CAMPUS_ASSISTANT_V2_GEMINI_MINUTE_TOKENS', '4000');
    const input = {
      messages: [{ role: 'user', content: '下一堂在哪' }],
      max_completion_tokens: 2800,
      signal: new AbortController().signal,
    };
    const hits: string[] = [];
    const model = createProviderModel(async (url) => {
      hits.push(String(url));
      return Response.json({
        ...choice('OK'),
        usage: { prompt_tokens: 10, completion_tokens: 4, total_tokens: 99 },
      });
    });
    const first = await model(input);
    expect(first.usageSource).toBe('reservation');
    await expect(model(input)).rejects.toMatchObject({ code: 'LOCAL_QUOTA_EXCEEDED', status: 429 });
    expect(hits).toEqual([GEMINI_CHAT_URL]);
  });

  it('settles complete Gemini usage of 2802 and still rejects a second 3000-token claim', async () => {
    stubGemini();
    vi.stubEnv('CAMPUS_ASSISTANT_V2_GEMINI_MINUTE_TOKENS', '4000');
    const input = {
      messages: [{ role: 'user', content: '下一堂在哪' }],
      max_completion_tokens: 2800,
      signal: new AbortController().signal,
    };
    const hits: string[] = [];
    const model = createProviderModel(async (url) => {
      hits.push(String(url));
      return Response.json({
        ...choice('OK'),
        usage: { prompt_tokens: 1400, completion_tokens: 1402, total_tokens: 2802 },
      });
    });
    const first = await model(input);
    expect(first.usageSource).toBe('provider');
    expect(first.usage.total_tokens).toBe(2802);
    await expect(model(input)).rejects.toMatchObject({ code: 'LOCAL_QUOTA_EXCEEDED', status: 429 });
    expect(hits).toEqual([GEMINI_CHAT_URL]);
  });

  it('credits complete Gemini usage of 500 so a later 3000-token claim still fits', async () => {
    stubGemini();
    vi.stubEnv('CAMPUS_ASSISTANT_V2_GEMINI_MINUTE_TOKENS', '4000');
    const small = {
      messages: [{ role: 'user', content: '下一堂在哪' }],
      max_completion_tokens: 2800,
      signal: new AbortController().signal,
    };
    const later = {
      messages: [{ role: 'user', content: '下一堂在哪' }],
      max_completion_tokens: 2800,
      signal: new AbortController().signal,
    };
    const hits: string[] = [];
    const model = createProviderModel(async (url) => {
      hits.push(String(url));
      return Response.json({
        ...choice('OK'),
        usage: { prompt_tokens: 200, completion_tokens: 300, total_tokens: 500 },
      });
    });
    const first = await geminiAsk(model, small.max_completion_tokens);
    expect(first.usageSource).toBe('provider');
    const second = await model(later);
    expect(second.usageSource).toBe('provider');
    expect(hits).toEqual([GEMINI_CHAT_URL, GEMINI_CHAT_URL]);
  });

  it('uses the same prompt estimate for Groq, Gemini and Workers AI when usage is missing', async () => {
    const input = {
      messages: [{ role: 'user', content: '下一堂在哪' }],
      max_completion_tokens: 32,
      signal: new AbortController().signal,
    };
    const expected = Math.max(1, estimateTokens({ messages: input.messages }));
    vi.stubEnv('GROQ_API_KEY', groqKey);
    const groq = createProviderModel(async () => Response.json(choice('OK')));
    const groqResult = await groq(input);
    expect(groqResult.usageSource).toBe('reservation');
    expect(groqResult.usage.prompt_tokens).toBe(expected);
    vi.unstubAllEnvs();
    stubGemini();
    const gemini = createProviderModel(async () => Response.json(choice('OK')));
    const geminiResult = await gemini(input);
    expect(geminiResult.usage.prompt_tokens).toBe(expected);
    vi.unstubAllEnvs();
    vi.stubEnv('CAMPUS_ASSISTANT_V2_FALLBACK_ACCOUNT_ID', 'acct_fallback_1');
    vi.stubEnv('CAMPUS_ASSISTANT_V2_FALLBACK_API_TOKEN', 'synthetic-fallback-token');
    const fallback = createProviderModel(async (url) => {
      expect(String(url)).toBe(fallbackUrl('acct_fallback_1'));
      return Response.json(choice('OK'));
    });
    const fallbackResult = await fallback(input);
    expect(fallbackResult.usage.prompt_tokens).toBe(expected);
    expect(fallbackResult.usageSource).toBe('reservation');
  });

  it('keeps Gemini reservations through the real runner when usage is missing', async () => {
    stubGemini();
    vi.stubEnv('CAMPUS_ASSISTANT_V2_GEMINI_MINUTE_TOKENS', '20000');
    vi.stubEnv('CAMPUS_ASSISTANT_V2_GEMINI_DAILY_TOKENS', '50000');
    const bodies: Record<string, unknown>[] = [];
    let geminiTurns = 0;
    const model = createProviderModel(async (_url, init) => {
      bodies.push(JSON.parse(String(init?.body)));
      geminiTurns++;
      if (geminiTurns < 3)
        return Response.json({
          choices: [
            {
              message: {
                role: 'assistant',
                content: null,
                extra_content: { google: { thought_signature: `sig-message-${geminiTurns}` } },
                thought_signature: `sig-top-${geminiTurns}`,
                tool_calls: [
                  {
                    id: `call_${geminiTurns}`,
                    type: 'function',
                    extra_content: { google: { thought_signature: `sig-tool-${geminiTurns}` } },
                    thought_signature: `sig-call-${geminiTurns}`,
                    function: { name: 'get_transit', arguments: '{"action":"campus"}' },
                  },
                ],
              },
              finish_reason: 'tool_calls',
            },
          ],
        });
      return Response.json(choice('請至公車頁確認。'));
    });
    const result = await withProviderSession(
      () =>
        run({
          question: '分析公車交通狀況並說明',
          history: [],
          binding,
          adapter: fixtureAdapter().adapter,
          secret,
          now,
          writes: true,
          signal: new AbortController().signal,
          log: () => {},
          model,
        }),
      { deadlineAt: Date.now() + 55000, signal: new AbortController().signal },
    );
    expect(result.answer).toContain('公車');
    expect(bodies.length).toBeGreaterThanOrEqual(3);
    const spent = bodies.reduce((sum, payload) => sum + reservationFromPayload(payload), 0);
    expect(spent).toBeGreaterThan(15 * bodies.length);
    const leftover = 20000 - spent;
    expect(leftover).toBeGreaterThan(0);
    await expect(
      model({
        messages: [{ role: 'user', content: '下一堂在哪' }],
        max_completion_tokens: leftover + 200,
        signal: new AbortController().signal,
      }),
    ).rejects.toMatchObject({ code: 'LOCAL_QUOTA_EXCEEDED', status: 429 });
  });
});
