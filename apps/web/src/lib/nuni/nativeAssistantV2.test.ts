// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { NextRequest, NextResponse } from 'next/server';
import { handleNativeAssistantV2 } from './nativeAssistantV2';
import { handleV2 } from './assistantV2/handler';
import { SESSION_COOKIE } from './server';

vi.mock('./assistantV2/handler', () => ({ handleV2: vi.fn() }));
const fetcher = vi.fn();
const handle = 'ps_' + 'a'.repeat(43);
const principal = { authenticated: true, platformAccountId: 'pa_11111111-1111-4111-8111-111111111111', isPlatformOperator: false };
function request(action: string, headers: Record<string, string> = {}, method = action === 'capability' ? 'GET' : 'POST', query = '') {
  return new NextRequest(`https://nuni.tw/api/nuni/assistant-native/${action}${query}`, {
    method, headers: { Authorization: `Platform ${handle}`, ...headers },
    ...(method !== 'GET' ? { body: JSON.stringify({ schoolId: 'pu', conversationId: 'native-test' }) } : {}),
  });
}
beforeEach(() => {
  vi.stubEnv('CAMPUS_BACKEND', 'nuni'); vi.stubEnv('CAMPUS_ASSISTANT_ENABLED', 'true');
  vi.stubEnv('CAMPUS_ASSISTANT_V2_ENABLED', 'true'); vi.stubEnv('WEB_PUBLIC_ORIGIN', 'https://nuni.tw');
  vi.stubEnv('NUNI_API_BASE_URL', 'https://api.nuni.tw');
  fetcher.mockReset().mockResolvedValue(new Response(JSON.stringify(principal), { headers: { 'Content-Type': 'application/json' } }));
  vi.stubGlobal('fetch', fetcher);
  vi.mocked(handleV2).mockReset().mockImplementation(async () => NextResponse.json({ ok: true }));
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });
it.each(['capability', 'ask', 'assignment-targets', 'assignment-preview', 'confirm', 'cancel', 'reconcile'])
  ('admits %s only after fresh authoritative native session verification', async action => {
    const incoming = request(action);
    expect((await handleNativeAssistantV2(incoming, action)).status).toBe(200);
    expect(fetcher).toHaveBeenCalledExactlyOnceWith('https://api.nuni.tw/v1/auth/platform/sessions/current', expect.objectContaining({
      headers: expect.objectContaining({ Authorization: `Platform ${handle}` }), redirect: 'error', cache: 'no-store',
    }));
    expect(handleV2).toHaveBeenCalledWith(incoming, action, expect.objectContaining({ sessionHandle: handle }));
  });
it.each([
  ['malformed bearer', { Authorization: 'Platform invalid' }, 401],
  ['wrong scheme', { Authorization: `Bearer ${handle}` }, 401],
  ['missing bearer', { Authorization: '' }, 401],
  ['mixed cookie', { Cookie: `${SESSION_COOKIE}=cookie` }, 400],
  ['mixed browser context', { 'x-campus-session': 'native-local-context' }, 400],
  ['foreign origin', { Origin: 'https://other.example' }, 403],
  ['cross-site bearer', { 'Sec-Fetch-Site': 'cross-site' }, 403],
] as const)('rejects %s before session or v2 work', async (_name, headers, status) => {
  expect((await handleNativeAssistantV2(request('confirm', headers), 'confirm')).status).toBe(status);
  expect(fetcher).not.toHaveBeenCalled(); expect(handleV2).not.toHaveBeenCalled();
});
it('fails closed on revoked or malformed upstream principal', async () => {
  for (const response of [new Response('{}', { status: 401 }), new Response('{}', { status: 200 })]) {
    fetcher.mockResolvedValueOnce(response);
    expect((await handleNativeAssistantV2(request('confirm'), 'confirm')).status).not.toBe(200);
  }
  expect(handleV2).not.toHaveBeenCalled();
});
it('refuses endpoint broadening and query/context injection', async () => {
  expect((await handleNativeAssistantV2(request('execute'), 'execute')).status).toBe(404);
  expect((await handleNativeAssistantV2(request('confirm', {}, 'GET'), 'confirm')).status).toBe(405);
  expect((await handleNativeAssistantV2(request('confirm', {}, 'POST', '?accountId=other'), 'confirm')).status).toBe(400);
  vi.stubEnv('CAMPUS_ASSISTANT_V2_ENABLED', 'false');
  expect((await handleNativeAssistantV2(request('confirm'), 'confirm')).status).toBe(404);
  expect(fetcher).not.toHaveBeenCalled(); expect(handleV2).not.toHaveBeenCalled();
});
