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
      runTransaction: async (run: (tx: {
        get: () => Promise<{ get: () => undefined }>;
        delete: () => void;
        create: () => void;
        set: () => void;
      }) => Promise<void>) => {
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

async function invite() {
  const req = new NextRequest('http://localhost/api/platform-inbox', {
    method: 'POST',
    headers: { Origin: 'http://localhost', 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'invite', name: 'Rate-limited student' }),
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
    }
    const limited = await invite();
    expect(limited.status).toBe(429);
    expect(limited.data).toEqual({ error: 'TRY_LATER' });
  });
});
