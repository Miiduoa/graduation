import {
  arrayUnion,
  collection,
  doc,
  FieldPath,
  getDocFromServer,
  getDocsFromServer,
  endAt,
  limit,
  onSnapshot,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  startAt,
  where,
  type DocumentData,
  type SnapshotMetadata,
  type Transaction,
} from 'firebase/firestore';
import { toPublicSchoolId } from '@campus/shared/src/schoolIds';
import { callWithHostedFallback } from './callableFallback';
import { parseDmPhotoPath } from './dmPhotos';
import { deriveDmConversationId } from './conversationAccess';
import { getAuth, getDb, isFirebaseConfigured } from './firebase';
import { teacherSubmissionListHref } from '@/components/teaching/assignmentDeepLink';
import { dormAnnouncementHref } from './dormAnnouncementLink';
import { leaveRequestHref, parseLeaveRequestId } from './leaveRequestLink';
import {
  courseHrefFromData,
  courseWorkHrefFromData,
  courseWorkOpenLabel,
  isAssignmentNotificationType,
  isMaterialNotificationType,
} from './courseWorkLanding';

export type MessagingSession = { uid: string; schoolId: string };
export type MessagingFailure = 'permission' | 'unavailable' | 'stale';
export class MessagingError extends Error {
  constructor(public readonly reason: MessagingFailure) {
    super(reason);
  }
}
export type PrivateConversation = {
  id: string;
  memberIds: string[];
  peerUid: string;
  peerName: string | null;
  preview: string;
  lastMessageAt: string | null;
  lastSenderId: string | null;
  lastReadAt: string | null;
};
export type PrivateMessage = {
  id: string;
  senderId: string;
  content: string;
  type: string;
  createdAt: string | null;
  recalled: boolean;
  isStoryReply?: boolean;
  attachmentPath?: string;
  reactions?: Record<string, string[]>;
};
export type ConversationContents = {
  conversation: PrivateConversation;
  messages: PrivateMessage[];
  exists?: boolean;
};
export type PrivateMessageRecipient = {
  uid: string;
  displayName: string;
  department: string | null;
};
export type PreparedPrivateConversation = {
  conversationId: string;
  peerUid: string;
  peerName: string | null;
  exists: boolean;
};
export type AccountNotification = {
  id: string;
  source: 'user' | 'global';
  title: string;
  body: string;
  type: string;
  read: boolean;
  createdAt: string | null;
  data: Record<string, unknown>;
};
export type NotificationFeed = {
  notifications: AccountNotification[];
  unscopedCount: number;
  loadingEarlier?: boolean;
  loadEarlier?: () => void;
};
type Fail = (reason: MessagingFailure) => void;
function reason(error: unknown): MessagingFailure {
  if (error instanceof MessagingError) return error.reason;
  return ['permission-denied', 'functions/permission-denied', 'functions/unauthenticated'].includes(
    (error as { code?: string })?.code ?? '',
  ) ? 'permission' : 'unavailable';
}
function key(value: string) {
  if (!value || value.includes('/')) throw new MessagingError('permission');
  return value;
}
function assertUser(uid: string) {
  if (!isFirebaseConfigured()) throw new MessagingError('unavailable');
  if (!uid || getAuth()?.currentUser?.uid !== uid) throw new MessagingError('permission');
}
function confirmed(metadata: SnapshotMetadata) {
  if (metadata.fromCache) throw new MessagingError('stale');
  return !metadata.hasPendingWrites;
}
function object(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}
function text(value: unknown): string {
  return typeof value === 'string' ? value : '';
}
export function messageTime(value: unknown): string | null {
  const stamp = value as { toDate?: () => Date } | null;
  const date =
    typeof stamp?.toDate === 'function'
      ? stamp.toDate()
      : typeof value === 'string'
        ? new Date(value)
        : null;
  return date && Number.isFinite(date.getTime()) ? date.toISOString() : null;
}
export function parseConversation(
  id: string,
  row: DocumentData,
  session: MessagingSession,
): PrivateConversation {
  const members: unknown = row.memberIds;
  if (
    row.schoolId !== session.schoolId ||
    row.type !== 'dm' ||
    !Array.isArray(members) ||
    members.length !== 2 ||
    members.some((uid) => typeof uid !== 'string' || !uid) ||
    new Set(members).size !== 2 ||
    !members.includes(session.uid)
  )
    throw new MessagingError('permission');
  return {
    id,
    memberIds: members,
    peerUid: members.find((uid) => uid !== session.uid)!,
    peerName: null,
    preview: row.lastMessage?.type === 'image' || row.lastMessageType === 'image'
      ? '照片' : text(row.lastMessageText) || text(row.lastMessage?.content),
    lastMessageAt: messageTime(row.lastMessageAt ?? row.updatedAt),
    lastSenderId: text(row.lastMessageSenderId) || text(row.lastMessage?.senderId) || null,
    lastReadAt: messageTime(object(row.lastReadBy)[session.uid]),
  };
}
function parseReactions(value: unknown): Record<string, string[]> {
  const raw = object(value);
  const result: Record<string, string[]> = {};
  for (const emoji of ['👍', '❤️']) {
    const members = raw[emoji];
    if (Array.isArray(members)) {
      result[emoji] = [...new Set(members.filter((uid): uid is string => typeof uid === 'string' && !!uid))];
    }
  }
  return result;
}
function parseMessage(
  id: string,
  row: DocumentData,
  conversation: PrivateConversation,
): PrivateMessage {
  if (
    !conversation.memberIds.includes(row.senderId) ||
    (row.conversationId && row.conversationId !== conversation.id)
  )
    throw new MessagingError('permission');
  const storyRef = object(row.storyReplyTo);
  if (row.type !== 'image' && typeof row.content !== 'string') throw new MessagingError('unavailable');
  return {
    id,
    senderId: row.senderId,
    content: row.type === 'image' ? '照片' : row.content,
    attachmentPath: row.type === 'image' && !row.recalledAt && parseDmPhotoPath(row.attachmentPath, conversation.id)
      ? row.attachmentPath : undefined,
    type: text(row.type) || 'text',
    createdAt: messageTime(row.createdAt),
    recalled: !!row.recalledAt,
    isStoryReply:
      row.type === 'text' &&
      typeof storyRef.storyId === 'string' &&
      !!storyRef.storyId &&
      conversation.memberIds.includes(text(storyRef.authorUid)) &&
      storyRef.authorUid !== row.senderId,
    reactions: parseReactions(row.reactions),
  };
}
export function watchMessagingSession(
  uid: string,
  receive: (session: MessagingSession) => void,
  fail: Fail,
) {
  assertUser(uid);
  let active = true;
  let generation = 0;
  let stopMembership: (() => void) | undefined;
  const reject = (error: unknown) => {
    if (active) fail(reason(error));
  };
  const stopProfile = onSnapshot(
    doc(getDb(), 'users', key(uid)),
    { includeMetadataChanges: true },
    (profile) => {
      if (!active) return;
      const request = ++generation;
      stopMembership?.();
      stopMembership = undefined;
      try {
        assertUser(uid);
        if (!confirmed(profile.metadata)) return;
        const schoolId = text(profile.data()?.schoolId);
        if (!profile.exists() || !schoolId) throw new MessagingError('permission');
        fail('stale');
        stopMembership = onSnapshot(
          doc(getDb(), 'schools', key(schoolId), 'members', uid),
          { includeMetadataChanges: true },
          (member) => {
            if (!active || request !== generation) return;
            try {
              assertUser(uid);
              if (!confirmed(member.metadata)) return;
              if (!member.exists() || member.data()?.status !== 'active')
                throw new MessagingError('permission');
              if (active) receive({ uid, schoolId });
            } catch (error) {
              reject(error);
            }
          },
          (error) => {
            if (request === generation) reject(error);
          },
        );
      } catch (error) {
        reject(error);
      }
    },
    (error) => {
      generation += 1;
      stopMembership?.();
      stopMembership = undefined;
      reject(error);
    },
  );
  return () => {
    active = false;
    generation += 1;
    stopProfile();
    stopMembership?.();
  };
}
async function peerName(session: MessagingSession, uid: string): Promise<string | null> {
  try {
    const profile = await getDocFromServer(
      doc(getDb(), 'schools', session.schoolId, 'directory', key(uid)),
    );
    return text(profile.data()?.displayName) || null;
  } catch {
    return null;
  }
}

export async function findPrivateMessageRecipients(
  session: MessagingSession,
  name: string,
  signal: AbortSignal,
): Promise<PrivateMessageRecipient[]> {
  assertUser(session.uid);
  const prefix = name.trim();
  if (signal.aborted) throw new MessagingError('stale');
  if (!prefix || prefix.length > 80) return [];
  const snapshot = await getDocsFromServer(query(
    collection(getDb(), 'schools', key(session.schoolId), 'directory'),
    where('isDiscoverable', '==', true),
    orderBy('displayName'),
    startAt(prefix),
    endAt(prefix + '\uf8ff'),
    limit(20),
  ));
  assertUser(session.uid);
  if (signal.aborted || !confirmed(snapshot.metadata)) throw new MessagingError('stale');
  return snapshot.docs.flatMap((entry) => {
    const row = entry.data();
    const displayName = text(row.displayName).trim();
    return entry.id !== session.uid && row.isDiscoverable === true && displayName ? [{
      uid: entry.id,
      displayName,
      department: text(row.department) || null,
    }] : [];
  });
}

export async function preparePrivateConversation(
  session: MessagingSession,
  peerUid: string,
  signal: AbortSignal,
): Promise<PreparedPrivateConversation> {
  assertUser(session.uid);
  if (signal.aborted) throw new MessagingError('stale');
  if (key(peerUid) === session.uid) throw new MessagingError('permission');
  const conversationId = deriveDmConversationId(key(session.schoolId), session.uid, peerUid);
  try {
    const { data } = await callWithHostedFallback<
      { viewerUid: string; schoolId: string; peerUid: string },
      { conversationId: string; peerUid: string; exists: boolean }
    >('prepareDmConversation', { viewerUid: session.uid, schoolId: session.schoolId, peerUid }, session.uid, signal).catch(async (error: unknown) => {
      assertUser(session.uid);
      if (signal.aborted) throw new MessagingError('stale');
      // New-DM school eligibility does not revoke access to an existing member DM.
      const snapshot = await getDocFromServer(doc(getDb(), 'conversations', conversationId));
      assertUser(session.uid);
      if (signal.aborted) throw new MessagingError('stale');
      if (!confirmed(snapshot.metadata) || !snapshot.exists()) throw error;
      const existing = parseConversation(conversationId, snapshot.data(), session);
      if (existing.peerUid !== peerUid) throw new MessagingError('permission');
      return { data: { conversationId, peerUid, exists: true } };
    });
    assertUser(session.uid);
    if (signal.aborted) throw new MessagingError('stale');
    if (data?.conversationId !== conversationId || data.peerUid !== peerUid || typeof data.exists !== 'boolean') {
      throw new MessagingError('permission');
    }
    const name = await peerName(session, peerUid);
    assertUser(session.uid);
    if (signal.aborted) throw new MessagingError('stale');
    return { conversationId, peerUid, exists: data.exists, peerName: name };
  } catch (error) {
    if (signal.aborted) throw new MessagingError('stale');
    throw new MessagingError(reason(error));
  }
}

export async function sendPreparedPrivateMessage(
  session: MessagingSession,
  prepared: PreparedPrivateConversation,
  messageId: string,
  content: string,
  signal: AbortSignal,
) {
  assertUser(session.uid);
  if (signal.aborted) throw new MessagingError('stale');
  const body = content.trim();
  if (!body || body.length > 4000 || !/^[A-Za-z0-9_-]{20,64}$/.test(messageId)) {
    throw new MessagingError('unavailable');
  }
  if (prepared.peerUid === session.uid || prepared.conversationId !== deriveDmConversationId(session.schoolId, session.uid, prepared.peerUid)) {
    throw new MessagingError('permission');
  }
  try {
    const { data } = await callWithHostedFallback<
      { viewerUid: string; schoolId: string; peerUid: string; conversationId: string; messageId: string; content: string },
      { conversationId: string; messageId: string }
    >('sendDmText', {
      viewerUid: session.uid,
      schoolId: session.schoolId,
      peerUid: prepared.peerUid,
      conversationId: prepared.conversationId,
      messageId,
      content: body,
    }, session.uid, signal);
    assertUser(session.uid);
    if (signal.aborted) throw new MessagingError('stale');
    if (data?.conversationId !== prepared.conversationId || data.messageId !== messageId) {
      throw new MessagingError('unavailable');
    }
  } catch (error) {
    if (signal.aborted) throw new MessagingError('stale');
    throw new MessagingError(reason(error));
  }
}

export function watchNewPrivateConversation(
  session: MessagingSession,
  prepared: PreparedPrivateConversation,
  receive: (contents: ConversationContents) => void,
  fail: Fail,
) {
  assertUser(session.uid);
  if (prepared.conversationId !== deriveDmConversationId(session.schoolId, session.uid, prepared.peerUid)) {
    throw new MessagingError('permission');
  }
  if (prepared.exists) return watchConversationContents(session, prepared.conversationId, receive, fail);
  let active = true;
  let stopContents: (() => void) | undefined;
  let stopInbox: (() => void) | undefined;
  stopInbox = watchInbox(session, (rows, unreadableIds) => {
    if (!active || stopContents) return;
    // A row already stored at this pair's ID that is not their DM is refused
    // here; only an absent row may be presented as a new conversation.
    if (unreadableIds.includes(prepared.conversationId)) {
      fail('permission');
      return;
    }
    const existing = rows.find((row) => row.id === prepared.conversationId);
    if (existing) {
      if (existing.peerUid !== prepared.peerUid) {
        fail('permission');
        return;
      }
      stopContents = watchConversationContents(session, existing.id, receive, fail);
      stopInbox?.();
      return;
    }
    receive({
      exists: false,
      conversation: {
        id: prepared.conversationId,
        memberIds: [session.uid, prepared.peerUid],
        peerUid: prepared.peerUid,
        peerName: prepared.peerName,
        preview: '',
        lastMessageAt: null,
        lastSenderId: null,
        lastReadAt: null,
      },
      messages: [],
    });
  }, fail);
  if (stopContents) stopInbox();
  return () => {
    active = false;
    stopInbox?.();
    stopContents?.();
  };
}
export function watchPrivateConversations(
  session: MessagingSession,
  receive: (rows: PrivateConversation[]) => void,
  fail: Fail,
) {
  return watchInbox(session, (rows) => receive(rows), fail);
}
function watchInbox(
  session: MessagingSession,
  receive: (rows: PrivateConversation[], unreadableIds: string[]) => void,
  fail: Fail,
) {
  assertUser(session.uid);
  let active = true;
  let generation = 0;
  const stop = onSnapshot(
    query(
      collection(getDb(), 'conversations'),
      where('type', '==', 'dm'),
      where('schoolId', '==', session.schoolId),
      where('memberIds', 'array-contains', session.uid),
      orderBy('updatedAt', 'desc'),
      limit(100),
    ),
    { includeMetadataChanges: true },
    (snapshot) => {
      if (!active) return;
      const request = ++generation;
      try {
        assertUser(session.uid);
        if (!confirmed(snapshot.metadata)) return;
        // A row that is not this member's two-person DM in this school is left
        // out, never shown. It must not take the valid conversations with it.
        const unreadableIds: string[] = [];
        const rows = snapshot.docs.flatMap((entry) => {
          try {
            return [parseConversation(entry.id, entry.data(), session)];
          } catch {
            unreadableIds.push(entry.id);
            return [];
          }
        });
        void Promise.all(
          rows.map(async (row) => ({ ...row, peerName: await peerName(session, row.peerUid) })),
        ).then((named) => {
          if (!active || request !== generation) return;
          try {
            assertUser(session.uid);
            receive(named, unreadableIds);
          } catch (error) {
            fail(reason(error));
          }
        });
      } catch (error) {
        if (active) fail(reason(error));
      }
    },
    (error) => {
      generation += 1;
      if (active) fail(reason(error));
    },
  );
  return () => {
    active = false;
    generation += 1;
    stop();
  };
}
export function watchConversationContents(
  session: MessagingSession,
  id: string,
  receive: (contents: ConversationContents) => void,
  fail: Fail,
) {
  assertUser(session.uid);
  key(id);
  let active = true;
  let generation = 0;
  let stopMessages: (() => void) | undefined;
  let conversation: PrivateConversation | null = null;
  let messages: PrivateMessage[] | null = null;
  const emit = () => {
    if (active && conversation && messages) receive({ conversation, messages });
  };
  const reject = (error: unknown) => {
    stopMessages?.();
    stopMessages = undefined;
    conversation = null;
    messages = null;
    generation += 1;
    if (active) fail(reason(error));
  };
  const stop = onSnapshot(
    doc(getDb(), 'conversations', id),
    { includeMetadataChanges: true },
    (snapshot) => {
      if (!active) return;
      try {
        assertUser(session.uid);
        if (!confirmed(snapshot.metadata)) return;
        if (!snapshot.exists()) throw new MessagingError('permission');
        const parsed = parseConversation(id, snapshot.data(), session);
        const request = generation;
        conversation = { ...parsed, peerName: conversation?.peerName ?? null };
        void peerName(session, parsed.peerUid).then((name) => {
          if (
            active &&
            conversation &&
            request === generation &&
            getAuth()?.currentUser?.uid === session.uid
          ) {
            conversation = { ...conversation, peerName: name };
            emit();
          }
        });
        if (!stopMessages)
          stopMessages = onSnapshot(
            query(
              collection(getDb(), 'conversations', id, 'messages'),
              orderBy('createdAt', 'desc'),
              limit(100),
            ),
            { includeMetadataChanges: true },
            (snapshot) => {
              try {
                assertUser(session.uid);
                if (!confirmed(snapshot.metadata)) return;
                if (!conversation) throw new MessagingError('permission');
                messages = snapshot.docs
                  .map((entry) => parseMessage(entry.id, entry.data(), conversation!))
                  .reverse();
                emit();
              } catch (error) {
                reject(error);
              }
            },
            reject,
          );
        emit();
      } catch (error) {
        reject(error);
      }
    },
    reject,
  );
  return () => {
    active = false;
    generation += 1;
    stop();
    stopMessages?.();
  };
}
async function transactionSession(transaction: Transaction, session: MessagingSession) {
  assertUser(session.uid);
  const [profile, member] = await Promise.all([
    transaction.get(doc(getDb(), 'users', session.uid)),
    transaction.get(doc(getDb(), 'schools', session.schoolId, 'members', session.uid)),
  ]);
  assertUser(session.uid);
  if (
    !profile.exists() ||
    profile.data()?.schoolId !== session.schoolId ||
    !member.exists() ||
    member.data()?.status !== 'active'
  )
    throw new MessagingError('permission');
}
export function newPrivateMessageId(conversationId: string) {
  return doc(collection(getDb(), 'conversations', key(conversationId), 'messages')).id;
}
export async function sendPrivateMessage(
  session: MessagingSession,
  conversationId: string,
  messageId: string,
  content: string,
) {
  assertUser(session.uid);
  const body = content.trim();
  if (!body || body.length > 4000) throw new MessagingError('unavailable');
  const conversationRef = doc(getDb(), 'conversations', key(conversationId));
  const messageRef = doc(collection(conversationRef, 'messages'), key(messageId));
  await runTransaction(getDb(), async (transaction) => {
    await transactionSession(transaction, session);
    const [conversation, existing] = await Promise.all([
      transaction.get(conversationRef),
      transaction.get(messageRef),
    ]);
    if (!conversation.exists()) throw new MessagingError('permission');
    parseConversation(conversationId, conversation.data(), session);
    assertUser(session.uid);
    if (existing.exists()) {
      if (existing.data()?.senderId !== session.uid || existing.data()?.content !== body)
        throw new MessagingError('permission');
      return;
    }
    const stamp = serverTimestamp();
    const message = {
      conversationId,
      senderId: session.uid,
      content: body,
      type: 'text',
      readBy: [session.uid],
      createdAt: stamp,
    };
    transaction.set(messageRef, message);
    transaction.update(conversationRef, {
      lastMessage: { id: messageId, ...message },
      lastMessageText: body.slice(0, 50),
      lastMessageAt: stamp,
      lastMessageSenderId: session.uid,
      updatedAt: stamp,
    });
  });
  assertUser(session.uid);
}
export async function togglePrivateMessageReaction(
  session: MessagingSession,
  conversationId: string,
  messageId: string,
  emoji: '👍' | '❤️',
) {
  assertUser(session.uid);
  if (!['👍', '❤️'].includes(emoji)) throw new MessagingError('permission');
  const conversationRef = doc(getDb(), 'conversations', key(conversationId));
  const messageRef = doc(collection(conversationRef, 'messages'), key(messageId));
  await runTransaction(getDb(), async (transaction) => {
    await transactionSession(transaction, session);
    const [conversation, message] = await Promise.all([
      transaction.get(conversationRef),
      transaction.get(messageRef),
    ]);
    if (!conversation.exists() || !message.exists()) throw new MessagingError('permission');
    const parsed = parseConversation(conversationId, conversation.data(), session);
    parseMessage(messageId, message.data(), parsed);
    if (message.data().recalledAt) throw new MessagingError('permission');
    assertUser(session.uid);

    const reactions = { ...object(message.data().reactions) };
    const members = parseReactions(reactions)[emoji] ?? [];
    const next = members.includes(session.uid)
      ? members.filter((uid) => uid !== session.uid)
      : [...members, session.uid];
    if (next.length) reactions[emoji] = next;
    else delete reactions[emoji];
    transaction.update(messageRef, {
      reactions,
      updatedAt: serverTimestamp(),
    });
  });
  assertUser(session.uid);
}

export async function markConversationRead(
  session: MessagingSession,
  conversationId: string,
  messageIds: string[],
) {
  assertUser(session.uid);
  const reference = doc(getDb(), 'conversations', key(conversationId));
  await runTransaction(getDb(), async (transaction) => {
    await transactionSession(transaction, session);
    const conversation = await transaction.get(reference);
    if (!conversation.exists()) throw new MessagingError('permission');
    const parsed = parseConversation(conversationId, conversation.data(), session);
    const messages = await Promise.all(
      [...new Set(messageIds)]
        .slice(0, 100)
        .map((id) => transaction.get(doc(collection(reference, 'messages'), key(id)))),
    );
    assertUser(session.uid);
    for (const message of messages) {
      if (!message.exists()) continue;
      parseMessage(message.id, message.data(), parsed);
      transaction.update(message.ref, { readBy: arrayUnion(session.uid) });
    }
    transaction.update(reference, new FieldPath('lastReadBy', session.uid), serverTimestamp());
  });
  assertUser(session.uid);
}
export function parseNotification(
  id: string,
  row: DocumentData,
  source: AccountNotification['source'],
  session: MessagingSession,
): AccountNotification | 'unscoped' | null {
  if (
    (source === 'global' && row.userId !== session.uid) ||
    (row.userId && row.userId !== session.uid)
  )
    throw new MessagingError('permission');
  const data = object(row.data);
  const schoolId = text(data.schoolId) || text(row.schoolId);
  if (!schoolId) return 'unscoped';
  // Compare campus aliases, but keep the payload's actual school document ID in the link.
  const expectedSchool = toPublicSchoolId(session.schoolId);
  const belongsElsewhere = [row.schoolId, data.schoolId].some((value) =>
    value != null && value !== '' &&
    (typeof value !== 'string' || toPublicSchoolId(value) !== expectedSchool),
  );
  if (belongsElsewhere) return null;
  if (typeof row.title !== 'string' || typeof row.body !== 'string')
    throw new MessagingError('unavailable');
  return {
    id,
    source,
    title: row.title,
    body: row.body,
    type: text(row.type) || text(row.category) || 'system',
    read: row.read === true || row.isRead === true,
    createdAt: messageTime(row.createdAt),
    data: { ...data, schoolId },
  };
}
const NOTIFICATION_PAGE_SIZE = 50;
const NOTIFICATION_WRITE_CHUNK = 20;

export function watchAccountNotifications(
  session: MessagingSession,
  receive: (feed: NotificationFeed) => void,
  fail: Fail,
) {
  assertUser(session.uid);
  let active = true;
  const names = ['user', 'global'] as const;
  type Source = typeof names[number];
  type Window = { notifications: AccountNotification[]; unscopedCount: number; hasMore: boolean };
  const sources: Partial<Record<Source, Window>> = {};
  const listeners: Partial<Record<Source, () => void>> = {};
  const generations = { user: 0, global: 0 };
  const sizes = { user: NOTIFICATION_PAGE_SIZE, global: NOTIFICATION_PAGE_SIZE };
  const expanding = new Set<Source>();

  function publish() {
    if (!active || !sources.user || !sources.global) return;
    const notifications = [...sources.user.notifications, ...sources.global.notifications].sort(
      (a, b) => (Date.parse(b.createdAt ?? '') || 0) - (Date.parse(a.createdAt ?? '') || 0),
    );
    receive({
      notifications,
      unscopedCount: sources.user.unscopedCount + sources.global.unscopedCount,
      loadingEarlier: expanding.size > 0,
      loadEarlier: !expanding.size && names.some((source) => sources[source]?.hasMore)
        ? loadEarlier : undefined,
    });
  }
  function loadEarlier() {
    if (!active || expanding.size || !sources.user || !sources.global) return;
    const more = names.filter((source) => sources[source]?.hasMore);
    if (!more.length) return;
    for (const source of more) expanding.add(source);
    publish();
    try {
      assertUser(session.uid);
      for (const source of more) {
        sizes[source] += NOTIFICATION_PAGE_SIZE;
        listen(source);
      }
    } catch (error) {
      // A synchronous subscription failure invalidates the whole view until retry.
      active = false;
      names.forEach((source) => listeners[source]?.());
      fail(reason(error));
    }
  }
  function listen(source: Source) {
    // Expand only full sources. A live window keeps inserts/deletions at the page
    // boundary in sync without gaps between a stale cursor and newer notifications.
    const generation = ++generations[source];
    listeners[source]?.();
    const size = sizes[source];
    const current = () => active && generations[source] === generation;
    const reject = (error: unknown) => {
      if (!current()) return;
      delete sources[source];
      expanding.delete(source);
      fail(reason(error));
    };
    const target = source === 'user'
      ? query(collection(getDb(), 'users', key(session.uid), 'notifications'),
          orderBy('createdAt', 'desc'), limit(size + 1))
      : query(collection(getDb(), 'notifications'), where('userId', '==', session.uid),
          orderBy('createdAt', 'desc'), limit(size + 1));
    listeners[source] = onSnapshot(target, { includeMetadataChanges: true }, (snapshot) => {
      if (!current()) return;
      try {
        assertUser(session.uid);
        if (!confirmed(snapshot.metadata)) return;
        const parsed = snapshot.docs.slice(0, size).map((entry) =>
          parseNotification(entry.id, entry.data(), source, session));
        sources[source] = {
          notifications: parsed.filter((row): row is AccountNotification => !!row && row !== 'unscoped'),
          unscopedCount: parsed.filter((row) => row === 'unscoped').length,
          hasMore: snapshot.docs.length > size,
        };
        expanding.delete(source);
        publish();
      } catch (error) {
        reject(error);
      }
    }, reject);
  }
  try {
    names.forEach(listen);
  } catch (error) {
    active = false;
    names.forEach((source) => listeners[source]?.());
    throw error;
  }
  return () => {
    active = false;
    names.forEach((source) => listeners[source]?.());
  };
}

export async function markLoadedNotificationsRead(
  session: MessagingSession,
  notifications: readonly AccountNotification[],
  isCurrent: () => boolean = () => true,
) {
  const assertCurrent = () => {
    assertUser(session.uid);
    if (!isCurrent()) throw new MessagingError('permission');
  };
  assertCurrent();
  for (let offset = 0; offset < notifications.length; offset += NOTIFICATION_WRITE_CHUNK) {
    const chunk = notifications.slice(offset, offset + NOTIFICATION_WRITE_CHUNK);
    const refs = chunk.map((row) => row.source === 'user'
      ? doc(getDb(), 'users', key(session.uid), 'notifications', key(row.id))
      : doc(getDb(), 'notifications', key(row.id)));
    await runTransaction(getDb(), async (transaction) => {
      assertCurrent();
      await transactionSession(transaction, session);
      const snapshots = await Promise.all(refs.map((reference) => transaction.get(reference)));
      const current = snapshots.map((snapshot, index) => {
        const row = snapshot.exists()
          ? parseNotification(snapshot.id, snapshot.data(), chunk[index].source, session) : null;
        if (!row || row === 'unscoped') throw new MessagingError('permission');
        return row;
      });
      assertCurrent();
      current.forEach((row, index) => {
        if (!row.read) transaction.update(refs[index], row.source === 'user'
          ? { read: true, readAt: serverTimestamp() }
          : { isRead: true, readAt: serverTimestamp(), updatedAt: serverTimestamp() });
      });
    });
    assertCurrent();
  }
}

export function markAccountNotificationRead(session: MessagingSession, notification: AccountNotification) {
  return markLoadedNotificationsRead(session, [notification]);
}
function safeNoticeId(value: unknown): string | null {
  return typeof value === 'string' &&
    value.length > 0 &&
    value.length <= 128 &&
    !value.includes('/') &&
    value !== '.' &&
    value !== '..'
    ? value
    : null;
}

/** Notification types that always point at one record; without a link their IDs are missing. */
const DESTINATION_REQUIRED_TYPES = new Set([
  'live_session',
  'assignment_submission',
  'leave',
  'message',
  'library_due',
]);

/**
 * True when a notification should open a specific record but its payload lacks
 * the IDs to build the link (Figma SV995D 通知缺少目的地資料).
 */
export function notificationDestinationMissing(notification: AccountNotification): boolean {
  if (notificationDestination(notification)) return false;
  const data = notification.data ?? {};
  if (notification.type === 'announcement' && data.channel === 'dormitory') return true;
  return DESTINATION_REQUIRED_TYPES.has(notification.type);
}

/** 通知中心／首頁共用深連，僅連到現有服務與明確的資料來源。 */
export function notificationDestination(
  notification: AccountNotification,
): { href: string; label: string } | null {
  const data = notification.data ?? {};
  const schoolId = safeNoticeId(data.schoolId);
  const schoolParams = new URLSearchParams();
  if (schoolId) {
    schoolParams.set('campus', schoolId);
    schoolParams.set('schoolId', schoolId);
  }
  const schoolSearch = schoolId ? `?${schoolParams.toString()}` : '';
  if (notification.type === 'announcement' && data.channel === 'dormitory') {
    const id = safeNoticeId(data.dormAnnouncementId);
    if (!schoolId || (data.dormAnnouncementId != null && data.dormAnnouncementId !== '' && !id)) return null;
    return { href: dormAnnouncementHref(schoolId, id), label: '查看本棟公告' };
  }
  if (notification.type === 'announcement') {
    const announcementId = safeNoticeId(data.announcementId);
    // 校園公告通知來自 schools/{schoolId}/announcements，不能改開同編號的舊集合。
    if (schoolId && announcementId) schoolParams.set('source', 'school-announcement');
    const announcementSearch = schoolParams.size ? `?${schoolParams.toString()}` : '';
    return announcementId
      ? {
          href: `/announcements/${encodeURIComponent(announcementId)}${announcementSearch}`,
          label: '查看公告',
        }
      : { href: `/announcements${schoolSearch}`, label: '查看公告' };
  }
  if (notification.type === 'event') {
    const eventId = safeNoticeId(data.eventId);
    const source = data.source;
    if (
      eventId &&
      (source === 'school-club-events' || source === 'school-events' || source === 'legacy-events')
    ) {
      schoolParams.set('source', source);
      return {
        href: `/events/${encodeURIComponent(eventId)}?${schoolParams.toString()}`,
        label: '查看活動詳情',
      };
    }
    return { href: `/events${schoolSearch}`, label: '查看活動列表' };
  }
  if (notification.type === 'library_due') {
    if (data.loanId != null) {
      const loanId = safeNoticeId(data.loanId);
      if (!schoolId || !loanId) return null;
      schoolParams.set('loanId', loanId);
      return { href: `/library?${schoolParams.toString()}`, label: '查看這筆站內借閱' };
    }
    return { href: `/library${schoolSearch}`, label: '查看本校借閱服務' };
  }
  if (['friend_request', 'friend_invite', 'friend_accepted'].includes(notification.type)) {
    return { href: `/friends${schoolSearch}`, label: '開啟好友與邀請' };
  }
  if (notification.type === 'order') {
    const orderId = safeNoticeId(data.orderId);
    const params = schoolParams;
    if (orderId) params.set('orderId', orderId);
    const query = params.toString();
    return {
      href: query ? `/orders?${query}` : '/orders',
      label: '查看訂單／取餐',
    };
  }
  // An older course link can carry a saved browsing campus. The inbox has
  // already verified which school owns this notification.
  function academicDestination(href: string, label: string) {
    if (!schoolId) return { href, label };
    const destination = new URL(href, 'https://campus.local');
    destination.searchParams.delete('school');
    destination.searchParams.set('campus', schoolId);
    destination.searchParams.set('schoolId', schoolId);
    return { href: destination.pathname + destination.search + destination.hash, label };
  }
  if (notification.type === 'live_session') {
    const groupId = safeNoticeId(data.groupId) || safeNoticeId(data.courseId);
    if (!groupId) return null;
    const sessionId = safeNoticeId(data.sessionId);
    const base = `/course/${encodeURIComponent(groupId)}/attendance`;
    return academicDestination(
      sessionId ? `${base}?sessionId=${encodeURIComponent(sessionId)}` : base,
      '開啟點名',
    );
  }
  if (notification.type === 'assignment_submission') {
    const courseId = safeNoticeId(data.groupId) || safeNoticeId(data.courseId);
    if (!courseId) return null;
    const assignmentId = safeNoticeId(data.assignmentId);
    const href = assignmentId
      ? teacherSubmissionListHref(courseId, assignmentId)
      : `/teacher/course/${encodeURIComponent(courseId)}`;
    return academicDestination(href, '查看待批改繳交');
  }
  if (notification.type === 'leave') {
    const requestId = parseLeaveRequestId(data.leaveRequestId) || parseLeaveRequestId(data.requestId);
    const href = leaveRequestHref(requestId, data.schoolId);
    return href ? { href, label: '查看站內請假紀錄' } : null;
  }
  if (notification.type === 'grade' || notification.type === 'feedback') {
    const work = courseWorkHrefFromData(
      notification.data,
      notification.type === 'feedback' ? 'assignment' : notification.type,
    );
    if (work) return academicDestination(work, courseWorkOpenLabel(work));
    const course = courseHrefFromData(notification.data);
    if (course) return academicDestination(course, courseWorkOpenLabel(course));
    return academicDestination('/grades?tab=feedback', '查看課業成績與回饋');
  }
  if (notification.type === 'message') {
    const conversationId = data.conversationId;
    return typeof conversationId === 'string' &&
      conversationId.length > 0 &&
      !conversationId.includes('/') &&
      conversationId !== '.' &&
      conversationId !== '..'
      ? { href: `/dms/${encodeURIComponent(conversationId)}${schoolSearch}`, label: '開啟對話' }
      : null;
  }
  if (isAssignmentNotificationType(notification.type) || isMaterialNotificationType(notification.type)) {
    const href =
      courseWorkHrefFromData(notification.data, notification.type) ||
      courseHrefFromData(notification.data);
    if (href) return academicDestination(href, courseWorkOpenLabel(href));
  }
  return null;
}
