// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { handleNuni } from '../api';
import { sealCookie, SESSION_COOKIE, sessionContext } from '../server';
import { issueRoute } from './actions';
import { createAdapter } from './adapter';
import type { ModelInput } from './contracts';
import { fixtureAdapter, FIXTURE_SECRET } from './fixtures';
import { acceptsStepStream, stepStreamResponse } from './stepStream';

const providerCall = vi.hoisted(() => vi.fn());
vi.mock('./adapter', async (importOriginal) => {
  const original = await importOriginal<typeof import('./adapter')>();
  return { ...original, createAdapter: vi.fn(original.createAdapter) };
});
vi.mock('./groq', async (importOriginal) => {
  const original = await importOriginal<typeof import('./groq')>();
  return {
    ...original,
    groqModel: () => (input: ModelInput) => providerCall(input),
    createProviderModel: () => (input: ModelInput) => providerCall(input),
  };
});

const session = { sessionHandle: 'ps_' + 's'.repeat(43), expiresAt: Date.now() + 3600000 };
const accountId = 'pa_00000000-0000-4000-8000-0000000000aa';
const binding = () => ({ account: accountId, session: sessionContext(session), conversationId: 'stream-conv', schoolId: 'fixture-school' });
function request(input: object, headers: Record<string, string> = {}) {
  return new NextRequest('http://localhost:3000/api/nuni/assistant/ask', {
    method: 'POST',
    headers: {
      cookie: `${SESSION_COOKIE}=${sealCookie(SESSION_COOKIE, session)}`,
      'X-Campus-Session': sessionContext(session),
      Origin: 'http://localhost:3000',
      'Content-Type': 'application/json',
      ...headers,
    },
    body: JSON.stringify(input),
  });
}
const ask = (headers: Record<string, string> = {}) => request({
  schoolId: 'fixture-school', conversationId: 'stream-conv', consent: true,
  question: '公車交通', history: [], routeToken: issueRoute(binding(), FIXTURE_SECRET),
}, headers);
function events(text: string) {
  return text.split('\n\n').filter(Boolean).map((block) => {
    const event = /^event: (.+)$/m.exec(block)?.[1];
    const data = /^data: (.+)$/m.exec(block)?.[1];
    return { event, data: data ? JSON.parse(data) : null };
  });
}

beforeEach(() => {
  vi.stubEnv('CAMPUS_BACKEND', 'nuni');
  vi.stubEnv('CAMPUS_ASSISTANT_ENABLED', 'true');
  vi.stubEnv('CAMPUS_ASSISTANT_V2_ENABLED', 'true');
  vi.stubEnv('BFF_SESSION_SECRET', FIXTURE_SECRET);
  vi.stubEnv('WEB_PUBLIC_ORIGIN', 'http://localhost:3000');
  vi.spyOn(console, 'info').mockImplementation(() => {});
  const f = fixtureAdapter();
  vi.mocked(createAdapter).mockReturnValue({
    adapter: f.adapter,
    principal: async () => ({ platformAccountId: accountId, isPlatformOperator: false }),
    apiCalls: () => 0,
  });
  providerCall.mockReset().mockImplementation(async (input: ModelInput) => {
    const followUp = input.messages.some((m) => typeof m.content === 'string' && m.content.includes('<results'));
    if (!followUp && input.tools?.length)
      return {
        message: { role: 'assistant', tool_calls: [{ id: 't1', type: 'function',
          function: { name: 'get_transit', arguments: '{"action":"campus"}' } }] },
        usage: { prompt_tokens: 100, completion_tokens: 10, total_tokens: 110 },
      };
    return { message: { role: 'assistant', content: '請至公車頁確認。' }, usage: { prompt_tokens: 80, completion_tokens: 20, total_tokens: 100 } };
  });
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

it('streams only tool names and outcomes before the unchanged final reply', async () => {
  const response = await handleNuni(ask({ Accept: 'text/event-stream, application/json' }), ['assistant', 'ask']);
  expect(response.status).toBe(200);
  expect(response.headers.get('content-type')).toContain('text/event-stream');
  const received = events(await response.text());
  const steps = received.filter((item) => item.event === 'step');
  expect(steps.length).toBeGreaterThan(0);
  for (const step of steps) expect(Object.keys(step.data).sort()).toEqual(['name', 'status']);
  expect(steps.map((step) => step.data.name)).toContain('get_transit');
  const result = received.at(-1)!;
  expect(result.event).toBe('result');
  expect(result.data.status).toBe(200);
  expect(result.data.body.answer).toBeTruthy();
  expect(result.data.body.steps.map((step: { name: string }) => step.name)).toEqual(
    expect.arrayContaining(steps.map((step) => step.data.name)));
});

it('keeps plain JSON without the stream header and for a request that fails its preflight', async () => {
  const plain = await handleNuni(ask(), ['assistant', 'ask']);
  expect(plain.headers.get('content-type')).toContain('application/json');
  expect((await plain.json()).answer).toBeTruthy();
  const forged = await handleNuni(ask({ Accept: 'text/event-stream', Origin: 'https://example.invalid' }), ['assistant', 'ask']);
  expect(forged.status).toBe(403);
  expect(forged.headers.get('content-type')).toContain('application/json');
});

it('carries a handler failure, its status and Retry-After in the final event', async () => {
  const failed = stepStreamResponse(async (onStep) => {
    onStep({ name: 'get_schedule', status: 'ok', summary: 'private summary' });
    return Response.json({ error: 'RATE_LIMITED' }, { status: 429, headers: { 'Retry-After': '30' } });
  });
  const received = events(await failed.text());
  expect(received[0]).toEqual({ event: 'step', data: { name: 'get_schedule', status: 'ok' } });
  expect(received[1]).toEqual({ event: 'result', data: { status: 429, retryAfter: '30', body: { error: 'RATE_LIMITED' } } });
  const thrown = stepStreamResponse(async () => { throw new Error('boom'); });
  expect(events(await thrown.text())).toEqual([{ event: 'result', data: { status: 503, body: { error: 'UNAVAILABLE' } } }]);
});

it('only offers progress for an ask that explicitly accepts an event stream', () => {
  const make = (method: string, accept?: string) => new NextRequest('http://localhost:3000/api/nuni/assistant/ask', {
    method, headers: accept ? { Accept: accept } : {}, ...(method === 'POST' ? { body: '{}' } : {}) });
  expect(acceptsStepStream(make('POST', 'text/event-stream'), 'ask')).toBe(true);
  expect(acceptsStepStream(make('POST', 'application/json'), 'ask')).toBe(false);
  expect(acceptsStepStream(make('POST'), 'ask')).toBe(false);
  expect(acceptsStepStream(make('POST', 'text/event-stream'), 'confirm')).toBe(false);
  expect(acceptsStepStream(make('GET', 'text/event-stream'), 'ask')).toBe(false);
});
