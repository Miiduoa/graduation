// @vitest-environment node
import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { NuniError } from '@campus/shared/src/nuni';
import { createAgentAwarenessHandler } from './agentAwarenessRoutes';
import type { AgentAwarenessRuntime } from './agentAwarenessRuntime';
import { SESSION_COOKIE, sealCookie, sessionContext } from './server';
import { awarenessAlice, awarenessSnapshot, awarenessJson } from '../agentAwareness.testSupport';

const read = vi.fn(), command = vi.fn(), refresh = vi.fn(), fetcher = vi.fn();
const scope = { accountId: awarenessAlice.accountId, schoolId: 'pu' };
const session = () => ({ sessionHandle: 'ps_' + 'a'.repeat(43), expiresAt: Date.now() + 3_600_000 });
const handler = createAgentAwarenessHandler(() => ({ store: { read, command }, service: { refresh } }) as unknown as AgentAwarenessRuntime, () => true);
const mutation = { schoolId: 'pu', expectedRevision: 0, command: { type: 'memory.clear' } };
function request(body?: unknown, options: { native?: boolean; headers?: Record<string, string>; query?: string; method?: string } = {}) {
  const method = options.method ?? (body === undefined ? 'GET' : 'POST');
  return new NextRequest('https://nuni.tw/api/nuni/agent-awareness' + (options.query ?? (method === 'GET' ? '?schoolId=pu' : '')), {
    method, headers: {
      ...(options.native ? { Authorization: `Platform ${session().sessionHandle}` } : {
        Cookie: `${SESSION_COOKIE}=${sealCookie(SESSION_COOKIE, session())}`, 'X-Campus-Session': sessionContext(session()),
        ...(method === 'POST' ? { Origin: 'https://nuni.tw' } : {}),
      }), ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...options.headers,
    }, ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}
beforeEach(() => {
  vi.stubEnv('WEB_PUBLIC_ORIGIN', 'https://nuni.tw'); vi.stubEnv('NUNI_API_BASE_URL', 'https://api.nuni.tw');
  vi.stubEnv('BFF_SESSION_SECRET', 'awareness-test-secret-longer-than-thirty-two');
  fetcher.mockReset().mockImplementation(async () => awarenessJson({ authenticated: true, platformAccountId: scope.accountId, isPlatformOperator: false }));
  vi.stubGlobal('fetch', fetcher);
  read.mockReset().mockResolvedValue(awarenessSnapshot()); command.mockReset().mockResolvedValue({ ...awarenessSnapshot(), revision: 1 });
  refresh.mockReset().mockResolvedValue(awarenessSnapshot());
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

it.each([false, true])('uses current authenticated account for Web/native shared state (native=%s)', async native => {
  expect((await handler(request(undefined, { native }))).status).toBe(200);
  expect(read).toHaveBeenCalledWith(scope);
  expect((await handler(request(mutation, { native }))).status).toBe(200);
  expect(command).toHaveBeenCalledWith(scope, 0, { type: 'memory.clear' });
});
it('rejects invented owner fields, unknown commands and duplicated scope selectors', async () => {
  expect((await handler(request({ ...mutation, accountId: 'someone-else' }))).status).toBe(422);
  expect((await handler(request({ ...mutation, command: { type: 'submit.homework' } }))).status).toBe(422);
  expect((await handler(request(undefined, { query: '?schoolId=pu&schoolId=other' }))).status).toBe(400);
  expect(command).not.toHaveBeenCalled(); expect(read).not.toHaveBeenCalled();
});
it('rejects stale cookie context, mixed identities and cross-site writes before persistent reads', async () => {
  expect((await handler(request(undefined, { headers: { 'X-Campus-Session': 'z'.repeat(43) } }))).status).toBe(409);
  expect((await handler(request(undefined, { native: true, headers: { Cookie: `${SESSION_COOKIE}=${sealCookie(SESSION_COOKIE, session())}` } }))).status).toBe(400);
  expect((await handler(request(mutation, { headers: { Origin: 'https://foreign.invalid' } }))).status).toBe(403);
  expect(fetcher).not.toHaveBeenCalled(); expect(read).not.toHaveBeenCalled(); expect(command).not.toHaveBeenCalled();
});
it('rechecks revoked native sessions and preserves CAS conflicts without retry', async () => {
  fetcher.mockImplementation(async () => awarenessJson({ error: { code: 'AUTH_REQUIRED' } }, 401));
  expect((await handler(request(undefined, { native: true }))).status).toBe(401); expect(read).not.toHaveBeenCalled();
  fetcher.mockImplementation(async () => awarenessJson({ authenticated: true, platformAccountId: scope.accountId, isPlatformOperator: false }));
  command.mockRejectedValue(new NuniError(409, 'AGENT_AWARENESS_REVISION_CONFLICT'));
  expect((await handler(request(mutation))).status).toBe(409); expect(command).toHaveBeenCalledOnce();
});
it('keeps normal snapshot reads separate from an explicit source refresh', async () => {
  await handler(request()); expect(refresh).not.toHaveBeenCalled();
  expect((await handler(request({ schoolId: 'pu' }), 'refresh')).status).toBe(200);
  expect(refresh).toHaveBeenCalledWith(scope, { signal: expect.any(AbortSignal) });
  expect((await handler(request({ schoolId: 'pu', accountId: scope.accountId }), 'refresh')).status).toBe(400);
  expect((await handler(request(), 'refresh')).status).toBe(405);
});
it('does not advertise an active background worker when deployment configuration is absent', async () => {
  const disabled = createAgentAwarenessHandler(() => ({ store: { read }, service: { refresh } }) as unknown as AgentAwarenessRuntime, () => false);
  const result = await disabled(request());
  expect((await result.json()).runtime.status).toBe('unavailable');
});
