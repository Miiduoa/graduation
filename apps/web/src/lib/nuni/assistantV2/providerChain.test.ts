// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  GEMINI_CHAT_URL,
  GROQ_URL,
  createProviderModel,
  fallbackUrl,
  formatProviderMessages,
  geminiModel,
  geminiReady,
  withProviderSession,
} from './groq';
import type { Message } from './contracts';

const usage = { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 };
const groqKey = 'synthetic-provider-key';
const geminiKey = 'synthetic-gemini-key';
const question = '學號 S123456789 下一堂在哪';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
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
function toolCompletion() {
  return {
    choices: [
      {
        message: {
          role: 'assistant',
          content: null,
          extra_content: { google: { thought_signature: 'sig-message' } },
          thought_signature: 'sig-top',
          leaked: 'should-not-replay',
          tool_calls: [
            {
              id: 'call_1',
              type: 'function',
              extra_content: { google: { thought_signature: 'sig-tool' } },
              thought_signature: 'sig-call',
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
function ask(model: ReturnType<typeof createProviderModel>, signal = new AbortController().signal) {
  return model({
    messages: [{ role: 'user', content: question }],
    max_completion_tokens: 32,
    signal,
  });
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

  it('does not switch provider in the same tool loop after the first success', async () => {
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
      await expect(ask(model)).rejects.toMatchObject({ code: 'PROVIDER_RATE_LIMITED' });
    });
    expect(hits).toEqual([GROQ_URL, GROQ_URL]);
  });
});
