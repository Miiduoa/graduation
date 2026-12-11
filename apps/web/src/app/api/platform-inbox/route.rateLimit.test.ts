// @vitest-environment node
import { NextRequest } from 'next/server';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { POST } from './route';

const auth = vi.hoisted(() => ({ id: 'pa_11111111-1111-4111-8111-111111111111' }));
vi.mock('@/lib/nuni/server', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/nuni/server')>()),
  requireSession: () => ({}),
  platformRequest: async () => ({
    authenticated: true,
    platformAccountId: auth.id,
    isPlatformOperator: false,
  }),
}));
vi.mock('@/lib/server/firebaseAdmin', () => ({
  getFirebaseAdmin: async () => ({
    db: {
      collection: () => ({
        doc: () => ({
          collection: () => ({
            doc: () => ({}),
          }),
        }),
      }),
      runTransaction: async (
        run: (tx: {
          get: () => Promise<{ get: () => undefined }>;
          delete: () => void;
          create: () => void;
          set: () => void;
        }) => Promise<void>,
      ) => {
        await run({
          get: async () => ({ get: () => undefined }),
          delete: () => undefined,
          create: () => undefined,
          set: () => undefined,
        });
      },
    },
  }),
}));

async function invite(action: 'invite' | 'accept' = 'invite') {
  const req = new NextRequest('http://localhost/api/platform-inbox', {
    method: 'POST',
    headers: { Origin: 'http://localhost', 'Content-Type': 'application/json' },
    body: JSON.stringify({ action, name: 'Rate-limited student', code: 'bad' }),
  });
  const res = await POST(req);
  return { status: res.status, data: await res.json() };
}

describe('platform inbox invite-code rate limit', () => {
  beforeAll(() => {
    vi.stubEnv('WEB_PUBLIC_ORIGIN', 'http://localhost');
  });

  it('allows 10 invite codes per uid per minute and returns 429 TRY_LATER on the 11th', async () => {
    for (let i = 0; i < 10; i += 1) {
      const result = await invite();
      expect(result.status).toBe(200);
      expect(result.data.code).toMatch(/^[a-f0-9]{32}$/);
      expect(result.data.expiresAt).toBeGreaterThan(Date.now() + 86_390_000);
      expect(result.data.expiresAt).toBeLessThanOrEqual(Date.now() + 86_400_000);
    }
    const limited = await invite();
    expect(limited.status).toBe(429);
    expect(limited.data).toEqual({ error: 'TRY_LATER' });
  });

  it('shares the invitation quota within one account, isolates other accounts and recovers after a minute', async () => {
    const originalId = auth.id;
    const start = Date.now();
    const clock = vi.spyOn(Date, 'now').mockReturnValue(start);
    try {
      auth.id = 'pa_22222222-2222-4222-8222-222222222222';
      for (let i = 0; i < 9; i += 1) {
        expect((await invite()).status).toBe(200);
      }
      // Even a malformed acceptance attempt consumes the same quota.
      expect((await invite('accept')).status).toBe(400);
      expect((await invite()).status).toBe(429);
      expect((await invite('accept')).status).toBe(429);

      auth.id = 'pa_33333333-3333-4333-8333-333333333333';
      expect((await invite()).status).toBe(200);

      auth.id = 'pa_22222222-2222-4222-8222-222222222222';
      clock.mockReturnValue(start + 59_999);
      expect((await invite()).status).toBe(429);
      clock.mockReturnValue(start + 60_000);
      expect((await invite()).status).toBe(200);
    } finally {
      auth.id = originalId;
      clock.mockRestore();
    }
  });
});
