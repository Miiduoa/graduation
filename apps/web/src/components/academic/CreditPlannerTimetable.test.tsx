import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { cleanCourse, type PersonalImportRecord } from '@campus/shared';
import { CreditPlannerTimetable } from './CreditPlannerTimetable';
import { CREDIT_PLAN_UNREADABLE } from '@/lib/creditPlannerTimetable';
import { creditPlanStorageKey, emptyCreditPlan } from '@/lib/creditPlanner';
import { TimetableLocalReadError, type StoredTimetable } from '@/lib/timetable/store';
import { readCourseCredit } from '@campus/shared/src/courseCredits';
import { PU_TRONCLASS_ONGOING_MY_COURSES } from '@campus/shared/src/tronClassCourseClassification.fixture';
import type { SavedTronClassTimetable } from '@/lib/tronClassTimetableSnapshot';

const account = vi.hoisted(() => ({ user: { uid: 'u1' } as { uid: string } | null }));
const imports = vi.hoisted(() => ({ records: [] as PersonalImportRecord[], error: '' }));
const store = vi.hoisted(() => ({
  load: vi.fn(),
}));
const tronclass = vi.hoisted(() => ({
  snapshot: null as SavedTronClassTimetable['courses'] | null,
}));

vi.mock('@/components/AuthGuard', () => ({ useAuth: () => ({ user: account.user, loading: false, error: null }) }));
vi.mock('@/lib/usePersonalImports', () => ({
  usePersonalImportScope: () => ({
    scope: { owner: account.user ? `school:${account.user.uid}` : 'guest', schoolId: 'pu' },
    loading: false,
  }),
  usePersonalImports: () => ({ records: imports.records, error: imports.error, loading: false }),
}));
vi.mock('@/lib/useMaterialClientState', () => ({
  useClientNow: () => Date.parse('2026-12-14T04:00:00Z'),
}));
vi.mock('@/lib/timetable/store', async (original) => ({
  ...(await original<typeof import('@/lib/timetable/store')>()),
  loadPersonalTimetable: (...args: unknown[]) => store.load(...args),
}));
vi.mock('@/lib/useTronClassTimetable', () => ({
  useTronClassTimetable: () => ({
    view: {
      phase: tronclass.snapshot ? 'ready' : 'disabled',
      snapshot: tronclass.snapshot ? { kind: 'saved-timetable', revision: 'a'.repeat(32),
        fetchedAt: '2026-12-14T04:00:00.000Z', courses: tronclass.snapshot, errors: [], partial: false } : null,
      message: '', reconnect: false, connection: null,
    },
    load: vi.fn(),
  }),
}));

function emptyTimetable(): StoredTimetable {
  return {
    courses: [],
    meta: { school: '', year: '', semester: '', className: '', credits: 0, title: '' },
    shareWithFriends: true,
    updatedAt: '2026-12-14T00:00:00.000Z',
    schoolId: 'pu',
  };
}

beforeEach(() => {
  window.localStorage.clear();
  account.user = { uid: 'u1' };
  imports.records = [];
  imports.error = '';
  store.load.mockReset();
  store.load.mockResolvedValue(emptyTimetable());
  tronclass.snapshot = null;
});

it('lists personal timetable courses for this semester with source 我的課表', async () => {
  store.load.mockResolvedValue({
    ...emptyTimetable(),
    meta: { ...emptyTimetable().meta, year: '115', semester: '1' },
    courses: [cleanCourse({ id: 'c1', name: '程式設計', day: 1, start: 2, end: 3 })],
  });
  imports.records = [{
    id: 'c1', kind: 'timetable', title: '程式設計', schoolId: 'pu', academicYear: '115', semester: '1',
    credits: 3, batchId: 'b', importedAt: '2026-12-14T00:00:00Z',
    source: { type: 'paste', line: 1, rawText: '' },
  }];
  render(<CreditPlannerTimetable userId="u1" schoolId="pu" />);
  const region = await screen.findByRole('region', { name: '我的課表' });
  expect(within(region).getByText('我的課表')).toBeTruthy();
  expect(within(region).getByRole('row', { name: /程式設計/ }).textContent).toContain('3 學分');
  expect(store.load).toHaveBeenCalledWith('u1', 'pu', 'school:u1');
});

it('says 學分未填, skips bringing that course in, and does not overwrite a manual plan course', async () => {
  store.load.mockResolvedValue({
    ...emptyTimetable(),
    meta: { ...emptyTimetable().meta, year: '115', semester: '1' },
    courses: [
      cleanCourse({ id: 'missing', name: '專題實作', day: 1, start: 1, end: 2 }),
      cleanCourse({ id: 'econ', name: '經濟學', day: 2, start: 1, end: 2 }),
      cleanCourse({ id: 'db', name: '資料庫系統', day: 3, start: 1, end: 2 }),
    ],
  });
  imports.records = [
    {
      id: 'econ', kind: 'timetable', title: '經濟學', schoolId: 'pu', academicYear: '115', semester: '1',
      credits: 3, batchId: 'b', importedAt: '2026-12-14T00:00:00Z',
      source: { type: 'paste', line: 1, rawText: '' },
    },
    {
      id: 'db', kind: 'timetable', title: '資料庫系統', schoolId: 'pu', academicYear: '115', semester: '1',
      credits: 3, batchId: 'b', importedAt: '2026-12-14T00:00:00Z',
      source: { type: 'paste', line: 1, rawText: '' },
    },
  ];
  const current = emptyCreditPlan();
  current.courses = [
    { id: 'manual-econ', name: '經濟學', credits: 2, category: 'elective', term: 1, status: 'considering' },
  ];
  localStorage.setItem(creditPlanStorageKey('u1', 'pu'), JSON.stringify(current));
  render(<CreditPlannerTimetable userId="u1" schoolId="pu" />);
  expect((await screen.findByRole('row', { name: /專題實作/ })).textContent).toContain('學分未填');
  fireEvent.click(screen.getByRole('button', { name: '從課表帶入本學期修課學分' }));
  await waitFor(() => {
    const saved = JSON.parse(localStorage.getItem(creditPlanStorageKey('u1', 'pu'))!);
    expect(saved.courses.map((course: { name: string }) => course.name).sort()).toEqual(['經濟學', '資料庫系統']);
    expect(saved.courses.find((course: { name: string }) => course.name === '經濟學')).toMatchObject({
      id: 'manual-econ', credits: 2, status: 'considering',
    });
    expect(saved.courses.find((course: { name: string }) => course.name === '資料庫系統')).toMatchObject({
      status: 'registered', credits: 3,
    });
    expect(saved.courses.some((course: { name: string; credits: number }) =>
      course.name === '專題實作' || course.credits === 0)).toBe(false);
  });
  fireEvent.click(screen.getByRole('button', { name: '還原帶入的課程' }));
  await waitFor(() => {
    expect(JSON.parse(localStorage.getItem(creditPlanStorageKey('u1', 'pu'))!).courses).toEqual(current.courses);
  });
});

it('shows empty-timetable copy with an import link', async () => {
  render(<CreditPlannerTimetable userId="u1" schoolId="pu" />);
  expect(await screen.findByText(/目前沒有本學期課表/)).toBeTruthy();
  expect(screen.getByRole('link', { name: '匯入課表' }).getAttribute('href')).toBe('/import?kind=timetable');
});

it('lists TronClass snapshot courses without a personal timetable and can bring in 21 credits', async () => {
  tronclass.snapshot = PU_TRONCLASS_ONGOING_MY_COURSES.map((row, index) => {
    const semester = row.semester;
    const credit = 'credit' in row ? readCourseCredit(row.credit) : null;
    return {
      id: index + 1,
      name: row.name,
      code: '',
      teachers: [],
      semester: semester ? semester.name : null,
      ...(credit === null ? {} : { credit }),
      status: 'ongoing',
      href: `https://tronclass.pu.edu.tw/course/${index + 1}/content`,
    };
  });
  render(<CreditPlannerTimetable userId="u1" schoolId="pu" />);
  expect(await screen.findByRole('row', { name: /資料庫系統實作/ })).toBeTruthy();
  expect(screen.queryByText(/目前沒有本學期課表/)).toBeNull();
  expect(screen.queryByText('115(1) 學生學習社群')).toBeNull();
  const region = screen.getByRole('region', { name: '我的課表' });
  expect(within(region).getAllByRole('row')).toHaveLength(10);
  fireEvent.click(screen.getByRole('button', { name: '從課表帶入本學期修課學分' }));
  await waitFor(() => {
    const saved = JSON.parse(localStorage.getItem(creditPlanStorageKey('u1', 'pu'))!);
    expect(saved.courses).toHaveLength(9);
    expect(saved.courses.reduce((sum: number, course: { credits: number }) => sum + course.credits, 0)).toBe(21);
  });
});

it('shows a read error without pretending the timetable is empty', async () => {
  store.load.mockRejectedValue(new TimetableLocalReadError('corrupt'));
  render(<CreditPlannerTimetable userId="u1" schoolId="pu" />);
  expect((await screen.findByRole('alert')).textContent).toBe('這台裝置的課表資料格式異常，原始資料仍保留。請勿清除瀏覽器資料。');
  expect(screen.queryByText(/目前沒有本學期課表/)).toBeNull();
  expect(screen.queryByRole('link', { name: '匯入課表' })).toBeNull();
});

it('refuses to bring courses in when the saved plan cannot be restored', async () => {
  const key = creditPlanStorageKey('u1', 'pu');
  const damaged = JSON.stringify({
    ...emptyCreditPlan(),
    recognized: '60',
    target: '128',
    courses: [
      { id: 'ok', name: '英文', credits: 2, category: 'general', term: 1, status: 'registered' },
      { id: 'bad', name: '壞課', credits: 0, category: 'other', term: 1, status: 'registered' },
    ],
    milestones: [{ id: 'm1', label: '通過英文門檻', done: false }],
  });
  localStorage.setItem(key, damaged);
  store.load.mockResolvedValue({
    ...emptyTimetable(),
    meta: { ...emptyTimetable().meta, year: '115', semester: '1' },
    courses: [cleanCourse({ id: 'db', name: '資料庫系統', day: 1, start: 1, end: 2 })],
  });
  imports.records = [{
    id: 'db', kind: 'timetable', title: '資料庫系統', schoolId: 'pu', academicYear: '115', semester: '1',
    credits: 3, batchId: 'b', importedAt: '2026-12-14T00:00:00Z',
    source: { type: 'paste', line: 1, rawText: '' },
  }];
  render(<CreditPlannerTimetable userId="u1" schoolId="pu" />);
  fireEvent.click(await screen.findByRole('button', { name: '從課表帶入本學期修課學分' }));
  expect(screen.getByRole('status').textContent).toBe(CREDIT_PLAN_UNREADABLE);
  expect(localStorage.getItem(key)).toBe(damaged);
});

it('still lists this semester 國文 when an older same-name import exists', async () => {
  store.load.mockResolvedValue({
    ...emptyTimetable(),
    meta: { ...emptyTimetable().meta, year: '115', semester: '1' },
    courses: [cleanCourse({ id: 'chinese-now', name: '國文', day: 1, start: 1, end: 2 })],
  });
  imports.records = [{
    id: 'old-chinese', kind: 'timetable', title: '國文', schoolId: 'pu', academicYear: '114', semester: '2',
    credits: 2, batchId: 'b', importedAt: '2026-06-01T00:00:00Z',
    source: { type: 'paste', line: 1, rawText: '' },
  }];
  render(<CreditPlannerTimetable userId="u1" schoolId="pu" />);
  const row = await screen.findByRole('row', { name: /國文/ });
  expect(row.textContent).toContain('115 學年度第 1 學期');
  expect(row.textContent).toContain('學分未填');
  expect(row.textContent).not.toContain('114');
});
