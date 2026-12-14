// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { TronClassBoundSession } from './tronClassBinding';
import type { FetchLike } from './puEdgeRelay';
import { verifyTronClassSchoolIdentity } from './tronClassSchoolIdentity';

vi.mock('server-only', () => ({}));

const NOW = Date.parse('2026-12-14T00:00:00Z');
const PROFILE_URL = 'https://tronclass.pu.edu.tw/api/profile';
const bound: TronClassBoundSession = {
  schoolId: 'pu', revision: 'a'.repeat(32), account: 's1234567', userId: 57,
  userName: '測試學生', cookies: { session: 'synthetic-school-session' },
  expiresAt: new Date(NOW + 60_000).toISOString(),
};

function relayResponse(url: string, redirected = false) {
  const response = Response.json({ id: 57, user_no: '410123456', role: 'student' });
  Object.defineProperties(response, { url: { value: url }, redirected: { value: redirected } });
  return response;
}

function useRelay(configuredUrl: string, response: Response) {
  vi.stubEnv('PU_EDGE_RELAY_URL', configuredUrl);
  vi.stubEnv('PU_EDGE_RELAY_SECRET', 'synthetic-relay-key-used-only-by-this-test');
  vi.stubEnv('PU_EDGE_RELAY_ALT_URL', '');
  vi.stubEnv('PU_EDGE_RELAY_ALT_SECRET', '');
  vi.stubEnv('PU_EDGE_RELAY_ALT_HOSTS', '');
  const fetch = vi.fn<FetchLike>(async () => response);
  vi.stubGlobal('fetch', fetch);
  return fetch;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('school identity through the configured relay transport', () => {
  it.each([
    ['https://relay.example', 'https://relay.example/'],
    ['https://RELAY.EXAMPLE:443', 'https://relay.example/'],
    ['https://relay.example/profile?route=pu', 'https://relay.example/profile?route=pu'],
  ])('accepts Fetch URL normalization for the exact configured endpoint %s', async (configured, actual) => {
    const fetch = useRelay(configured, relayResponse(actual));

    await expect(verifyTronClassSchoolIdentity(bound, { now: () => NOW })).resolves.toMatchObject({
      schoolId: 'pu', subject: '57', role: 'student', studentId: '410123456',
    });

    expect(fetch).toHaveBeenCalledTimes(1);
    const [target, init] = fetch.mock.calls[0]!;
    expect(target).toBe(configured);
    expect(init?.redirect).toBe('manual');
    expect(new Headers(init?.headers).get('x-pu-relay-target')).toBe(PROFILE_URL);
  });

  it('normalizes only the alternate relay selected for this school', async () => {
    const fetch = useRelay('https://primary.example', relayResponse('https://alternate.example/'));
    vi.stubEnv('PU_EDGE_RELAY_ALT_URL', 'https://alternate.example');
    vi.stubEnv('PU_EDGE_RELAY_ALT_SECRET', 'synthetic-alternate-key-used-only-by-this-test');
    vi.stubEnv('PU_EDGE_RELAY_ALT_HOSTS', 'tronclass.pu.edu.tw');

    await expect(verifyTronClassSchoolIdentity(bound, { now: () => NOW })).resolves.toMatchObject({
      schoolId: 'pu', subject: '57', role: 'student', studentId: '410123456',
    });
    expect(fetch.mock.calls[0]?.[0]).toBe('https://alternate.example');
  });

  it('rejects a response from the primary relay when the alternate relay was selected', async () => {
    useRelay('https://primary.example', relayResponse('https://primary.example/'));
    vi.stubEnv('PU_EDGE_RELAY_ALT_URL', 'https://alternate.example');
    vi.stubEnv('PU_EDGE_RELAY_ALT_SECRET', 'synthetic-alternate-key-used-only-by-this-test');
    vi.stubEnv('PU_EDGE_RELAY_ALT_HOSTS', 'tronclass.pu.edu.tw');

    await expect(verifyTronClassSchoolIdentity(bound, { now: () => NOW })).rejects.toMatchObject({
      status: 502, code: 'CAMPUS_IDENTITY_UNVERIFIED',
    });
  });

  it.each([
    ['https://other.example/profile?route=pu', false],
    ['https://relay.example/other?route=pu', false],
    ['https://relay.example/profile?route=other', false],
    ['https://relay.example/profile?route=pu&extra=true', false],
    ['https://relay.example/profile?route=pu', true],
  ])('rejects a changed or redirected relay response %s (redirected=%s)', async (actual, redirected) => {
    useRelay('https://relay.example/profile?route=pu', relayResponse(actual, redirected));

    await expect(verifyTronClassSchoolIdentity(bound, { now: () => NOW })).rejects.toMatchObject({
      status: 502, code: 'CAMPUS_IDENTITY_UNVERIFIED',
    });
  });
});
