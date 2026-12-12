import { beforeEach, expect, it, vi } from 'vitest';
import {
  readCoursePublication,
  readCourseThread,
  replyToCourseThread,
  watchCourseDiscussion,
} from './courseDiscussion';
import { type GroupDiscussionPost } from '@/app/groups/groupDiscussionService';

type Row = Record<string, unknown>;
const state = vi.hoisted(() => ({
  uid: 'one',
  docs: new Map<string, Row>(),
  watchers: new Map<string, (snap: unknown) => void>(),
  reads: [] as string[],
  committed: [] as string[],
}));
function snapshot(path: string) {
  return {
    id: path.split('/').at(-1),
    data: () => state.docs.get(path),
    exists: () => state.docs.has(path),
    metadata: { fromCache: false, hasPendingWrites: false },
  };
}
vi.mock('@/app/groups/groupService', () => ({
  readMemberGroup: vi.fn(async () => ({ type: 'course' })),
}));
vi.mock('@/lib/firebase', () => ({
  getAuth: () => ({ currentUser: { uid: state.uid } }),
  getDb: () => '',
}));
vi.mock('firebase/firestore', () => ({
  doc: (...parts: string[]) => parts.filter(Boolean).join('/'),
  collection: (...parts: string[]) => parts.filter(Boolean).join('/'),
  orderBy: vi.fn(),
  where: vi.fn(),
  query: (path: string) => path,
  getDocFromServer: async (path: string) => {
    state.reads.push(path);
    return snapshot(path);
  },
  getDocsFromServer: async (path: string) => ({
    docs: Array.from(state.docs.keys())
      .filter((key) => key.startsWith(path + '/'))
      .map((key) => snapshot(key)),
  }),
  serverTimestamp: () => 'server-time',
  onSnapshot: (path: string, _opts: unknown, next: (snap: unknown) => void) => {
    state.watchers.set(path, next);
    return () => state.watchers.delete(path);
  },
  runTransaction: async (_db: unknown, work: (tx: unknown) => Promise<void>) =>
    work({
      get: async (path: string) => snapshot(path),
      set: (path: string, row: Row) => {
        state.committed.push(path);
        state.docs.set(path, row);
      },
    }),
}));
const scope = { uid: 'one', schoolId: 'pu', courseId: 'db' };
const path = 'groups/db/posts/p';
const member = 'groups/db/members/one';
const post: GroupDiscussionPost = {
  id: 'p',
  title: '討論',
  body: '',
  authorId: 'one',
  authorName: null,
  kind: 'question',
  createdAt: null,
  schoolId: 'pu',
  groupId: 'db',
};
beforeEach(() => {
  state.uid = 'one';
  state.reads = [];
  state.committed = [];
  state.watchers.clear();
  state.docs = new Map([
    ['groups/db', { name: '資料庫', type: 'course', schoolId: 'pu' }],
    [member, { status: 'active' }],
    [path, { ...post }],
  ]);
});
it('opens only after both live server snapshots agree, and drops access on school or membership changes', () => {
  const publish = vi.fn();
  const stop = watchCourseDiscussion(scope, publish);
  state.watchers.get('groups/db')!(snapshot('groups/db'));
  state.watchers.get(member)!({
    ...snapshot(member),
    metadata: { fromCache: true, hasPendingWrites: false },
  });
  expect(publish).not.toHaveBeenCalledWith({ status: 'ready', name: '資料庫' });
  expect(publish).toHaveBeenLastCalledWith({ status: 'error' });
  state.watchers.get(member)!(snapshot(member));
  expect(publish).toHaveBeenLastCalledWith({ status: 'ready', name: '資料庫' });
  state.docs.set(member, { status: 'left' });
  state.watchers.get(member)!(snapshot(member));
  expect(publish).toHaveBeenLastCalledWith({ status: 'denied' });
  stop();
  expect(state.watchers.size).toBe(0);
});
it('replays one stable reply once, rejects replacement text and respects a lock or withdrawal at the point of write', async () => {
  const send = (id: string, text: string) => replyToCourseThread(scope, 'p', id, text, () => true);
  await send('r', '原內容');
  await send('r', '原內容');
  expect(state.committed).toEqual([path + '/comments/r']);
  await expect(send('r', '其他')).rejects.toThrow();
  state.docs.set(path, { ...post, locked: true });
  await expect(send('r2', '其他')).rejects.toThrow('已鎖定');
  state.docs.set(path, { ...post, status: 'archived' });
  await expect(send('r3', '其他')).rejects.toThrow();
  state.docs.set(path, { ...post });
  state.docs.set(member, { status: 'left' });
  await expect(send('r4', '其他')).rejects.toThrow();
  expect(state.committed).toHaveLength(1);
});
it('never displays another school, group or withdrawn thread; legacy comments are read-only and scoped to the exact post', async () => {
  state.docs.set(path, { ...post, schoolId: 'elsewhere' });
  await expect(readCourseThread(scope, post, () => true)).rejects.toThrow();
  state.docs.delete(path);
  state.docs.set('groupPosts/p', { ...post, groupId: 'other' });
  await expect(readCourseThread(scope, post, () => true)).rejects.toThrow();
  state.docs.set('groupPosts/p', { ...post, groupId: 'db' });
  state.docs.set('comments/ours', { postId: 'p', body: '既有回覆' });
  state.docs.set('comments/other', { postId: 'foreign', body: '不應顯示' });
  const result = await readCourseThread(scope, post, () => true);
  expect(result.legacy).toBe(true);
  expect(result.replies.map((r) => r.body)).toEqual(['既有回覆']);
  state.uid = 'other';
  await expect(readCourseThread(scope, post, () => true)).rejects.toThrow();
  await expect(replyToCourseThread(scope, 'p', 'r', 'hi', () => true)).rejects.toThrow();
});

it('reads the exact publication ID from the server and verifies the account, scope, immutable content, and visibility', async () => {
  const intent = { postId: 'p', title: post.title, body: post.body };
  const original = { ...post, clientIntentId: 'p', courseDiscussion: true };
  const read = () => readCoursePublication(scope, intent, () => true);
  state.docs.delete(path);
  await expect(read()).resolves.toBeNull();
  state.docs.set(path, original);
  await expect(read()).resolves.toMatchObject({
    id: 'p',
    title: post.title,
    authorId: 'one',
    schoolId: 'pu',
  });
  for (const change of [
    { authorId: 'another' },
    { schoolId: 'other' },
    { clientIntentId: 'different' },
    { body: 'edited' },
    { title: 'changed' },
    { status: 'deleted' },
    { courseDiscussion: false },
  ]) {
    state.docs.set(path, { ...original, ...change });
    await expect(read()).rejects.toThrow();
  }
  expect(state.reads.every((p) => p === path)).toBe(true);
});
