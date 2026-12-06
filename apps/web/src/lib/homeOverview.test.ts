import { beforeEach, expect, it, vi } from 'vitest';
import { feedbackPredatesSubmission, loadHomeData } from './homeOverview';
import { getDoc, getDocs } from 'firebase/firestore';
import { isFirebaseConfigured } from './firebase';

vi.mock('./firebase', () => ({ getDb: () => ({}), isFirebaseConfigured: vi.fn(() => true) }));
vi.mock('firebase/firestore', () => ({
  collection: (_db: unknown, ...parts: string[]) => parts.join('/'),
  doc: (_db: unknown, ...parts: string[]) => parts.join('/'),
  getDoc: vi.fn(),
  getDocs: vi.fn(),
}));
const confirmed = { fromCache: false, hasPendingWrites: false };
const entry = (id: string, data: Record<string, unknown>) => ({ id, data: () => data, metadata: confirmed });
beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(isFirebaseConfigured).mockReturnValue(true);
});
it('compares feedback and resubmissions using the accepted Taipei wall-time contract', () => {
  expect(feedbackPredatesSubmission('2026-10-11T10:00:00', '2026-10-11T03:00:00Z')).toBe(true);
  expect(feedbackPredatesSubmission('2026-10-11T03:00:00Z', '2026-10-11T10:00:00')).toBe(false);
  expect(feedbackPredatesSubmission('2026-10-11T10:00:00', '2026-10-11T02:00:00Z')).toBe(false);
});
it('requires a configured service and authenticated user', async () => {
  await expect(loadHomeData('')).rejects.toThrow();
  vi.mocked(isFirebaseConfigured).mockReturnValue(false);
  await expect(loadHomeData('alice')).rejects.toThrow();
  expect(getDocs).not.toHaveBeenCalled();
});
it('returns an empty account without sample courses', async () => {
  vi.mocked(getDocs).mockResolvedValue({ docs: [] } as never);
  expect(await loadHomeData('alice')).toEqual({
    courses: [],
    tasks: [],
    recentFeedback: [],
    unreadCount: 0,
  });
  expect(getDocs).toHaveBeenCalledWith('users/alice/groups');
});
it('reports an empty cached membership snapshot as unconfirmed for calendar reads', async () => {
  vi.mocked(getDocs)
    .mockResolvedValueOnce({ docs: [], metadata: { ...confirmed, fromCache: true } } as never)
    .mockResolvedValueOnce({ docs: [], metadata: confirmed } as never);
  const cached = await loadHomeData('alice', { forCalendar: true });
  expect(cached.tasks).toEqual([]);
  expect(cached.tasksUnconfirmed).toBe(true);
  const fresh = await loadHomeData('alice', { forCalendar: true });
  expect(fresh.tasksUnconfirmed).toBeUndefined();
});
it('preserves date-only deadlines and interprets unzoned school times in Taipei', async () => {
  vi.mocked(getDocs)
    .mockResolvedValueOnce({ docs: [entry('course', { type: 'course', status: 'active' })] } as never)
    .mockResolvedValueOnce({ docs: [
      entry('day', { dueAt: '2026-12-01' }),
      entry('clock', { dueAt: '2026-12-02T00:30:00' }),
      entry('invalid', { dueAt: '2026-02-30' }),
    ] } as never);
  vi.mocked(getDoc).mockResolvedValue({ exists: () => false } as never);
  const home = await loadHomeData('alice', { forCalendar: true });
  expect(home.tasks.map(({ id, dueAt }) => [id, dueAt])).toEqual([
    ['day', '2026-12-01'],
    ['clock', '2026-12-01T16:30:00.000Z'],
    ['invalid', null],
  ]);
});
function memberships(...ids: string[]) {
  return {
    metadata: confirmed,
    docs: ids.map((id) => entry(id, { type: 'course', status: 'active', name: id })),
  } as never;
}

it('保留其他課程與已核對繳交狀態的期限，省略未能核對的作業', async () => {
  vi.mocked(getDocs).mockImplementation(async (path) => {
    if (String(path) === 'users/alice/groups') return memberships('readable', 'down');
    if (String(path) === 'groups/down/assignments') throw new Error('course offline');
    return {
      metadata: confirmed,
      docs: [entry('known', {}), entry('submission-offline', {})],
    } as never;
  });
  vi.mocked(getDoc).mockImplementation(async (path) => {
    if (String(path).includes('/submission-offline/')) throw new Error('offline');
    return { metadata: confirmed, exists: () => false } as never;
  });

  const calendar = await loadHomeData('alice', { forCalendar: true });
  expect(calendar.tasks.map((task) => task.id)).toEqual(['known']);
  expect(calendar.tasksUnconfirmed).toBe(true);
  await expect(loadHomeData('alice')).rejects.toThrow();
});

it.each(['course', 'submission'])('所有 %s 讀取都失敗時不能確認空行事曆', async (stage) => {
  vi.mocked(getDocs).mockResolvedValueOnce(memberships('course'));
  if (stage === 'course') {
    vi.mocked(getDocs).mockRejectedValueOnce(new Error('offline'));
  } else {
    vi.mocked(getDocs).mockResolvedValueOnce({ metadata: confirmed, docs: [entry('hw', {})] } as never);
    vi.mocked(getDoc).mockRejectedValueOnce(new Error('offline'));
  }
  await expect(loadHomeData('alice', { forCalendar: true })).rejects.toThrow();
});

it('只確認一堂課沒有期限時，另一堂讀取失敗仍須標示不完整', async () => {
  vi.mocked(getDocs)
    .mockResolvedValueOnce(memberships('empty', 'offline'))
    .mockResolvedValueOnce({ metadata: confirmed, docs: [] } as never)
    .mockRejectedValueOnce(new Error('offline'));
  const calendar = await loadHomeData('alice', { forCalendar: true });
  expect(calendar.tasks).toEqual([]);
  expect(calendar.tasksUnconfirmed).toBe(true);
});

it('身分過期時捨棄同批帳號資料', async () => {
  vi.mocked(getDocs)
    .mockResolvedValueOnce(memberships('valid', 'expired'))
    .mockResolvedValueOnce({ metadata: confirmed, docs: [] } as never)
    .mockRejectedValueOnce({ code: 'unauthenticated' });
  await expect(loadHomeData('alice', { forCalendar: true })).rejects.toMatchObject({
    code: 'unauthenticated',
  });
});

it('uses only active course memberships and excludes submitted work and drafts', async () => {
  vi.mocked(getDocs)
    .mockResolvedValueOnce({
      metadata: confirmed,
      docs: [
        entry('c1', { type: 'course', status: 'active', name: 'Course', schoolId: 'pu', unreadCount: 2 }),
        entry('c2', { type: 'course', status: 'removed' }),
        entry('club', { type: 'club', status: 'active' }),
      ],
    } as never)
    .mockResolvedValueOnce({
      metadata: confirmed,
      docs: [
        entry('a1', { title: 'Pending', schoolId: 'another-campus', dueAt: '2026-10-10T12:00:00Z', allowLateSubmission: true }),
        entry('a2', { title: 'Submitted' }),
        entry('a3', { title: 'Draft', published: false }),
        entry('a4', { title: 'Closed', status: 'closed', dueAt: '2099-10-10T12:00:00Z' }),
      ],
    } as never);
  vi.mocked(getDoc).mockImplementation(
    async (path) =>
      ({
        metadata: confirmed,
        exists: () => String(path).includes('/a2/'),
        data: () => ({ submittedAt: '2026-10-07T10:00:00Z' }),
      }) as never,
  );
  const home = await loadHomeData('alice');
  expect(home.courses.map((c) => c.id)).toEqual(['c1']);
  expect(home.courses[0].href).toBe('/course/c1');
  expect(home.tasks).toEqual([
    {
      kind: 'assignment',
      id: 'a1',
      courseId: 'c1',
      schoolId: 'pu',
      courseName: 'Course',
      title: 'Pending',
      dueAt: '2026-10-10T12:00:00.000Z',
      href: '/course/c1#assignment-a1',
      acceptsLate: true,
    },
  ]);
  expect(home.recentFeedback).toEqual([]);
  expect(home.unreadCount).toBe(2);
  expect(getDoc).toHaveBeenCalledWith('groups/c1/assignments/a1/submissions/alice');
});
it.each(['memberships', 'membership', 'assignments', 'assignment', 'submission'])(
  'keeps the offline list without a school reminder for cached or unsynced %s', async source => {
    for (const unconfirmed of [{ fromCache: true, hasPendingWrites: false }, { fromCache: false, hasPendingWrites: true }, undefined]) {
      const metadata = (read: string) => read === source ? unconfirmed : confirmed;
      vi.mocked(getDocs)
        .mockResolvedValueOnce({ metadata: metadata('memberships'), docs: [
          { ...entry('c1', { type: 'course', status: 'active', schoolId: 'pu' }), metadata: metadata('membership') },
        ] } as never)
        .mockResolvedValueOnce({ metadata: metadata('assignments'), docs: [
          { ...entry('a1', { title: '練習' }), metadata: metadata('assignment') },
        ] } as never);
      vi.mocked(getDoc).mockResolvedValueOnce({ metadata: metadata('submission'), exists: () => false } as never);
      const { tasks, tasksUnconfirmed } = await loadHomeData('alice', { forCalendar: true });
      expect(tasksUnconfirmed).toBe(true);
      expect(tasks).toHaveLength(1);
      expect(tasks[0]).toMatchObject({ id: 'a1', title: '練習', href: '/course/c1#assignment-a1' });
      expect(tasks[0].schoolId).toBeUndefined();
    }
    expect(getDocs).toHaveBeenCalledTimes(6);
    expect(getDoc).toHaveBeenCalledTimes(3);
  },
);
it('surfaces published grades as recent feedback with deep links', async () => {
  vi.mocked(getDocs)
    .mockResolvedValueOnce({
      docs: [entry('c1', { type: 'course', status: 'active', name: 'Course', unreadCount: 0 })],
    } as never)
    .mockResolvedValueOnce({
      docs: [entry('hw1', { title: '報告', type: 'assignment', status: 'closed' })],
    } as never);
  vi.mocked(getDoc).mockResolvedValue({
    exists: () => true,
    data: () => ({
      submittedAt: '2026-10-07T10:00:00Z',
      gradePublished: true,
      gradeScore: 88,
      gradeFeedback: '結構清楚',
      gradePublishedAt: '2026-10-08T02:00:00Z',
    }),
  } as never);
  const home = await loadHomeData('alice');
  expect(home.tasks).toEqual([]);
  expect(home.recentFeedback).toEqual([
    {
      kind: 'assignment',
      id: 'hw1',
      courseId: 'c1',
      courseName: 'Course',
      title: '報告',
      feedback: '結構清楚',
      score: 88,
      reviewedAt: '2026-10-08T02:00:00.000Z',
      submittedAt: '2026-10-07T10:00:00.000Z',
      href: '/course/c1#assignment-hw1',
    },
  ]);
});
it.each([
  {
    name: 'zero score with empty feedback',
    row: {
      submittedAt: '2026-10-07T10:00:00Z',
      gradePublished: true,
      gradeScore: 0,
      gradeFeedback: '',
      gradePublishedAt: '2026-10-08T02:00:00Z',
    },
    score: 0,
    feedback: '',
  },
  {
    name: 'nonzero score with empty feedback',
    row: {
      submittedAt: '2026-10-07T10:00:00Z',
      gradePublished: true,
      gradeScore: 85,
      gradeFeedback: '',
      gradePublishedAt: '2026-10-08T02:00:00Z',
    },
    score: 85,
    feedback: '',
  },
  {
    name: 'score with whitespace-only feedback',
    row: {
      submittedAt: '2026-10-07T10:00:00Z',
      gradePublished: true,
      gradeScore: 70,
      gradeFeedback: '   ',
      gradePublishedAt: '2026-10-08T02:00:00Z',
    },
    score: 70,
    feedback: '   ',
  },
])('includes published score-only grades ($name)', async ({ row, score, feedback }) => {
  vi.mocked(getDocs)
    .mockResolvedValueOnce({
      docs: [entry('c1', { type: 'course', status: 'active', name: 'Course', unreadCount: 0 })],
    } as never)
    .mockResolvedValueOnce({
      docs: [entry('hw1', { title: '報告', type: 'assignment' })],
    } as never);
  vi.mocked(getDoc).mockResolvedValue({
    exists: () => true,
    data: () => row,
  } as never);
  const home = await loadHomeData('alice');
  expect(home.recentFeedback).toEqual([
    expect.objectContaining({
      id: 'hw1',
      score,
      feedback,
      href: '/course/c1#assignment-hw1',
    }),
  ]);
});
it('excludes unpublished grades and whitespace-only feedback without a score', async () => {
  vi.mocked(getDocs)
    .mockResolvedValueOnce({
      docs: [entry('c1', { type: 'course', status: 'active', name: 'Course', unreadCount: 0 })],
    } as never)
    .mockResolvedValueOnce({
      docs: [
        entry('draft', { title: '未發布' }),
        entry('blank', { title: '空白評語' }),
      ],
    } as never);
  vi.mocked(getDoc).mockImplementation(async (path) => {
    if (String(path).includes('/draft/')) {
      return {
        exists: () => true,
        data: () => ({
          submittedAt: '2026-10-07T10:00:00Z',
          gradePublished: false,
          gradeScore: 90,
          gradeFeedback: '草稿',
        }),
      } as never;
    }
    return {
      exists: () => true,
      data: () => ({
        submittedAt: '2026-10-07T10:00:00Z',
        gradePublished: true,
        gradeFeedback: '  ',
      }),
    } as never;
  });
  const home = await loadHomeData('alice');
  expect(home.recentFeedback).toEqual([]);
  expect(home.tasks).toEqual([]);
});
it('does not turn a permission failure into a successful empty page', async () => {
  vi.mocked(getDocs).mockRejectedValue(new Error('permission-denied'));
  await expect(loadHomeData('alice')).rejects.toThrow('permission-denied');
});

it('retains confirmed siblings when a course and one submission are temporarily unavailable', async () => {
  const snapshot = (...docs: ReturnType<typeof entry>[]) => ({ metadata: confirmed, docs }) as never;
  const temporary = Object.assign(new Error('offline'), { code: 'unavailable' });
  vi.mocked(getDocs).mockImplementation(async (ref) => {
    if (String(ref) === 'users/alice/groups') {
      const course = { type: 'course', status: 'active', schoolId: 'pu' };
      return snapshot(entry('c1', course), entry('c2', course));
    }
    if (String(ref) === 'groups/c2/assignments') throw temporary;
    return snapshot(entry('ready', {}), entry('unknown', {}), entry('submitted', {}));
  });
  vi.mocked(getDoc).mockImplementation(async (ref) => {
    if (String(ref).includes('/unknown/')) throw temporary;
    return {
      metadata: confirmed,
      exists: () => String(ref).includes('/submitted/'),
      data: () => ({ submittedAt: '2026-10-01', gradePublished: true, gradeScore: 0 }),
    } as never;
  });
  const home = await loadHomeData('alice');
  expect(home.courses.map((course) => course.id)).toEqual(['c1', 'c2']);
  expect(home.tasks.map((task) => task.id)).toEqual(['ready']);
  expect(home.recentFeedback?.map((item) => item.id)).toEqual(['submitted']);
  expect(home.tasksError).toBeTruthy();
});

it.each([false, true])('discards sibling tasks when a submission permission is revoked (forCalendar: %s)', async (forCalendar) => {
  vi.mocked(getDocs)
    .mockResolvedValueOnce({ metadata: confirmed, docs: [entry('c1', { type: 'course', status: 'active' })] } as never)
    .mockResolvedValueOnce({ metadata: confirmed, docs: [entry('known', {}), entry('hw', {})] } as never);
  const revoked = Object.assign(new Error('revoked'), { code: 'permission-denied' });
  vi.mocked(getDoc)
    .mockResolvedValueOnce({ metadata: confirmed, exists: () => false } as never)
    .mockRejectedValueOnce(revoked);
  await expect(loadHomeData('alice', { forCalendar })).rejects.toBe(revoked);
});

it.each([false, true])('uses the same Taipei deadline contract and ordering (forCalendar: %s)', async (forCalendar) => {
  vi.mocked(getDocs)
    .mockResolvedValueOnce(memberships('course'))
    .mockResolvedValueOnce({
      metadata: confirmed,
      docs: [
        entry('clock', { dueAt: '2026-12-02T00:30:00' }),
        entry('day', { dueAt: '2026-12-02' }),
        entry('invalid', { dueAt: '2026-02-30' }),
      ],
    } as never);
  vi.mocked(getDoc).mockResolvedValue({ metadata: confirmed, exists: () => false } as never);

  const home = await loadHomeData('alice', { forCalendar });
  expect(home.tasks.map(({ id, dueAt }) => [id, dueAt])).toEqual([
    ['day', '2026-12-02'],
    ['clock', '2026-12-01T16:30:00.000Z'],
    ['invalid', null],
  ]);
});
