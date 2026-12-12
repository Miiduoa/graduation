// @vitest-environment node
import { randomUUID } from 'node:crypto';
import { NextRequest } from 'next/server';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { initializeApp, deleteApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { GET, POST } from './route';

// Production session parsing is covered by the BFF tests. Exercise the real
// mailbox transactions with three distinct, already-authenticated principals.
const auth = vi.hoisted(() => ({ id: '' }));
vi.mock('@/lib/nuni/server', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/nuni/server')>()),
  requireSession: () => ({}),
  platformRequest: async () => ({
    authenticated: true,
    platformAccountId: auth.id,
    isPlatformOperator: false,
  }),
}));
const local = /^127\.0\.0\.1:\d+$/.test(process.env.FIRESTORE_EMULATOR_HOST ?? '');
const app = local ? initializeApp({ projectId: 'demo-platform-inbox' }, 'mailbox-test') : null;
vi.mock('@/lib/server/firebaseAdmin', () => ({
  getFirebaseAdmin: async () => ({ db: getFirestore(app!) }),
}));
const ids = Array.from({ length: 3 }, () => 'pa_' + randomUUID());
async function request(who: number, input?: object, thread = '') {
  auth.id = ids[who];
  const req = new NextRequest(
    'http://localhost/api/platform-inbox' + (thread ? '?thread=' + thread : ''),
    {
      method: input ? 'POST' : 'GET',
      headers: { Origin: 'http://localhost', 'Content-Type': 'application/json' },
      ...(input ? { body: JSON.stringify(input) } : {}),
    },
  );
  const res = await (input ? POST(req) : GET(req));
  return { status: res.status, data: await res.json() };
}
describe.skipIf(!local)('platform mailboxes on Firestore', () => {
  beforeAll(() => {
    vi.stubEnv('WEB_PUBLIC_ORIGIN', 'http://localhost');
  });
  afterAll(async () => {
    vi.unstubAllEnvs();
    if (app) await deleteApp(app);
  });
  it('pairs by one-use invitation and limits messages and notifications to the two accounts', async () => {
    const {
      data: { code },
    } = await request(0, { action: 'invite', name: 'First student' });
    const accepted = await request(1, { action: 'accept', code, name: 'Second student' });
    expect(accepted.status).toBe(200);
    expect((await request(2, { action: 'accept', code, name: 'Third student' })).status).toBe(400);
    const {
      data: {
        threads: [thread],
      },
    } = await request(0);
    expect(accepted.data).toEqual({
      ok: true,
      thread: { id: thread.id, name: 'First student', unread: false },
    });
    const send = { action: 'send', text: 'See you in class', id: randomUUID() };
    expect((await request(0, send, thread.id)).status).toBe(200);
    expect((await request(0, send, thread.id)).status).toBe(200);
    expect((await request(1)).data.threads[0].unread).toBe(true);
    const newInvite = await request(0, { action: 'invite', name: 'Changed display name' });
    const repeated = await request(1, {
      action: 'accept', name: 'Another name', code: newInvite.data.code,
    });
    expect(repeated.data).toEqual({
      ok: true,
      thread: { id: thread.id, name: 'First student', unread: true },
    });
    expect((await request(1)).data.threads).toEqual([
      { ...repeated.data.thread, lastMessageAt: expect.any(Number) },
    ]);
    expect((await request(1, undefined, thread.id)).data.messages).toHaveLength(1);
    expect((await request(2, undefined, thread.id)).status).toBe(403);
    expect((await request(2)).data.threads).toEqual([]);
    expect((await request(1, { action: 'read', lastMessage: send.id }, thread.id)).status).toBe(
      200,
    );
    expect((await request(1)).data.threads[0].unread).toBe(false);
    // A reply from another device may be sent without seeing an incoming message.
    const incoming = { action: 'send', text: 'New unread message', id: randomUUID() };
    const reply = { action: 'send', text: 'Reply from another device', id: randomUUID() };
    expect((await request(0, incoming, thread.id)).status).toBe(200);
    expect((await request(0)).data.threads[0].unread).toBe(false);
    expect((await request(1)).data.threads[0].unread).toBe(true);
    expect((await request(1, reply, thread.id)).status).toBe(200);
    expect((await request(1)).data.threads[0].unread).toBe(true);
    expect((await request(0)).data.threads[0].unread).toBe(true);
    // A delayed acknowledgement cannot dismiss newer messages.
    expect((await request(1, { action: 'read', lastMessage: incoming.id }, thread.id)).status).toBe(200);
    expect((await request(1)).data.threads[0].unread).toBe(true);
    const displayed = (await request(1, undefined, thread.id)).data.messages;
    expect(displayed.map((message: { id: string }) => message.id)).toContain(incoming.id);
    expect(displayed[displayed.length - 1].id).toBe(reply.id);
    expect((await request(1, { action: 'read', lastMessage: reply.id }, thread.id)).status).toBe(200);
    expect((await request(1)).data.threads[0].unread).toBe(false);
    expect((await request(0)).data.threads[0].unread).toBe(true);
  }, 30000);
});
