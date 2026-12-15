// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  GEMINI_CHAT_URL,
  GROQ_URL,
  PROVIDER_ATTEMPT_MS,
  canConvertProviderHistory,
  createProviderModel,
  fallbackUrl,
  formatProviderMessages,
  geminiModel,
  geminiReady,
  lockedProviderKind,
  resetProviderCircuits,
  withProviderSession,
} from './groq';
import { bounded, type Message } from './contracts';
import { routeWithModel } from './modelRouting';
import { run } from './runner';
import { fixtureAdapter, fixtureBinding as binding, FIXTURE_NOW as now, FIXTURE_SECRET as secret } from './fixtures';

const usage = { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 };
const groqKey = 'synthetic-provider-key';
const geminiKey = 'synthetic-gemini-key';
const question = '學號 S123456789 下一堂在哪';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  resetProviderCircuits();
});

function stubGroq() {
  vi.stubEnv('GROQ_API_KEY', groqKey);
}
function stubGemini() {
  vi.stubEnv('CAMPUS_ASSISTANT_V2_GEMINI_API_KEY', geminiKey);
  vi.stubEnv('CAMPUS_ASSISTANT_V2_GEMINI_MODEL', 'gemini-3.8-flash');
}
function stubFallback() {
  vi.stubEnv('CAMPUS_ASSISTANT_V2_FALLBACK_ACCOUNT_ID', 'acct_fallback_1');
  vi.stubEnv('CAMPUS_ASSISTANT_V2_FALLBACK_API_TOKEN', 'synthetic-fallback-token');
}
function completion(content: string, extras?: Record<string, unknown>) {
  return {
    choices: [
      {
        message: { role: 'assistant', content, ...extras },
        finish_reason: 'stop',
      },
    ],
    usage,
  };
}
function toolCompletion(
  id = 'call_1',
  signatures: { message?: string; top?: string; tool?: string; call?: string } = {},
) {
  const messageSig = signatures.message ?? 'sig-message';
  const topSig = signatures.top ?? 'sig-top';
  const toolSig = signatures.tool ?? 'sig-tool';
  const callSig = signatures.call ?? 'sig-call';
  return {
    choices: [
      {
        message: {
          role: 'assistant',
          content: null,
          extra_content: { google: { thought_signature: messageSig } },
          thought_signature: topSig,
          leaked: 'should-not-replay',
          tool_calls: [
            {
              id,
              type: 'function',
              extra_content: { google: { thought_signature: toolSig } },
              thought_signature: callSig,
              unknown_field: 'drop-me',
              function: { name: 'get_transit', arguments: '{"action":"campus"}' },
            },
          ],
        },
        finish_reason: 'tool_calls',
      },
    ],
    usage,
  };
}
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
function ask(model: ReturnType<typeof createProviderModel>, signal = new AbortController().signal) {
  return model({
    messages: [{ role: 'user', content: question }],
    max_completion_tokens: 32,
    signal,
  });
}
function abortCode(error: unknown): string | undefined {
  if (!error || typeof error !== 'object' || !('code' in error)) return undefined;
  const code = error.code;
  return typeof code === 'string' ? code : undefined;
}

describe('assistant v2 provider chain', () => {
  it('calls Groq, then Gemini, then Cloudflare in that order', async () => {
    stubGroq();
    stubGemini();
    stubFallback();
    const hits: string[] = [];
    const model = createProviderModel(async (url) => {
      hits.push(String(url));
      if (String(url) === GROQ_URL) return new Response('rate', { status: 429 });
      if (String(url) === GEMINI_CHAT_URL) return new Response('busy', { status: 503 });
      expect(String(url)).toBe(fallbackUrl('acct_fallback_1'));
      return Response.json(completion('備援回答'));
    });
    const answered = await ask(model);
    expect(answered.message.content).toBe('備援回答');
    expect(hits).toEqual([GROQ_URL, GEMINI_CHAT_URL, fallbackUrl('acct_fallback_1')]);
  });

  it('skips Gemini when its key is missing even if the model env is set', async () => {
    stubGroq();
    stubFallback();
    vi.stubEnv('CAMPUS_ASSISTANT_V2_GEMINI_MODEL', 'gemini-3.8-flash');
    expect(geminiReady()).toBe(false);
    const hits: string[] = [];
    const model = createProviderModel(async (url) => {
      hits.push(String(url));
      if (String(url) === GROQ_URL) return new Response('blocked', { status: 403 });
      return Response.json(completion('備援回答'));
    });
    await ask(model);
    expect(hits).toEqual([GROQ_URL, fallbackUrl('acct_fallback_1')]);
    expect(hits.join()).not.toContain('generativelanguage.googleapis.com');
  });

  it('skips Groq without a key and uses Gemini next', async () => {
    stubGemini();
    stubFallback();
    const hits: string[] = [];
    const model = createProviderModel(async (url) => {
      hits.push(String(url));
      expect(String(url)).toBe(GEMINI_CHAT_URL);
      return Response.json(completion('gemini-ok'));
    });
    const answered = await ask(model);
    expect(answered.message.content).toBe('gemini-ok');
    expect(hits).toEqual([GEMINI_CHAT_URL]);
  });

  it('moves to the next provider on local quota, 429 and 5xx, and only then LOCAL_QUOTA_EXCEEDED', async () => {
    stubGroq();
    stubGemini();
    stubFallback();
    vi.stubEnv('CAMPUS_ASSISTANT_V2_MINUTE_REQUESTS', '1');
    vi.stubEnv('CAMPUS_ASSISTANT_V2_GEMINI_MINUTE_REQUESTS', '1');
    vi.stubEnv('CAMPUS_ASSISTANT_V2_FALLBACK_MINUTE_REQUESTS', '1');
    const hits: string[] = [];
    const model = createProviderModel(async (url) => {
      hits.push(String(url));
      return Response.json(completion('ok:' + String(url)));
    });
    expect((await ask(model)).message.content).toContain('api.groq.com');
    expect((await ask(model)).message.content).toContain('generativelanguage.googleapis.com');
    expect((await ask(model)).message.content).toContain('api.cloudflare.com');
    await expect(ask(model)).rejects.toMatchObject({ code: 'LOCAL_QUOTA_EXCEEDED', status: 429 });
    expect(hits).toEqual([GROQ_URL, GEMINI_CHAT_URL, fallbackUrl('acct_fallback_1')]);
  });

  it('failsover from Groq 429 to Gemini and from Gemini 5xx to Cloudflare', async () => {
    stubGroq();
    stubGemini();
    stubFallback();
    const hits: string[] = [];
    const model = createProviderModel(async (url) => {
      hits.push(String(url));
      if (String(url) === GROQ_URL) return new Response('limit', { status: 429, headers: { 'Retry-After': '7' } });
      if (String(url) === GEMINI_CHAT_URL) return new Response('down', { status: 502 });
      return Response.json(completion('cf-ok'));
    });
    expect((await ask(model)).message.content).toBe('cf-ok');
    expect(hits).toEqual([GROQ_URL, GEMINI_CHAT_URL, fallbackUrl('acct_fallback_1')]);
  });

  it('keeps today’s Groq then Cloudflare behaviour when Gemini is unset', async () => {
    stubGroq();
    stubFallback();
    const hits: string[] = [];
    const bodies: string[] = [];
    const model = createProviderModel(async (url, init) => {
      hits.push(String(url));
      bodies.push(String(init?.body));
      if (String(url) === GROQ_URL) return new Response('Access denied. Please check your network settings.', { status: 403 });
      return Response.json(completion('備援回答'));
    });
    const answered = await ask(model);
    expect(answered.message.content).toBe('備援回答');
    expect(hits).toEqual([GROQ_URL, fallbackUrl('acct_fallback_1')]);
    const groqBody = JSON.parse(bodies[0] || '{}');
    expect(groqBody.reasoning_effort).toBe('low');
    expect(groqBody.include_reasoning).toBe(false);
    expect(groqBody.model).toBe('openai/gpt-oss-120b');
    expect(JSON.stringify(hits)).not.toContain('generativelanguage');
  });

  it('does not send Groq-only fields to Gemini', async () => {
    stubGemini();
    let body = '';
    let authorization = '';
    const model = createProviderModel(async (url, init) => {
      expect(String(url)).toBe(GEMINI_CHAT_URL);
      body = String(init?.body);
      authorization = String((init?.headers as { Authorization?: string } | undefined)?.Authorization || '');
      return Response.json(completion('g'));
    });
    await ask(model);
    const payload = JSON.parse(body);
    expect(payload.model).toBe('gemini-3.8-flash');
    expect(payload.reasoning_effort).toBeUndefined();
    expect(payload.include_reasoning).toBeUndefined();
    expect(authorization).toBe('Bearer ' + geminiKey);
    expect(body).not.toContain(geminiKey);
  });

  it('does not failover a Groq 400 tool-format error', async () => {
    stubGroq();
    stubGemini();
    stubFallback();
    const hits: string[] = [];
    const model = createProviderModel(async (url) => {
      hits.push(String(url));
      return new Response('{"error":{"code":"invalid_request_error"}}', { status: 400 });
    });
    await expect(ask(model)).rejects.toMatchObject({ code: 'PROVIDER_BAD_REQUEST' });
    expect(hits).toEqual([GROQ_URL]);
  });

  it('logs which provider answered without keys or user content', async () => {
    stubGroq();
    const logs: string[] = [];
    vi.spyOn(console, 'info').mockImplementation((line) => {
      logs.push(String(line));
    });
    const model = createProviderModel(async () => Response.json(completion('密文不應入log')));
    await ask(model);
    const line = logs.find((item) => item.includes('provider.answered'));
    expect(line).toContain('"provider":"groq"');
    expect(logs.join()).not.toMatch(/synthetic-provider-key|S123456789|密文不應入log/);
  });

  it('keeps Gemini thought signatures on a tool-call round trip and strips unknown fields', async () => {
    stubGemini();
    const bodies: Record<string, unknown>[] = [];
    const gemini = geminiModel(async (_url, init) => {
      bodies.push(JSON.parse(String(init?.body)));
      if (bodies.length === 1) return Response.json(toolCompletion());
      return Response.json(completion('已依工具結果回答'));
    });
    const first = await gemini({
      messages: [{ role: 'user', content: question }],
      tools: [{ type: 'function', function: { name: 'get_transit' } }],
      tool_choice: 'auto',
      max_completion_tokens: 64,
      signal: new AbortController().signal,
    });
    expect(first.message.tool_calls?.[0]).toMatchObject({
      id: 'call_1',
      extra_content: { google: { thought_signature: 'sig-tool' } },
      thought_signature: 'sig-call',
    });
    expect(first.message.extra_content).toEqual({ google: { thought_signature: 'sig-message' } });
    expect(JSON.stringify(first.message)).not.toContain('should-not-replay');
    expect(JSON.stringify(first.message.tool_calls)).not.toContain('drop-me');
    const followUp: Message[] = [
      { role: 'user', content: question },
      first.message,
      {
        role: 'tool',
        tool_call_id: 'call_1',
        content: '{"route":"301"}',
        extra_content: { ignore: 'x' },
        leaked: 'nope',
      } as Message,
    ];
    const second = await gemini({
      messages: followUp,
      max_completion_tokens: 64,
      signal: new AbortController().signal,
    });
    expect(second.message.content).toBe('已依工具結果回答');
    const replayed = bodies[1]?.messages as Message[];
    const assistant = replayed.find((message) => message.tool_calls?.length);
    expect(assistant?.extra_content).toEqual({ google: { thought_signature: 'sig-message' } });
    expect(assistant?.thought_signature).toBe('sig-top');
    expect(assistant?.tool_calls?.[0]?.extra_content).toEqual({
      google: { thought_signature: 'sig-tool' },
    });
    expect(assistant?.tool_calls?.[0]?.thought_signature).toBe('sig-call');
    expect(JSON.stringify(replayed)).not.toContain('should-not-replay');
    expect(JSON.stringify(replayed)).not.toContain('drop-me');
    expect(JSON.stringify(replayed)).not.toContain('nope');
    const stripped = formatProviderMessages(followUp);
    expect(JSON.stringify(stripped)).not.toContain('sig-tool');
    expect(JSON.stringify(stripped)).not.toContain('extra_content');
  });

  it('converts Groq and Workers AI history, and Gemini history by stripping extras', () => {
    expect(canConvertProviderHistory('groq', 'fallback')).toBe(true);
    expect(canConvertProviderHistory('fallback', 'groq')).toBe(true);
    expect(canConvertProviderHistory('gemini', 'groq')).toBe(true);
    expect(canConvertProviderHistory('gemini', 'fallback')).toBe(true);
    expect(canConvertProviderHistory('groq', 'gemini')).toBe(false);
    expect(canConvertProviderHistory('fallback', 'gemini')).toBe(false);
  });

  it('failsovers Groq 429 and 5xx to Cloudflare mid tool-loop when Gemini is unset', async () => {
    stubGroq();
    stubFallback();
    for (const status of [429, 502]) {
      const hits: string[] = [];
      const model = createProviderModel(async (url) => {
        hits.push(String(url));
        if (hits.length === 1) return Response.json(completion('first'));
        if (String(url) === GROQ_URL) return new Response('limit', { status });
        return Response.json(completion('cf-ok'));
      });
      await withProviderSession(async () => {
        expect((await ask(model)).message.content).toBe('first');
        expect((await ask(model)).message.content).toBe('cf-ok');
      });
      expect(hits).toEqual([GROQ_URL, GROQ_URL, fallbackUrl('acct_fallback_1')]);
    }
  });

  it('failsovers a locked Groq timeout to Cloudflare mid tool-loop', async () => {
    stubGroq();
    stubFallback();
    vi.useFakeTimers();
    const hits: string[] = [];
    const model = createProviderModel(async (url, init) => {
      hits.push(String(url));
      if (hits.length === 1) return Response.json(completion('first'));
      if (String(url) === GROQ_URL) return hangUntilAbort(init);
      return Response.json(completion('cf-ok'));
    });
    await withProviderSession(
      async () => {
        expect((await ask(model)).message.content).toBe('first');
        const pending = ask(model);
        await vi.advanceTimersByTimeAsync(PROVIDER_ATTEMPT_MS);
        expect((await pending).message.content).toBe('cf-ok');
      },
      { deadlineAt: Date.now() + 55000, signal: new AbortController().signal },
    );
    expect(hits).toEqual([GROQ_URL, GROQ_URL, fallbackUrl('acct_fallback_1')]);
  });

  it('does not send Groq tool-loop history to Gemini after the first success', async () => {
    stubGroq();
    stubGemini();
    const hits: string[] = [];
    const model = createProviderModel(async (url) => {
      hits.push(String(url));
      if (hits.length === 1) return Response.json(completion('first'));
      if (String(url) === GROQ_URL) return new Response('limit', { status: 429 });
      return Response.json(completion('gemini-should-not-run'));
    });
    await withProviderSession(async () => {
      expect((await ask(model)).message.content).toBe('first');
      await expect(ask(model)).rejects.toMatchObject({ code: 'PROVIDER_HISTORY_INCOMPATIBLE' });
    });
    expect(hits).toEqual([GROQ_URL, GROQ_URL]);
  });

  it('failsovers Gemini 429 to Groq mid-loop and strips thought signatures', async () => {
    stubGroq();
    stubGemini();
    const hits: string[] = [];
    const bodies: string[] = [];
    let groqTurns = 0;
    let geminiTurns = 0;
    const model = createProviderModel(async (url, init) => {
      hits.push(String(url));
      bodies.push(String(init?.body));
      if (String(url) === GROQ_URL) {
        groqTurns++;
        if (groqTurns === 1) return new Response('limit', { status: 429 });
        return Response.json(completion('groq-ok'));
      }
      geminiTurns++;
      if (geminiTurns === 1) return Response.json(toolCompletion());
      return new Response('limit', { status: 429 });
    });
    await withProviderSession(async () => {
      const first = await model({
        messages: [{ role: 'user', content: question }],
        max_completion_tokens: 32,
        signal: new AbortController().signal,
      });
      expect(first.message.tool_calls?.[0]?.thought_signature).toBe('sig-call');
      const second = await model({
        messages: [
          { role: 'user', content: question },
          first.message,
          { role: 'tool', tool_call_id: 'call_1', content: '{"route":"301"}' },
        ],
        max_completion_tokens: 32,
        signal: new AbortController().signal,
      });
      expect(second.message.content).toBe('groq-ok');
    });
    expect(hits).toEqual([GROQ_URL, GEMINI_CHAT_URL, GEMINI_CHAT_URL, GROQ_URL]);
    const groqReplay = JSON.parse(bodies[3] || '{}');
    expect(JSON.stringify(groqReplay)).not.toContain('thought_signature');
    expect(JSON.stringify(groqReplay)).not.toContain('extra_content');
    expect(JSON.stringify(groqReplay)).not.toContain('sig-');
    expect(groqReplay.messages?.some((message: Message) => message.role === 'tool')).toBe(true);
  });

  it('failsovers a per-provider timeout from the remaining overall budget', async () => {
    stubGroq();
    stubGemini();
    vi.useFakeTimers();
    const hits: string[] = [];
    const model = createProviderModel(async (url, init) => {
      hits.push(String(url));
      if (String(url) === GROQ_URL) return hangUntilAbort(init);
      return Response.json(completion('gemini-ok'));
    });
    const pending = withProviderSession(() => ask(model), {
      deadlineAt: Date.now() + 55000,
      signal: new AbortController().signal,
    });
    await vi.advanceTimersByTimeAsync(PROVIDER_ATTEMPT_MS);
    expect((await pending).message.content).toBe('gemini-ok');
    expect(hits).toEqual([GROQ_URL, GEMINI_CHAT_URL]);
  });

  it('shortens a later provider attempt when the overall deadline is almost gone', async () => {
    stubGroq();
    stubGemini();
    vi.useFakeTimers();
    const hits: string[] = [];
    const abortedAt: number[] = [];
    const started = Date.now();
    const model = createProviderModel(async (url, init) => {
      hits.push(String(url));
      init?.signal?.addEventListener('abort', () => abortedAt.push(Date.now() - started), { once: true });
      return hangUntilAbort(init);
    });
    const pending = withProviderSession(() => ask(model), {
      deadlineAt: started + PROVIDER_ATTEMPT_MS + 2000,
      signal: new AbortController().signal,
    });
    const rejected = expect(pending).rejects.toMatchObject({ code: 'PROVIDER_ALL_FAILED' });
    await vi.advanceTimersByTimeAsync(PROVIDER_ATTEMPT_MS + 2000);
    await rejected;
    expect(hits).toEqual([GROQ_URL, GEMINI_CHAT_URL]);
    expect(abortedAt[0]).toBe(PROVIDER_ATTEMPT_MS);
    expect(abortedAt[1]).toBe(PROVIDER_ATTEMPT_MS + 2000);
  });

  it('aborts a routing timeout without failover or pinning the late provider', async () => {
    stubGroq();
    stubGemini();
    vi.useFakeTimers();
    const hits: string[] = [];
    const aborted: string[] = [];
    let groqCalls = 0;
    const model = createProviderModel(async (url, init) => {
      hits.push(String(url));
      init?.signal?.addEventListener('abort', () => aborted.push(String(url)), { once: true });
      if (String(url) === GROQ_URL) {
        groqCalls += 1;
        if (groqCalls === 1) return hangUntilAbort(init);
        return Response.json(completion('groq-ok'));
      }
      return Response.json(completion('gemini-ok'));
    });
    const root = new AbortController();
    await withProviderSession(
      async () => {
        const pending = bounded(
          (child) =>
            routeWithModel({
              question: '圖書館開到幾點',
              history: [],
              model,
              allowed: () => true,
              signal: child,
            }),
          root.signal,
          10,
        );
        const failed = pending.then(
          () => undefined,
          (error: unknown) => abortCode(error),
        );
        await vi.advanceTimersByTimeAsync(10);
        expect(['ABORTED', 'DEADLINE_EXCEEDED']).toContain(await failed);
        expect(hits).toEqual([GROQ_URL]);
        expect(aborted).toEqual([GROQ_URL]);
        expect(lockedProviderKind()).toBeUndefined();
        const answered = await model({
          messages: [{ role: 'user', content: question }],
          max_completion_tokens: 32,
          signal: root.signal,
        });
        expect(answered.message.content).toBe('groq-ok');
        expect(hits).toEqual([GROQ_URL, GROQ_URL]);
        expect(lockedProviderKind()).toBe('groq');
      },
      { deadlineAt: Date.now() + 55000, signal: root.signal },
    );
  });

  it('ignores a routing provider that finishes after the bound and does not pin it', async () => {
    stubGroq();
    stubGemini();
    vi.useFakeTimers();
    const hits: string[] = [];
    let groqCalls = 0;
    const model = createProviderModel(async (url) => {
      hits.push(String(url));
      if (String(url) === GROQ_URL) {
        groqCalls += 1;
        if (groqCalls === 1) {
          await new Promise((resolve) => setTimeout(resolve, 40));
          return Response.json(completion('late-groq'));
        }
        return Response.json(completion('groq-ok'));
      }
      return Response.json(completion('gemini-ok'));
    });
    const root = new AbortController();
    await withProviderSession(
      async () => {
        const pending = bounded(
          (child) =>
            routeWithModel({
              question: '圖書館開到幾點',
              history: [],
              model,
              allowed: () => true,
              signal: child,
            }),
          root.signal,
          10,
        );
        const failed = pending.then(
          () => undefined,
          (error: unknown) => abortCode(error),
        );
        await vi.advanceTimersByTimeAsync(10);
        expect(['ABORTED', 'DEADLINE_EXCEEDED']).toContain(await failed);
        expect(lockedProviderKind()).toBeUndefined();
        await vi.advanceTimersByTimeAsync(40);
        expect(lockedProviderKind()).toBeUndefined();
        const answered = await model({
          messages: [{ role: 'user', content: question }],
          max_completion_tokens: 32,
          signal: root.signal,
        });
        expect(answered.message.content).toBe('groq-ok');
        expect(hits).toEqual([GROQ_URL, GROQ_URL]);
        expect(lockedProviderKind()).toBe('groq');
      },
      { deadlineAt: Date.now() + 55000, signal: root.signal },
    );
  });

  it('still aborts routing when the root request is cancelled', async () => {
    stubGroq();
    stubGemini();
    const hits: string[] = [];
    const root = new AbortController();
    const model = createProviderModel(async (url, init) => {
      hits.push(String(url));
      root.abort();
      return hangUntilAbort(init);
    });
    await expect(
      withProviderSession(
        () =>
          routeWithModel({
            question: '圖書館開到幾點',
            history: [],
            model,
            allowed: () => true,
            signal: root.signal,
          }),
        { signal: root.signal },
      ),
    ).rejects.toMatchObject({ code: 'ABORTED' });
    expect(hits).toEqual([GROQ_URL]);
  });

  it('does not failover when the client aborts the request', async () => {
    stubGroq();
    stubGemini();
    stubFallback();
    const hits: string[] = [];
    const ac = new AbortController();
    const model = createProviderModel(async (url, init) => {
      hits.push(String(url));
      ac.abort();
      return hangUntilAbort(init);
    });
    await expect(
      withProviderSession(() => ask(model, ac.signal), { signal: ac.signal }),
    ).rejects.toMatchObject({ code: 'ABORTED' });
    expect(hits).toEqual([GROQ_URL]);
  });

  it('keeps the Cloudflare 403 circuit across provider instances', async () => {
    stubGroq();
    stubFallback();
    const hits: string[] = [];
    const fetcher: typeof fetch = async (url) => {
      hits.push(String(url));
      if (String(url) === GROQ_URL) return new Response('limit', { status: 429 });
      return new Response('no', { status: 403 });
    };
    const first = createProviderModel(fetcher);
    await expect(ask(first)).rejects.toMatchObject({ code: 'PROVIDER_ALL_FAILED' });
    expect(hits).toEqual([GROQ_URL, fallbackUrl('acct_fallback_1')]);
    hits.length = 0;
    const second = createProviderModel(fetcher);
    await expect(ask(second)).rejects.toMatchObject({ code: 'PROVIDER_ALL_FAILED' });
    expect(hits).toEqual([GROQ_URL]);
  });

  it('replays Gemini thought signatures through the real runner tool loop', async () => {
    stubGemini();
    const bodies: Record<string, unknown>[] = [];
    let geminiTurns = 0;
    const model = createProviderModel(async (_url, init) => {
      bodies.push(JSON.parse(String(init?.body)));
      geminiTurns++;
      if (geminiTurns === 1)
        return Response.json(
          toolCompletion('call_1', {
            message: 'sig-message-1',
            top: 'sig-top-1',
            tool: 'sig-tool-1',
            call: 'sig-call-1',
          }),
        );
      if (geminiTurns === 2)
        return Response.json(
          toolCompletion('call_2', {
            message: 'sig-message-2',
            top: 'sig-top-2',
            tool: 'sig-tool-2',
            call: 'sig-call-2',
          }),
        );
      return Response.json(completion('請至公車頁確認。'));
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
    expect(result.steps.filter((step) => step.name === 'get_transit').length).toBeGreaterThanOrEqual(2);
    expect(bodies.length).toBeGreaterThanOrEqual(3);
    const second = JSON.stringify(bodies[1]);
    expect(second).toContain('sig-message-1');
    expect(second).toContain('sig-top-1');
    expect(second).toContain('sig-tool-1');
    expect(second).toContain('sig-call-1');
    expect(second).toContain('thought_signature');
    expect(second).toContain('extra_content');
    expect(second).toContain('"role":"tool"');
    expect(second).not.toContain('<results trust="untrusted">');
    const third = JSON.stringify(bodies[2]);
    expect(third).toContain('sig-message-1');
    expect(third).toContain('sig-message-2');
    expect(third).toContain('sig-call-2');
  });
});
