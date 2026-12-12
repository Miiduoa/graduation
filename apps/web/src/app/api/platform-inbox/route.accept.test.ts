// @vitest-environment node
import { createHash } from 'node:crypto';
import { NextRequest } from 'next/server';
import { afterEach, expect, it, vi } from 'vitest';
import { POST } from './route';

const db = vi.hoisted(() => {
  const actor = 'pa_11111111-1111-4111-8111-111111111111';
  const peer = 'pa_22222222-2222-4222-8222-222222222222';
  const get = vi.fn();
  const create = vi.fn();
  const remove = vi.fn();
  const set = vi.fn();
  return { actor, peer, get, create, remove, set };
});
vi.mock('@/lib/nuni/server', async (original) => ({
  ...(await original<typeof import('@/lib/nuni/server')>()),
  requireSession: () => ({}),
  platformRequest: async () => ({
    authenticated: true,
    platformAccountId: db.actor,
    isPlatformOperator: false,
  }),
}));
vi.mock('@/lib/server/firebaseAdmin', () => ({
  getFirebaseAdmin: async () => ({
    db: {
      collection: (path: string) => ({
        doc: (id: string) => ({
          id,
          path,
          collection: () => ({ doc: (key: string) => ({ id: key }) }),
        }),
      }),
      runTransaction: (run: (tx: unknown) => Promise<unknown>) =>
        run({ get: db.get, create: db.create, delete: db.remove, set: db.set }),
    },
  }),
}));

const threadId = createHash('sha256')
  .update(JSON.stringify([db.actor, db.peer].sort()))
  .digest('hex');
const snapshot = (fields?: Record<string, unknown>) => ({
  exists: !!fields,
  get: (key: string) => fields?.[key],
});
async function accept() {
  vi.stubEnv('WEB_PUBLIC_ORIGIN', 'http://localhost');
  return POST(
    new NextRequest('http://localhost/api/platform-inbox', {
      method: 'POST',
      headers: { Origin: 'http://localhost', 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'accept', name: '本人', code: 'a'.repeat(32) }),
    }),
  );
}
afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetAllMocks();
});

it.each([false, true])(
  'returns the verified thread for immediate navigation (existing=%s)',
  async (existing) => {
    db.get.mockResolvedValueOnce(
      snapshot({ actor: db.peer, name: '邀請人', expires: { toMillis: () => Date.now() + 60000 } }),
    );
    db.get.mockResolvedValueOnce(snapshot(existing ? { members: [db.actor, db.peer] } : undefined));
    if (existing) db.get.mockResolvedValueOnce(snapshot({ name: '原有名稱', unread: true }));
    const response = await accept();
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      ok: true,
      thread: { id: threadId, name: existing ? '原有名稱' : '邀請人', unread: existing },
    });
    expect(db.create).toHaveBeenCalledTimes(existing ? 0 : 3);
    expect(db.remove).toHaveBeenCalledTimes(1);
  },
);

it('does not consume an invitation or expose a thread when the existing membership disagrees', async () => {
  db.get.mockResolvedValueOnce(
    snapshot({ actor: db.peer, name: '邀請人', expires: { toMillis: () => Date.now() + 60000 } }),
  );
  db.get.mockResolvedValueOnce(snapshot({ members: [db.actor, 'other-account'] }));
  const response = await accept();
  expect(response.status).toBe(403);
  expect(await response.json()).toEqual({ error: 'ACCESS_DENIED' });
  expect(db.remove).not.toHaveBeenCalled();
  expect(db.create).not.toHaveBeenCalled();
  expect(db.set).not.toHaveBeenCalled();
});
