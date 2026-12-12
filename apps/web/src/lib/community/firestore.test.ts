import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createBoard, getBoardById, listBoards, fetchRecentCampusPosts, listActiveStoriesForSchool, listCourseReviews, listSubscribedBoardIds, markStoryViewed, peersAtPoi } from './firestore';

const mocks = vi.hoisted(() => ({ addDoc: vi.fn(), getDoc: vi.fn(), setDoc: vi.fn(), getDocs: vi.fn(), query: vi.fn((...parts: unknown[]) => parts), where: vi.fn((...parts: unknown[]) => parts) }));
vi.mock('@/lib/firebase', () => ({ getDb: () => ({}) }));
vi.mock('firebase/firestore', () => ({
  addDoc: mocks.addDoc,
  getDocs: mocks.getDocs,
  doc: (_db: unknown, ...path: string[]) => path.join('/'),
  getDoc: mocks.getDoc,
  setDoc: mocks.setDoc,
  serverTimestamp: () => 'server-time',
  query: mocks.query,
  where: mocks.where,
  collection: (_db: unknown, ...path: string[]) => path.join('/'),
  limit: (value: number) => ({ limit: value }),
  orderBy: (field: string, direction: string) => ({ orderBy: field, direction }),
}));
beforeEach(() => {
  vi.clearAllMocks();
  mocks.getDocs.mockReset();
});
afterEach(() => {
  vi.useRealTimers();
});

it.each([
  ['subscriptions', () => listSubscribedBoardIds('student', 'pu')],
  ['presence', () => peersAtPoi('pu', 'library')],
])('propagates unavailable %s reads instead of inventing an empty result', async (_name, read) => {
  const failure = new Error('permission denied');
  mocks.getDocs.mockRejectedValue(failure);
  await expect(read()).rejects.toBe(failure);
});

it('retains the selected board when retrying a query without its sort index', async () => {
  mocks.getDocs.mockRejectedValueOnce(new Error('missing index')).mockResolvedValue({ docs: [] });
  await expect(fetchRecentCampusPosts('pu', 'science')).resolves.toEqual([]);
  expect(mocks.query.mock.calls[1]).toContainEqual(['boardId', '==', 'science']);
});


it('records each reader once in the story, school and author scope', async () => {
  const story = { id: 'story', schoolId: 'pu', authorUid: 'author' };
  const path = 'campusStories/story/schools/pu/authors/author/views/reader';
  mocks.getDoc.mockResolvedValueOnce({ exists: () => false }).mockResolvedValueOnce({ exists: () => true });
  await markStoryViewed(story, 'author');
  await markStoryViewed(story, 'reader');
  await markStoryViewed(story, 'reader');
  expect(mocks.getDoc.mock.calls).toEqual([[path], [path]]);
  expect(mocks.setDoc).toHaveBeenCalledExactlyOnceWith(path, { viewerUid: 'reader', viewedAt: 'server-time' });
});

it('lists stories with a school and unexpired bound that rules can prove', async () => {
  const now = 1_700_000_000_000;
  vi.useFakeTimers();
  vi.setSystemTime(now);
  mocks.getDocs.mockResolvedValue({
    docs: [
      { id: 'live', data: () => ({ schoolId: 'pu', expiresAt: now + 3_600_000 }) },
      { id: 'soon', data: () => ({ schoolId: 'pu', expiresAt: now + 30_000 }) },
      { id: 'expired', data: () => ({ schoolId: 'pu', expiresAt: now - 1 }) },
      { id: 'missing', data: () => ({ schoolId: 'pu' }) },
    ],
  });
  await expect(listActiveStoriesForSchool('pu', 40)).resolves.toEqual([
    { id: 'live', schoolId: 'pu', expiresAt: now + 3_600_000 },
    { id: 'soon', schoolId: 'pu', expiresAt: now + 30_000 },
  ]);
  expect(mocks.query).toHaveBeenCalledTimes(1);
  expect(mocks.query).toHaveBeenCalledWith(
    'campusStories',
    ['schoolId', '==', 'pu'],
    ['expiresAt', '>', now + 3_000],
    { orderBy: 'expiresAt', direction: 'desc' },
    { limit: 40 },
  );
});

it('retries without the expiry sort while still constraining expiresAt', async () => {
  const now = 1_700_000_000_000;
  vi.useFakeTimers();
  vi.setSystemTime(now);
  mocks.getDocs.mockRejectedValueOnce(new Error('missing index')).mockResolvedValue({ docs: [] });
  await expect(listActiveStoriesForSchool('pu')).resolves.toEqual([]);
  expect(mocks.query).toHaveBeenCalledTimes(2);
  expect(mocks.query.mock.calls[1]).toEqual([
    'campusStories',
    ['schoolId', '==', 'pu'],
    ['expiresAt', '>', now + 3_000],
    { limit: 80 },
  ]);
});

it('retries permission-denied once with a slightly higher bound', async () => {
  vi.useFakeTimers();
  vi.setSystemTime(1_700_000_000_000);
  mocks.getDocs.mockRejectedValueOnce({ code: 'permission-denied' }).mockResolvedValue({ docs: [] });
  await expect(listActiveStoriesForSchool('pu')).resolves.toEqual([]);
  expect(mocks.query).toHaveBeenCalledTimes(2);
  expect(mocks.query.mock.calls[1]).toContainEqual(['expiresAt', '>', Date.now() + 15_000]);
});

it('propagates a repeated permission-denied without further queries', async () => {
  const failure = { code: 'permission-denied' };
  mocks.getDocs.mockRejectedValue(failure);
  await expect(listActiveStoriesForSchool('pu')).rejects.toBe(failure);
  expect(mocks.query).toHaveBeenCalledTimes(2);
  for (const parts of mocks.query.mock.calls) {
    expect(parts).toContainEqual(['schoolId', '==', 'pu']);
    expect(parts).toContainEqual(['expiresAt', '>', expect.any(Number)]);
  }
});

it.each(['permission-denied', 'unauthenticated'])('propagates a %s review read without falling back to a second query', async (code) => {
  const failure = Object.assign(new Error(code), { code });
  mocks.getDocs.mockRejectedValueOnce(failure).mockResolvedValue({ docs: [] });
  await expect(listCourseReviews('pu')).rejects.toBe(failure);
  expect(mocks.getDocs).toHaveBeenCalledOnce();
});

it.each([undefined, false, true])('persists explicit board signatures and reads legacy anonymous defaults (%s)', async (requiresSignedPosts) => {
  mocks.addDoc.mockResolvedValue({ id: 'discussion' });
  await expect(createBoard({ schoolId: 'pu', name: '校務討論', type: 'anon', createdBy: 'editor', defaultAnonymous: true, requiresSignedPosts })).resolves.toBe('discussion');
  const [path, saved] = mocks.addDoc.mock.calls[0];
  expect(path).toBe('schools/pu/boards');
  expect(saved.defaultAnonymous).toBe(requiresSignedPosts !== true);
  if (requiresSignedPosts) expect(saved.requiresSignedPosts).toBe(true);
  else expect(saved).not.toHaveProperty('requiresSignedPosts');
  const doc = { id: 'discussion', data: () => saved, exists: () => true };
  mocks.getDocs.mockResolvedValue({ docs: [doc] });
  mocks.getDoc.mockResolvedValue(doc);
  const expected = { id: doc.id, ...saved };
  await expect(listBoards('pu')).resolves.toEqual([expected]);
  await expect(getBoardById('pu', doc.id)).resolves.toEqual(expected);
});
