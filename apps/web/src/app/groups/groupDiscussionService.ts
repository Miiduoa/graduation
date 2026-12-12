import { assertPrivateFileNamespace } from '@campus/shared/src/privateFileMedia';
import { privateAttachmentPaths } from '@campus/shared/src/privateFileMedia';
import {
  deleteDoc,
  doc,
  runTransaction,
  serverTimestamp,
  updateDoc,
  type DocumentData,
} from 'firebase/firestore';
import { getAuth, getCloudFunctionUrl, getDb, isFirebaseConfigured } from '@/lib/firebase';
import { readMemberGroup, type MemberGroup } from './groupService';

export type GroupDiscussionPost = {
  id: string;
  groupId: string;
  kind: 'post' | 'question' | 'announcement';
  title: string;
  body: string;
  attachments?: string[];
  locked?: boolean;
  authorId: string;
  authorName: string | null;
  schoolId: string;
  createdAt: unknown;
};

export type DiscussionCursor = { id: string; createdAt: { seconds: number; nanoseconds: number } };

export type DiscussionPage = {
  posts: GroupDiscussionPost[];
  cursor: DiscussionCursor | null;
  hasMore: boolean;
};

export type CreateDiscussionInput = {
  title: string;
  body: string;
  attachments?: string[];
  kind?: 'post' | 'question' | 'announcement';
  /** 每次發布意圖的穩定 ID；重試必須重用，成功後換新意圖。 */
  postId: string;
  courseDiscussion?: true;
};

type CurrentScope = () => boolean;
const PAGE_SIZE = 20;
const MANAGER_ROLES = new Set(['owner', 'admin', 'instructor', 'moderator']);

function validId(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && !value.includes('/');
}

function assertCurrent(uid: string, current: CurrentScope = () => true) {
  if (!isFirebaseConfigured() || !uid || !current() || getAuth()?.currentUser?.uid !== uid) {
    throw Object.assign(new Error('Account or connection changed'), { code: 'unauthenticated' });
  }
}

function canManage(role: string): boolean {
  return MANAGER_ROLES.has(role);
}

export function createPublicationIntentId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    return `p_${Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')}`;
  }
  throw new Error('Cryptographic randomness is unavailable');
}

function mapPost(
  groupId: string,
  entry: { id: string; data: () => DocumentData },
): GroupDiscussionPost | null {
  const data = entry.data();
  if (!validId(entry.id)) return null;
  const kind =
    data.kind === 'question' || data.kind === 'announcement' || data.kind === 'post'
      ? data.kind
      : 'post';
  const title = typeof data.title === 'string' ? data.title.trim() : '';
  const body = typeof data.body === 'string' ? data.body.trim() : '';
  const authorId = typeof data.authorId === 'string' ? data.authorId : '';
  if (!title || (!body && data.courseDiscussion !== true) || !validId(authorId)) return null;
  return {
    id: entry.id,
    groupId,
    kind,
    title,
    body,
    ...(data.locked === true && { locked: true }),
    authorId,
    authorName: typeof data.authorName === 'string' ? data.authorName : null,
    schoolId: typeof data.schoolId === 'string' ? data.schoolId : '',
    createdAt: data.createdAt ?? null,
    attachments: privateAttachmentPaths(data.attachments),
  };
}

function samePublication(
  data: DocumentData,
  input: { title: string; body: string; kind: string; uid: string; schoolId: string;
    attachments?: string[]; },
): boolean {
  return (
    data.authorId === input.uid &&
    data.schoolId === input.schoolId &&
    (data.kind ?? 'post') === input.kind &&
    typeof data.title === 'string' &&
    data.title.trim() === input.title &&
    typeof data.body === 'string' &&
    data.body.trim() === input.body &&
    JSON.stringify(data.attachments ?? []) === JSON.stringify(input.attachments ?? [])
  );
}

export async function loadGroupDiscussionPage(
  uid: string,
  schoolId: string,
  groupId: string,
  current: CurrentScope = () => true,
  cursor: DiscussionCursor | null = null,
): Promise<{ group: MemberGroup; page: DiscussionPage }> {
  assertCurrent(uid, current);
  if (!validId(groupId)) throw new Error('Invalid group identifier');
  const group = await readMemberGroup(uid, schoolId, groupId);
  assertCurrent(uid, current);
  const user = getAuth()!.currentUser!;
  const token = await user.getIdToken();
  assertCurrent(uid, current);
  if (getAuth()?.currentUser !== user) throw Object.assign(new Error('Login session changed'), { code: 'unauthenticated' });
  const response = await fetch(getCloudFunctionUrl('listGroupDiscussionPage'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ data: { groupId, pageSize: PAGE_SIZE, cursor } }),
    cache: 'no-store',
    signal: AbortSignal.timeout(20000),
  });
  const payload = await response.json();
  assertCurrent(uid, current);
  if (getAuth()?.currentUser !== user) throw Object.assign(new Error('Login session changed'), { code: 'unauthenticated' });
  if (!response.ok || payload.error) {
    const denied = response.status === 401 || response.status === 403 ||
      ['PERMISSION_DENIED', 'UNAUTHENTICATED'].includes(payload.error?.status);
    throw Object.assign(new Error('無法載入群組貼文'), { code: denied ? 'permission-denied' : 'unavailable' });
  }
  const page = payload.result as DiscussionPage;
  const posts = page.posts
    .map((entry) => mapPost(groupId, { id: entry.id, data: () => entry }))
    .filter((row): row is GroupDiscussionPost => row != null);
  return { group, page: { posts, cursor: page.cursor, hasMore: page.hasMore } };
}

function assertTxnScope(uid: string, schoolId: string, current: CurrentScope) {
  // Firestore may retry this callback; every attempt must re-check live scope.
  if (!isFirebaseConfigured() || !current() || getAuth()?.currentUser?.uid !== uid) {
    throw new Error('Account or connection changed');
  }
  if (!validId(schoolId)) throw new Error('Invalid school identifier');
}

/**
 * 以穩定 postId 原子建立貼文（runTransaction）：
 * - 不存在 → create（規則：authorId == auth.uid）
 * - 已存在且同作者同內容 → 回傳既有，不寫入
 * - 已存在但內容／作者不同 → 拒絕，不覆寫 likes／編輯
 */
export async function createGroupDiscussionPost(
  uid: string,
  schoolId: string,
  groupId: string,
  input: CreateDiscussionInput,
  current: CurrentScope,
  authorName?: string | null,
): Promise<GroupDiscussionPost> {
  assertCurrent(uid, current);
  if (!validId(groupId) || !validId(input.postId)) throw new Error('Invalid group or post identifier');
  const group = await readMemberGroup(uid, schoolId, groupId);
  assertCurrent(uid, current);
  const title = input.title.trim();
  const body = input.body.trim();
  if (input.courseDiscussion && group.type !== 'course') throw new Error('Not a course');
  if (!title || title.length > (input.courseDiscussion ? 60 : 120)) throw new Error('Invalid title');
  if ((!body && !input.courseDiscussion) || body.length > 8000) throw new Error('Invalid body');
  const kind = input.kind ?? 'post';
  if (kind === 'announcement' && !canManage(group.role)) {
    throw new Error('Only group managers can post announcements');
  }

  for (const path of input.attachments ?? []) assertPrivateFileNamespace(path, `groups/${groupId}/posts/${input.postId}`);
  const ref = doc(getDb(), 'groups', groupId, 'posts', input.postId);
  const memberRef = doc(getDb(), 'groups', groupId, 'members', uid);
  const author = authorName?.trim() || null;
  const payload = {
    kind,
    title,
    body,
    topic: '討論',
    ...(input.courseDiscussion && { courseDiscussion: true }),
    createdAt: serverTimestamp(),
    authorId: uid,
    authorName: author,
    schoolId,
    likes: 0,
    likedBy: [] as string[],
    clientIntentId: input.postId,
    published: true,
    status: 'published',
    deleted: false,
    deletedAt: null,
    ...(input.attachments?.length ? { attachments: input.attachments } : {}),
  };

  const result = await runTransaction(getDb(), async (transaction) => {
    assertTxnScope(uid, schoolId, current);
    const [existing, member] = await Promise.all([
      transaction.get(ref),
      transaction.get(memberRef),
    ]);
    assertTxnScope(uid, schoolId, current);
    if (!member.exists() || member.data()?.status !== 'active') {
      throw new Error('Group membership is no longer active');
    }
    if (member.data()?.schoolId != null && member.data()?.schoolId !== schoolId) {
      throw new Error('Group does not match this account and school');
    }
    if (existing.exists()) {
      const data = existing.data()!;
      if (
        (!input.courseDiscussion || (data.courseDiscussion === true && data.clientIntentId === input.postId)) &&
        samePublication(data, { title, body, kind, uid, schoolId, attachments: input.attachments })
      ) {
        const mapped = mapPost(groupId, existing);
        if (!mapped) throw new Error('Existing post could not be confirmed');
        return { status: 'existing' as const, post: mapped };
      }
      // 絕不 transaction.set 覆寫已變更貼文（保留 likes／既有編輯）。
      throw new Error('Post intent conflict');
    }
    transaction.set(ref, payload);
    return { status: 'created' as const };
  });

  assertCurrent(uid, current);
  if (getAuth()?.currentUser?.uid !== uid) throw new Error('Account or connection changed');
  if (result.status === 'existing') return result.post;
  return {
    id: input.postId,
    groupId,
    kind,
    title,
    body,
    authorId: uid,
    authorName: author,
    schoolId,
    createdAt: null,
    attachments: input.attachments ?? [],
  };
}

export async function updateGroupDiscussionPost(
  uid: string,
  schoolId: string,
  groupId: string,
  postId: string,
  input: { title: string; body: string },
  current: CurrentScope,
  existing?: GroupDiscussionPost,
): Promise<void> {
  assertCurrent(uid, current);
  if (!validId(postId)) throw new Error('Invalid post identifier');
  const group = await readMemberGroup(uid, schoolId, groupId);
  assertCurrent(uid, current);
  const title = input.title.trim();
  const body = input.body.trim();
  if (!title || title.length > 120 || !body || body.length > 8000) throw new Error('Invalid content');
  if (existing && existing.authorId !== uid && !canManage(group.role)) {
    throw new Error('Not allowed to edit this post');
  }
  await updateDoc(doc(getDb(), 'groups', groupId, 'posts', postId), { title, body });
  assertCurrent(uid, current);
}

export async function deleteGroupDiscussionPost(
  uid: string,
  schoolId: string,
  groupId: string,
  postId: string,
  current: CurrentScope,
  existing?: GroupDiscussionPost,
): Promise<void> {
  assertCurrent(uid, current);
  if (!validId(postId)) throw new Error('Invalid post identifier');
  const group = await readMemberGroup(uid, schoolId, groupId);
  assertCurrent(uid, current);
  if (existing && existing.authorId !== uid && !canManage(group.role)) {
    throw new Error('Not allowed to delete this post');
  }
  await deleteDoc(doc(getDb(), 'groups', groupId, 'posts', postId));
  assertCurrent(uid, current);
}

export function canEditPost(role: string, authorId: string, uid: string): boolean {
  return authorId === uid || canManage(role);
}
