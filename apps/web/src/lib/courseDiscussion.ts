import {
  collection,
  doc,
  getDocFromServer,
  getDocsFromServer,
  onSnapshot,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  where,
  type DocumentData,
} from 'firebase/firestore';
import { getAuth, getDb } from '@/lib/firebase';
import type { GroupDiscussionPost } from '@/app/groups/groupDiscussionService';
import { readMemberGroup } from '@/app/groups/groupService';

type Scope = { uid: string; schoolId: string; courseId: string };
type Access = { status: 'ready'; name: string } | { status: 'loading' | 'denied' | 'error' };
const hiddenStates = [
  'draft',
  'scheduled',
  'pending',
  'unpublished',
  'archived',
  'cancelled',
  'canceled',
  'deleted',
];
const validId = (id: string) => Boolean(id && id.length <= 160 && !id.includes('/'));
export function watchCourseAccess(scope: Scope, publish: (access: Access) => void) {
  const { uid, schoolId, courseId } = scope;
  if (![uid, schoolId, courseId].every(validId)) {
    publish({ status: 'denied' });
    return () => {};
  }
  const db = getDb();
  let active = true;
  let name: string | undefined;
  let member = false;
  let failed = false;
  const waitingForServer = new Set<string>();
  const emit = () => {
    if (active && !failed)
      publish(
        member && name
          ? { status: 'ready', name }
          : { status: waitingForServer.size ? 'error' : 'loading' },
      );
  };
  const fail = (status: 'denied' | 'error') => {
    failed = true;
    if (active) publish({ status });
  };
  const error = (e: { code: string }) => fail(e.code === 'permission-denied' ? 'denied' : 'error');
  const stopCourse = onSnapshot(
    doc(db, 'groups', courseId),
    { includeMetadataChanges: true },
    (snap) => {
      name = undefined;
      if (snap.metadata.fromCache || snap.metadata.hasPendingWrites) waitingForServer.add('course');
      else waitingForServer.delete('course');
      if (getAuth()?.currentUser?.uid !== uid) return fail('denied');
      if (!snap.metadata.fromCache && !snap.metadata.hasPendingWrites) {
        const data = snap.data();
        if (data?.type !== 'course' || data.schoolId !== schoolId) return fail('denied');
        name = typeof data.name === 'string' && data.name.trim() ? data.name : '課程';
      }
      emit();
    },
    error,
  );
  const stopMember = onSnapshot(
    doc(db, 'groups', courseId, 'members', uid),
    { includeMetadataChanges: true },
    (snap) => {
      member = false;
      if (snap.metadata.fromCache || snap.metadata.hasPendingWrites) waitingForServer.add('member');
      else waitingForServer.delete('member');
      if (getAuth()?.currentUser?.uid !== uid) return fail('denied');
      if (!snap.metadata.fromCache && !snap.metadata.hasPendingWrites) {
        const data = snap.data();
        if (
          data?.status !== 'active' ||
          (data.uid != null && data.uid !== uid) ||
          (data.userId != null && data.userId !== uid) ||
          (data.schoolId != null && data.schoolId !== schoolId)
        )
          return fail('denied');
        member = true;
      }
      emit();
    },
    error,
  );
  return () => {
    active = false;
    stopCourse();
    stopMember();
  };
}

export const watchCourseDiscussion = watchCourseAccess;

function assertScope({ uid, schoolId, courseId }: Scope, ids: string[], current: () => boolean) {
  if (
    !current() ||
    getAuth()?.currentUser?.uid !== uid ||
    ![uid, schoolId, courseId, ...ids].every(validId)
  )
    throw new Error('課程或帳號已變更');
}

function visible(row: DocumentData | undefined, scope: Scope): row is DocumentData {
  return (
    !!row &&
    (row.schoolId == null || row.schoolId === scope.schoolId) &&
    (row.groupId == null || row.groupId === scope.courseId) &&
    row.published !== false &&
    row.deleted !== true &&
    row.deletedAt == null &&
    !hiddenStates.includes(row.status)
  );
}

export function discussionTime(value: unknown): number | undefined {
  if (typeof value === 'string') return Date.parse(value) || undefined;
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined;
  if (value && typeof value === 'object' && 'seconds' in value && typeof value.seconds === 'number')
    return value.seconds * 1000;
  return undefined;
}

export async function readCoursePublication(
  scope: Scope,
  intent: { postId: string; title: string; body: string },
  current: () => boolean,
): Promise<GroupDiscussionPost | null> {
  assertScope(scope, [intent.postId], current);
  const group = await readMemberGroup(scope.uid, scope.schoolId, scope.courseId);
  assertScope(scope, [intent.postId], current);
  if (group.type !== 'course') throw new Error('課程已變更');
  const saved = await getDocFromServer(
    doc(getDb(), 'groups', scope.courseId, 'posts', intent.postId),
  );
  assertScope(scope, [intent.postId], current);
  if (!saved.exists()) return null;
  const data = saved.data();
  if (
    !visible(data, scope) ||
    data.schoolId !== scope.schoolId ||
    data.authorId !== scope.uid ||
    data.clientIntentId !== intent.postId ||
    data.courseDiscussion !== true ||
    data.kind !== 'question' ||
    data.title !== intent.title ||
    data.body !== intent.body
  )
    throw new Error('原發布紀錄已變更');
  return {
    id: saved.id,
    groupId: scope.courseId,
    schoolId: scope.schoolId,
    authorId: scope.uid,
    authorName: typeof data.authorName === 'string' ? data.authorName : null,
    title: intent.title,
    body: intent.body,
    kind: 'question',
    createdAt: data.createdAt ?? null,
    ...(data.locked === true && { locked: true }),
  };
}

export async function readCourseThread(
  scope: Scope,
  post: GroupDiscussionPost,
  current: () => boolean,
) {
  assertScope(scope, [post.id], current);
  const db = getDb();
  const ref = doc(db, 'groups', scope.courseId, 'posts', post.id);
  const canonical = await getDocFromServer(ref);
  assertScope(scope, [post.id], current);
  const legacy = !canonical.exists();
  const saved = legacy ? await getDocFromServer(doc(db, 'groupPosts', post.id)) : canonical;
  const data = saved.data();
  if (!visible(data, scope) || (legacy && data.groupId !== scope.courseId))
    throw new Error('找不到討論');
  assertScope(scope, [post.id], current);
  const replies = await getDocsFromServer(
    legacy
      ? query(collection(db, 'comments'), where('postId', '==', post.id))
      : query(collection(ref, 'comments'), orderBy('createdAt', 'asc')),
  );
  assertScope(scope, [post.id], current);
  return {
    title: typeof data.title === 'string' ? data.title : post.title,
    body: typeof data.body === 'string' ? data.body : post.body,
    locked: data.locked === true,
    legacy,
    replies: replies.docs
      .flatMap((entry) => {
        const row = entry.data();
        return visible(row, scope) &&
          (row.postId == null || row.postId === post.id) &&
          typeof row.body === 'string'
          ? [
              {
                id: entry.id,
                body: row.body,
                author: typeof row.authorName === 'string' ? row.authorName : '課程成員',
                time: discussionTime(row.createdAt),
              },
            ]
          : [];
      })
      .sort((a, b) => (a.time ?? 0) - (b.time ?? 0) || a.id.localeCompare(b.id)),
  };
}

export async function replyToCourseThread(
  scope: Scope,
  postId: string,
  replyId: string,
  text: string,
  current: () => boolean,
) {
  const body = text.trim();
  assertScope(scope, [postId, replyId], current);
  if (!body || body.length > 5000) throw new Error('回覆需為 1 到 5000 字');
  const db = getDb();
  const group = doc(db, 'groups', scope.courseId);
  const post = doc(group, 'posts', postId);
  const reply = doc(post, 'comments', replyId);
  return runTransaction(db, async (tx) => {
    const [course, member, thread, existing] = await Promise.all([
      tx.get(group),
      tx.get(doc(group, 'members', scope.uid)),
      tx.get(post),
      tx.get(reply),
    ]);
    assertScope(scope, [postId, replyId], current);
    if (
      course.data()?.type !== 'course' ||
      course.data()?.schoolId !== scope.schoolId ||
      member.data()?.status !== 'active'
    )
      throw new Error('課程權限已變更');
    const data = thread.data();
    if (!visible(data, scope)) throw new Error('找不到討論');
    if (existing.exists()) {
      const saved = existing.data();
      if (saved.authorId === scope.uid && saved.body === body) return;
      throw new Error('回覆內容已變更');
    }
    if (data.locked === true) throw new Error('此討論已鎖定');
    const displayName = getAuth()?.currentUser?.displayName?.trim();
    tx.set(reply, {
      groupId: scope.courseId,
      postId,
      authorId: scope.uid,
      ...(displayName && displayName !== '助理回覆' && { authorName: displayName }),
      body,
      createdAt: serverTimestamp(),
    });
  });
}
