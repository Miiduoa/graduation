import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { PersonalImportRecord } from '@campus/shared';
import type { TronClassCourseSummary } from '@campus/shared/src/tronClassCourseIndex';
import { TronClassRequestError } from '@/lib/tronClassIntegrationClient';
import { TimetableImport } from './TimetableImport';

const revision = 'a'.repeat(32);
const state = vi.hoisted(() => ({
  nuni: {
    session: null as null | { platformAccountId: string; context: string; courseworkRevision?: string },
    loading: false,
    error: '',
    pendingLogout: false,
    refresh: vi.fn(),
  },
  connect: true,
  records: [] as PersonalImportRecord[],
  signIn: { campusAccountLogin: false, tronClassWorkspace: false, loading: false },
  api: { status: vi.fn(), courses: vi.fn() },
  save: vi.fn(),
  undo: vi.fn(),
}));
vi.mock('@/features/nuni/Session', () => ({ useOptionalNuniSession: () => state.nuni }));
vi.mock('@/components/TronClassConnectProvider', () => ({ useTronClassConnectEnabled: () => state.connect }));
vi.mock('@/lib/signInOptions', () => ({ useSignInOptions: () => state.signIn }));
vi.mock('@/lib/usePersonalImports', () => ({
  usePersonalImportScope: () => ({
    scope: { owner: 'platform:pa_1', schoolId: 'pu' },
    loading: false,
    schoolName: '靜宜大學',
  }),
  usePersonalImports: () => ({ records: state.records, error: '', ready: true, loading: false }),
}));
vi.mock('@/lib/personalImports', () => ({
  savePersonalImportBatch: state.save,
  undoPersonalImports: state.undo,
}));
vi.mock('@/lib/tronClassIntegrationClient', async (original) => ({
  ...(await original<typeof import('@/lib/tronClassIntegrationClient')>()),
  createTronClassClient: vi.fn(() => state.api),
}));

const course = (patch: Partial<TronClassCourseSummary>): TronClassCourseSummary => ({
  id: 1,
  name: '資料庫管理',
  code: 'CS301',
  teachers: ['王老師'],
  semester: '115-1',
  status: 'ongoing',
  href: 'https://tronclass.pu.edu.tw/course/1/content',
  ...patch,
});
const courses = [
  course({ scheduleText: '星期五 09:10-12:00 資訊館302' }),
  course({ id: 2, name: '服務學習', code: 'SL100', teachers: [] }),
];

beforeEach(() => {
  state.nuni.session = { platformAccountId: 'pa_1', context: 'c'.repeat(43), courseworkRevision: revision };
  state.connect = true;
  state.records = [];
  state.signIn = { campusAccountLogin: false, tronClassWorkspace: false, loading: false };
  state.api.status.mockResolvedValue({ schoolId: 'pu', connected: true, revision, account: 's1', userName: null, expiresAt: null });
  state.api.courses.mockResolvedValue({
    kind: 'course-index', revision, fetchedAt: new Date().toISOString(), courses, errors: [], partial: false,
  });
  state.save.mockResolvedValue({ batchId: 'batch-1', added: 2, duplicates: 0 });
  state.undo.mockResolvedValue(2);
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

it('reads TronClass courses with their schedule and preselects the ones it understood', async () => {
  render(<TimetableImport />);
  expect(screen.getByRole('status').textContent).toContain('正在從 TronClass 讀取你的課程');
  await screen.findByRole('heading', { name: 'TronClass 課程' });
  expect(state.api.courses).toHaveBeenCalledWith(expect.any(AbortSignal), revision, true);
  const list = screen.getByRole('list', { name: '核對課程' });
  expect(within(list).getByText('週五 2–4 節')).toBeTruthy();
  expect(within(list).getByText('資訊館302')).toBeTruthy();
  expect((screen.getByRole('checkbox', { name: '加入 資料庫管理' }) as HTMLInputElement).checked).toBe(true);
  expect((screen.getByRole('checkbox', { name: '加入 服務學習' }) as HTMLInputElement).checked).toBe(false);
  expect(screen.getByText('115 學年度第 1 學期')).toBeTruthy();
  expect((screen.getByRole('button', { name: '加入 1 堂課' }) as HTMLButtonElement).disabled).toBe(false);
});

it('lets the student fill in a missing time, then saves both courses at once', async () => {
  render(<TimetableImport />);
  const group = await screen.findByRole('group', { name: '服務學習 上課時間' });
  fireEvent.change(within(group).getByLabelText('星期'), { target: { value: '4' } });
  fireEvent.change(within(group).getByLabelText('開始節次'), { target: { value: '7' } });
  fireEvent.change(within(group).getByLabelText('結束節次'), { target: { value: '8' } });
  expect((screen.getByRole('checkbox', { name: '加入 服務學習' }) as HTMLInputElement).checked).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: '加入 2 堂課' }));
  await screen.findByRole('heading', { name: '已加入 2 堂課' });
  const [, rows] = state.save.mock.calls[0];
  expect(rows).toEqual([
    expect.objectContaining({ title: '資料庫管理', dayOfWeek: 5, startPeriod: 2, endPeriod: 4, academicYear: '115', semester: '1' }),
    expect.objectContaining({ title: '服務學習', dayOfWeek: 4, startPeriod: 7, endPeriod: 8, startTime: '15:10', endTime: '17:00' }),
  ]);
  expect(screen.getByRole('link', { name: '查看課表' }).getAttribute('href')).toBe('/timetable?campus=pu');
  fireEvent.click(screen.getByRole('button', { name: '復原' }));
  await screen.findByRole('heading', { name: '已復原這次匯入' });
  expect(state.undo).toHaveBeenCalledWith({ owner: 'platform:pa_1', schoolId: 'pu' }, 'batch-1');
});

it('shows courses already in the timetable and says it is up to date', async () => {
  state.records = [
    {
      id: 'r1', kind: 'timetable', title: '資料庫管理', schoolId: 'pu', academicYear: '115', semester: '1',
      courseCode: 'CS301', teacher: '王老師', dayOfWeek: 5, startPeriod: 2, endPeriod: 4,
      startTime: '09:10', endTime: '12:00', location: '資訊館302',
      source: { type: 'file', line: 1, rawText: '' }, batchId: 'old', importedAt: new Date().toISOString(),
    },
  ];
  state.api.courses.mockResolvedValue({
    kind: 'course-index', revision, fetchedAt: new Date().toISOString(), courses: [courses[0]], errors: [], partial: false,
  });
  render(<TimetableImport />);
  expect(await screen.findByText('已在課表')).toBeTruthy();
  expect(screen.getByText('課表已是最新')).toBeTruthy();
  expect(screen.queryByRole('button', { name: /^加入/ })).toBeNull();
});

it('asks to sign in with TronClass when there is no school connection', async () => {
  state.api.status.mockResolvedValue({ schoolId: 'pu', connected: false, revision: null, account: null, userName: null, expiresAt: null });
  render(<TimetableImport />);
  const link = await screen.findByRole('link', { name: '登入 TronClass' });
  expect(link.getAttribute('href')).toBe('/auth/platform/campus?returnUrl=%2Fimport%3Fkind%3Dtimetable%26campus%3Dpu');
  expect(state.api.courses).not.toHaveBeenCalled();
  expect(screen.getByRole('button', { name: '改用貼上課表' })).toBeTruthy();
});

it('offers TronClass sign-in to a guest when campus login is open', async () => {
  state.nuni.session = null;
  state.connect = false;
  state.signIn = { campusAccountLogin: true, tronClassWorkspace: true, loading: false };
  render(<TimetableImport />);
  expect(await screen.findByRole('link', { name: '登入 TronClass' })).toBeTruthy();
  expect(state.api.status).not.toHaveBeenCalled();
});

it('asks to sign in again when the TronClass session was revoked', async () => {
  state.api.courses.mockRejectedValue(new TronClassRequestError('TRONCLASS_RECONNECT_REQUIRED', '請重新登入'));
  render(<TimetableImport />);
  expect(await screen.findByRole('link', { name: '重新登入 TronClass' })).toBeTruthy();
});

it('shows a read error with a retry', async () => {
  state.api.courses.mockRejectedValueOnce(new TronClassRequestError('TRONCLASS_READ_TIMEOUT', '學校系統回應太慢，請再試一次。'));
  render(<TimetableImport />);
  expect((await screen.findByRole('alert')).textContent).toContain('學校系統回應太慢');
  fireEvent.click(screen.getByRole('button', { name: '重新讀取' }));
  await screen.findByRole('heading', { name: 'TronClass 課程' });
});

it('reads a pasted timetable when TronClass is not available', async () => {
  state.connect = false;
  state.nuni.session = null;
  render(<TimetableImport />);
  const box = await screen.findByLabelText('從校務系統複製的課表');
  fireEvent.change(box, { target: { value: '星期一 第2-4節 程式設計 / 張老師 / 資訊館301' } });
  fireEvent.click(screen.getByRole('button', { name: '讀取' }));
  await screen.findByRole('heading', { name: '貼上的課表' });
  expect(screen.getByText('程式設計')).toBeTruthy();
  expect(screen.getByText('張老師')).toBeTruthy();
  expect(screen.getByText('週一 2–4 節')).toBeTruthy();
  await waitFor(() => expect((screen.getByRole('button', { name: '加入 1 堂課' }) as HTMLButtonElement).disabled).toBe(false));
});

it('keeps standing captions and AI wording off the screen', async () => {
  render(<TimetableImport />);
  await screen.findByRole('heading', { name: 'TronClass 課程' });
  const text = document.body.textContent ?? '';
  for (const phrase of ['AI', '不代表', '以校方', '不會寫入', '共 ', '儲存在此裝置']) expect(text).not.toContain(phrase);
});
