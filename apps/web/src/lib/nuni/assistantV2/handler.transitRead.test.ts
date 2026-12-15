// @vitest-environment node
import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { handleNuni } from '../api';
import { sealCookie, SESSION_COOKIE, sessionContext } from '../server';
import { createAdapter } from './adapter';
import type { ModelInput } from './contracts';
import { fixtureAdapter, FIXTURE_SECRET } from './fixtures';

const provider = vi.hoisted(() => vi.fn());
vi.mock('./adapter', async importOriginal => {
  const original = await importOriginal<typeof import('./adapter')>();
  return { ...original, createAdapter: vi.fn(original.createAdapter) };
});
vi.mock('./groq', async importOriginal => {
  const original = await importOriginal<typeof import('./groq')>();
  return { ...original, groqModel: () => (input: ModelInput) => provider(input),
    createProviderModel: () => (input: ModelInput) => provider(input) };
});

const session = { sessionHandle: 'ps_' + 't'.repeat(43), expiresAt: Date.now() + 3600000 };
let fixture: ReturnType<typeof fixtureAdapter>;
function ask(question = '公車多久到', headers: Record<string, string> = {}) {
  return handleNuni(new NextRequest('http://localhost:3000/api/nuni/assistant/ask', {
    method: 'POST', headers: {
      cookie: `${SESSION_COOKIE}=${sealCookie(SESSION_COOKIE, session)}`,
      'X-Campus-Session': sessionContext(session), Origin: 'http://localhost:3000',
      'Content-Type': 'application/json', ...headers,
    },
    body: JSON.stringify({ question, schoolId: 'pu', conversationId: randomUUID(), history: [], consent: false }),
  }), ['assistant', 'ask']);
}

beforeEach(() => {
  provider.mockReset().mockRejectedValue(new Error('A direct transit read must not call a model'));
  vi.stubEnv('CAMPUS_BACKEND', 'nuni');
  vi.stubEnv('CAMPUS_ASSISTANT_ENABLED', 'true');
  vi.stubEnv('CAMPUS_ASSISTANT_V2_ENABLED', 'true');
  vi.stubEnv('CAMPUS_ASSISTANT_V2_WRITES_ENABLED', 'false');
  vi.stubEnv('BFF_SESSION_SECRET', FIXTURE_SECRET);
  vi.stubEnv('WEB_PUBLIC_ORIGIN', 'http://localhost:3000');
  vi.stubEnv('GROQ_API_KEY', '');
  vi.stubEnv('GEMINI_API_KEY', '');
  vi.spyOn(console, 'info').mockImplementation(() => {});
  fixture = fixtureAdapter();
  const fetchedAt = new Date().toISOString();
  fixture.adapter.transit = vi.fn(async () => ({ status: 'ready', kind: 'arrivals', fetchedAt,
    arrivals: [{ id: 'TXG-stop:301:0', route: '301', destination: '臺中車站', direction: 0,
      stopName: '靜宜大學', status: 0, seconds: 480, updatedAt: fetchedAt, scheduledAt: null }],
  }));
  const account = randomUUID();
  vi.mocked(createAdapter).mockClear().mockReturnValue({ adapter: fixture.adapter,
    principal: async () => ({ platformAccountId: account, isPlatformOperator: false }), apiCalls: () => 0 });
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

it('returns live arrivals through the real BFF without model consent, bootstrap or provider keys', async () => {
  const response = await ask();
  expect(response.status).toBe(200);
  const result = await response.json();
  expect(result).toMatchObject({ version: 2, dataRead: true, modelCalls: 0, cards: [] });
  expect(result).not.toHaveProperty('bootstrap');
  expect(result.answer).toContain('301');
  expect(result.answer).toContain('約 8 分鐘');
  expect(fixture.adapter.transit).toHaveBeenCalledWith({ action: 'campus-next', schoolId: 'pu' });
  expect(provider).not.toHaveBeenCalled();
  expect(fixture.writes).toEqual([]);
});

it('reports an unavailable source without falling back to a model or claiming zero buses', async () => {
  fixture.adapter.transit = vi.fn(async () => ({ status: 'unavailable', reason: 'network' }));
  const response = await ask();
  expect(response.status).toBe(200);
  const result = await response.json();
  expect(result).toMatchObject({ dataRead: true, modelCalls: 0, cards: [], stopReason: 'TASKS_INCOMPLETE' });
  expect(result.answer).toContain('目前無法讀取公車資料');
  expect(result.answer).not.toMatch(/沒有公車|沒有班次/);
  expect(provider).not.toHaveBeenCalled();
});

it.each([
  [{ cookie: '' }, 401],
  [{ 'X-Campus-Session': 'different-session' }, 409],
  [{ Origin: 'https://example.invalid' }, 403],
] as [Record<string, string>, number][])('retains authentication boundaries: %j', async (headers, status) => {
  const response = await ask('查公車', headers);
  expect(response.status).toBe(status);
  expect(createAdapter).not.toHaveBeenCalled();
  expect(fixture.adapter.transit).not.toHaveBeenCalled();
  expect(provider).not.toHaveBeenCalled();
});

it.each(['幫我查公車到台中車站和我的作業', '公車到台中車站並查我的學號'])(
  'does not swallow the rest of a compound question in the early public read: %s', async question => {
    const response = await ask(question);
    expect(response.status).toBe(422);
    expect(fixture.adapter.transit).not.toHaveBeenCalled();
    expect(provider).not.toHaveBeenCalled();
  },
);
