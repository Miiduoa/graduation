import { createHash, randomBytes } from 'node:crypto';
import type { NextRequest } from 'next/server';
import { FieldValue } from 'firebase-admin/firestore';
import { NuniError, parseNuniPrincipal } from '@campus/shared/src/nuni';
import {
  boundedJson,
  jsonResponse,
  platformRequest,
  requireSameOrigin,
  requireSession,
} from '@/lib/nuni/server';
import { getFirebaseAdmin } from '@/lib/server/firebaseAdmin';
import { createUidRateLimiter } from '@/lib/server/uidRateLimit';

export const runtime = 'nodejs';
const hash = (value: string) => createHash('sha256').update(value).digest('hex');
const invalid = () => new NuniError(400, 'INVALID_INPUT');
const denied = () => new NuniError(403, 'ACCESS_DENIED');
const inviteCodeLimit = createUidRateLimiter({ requestsPerMinute: 10 });

function limitInviteCodes(uid: string) {
  try {
    inviteCodeLimit.check(uid);
  } catch (error) {
    if (
      error &&
      typeof error === 'object' &&
      'code' in error &&
      error.code === 'resource-exhausted'
    ) {
      throw new NuniError(429, 'TRY_LATER');
    }
    throw error;
  }
}

async function handle(request: NextRequest) {
  try {
    if (request.method === 'POST') requireSameOrigin(request);
    const session = requireSession(request);
    const actor = parseNuniPrincipal(
      await platformRequest('sessions/current', session),
    ).platformAccountId;
    const admin = await getFirebaseAdmin();
    if (!admin) throw new NuniError(503, 'INBOX_UNAVAILABLE');
    const boxes = admin.db.collection('platformMailboxes');
    const threads = admin.db.collection('platformMessageThreads');
    const invites = admin.db.collection('platformMessageInvites');
    const index = boxes.doc(actor).collection('threads');
    const threadId = request.nextUrl.searchParams.get('thread');
    if (threadId !== null && !/^[a-f0-9]{64}$/.test(threadId)) throw invalid();
    const thread = threadId ? threads.doc(threadId) : null;
    if (request.method === 'GET') {
      if (thread) {
        if (!(await thread.get()).get('members')?.includes(actor)) throw denied();
        const messages = await thread
          .collection('messages')
          .orderBy('time', 'desc')
          .limit(100)
          .get();
        return jsonResponse({
          messages: messages.docs.reverse().map((doc) => ({
            id: doc.id,
            text: doc.get('text'),
            mine: doc.get('sender') === actor,
            time: doc.get('time').toMillis(),
          })),
        });
      }
      const rows = await index.orderBy('updated', 'desc').get();
      return jsonResponse({
        threads: rows.docs.map((doc) => ({
          id: doc.id,
          name: doc.get('name'),
          unread: doc.get('unread') === true,
          ...(doc.get('lastMessage') ? { lastMessageAt: doc.get('updated')?.toMillis() } : {}),
        })),
      });
    }
    const data = (await boundedJson(request, 8192)) as Record<string, unknown>;
    if (!data || typeof data !== 'object') throw invalid();
    if (data.action === 'invite' || data.action === 'accept') {
      const name = typeof data.name === 'string' ? data.name.trim() : '';
      if (!name || name.length > 60) throw invalid();
      limitInviteCodes(actor);
      if (data.action === 'invite') {
        const code = randomBytes(16).toString('hex');
        const expiresAt = Date.now() + 86400000;
        // Keep only the newest invitation for each sender. An accepted or replaced
        // code can never establish another conversation.
        const mailbox = boxes.doc(actor);
        await admin.db.runTransaction(async (tx) => {
          const previous = (await tx.get(mailbox)).get('invitation');
          if (previous) tx.delete(invites.doc(previous));
          const next = hash(code);
          tx.create(invites.doc(next), { actor, name, expires: new Date(expiresAt) });
          tx.set(mailbox, { invitation: next }, { merge: true });
        });
        return jsonResponse({ code, expiresAt });
      }
      if (typeof data.code !== 'string' || !/^[a-f0-9]{32}$/.test(data.code)) throw invalid();
      const invitation = invites.doc(hash(data.code));
      const accepted = await admin.db.runTransaction(async (tx) => {
        const invite = await tx.get(invitation);
        if (
          !invite.exists ||
          invite.get('expires').toMillis() <= Date.now() ||
          invite.get('actor') === actor
        )
          throw invalid();
        const peer: string = invite.get('actor');
        const members = [actor, peer].sort();
        const conversation = threads.doc(hash(JSON.stringify(members)));
        const existing = await tx.get(conversation);
        let nameForActor: string = invite.get('name');
        let unread = false;
        if (existing.exists) {
          const previousMembers = existing.get('members');
          if (
            !Array.isArray(previousMembers) ||
            previousMembers.length !== members.length ||
            !members.every((member) => previousMembers.includes(member))
          ) throw denied();
          // A second invite reopens the same thread without renaming the peer or clearing unread mail.
          const prior = await tx.get(index.doc(conversation.id));
          if (!prior.exists) throw denied();
          nameForActor = prior.get('name');
          unread = prior.get('unread') === true;
        } else {
          tx.create(conversation, { members });
          const defaults = { updated: FieldValue.serverTimestamp(), unread: false };
          tx.create(index.doc(conversation.id), { ...defaults, name: invite.get('name') });
          tx.create(boxes.doc(peer).collection('threads').doc(conversation.id), {
            ...defaults,
            name,
          });
        }
        tx.delete(invitation);
        tx.set(boxes.doc(peer), { invitation: FieldValue.delete() }, { merge: true });
        return { id: conversation.id, name: nameForActor, unread };
      });
      return jsonResponse({ ok: true, thread: accepted });
    }
    if (!thread) throw invalid();
    await admin.db.runTransaction(async (tx) => {
      const members: string[] | undefined = (await tx.get(thread)).get('members');
      if (!members?.includes(actor)) throw denied();
      if (data.action === 'read') {
        // Only acknowledge the latest message that was actually displayed.
        const row = await tx.get(index.doc(thread.id));
        if (row.get('lastMessage') === data.lastMessage) tx.update(row.ref, { unread: false });
        return;
      }
      const text = typeof data.text === 'string' ? data.text.trim() : '';
      if (
        data.action !== 'send' ||
        !text ||
        text.length > 1500 ||
        typeof data.id !== 'string' ||
        !/^[0-9a-f-]{36}$/.test(data.id)
      )
        throw invalid();
      const message = thread.collection('messages').doc(data.id);
      const existing = await tx.get(message);
      if (existing.exists) {
        if (existing.get('sender') !== actor || existing.get('text') !== text) throw invalid();
        return;
      }
      const time = FieldValue.serverTimestamp();
      tx.create(message, { text, sender: actor, time });
      for (const member of members)
        tx.update(boxes.doc(member).collection('threads').doc(thread.id), {
          updated: time,
          // Sending is not a read receipt: only the explicit read action may clear unread.
          ...(member !== actor ? { unread: true } : {}),
          lastMessage: message.id,
        });
    });
    return jsonResponse({ ok: true });
  } catch (error) {
    return jsonResponse(
      { error: error instanceof NuniError ? error.code : 'INBOX_UNAVAILABLE' },
      error instanceof NuniError ? error.status : 503,
    );
  }
}
export { handle as GET, handle as POST };
