import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { PersonalImportRecord } from '@campus/shared/src/imports/types';
import type { TronClassCourseSummary } from '@campus/shared/src/tronClassCourseIndex';
import type { TronClassCourseworkView } from '@/lib/useTronClassCoursework';
import { UnifiedWorkspaceList } from './UnifiedWorkspaceList';

const state = vi.hoisted(() => ({
  school: 'pu', owner: 'platform:pa_one', loading: false,
  records: [] as PersonalImportRecord[], schoolRecords: [] as PersonalImportRecord[],
  source: 'pu-ecampus', connected: true,
  view: null as unknown as TronClassCourseworkView,
  list: vi.fn(), refresh: vi.fn(), load: vi.fn(), schoolHook: vi.fn(), schoolReload: vi.fn(),
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn() }),
  useSearchParams: () => new URLSearchParams(window.location.search),
}));
vi.mock('@/lib/usePersonalImports', () => ({
  usePersonalImportScope: () => ({ scope: { owner: state.owner, schoolId: state.school }, loading: state.loading }),
  usePersonalImports: () => ({ records: state.records }),
}));
vi.mock('@/components/SelectedSchoolProvider', () => ({
  useOptionalSelectedSchool: () => ({ selectedSchoolId: state.school, loading: state.loading, catalogStatus: 'ready' }),
}));
vi.mock('./Session', () => ({ useNuniSession: () => ({ refresh: state.refresh }) }));
vi.mock('./CourseUI', () => ({
  useClasses: () => ({ list: state.list }),
  MutationForm: ({ children }: { children: React.ReactNode }) => <form>{children}</form>,
}));
vi.mock('./CourseMaterialSearch', () => ({ CourseMaterialSearch: () => null }));
vi.mock('./StudyAgenda', () => ({ StudyAgenda: () => null }));
vi.mock('@/lib/useTronClassCoursework', () => ({
  useTronClassCoursework: () => ({ view: state.view, load: state.load }),
}));
vi.mock('@/lib/useSchoolTimetable', () => ({
  useSchoolTimetable: (schoolId: string, paused: boolean) => {
    state.schoolHook(schoolId, paused);
    // Deliberately retain rows even while paused: the consumer must guard display too.
    return { records: state.schoolRecords, source: state.source, connected: state.connected, reload: state.schoolReload };
  },
}));

const NOW = Date.parse('2026-12-14T04:00:00Z');
const revision = 'a'.repeat(32);
const session = { platformAccountId: 'pa_one', context: 'context_one', courseworkRevision: revision };
const course = (id: number, name: string, code: string): TronClassCourseSummary => ({
  id, name, code, teachers: [], semester: '115-1', status: 'ongoing',
  href: `https://tronclass.pu.edu.tw/course/${id}/content`, courseRole: 'student', studentAuthorized: true,
});
const row = (patch: Partial<PersonalImportRecord> = {}): PersonalImportRecord => ({
  id: 'auto-pu-ecampus-' + 'a'.repeat(64), kind: 'timetable', schoolId: 'pu',
  title: '資料庫系統', courseCode: 'DB41', academicYear: '115', semester: '1',
  dayOfWeek: 6, startTime: '09:10', endTime: '11:00', location: '主顧 306',
  source: { type: 'file', name: 'E 校園', line: 1, rawText: '' }, batchId: 'pu-ecampus',
  importedAt: new Date(NOW).toISOString(), ...patch,
});

beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
  window.history.replaceState({}, '', '/classroom');
  state.school = 'pu'; state.owner = 'platform:pa_one'; state.loading = false;
  state.records = []; state.schoolRecords = [row()];
  state.source = 'pu-ecampus'; state.connected = true;
  state.list.mockReset().mockResolvedValue([]);
  state.load.mockReset().mockResolvedValue(undefined);
  state.schoolHook.mockReset(); state.schoolReload.mockReset();
  state.view = {
    phase: 'ready', message: '', reconnect: false,
    connection: { schoolId: 'pu', connected: true, revision, account: 'synthetic', userName: '合成學生', expiresAt: null },
    snapshot: {
      revision, fetchedAt: new Date(NOW).toISOString(), partial: false, errors: [],
      homework: [], announcements: [], materials: [], courses: [course(41, '資料庫系統', 'DB41')],
    },
  };
});
afterEach(() => { vi.useRealTimers(); });

it('displays saved E campus weekend times with no imported ledger and no extra refresh', async () => {
  state.schoolRecords.push(row({ id: 'auto-pu-ecampus-' + 'b'.repeat(64), dayOfWeek: 7, startTime: '13:10', endTime: '15:00' }));
  const before = JSON.stringify(state.schoolRecords);
  const result = render(<UnifiedWorkspaceList session={session} paused={false} refreshSession={state.refresh} />);
  const link = await screen.findByRole('link', { name: '資料庫系統 六 09:10–11:00・主顧 306、日 13:10–15:00・主顧 306' });
  expect(within(link).getByText('六 09:10–11:00・主顧 306、日 13:10–15:00・主顧 306')).toBeTruthy();
  expect(state.schoolHook).toHaveBeenCalledWith('pu', false);
  result.rerender(<UnifiedWorkspaceList session={session} paused={false} refreshSession={state.refresh} />);
  fireEvent.click(screen.getByRole('button', { name: '更新課程' }));
  expect(state.schoolReload).not.toHaveBeenCalled();
  expect(state.records).toEqual([]);
  expect(JSON.stringify(state.schoolRecords)).toBe(before);
});

it('keeps the personal ledger schedule when E campus has the same course and adds other courses once', async () => {
  state.records = [row({ id: 'import:DB41', dayOfWeek: 2, startTime: '08:10', endTime: '10:00', location: '手動教室' })];
  state.view.snapshot!.courses.push(course(42, '管理學', 'MG42'));
  const other = row({ id: 'auto-pu-ecampus-' + 'b'.repeat(64), title: '管理學', courseCode: 'MG42', dayOfWeek: 7 });
  state.schoolRecords.push(other, { ...other });
  const before = JSON.stringify(state.records);
  render(<UnifiedWorkspaceList session={session} paused={false} refreshSession={state.refresh} />);
  expect(await screen.findByRole('link', { name: '資料庫系統 二 08:10–10:00・手動教室' })).toBeTruthy();
  expect(screen.getByRole('link', { name: '管理學 日 09:10–11:00・主顧 306' })).toBeTruthy();
  expect(screen.queryByText('六 09:10–11:00・主顧 306')).toBeNull();
  expect(JSON.stringify(state.records)).toBe(before);
});

it('keeps same-name courses with distinct codes separate', async () => {
  state.view.snapshot!.courses = [course(41, '體育', 'PE1'), course(42, '體育', 'PE2')];
  state.records = [row({ id: 'manual:1', title: '體育', courseCode: 'PE1', dayOfWeek: 2, location: 'A館' })];
  state.schoolRecords = [row({ title: '體育', courseCode: 'PE2', dayOfWeek: 7, location: 'B館' })];
  render(<UnifiedWorkspaceList session={session} paused={false} refreshSession={state.refresh} />);
  expect(await screen.findByRole('link', { name: '體育 二 09:10–11:00・A館' })).toBeTruthy();
  expect(screen.getByRole('link', { name: '體育 日 09:10–11:00・B館' })).toBeTruthy();
});

it('does not let an ambiguous manual name replace either coded E campus course', async () => {
  state.view.snapshot!.courses = [course(41, '體育', 'PE1'), course(42, '體育', 'PE2')];
  state.records = [row({ id: 'manual:1', title: '體育', courseCode: '', dayOfWeek: 2, location: '手動教室' })];
  state.schoolRecords = [
    row({ title: '體育', courseCode: 'PE1', dayOfWeek: 6, location: 'A館' }),
    row({ id: 'auto-pu-ecampus-' + 'b'.repeat(64), title: '體育', courseCode: 'PE2', dayOfWeek: 7, location: 'B館' }),
  ];
  render(<UnifiedWorkspaceList session={session} paused={false} refreshSession={state.refresh} />);
  expect(await screen.findByRole('link', { name: '體育 六 09:10–11:00・A館' })).toBeTruthy();
  expect(screen.getByRole('link', { name: '體育 日 09:10–11:00・B館' })).toBeTruthy();
});

it('does not attach another section when only its E campus timetable is available', async () => {
  state.view.snapshot!.courses = [course(41, '體育', 'PE1')];
  state.schoolRecords = [row({ title: '體育', courseCode: 'PE2', dayOfWeek: 7 })];
  render(<UnifiedWorkspaceList session={session} paused={false} refreshSession={state.refresh} />);
  expect(await screen.findByRole('link', { name: '體育' })).toBeTruthy();
  expect(screen.queryByText(/09:10–11:00/)).toBeNull();
});

it.each([
  ['unknown term', { academicYear: '', semester: '' }],
  ['earlier term', { academicYear: '114', semester: '2' }],
  ['explicit date', { date: '2026-12-19' }],
  ['TronClass fallback term', { id: 'auto-tronclass-41-6-0910-1100-x' }],
  ['another school', { schoolId: 'thu' }],
] as const)('does not display %s as this term\'s E campus weekly schedule', async (_, patch) => {
  state.schoolRecords = [row(patch)];
  render(<UnifiedWorkspaceList session={session} paused={false} refreshSession={state.refresh} />);
  expect(await screen.findByRole('link', { name: '資料庫系統' })).toBeTruthy();
  expect(screen.queryByText(/09:10–11:00/)).toBeNull();
});

it.each(['owner', 'paused', 'loading', 'school'] as const)(
  'hides retained automatic times across the %s boundary', async (boundary) => {
    const result = render(<UnifiedWorkspaceList session={session} paused={false} refreshSession={state.refresh} />);
    expect(await screen.findByRole('link', { name: /資料庫系統 六/ })).toBeTruthy();
    if (boundary === 'owner') state.owner = 'platform:another';
    if (boundary === 'loading') state.loading = true;
    if (boundary === 'school') state.school = 'thu';
    result.rerender(<UnifiedWorkspaceList session={session} paused={boundary === 'paused'} refreshSession={state.refresh} />);
    expect(screen.queryByText(/09:10–11:00/)).toBeNull();
    expect(state.schoolHook).toHaveBeenLastCalledWith(boundary === 'school' ? 'personal' : 'pu', true);
    expect(state.schoolReload).not.toHaveBeenCalled();
  },
);

it('does not use retained rows from a disconnected E campus connection', async () => {
  state.connected = false;
  render(<UnifiedWorkspaceList session={session} paused={false} refreshSession={state.refresh} />);
  expect(await screen.findByRole('link', { name: '資料庫系統' })).toBeTruthy();
  expect(screen.queryByText(/09:10–11:00/)).toBeNull();
});

it('rechecks the current term on the client clock without refreshing school data', async () => {
  vi.useFakeTimers({ now: NOW, toFake: ['Date', 'setInterval', 'clearInterval'] });
  render(<UnifiedWorkspaceList session={session} paused={false} refreshSession={state.refresh} />);
  expect(await screen.findByRole('link', { name: /資料庫系統 六/ })).toBeTruthy();
  vi.setSystemTime(new Date('2027-02-01T04:00:00Z'));
  await act(async () => { vi.advanceTimersByTime(60_000); });
  expect(screen.queryByText(/09:10–11:00/)).toBeNull();
  expect(state.schoolReload).not.toHaveBeenCalled();
  expect(state.load).not.toHaveBeenCalled();
});
