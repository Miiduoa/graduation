import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';
import { cleanCourse, cleanMeta, type PersonalImportRecord } from '@campus/shared';
import { PersonalTimetable } from './PersonalTimetable';
import TimetablePage from '@/app/timetable/page';
import { TronClassConnectProvider } from '@/components/TronClassConnectProvider';
import type { TronClassCourseIndex } from '@/lib/tronClassIntegrationTypes';
import { clearTronClassSnapshotContinuity } from '@/lib/tronClassSnapshotContinuity';

const state = vi.hoisted(() => ({
  schoolId: 'pu',
  nuni: null as null | { platformAccountId: string; context: string; courseworkRevision?: string },
  courses: vi.fn(),
  owner: 'guest',
  records: [] as PersonalImportRecord[],
  loading: false,
  error: '',
  load: vi.fn(),
  schoolRead: null as null | { loading: boolean; error: string },
  user: null as null | { uid: string },
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/timetable',
}));
vi.mock('@/features/nuni/Session', async original => ({
  ...await original<typeof import('@/features/nuni/Session')>(),
  useOptionalNuniSession: () => ({ session: state.nuni, loading: false, pendingLogout: false, error: '' }),
}));
vi.mock('@/lib/tronClassIntegrationClient', async original => ({
  ...await original<typeof import('@/lib/tronClassIntegrationClient')>(),
  createTronClassClient: () => ({
    status: async () => ({ schoolId: 'pu', connected: true, revision: 'a'.repeat(32),
      account: 'synthetic', userName: '測試學生', expiresAt: null }),
    courses: state.courses,
  }),
}));
vi.mock('@/components/AuthGuard', () => ({
  useAuth: () => ({ user: state.user, loading: false }),
  useOptionalAuth: () => null,
}));
vi.mock('@/components/SiteShell', () => ({ SiteShell: ({ children }: { children: ReactNode }) => <main>{children}</main> }));
vi.mock('@/components/SelectedSchoolProvider', () => ({
  useOptionalSelectedSchool: () => ({
    loading: false,
    catalogStatus: 'ready',
    selectedSchoolId: state.schoolId,
    selectedSchool: state.schoolId === 'personal' ? null : { id: state.schoolId },
  }),
}));
vi.mock('@/lib/usePersonalImports', () => ({
  usePersonalImportScope: () => ({
    scope: { owner: state.owner, schoolId: state.schoolId },
    scopeKey: `${state.owner}:${state.schoolId}`,
    loading: false,
    schoolName: '測試校園',
  }),
  usePersonalImports: () => ({ records: state.records, loading: state.loading, error: state.error }),
}));
vi.mock('@/lib/timetable/store', () => ({
  TIMETABLE_DEVICE_ONLY_STORED_COPY: '已存在這台裝置',
  TIMETABLE_DEVICE_ONLY_SUBMIT_COPY: '存在這台裝置',
  TimetableCloudSaveError: class TimetableCloudSaveError extends Error {},
  loadPersonalTimetable: state.load,
  savePersonalTimetable: vi.fn(async () => ({ stored: 'local' })),
  loadFriendTimetable: vi.fn(async () => null),
  listMyMeetups: vi.fn(async () => []),
  createMeetup: vi.fn(),
  createServerShare: vi.fn(),
  respondMeetup: vi.fn(),
}));
vi.mock('@/lib/timetable/friends', () => ({ listAcceptedFriends: vi.fn(async () => []) }));
vi.mock('@/lib/useSchoolTimetable', async original => {
  const actual = await original<typeof import('@/lib/useSchoolTimetable')>();
  return {
    ...actual,
    useSchoolTimetable: (schoolId: string, paused = false) => state.schoolRead ? {
      records: [], connected: true, emptySchedule: false, updating: false,
      revision: 'b'.repeat(32), phase: state.schoolRead.loading ? 'reading' : 'error',
      source: 'pu-ecampus', reload: vi.fn(), ...state.schoolRead,
    } : actual.useSchoolTimetable(schoolId, paused),
  };
});
vi.mock('@/lib/signInOptions', () => ({
  useSignInOptions: () => ({ loading: false, error: false, studentId: false }),
}));

function timetable(empty = false) {
  return {
    courses: empty ? [] : [cleanCourse({ id: 'one', name: '資料庫', day: 1, start: 1, end: 2 })],
    meta: cleanMeta({ year: '115', semester: '1' }),
    schoolId: state.schoolId,
    updatedAt: '2026-11-01T00:00:00Z',
  };
}

beforeEach(() => {
  clearTronClassSnapshotContinuity();
  vi.useFakeTimers({ now: new Date('2026-11-01T04:00:00Z'), toFake: ['Date'] });
  vi.clearAllMocks();
  state.schoolId = 'pu';
  state.nuni = null;
  state.owner = 'guest';
  state.records = [];
  state.loading = false;
  state.error = '';
  state.schoolRead = null;
  state.user = null;
  state.load.mockReset().mockResolvedValue(timetable());
  state.courses.mockReset();
  window.history.replaceState({}, '', '/timetable?campus=pu');
  vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() })));
});
afterEach(() => {
  cleanup();
  clearTronClassSnapshotContinuity();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('puts the weekly courses before optional export and adjustment forms', async () => {
  render(<TimetablePage />);
  const week = await screen.findByRole('region', { name: '一週課程' });
  const exporter = screen.getByLabelText('匯出課表快照');
  expect(week.compareDocumentPosition(exporter) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(exporter.querySelector('details')?.open).toBe(false);
  expect(screen.getByText('調課與停課').closest('details')?.open).toBe(false);
  expect(within(week).getByRole('button', { name: /資料庫/ })).toBeTruthy();
  const tabs = screen.getByRole('navigation', { name: '課務工作區' });
  const classroom = within(tabs).getByRole('link', { name: '課程' });
  expect(new URL(classroom.getAttribute('href')!, 'https://campus.local').searchParams.get('campus')).toBe('pu');
  expect(within(tabs).getByRole('link', { name: '課表' }).getAttribute('aria-current')).toBe('page');
  // The 課程／待辦／課表 switch sits above the week, as in Figma M08.
  expect(week.compareDocumentPosition(tabs) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy();
  expect(screen.queryByRole('link', { name: 'TronClass 課務' })).toBeNull();
});

it('hides the TronClass connect entry when the workspace is off', async () => {
  render(
    <TronClassConnectProvider enabled={false}>
      <TimetablePage />
    </TronClassConnectProvider>,
  );
  await screen.findByRole('region', { name: '一週課程' });
  expect(screen.queryByRole('link', { name: 'TronClass 課務' })).toBeNull();
});

it('shows verified school lessons in one automatic timetable alongside manual courses without duplicate school sections', async () => {
  const revision = 'a'.repeat(32);
  state.nuni = { platformAccountId: 'pa_11111111-1111-4111-8111-111111111111',
    context: 'a'.repeat(43), courseworkRevision: revision };
  state.owner = `platform:${state.nuni.platformAccountId}`;
  state.courses.mockResolvedValue({
    kind: 'course-index', revision, fetchedAt: new Date(Date.now()).toISOString(),
    courses: [{ id: 4, name: '微積分', teachers: ['林老師'], href: 'https://tronclass.pu.edu.tw/course/4/content',
      code: 'MATH', semester: '115-1', status: 'ongoing', courseRole: 'student', studentAuthorized: true,
      datedMeetings: [{ date: '2026-11-05', startTime: '10:00', endTime: '12:00', location: '主顧 205' }],
      scheduleWindow: { startDate: '2026-10-26', endDate: '2026-11-08' } },
      { id: 5, name: '專題研究', teachers: [], href: 'https://tronclass.pu.edu.tw/course/5/content',
        code: 'PROJECT', semester: '115-1', status: 'ongoing', courseRole: 'student', studentAuthorized: true }],
    errors: [], partial: false,
  } satisfies TronClassCourseIndex);
  render(<TronClassConnectProvider enabled={true}><TimetablePage /></TronClassConnectProvider>);
  const week = await screen.findByRole('region', { name: '一週課程' });
  const schoolTimes = within(await screen.findByRole('region', { name: '其他上課時間' }));
  expect(within(week).getByRole('button', { name: /資料庫/ })).toBeTruthy();
  expect(schoolTimes.getByRole('link', { name: '微積分' }).getAttribute('href')).toBe(`/classroom/school/4?campus=pu&revision=${revision}`);
  expect(schoolTimes.getByText('2026-11-05')).toBeTruthy();
  expect(schoolTimes.getByText(/星期四 · 10:00–12:00 · 主顧 205/)).toBeTruthy();
  expect(schoolTimes.getByRole('link', { name: '專題研究' })).toBeTruthy();
  expect(schoolTimes.getByText('星期未確認 · 上課時間未確認')).toBeTruthy();
  expect(screen.getAllByText('微積分')).toHaveLength(1);
  expect(screen.getAllByText('專題研究')).toHaveLength(1);
  expect(screen.getAllByRole('region', { name: '一週課程' })).toHaveLength(1);
  expect(screen.queryByRole('heading', { name: '玩課雲課表' })).toBeNull();
  expect(screen.queryByRole('region', { name: '校方課表' })).toBeNull();
  expect(screen.queryByRole('link', { name: '匯入我的課表' })).toBeNull();
  expect(screen.queryByText(/連接已變更/)).toBeNull();
  expect(screen.queryByText('玩課雲未提供上課時間')).toBeNull();
  expect(state.courses).toHaveBeenCalledExactlyOnceWith(expect.any(AbortSignal), revision, true);
  const tronClass = screen.getByRole('link', { name: 'TronClass 課務' });
  expect(new URL(tronClass.getAttribute('href')!, 'https://campus.local').pathname).toBe('/tronclass');
  expect(new URL(tronClass.getAttribute('href')!, 'https://campus.local').searchParams.get('campus')).toBe('pu');
  expect(week.compareDocumentPosition(tronClass) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});

it('offers importing as the first clear action when there are no courses', async () => {
  state.load.mockResolvedValue(timetable(true));
  render(<PersonalTimetable />);
  const empty = await screen.findByRole('region', { name: '還沒有課表' });
  expect(within(empty).getByRole('link', { name: '匯入我的課表' }).getAttribute('href')).toBe('/import?kind=timetable&campus=pu');
  expect(within(empty).getByRole('button', { name: '手動新增課程' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: '新增課程' })).toBeNull();
  expect(screen.queryByRole('group', { name: '課表顯示方式' })).toBeNull();
  expect(screen.queryByRole('link', { name: '匯入截圖或檔案' })).toBeNull();
  expect(screen.queryByRole('region', { name: '匯入課表' })).toBeNull();
  expect(screen.queryByRole('region', { name: '一週課程' })).toBeNull();
});

it.each([{ loading: true, error: '' }, { loading: false, error: '匯入紀錄讀取失敗' }])(
  'does not call an incomplete timetable empty (%j)', async (read) => {
    state.load.mockResolvedValue(timetable(true));
    Object.assign(state, read);
    render(<PersonalTimetable />);
    await screen.findByRole('button', { name: '新增課程' });
    expect(screen.queryByRole('region', { name: '還沒有課表' })).toBeNull();
    if (read.loading) expect(screen.getByText('正在讀取匯入課表…').getAttribute('role')).toBe('status');
    expect((screen.getByRole('button', { name: '下載課表 ICS' }) as HTMLButtonElement).disabled).toBe(true);
  },
);

it('waits for an in-flight school timetable before showing an empty state', async () => {
  state.load.mockResolvedValue(timetable(true));
  state.user = { uid: 'fixture-user' };
  state.owner = 'school:fixture-user';
  state.schoolRead = { loading: true, error: '' };
  const view = render(<PersonalTimetable />);
  await screen.findByRole('button', { name: '新增課程' });
  expect(screen.queryByRole('region', { name: '還沒有課表' })).toBeNull();
  expect(screen.getByText('正在讀取校方課表…', { selector: '[role="status"]' })).toBeTruthy();
  expect((screen.getByRole('button', { name: '今天空堂' }) as HTMLButtonElement).disabled).toBe(true);
  state.schoolRead = { loading: false, error: '校方課表尚未完整讀取' };
  view.rerender(<PersonalTimetable />);
  expect(screen.queryByRole('region', { name: '還沒有課表' })).toBeNull();
  expect(screen.queryByText('正在讀取校方課表…')).toBeNull();
  expect(screen.getByText('校方課表尚未完整讀取', { selector: '[role="alert"]' })).toBeTruthy();
  expect((screen.getByRole('button', { name: '今天空堂' }) as HTMLButtonElement).disabled).toBe(true);
});

it('keeps manual courses readable while school courses load', async () => {
  state.user = { uid: 'fixture-user' };
  state.schoolRead = { loading: true, error: '' };
  render(<PersonalTimetable />);
  const week = await screen.findByRole('region', { name: '一週課程' });
  expect(within(week).getByRole('button', { name: /資料庫/ })).toBeTruthy();
  expect(screen.getByText('正在讀取校方課表…', { selector: '[role="status"]' })).toBeTruthy();
  expect((screen.getByRole('button', { name: '今天空堂' }) as HTMLButtonElement).disabled).toBe(true);
});

it.each(['nthu', 'personal'])('keeps the course entry available without a supported timetable (%s)', async (schoolId) => {
  state.schoolId = schoolId;
  render(<TimetablePage />);
  if (schoolId === 'nthu') await screen.findByText(/尚未取得這所學校的節次時間/);
  else await screen.findByText(/請先選擇一所學校/);
  const href = screen.getByRole('link', { name: '課程' }).getAttribute('href')!;
  const url = new URL(href, 'https://campus.local');
  expect(url.pathname).toBe('/classroom');
  expect(url.searchParams.get('campus')).toBe(schoolId === 'personal' ? 'all' : schoolId);
});

it('keeps the course entry available during and after a failed timetable read', async () => {
  let reject!: (reason: Error) => void;
  state.load.mockReturnValue(new Promise((_resolve, no) => { reject = no; }));
  render(<TimetablePage />);
  expect(screen.getByText('正在讀取你的課表…')).toBeTruthy();
  const entry = screen.getByRole('link', { name: '課程' });
  expect(new URL(entry.getAttribute('href')!, 'https://campus.local').searchParams.get('campus')).toBe('pu');
  reject(new Error('fixture-read-failed'));
  await screen.findByRole('region', { name: '課表讀取失敗' });
  expect(screen.getByRole('link', { name: '課程' })).toBe(entry);
});

it('closes export and adjustment inputs when the selected semester changes', async () => {
  state.records = ['114', '115'].map((academicYear) => ({
    id: academicYear, kind: 'timetable', title: `課程 ${academicYear}`, schoolId: 'pu',
    academicYear, semester: '1', dayOfWeek: 1, startPeriod: 3, endPeriod: 4,
    source: { type: 'paste', line: 1, rawText: '' }, batchId: 'fixture', importedAt: '',
  }));
  render(<PersonalTimetable />);
  await screen.findByRole('region', { name: '一週課程' });
  const oldExport = screen.getByLabelText('匯出課表快照').querySelector('details')!;
  const oldAdjustment = screen.getByText('調課與停課').closest('details')!;
  fireEvent.click(oldExport.querySelector('summary')!);
  fireEvent.click(oldAdjustment.querySelector('summary')!);
  fireEvent.change(screen.getByLabelText('匯出開始日期'), { target: { value: '2026-12-01' } });
  expect(oldExport.open).toBe(true);
  expect(oldAdjustment.open).toBe(true);
  fireEvent.change(screen.getByLabelText('顯示自行匯入的學期'), { target: { value: '114|1' } });
  expect(screen.getByLabelText('匯出課表快照').querySelector('details')?.open).toBe(false);
  expect(screen.getByText('調課與停課').closest('details')?.open).toBe(false);
  expect((screen.getByLabelText('匯出開始日期') as HTMLInputElement).value).toBe('2026-11-01');
});

it('does not retain the open utility forms after account or campus changes', async () => {
  const view = render(<PersonalTimetable />);
  await screen.findByRole('region', { name: '一週課程' });
  fireEvent.click(screen.getByText('調課與停課'));
  state.owner = 'nuni:another-account';
  state.schoolId = 'ncku';
  state.load.mockResolvedValue(timetable());
  view.rerender(<PersonalTimetable />);
  await screen.findByRole('region', { name: '一週課程' });
  expect(screen.getByText('調課與停課').closest('details')?.open).toBe(false);
  expect(screen.getByLabelText('匯出課表快照').querySelector('details')?.open).toBe(false);
});
