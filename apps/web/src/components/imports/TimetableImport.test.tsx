import { clearTronClassTimetableSnapshots } from '@/lib/tronClassTimetableSnapshot';
import { StrictMode } from 'react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { PersonalImportRecord } from '@campus/shared';
import type { TronClassCourseSummary } from '@campus/shared/src/tronClassCourseIndex';
import { TronClassRequestError } from '@/lib/tronClassIntegrationClient';
import { personalImportsStorageKey } from '@/lib/personalImports';
import { TimetableImport } from './TimetableImport';

const revision = 'a'.repeat(32);
const state = vi.hoisted(() => ({
  nuni: {
    session: null as null | { platformAccountId: string; context: string; courseworkRevision?: string },
    loading: false,
    error: '' as string,
    pendingLogout: false,
    refresh: vi.fn(),
  },
  connect: true,
  scope: { owner: 'platform:pa_1', schoolId: 'pu' },
  records: [] as PersonalImportRecord[],
  signIn: { campusAccountLogin: false, tronClassWorkspace: false, loading: false },
  api: { status: vi.fn(), courses: vi.fn() },
  save: vi.fn(),
  undo: vi.fn(),
}));
const actualImports = vi.hoisted(() => ({
  save: null as null | typeof import('@/lib/personalImports').savePersonalImportBatch,
  undo: null as null | typeof import('@/lib/personalImports').undoPersonalImports,
}));
vi.mock('@/features/nuni/Session', () => ({ useOptionalNuniSession: () => state.nuni }));
vi.mock('@/components/TronClassConnectProvider', () => ({ useTronClassConnectEnabled: () => state.connect }));
vi.mock('@/lib/signInOptions', () => ({ useSignInOptions: () => state.signIn }));
vi.mock('@/lib/usePersonalImports', () => ({
  usePersonalImportScope: () => ({
    scope: state.scope,
    loading: false,
    schoolName: '靜宜大學',
  }),
  usePersonalImports: () => ({ records: state.records, error: '', ready: true, loading: false }),
}));
vi.mock('@/lib/personalImports', async (original) => {
  const actual = await original<typeof import('@/lib/personalImports')>();
  actualImports.save = actual.savePersonalImportBatch;
  actualImports.undo = actual.undoPersonalImports;
  return {
    ...actual,
    savePersonalImportBatch: (
      ...args: Parameters<typeof actual.savePersonalImportBatch>
    ) => state.save(...args),
    undoPersonalImports: (...args: Parameters<typeof actual.undoPersonalImports>) =>
      state.undo(...args),
  };
});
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
  href: `https://tronclass.pu.edu.tw/course/${patch.id ?? 1}/content`,
  courseRole: 'student',
  studentAuthorized: true,
  ...patch,
});
const courses = [
  course({ scheduleText: '星期五 09:10-12:00 資訊館302' }),
  course({ id: 2, name: '服務學習', code: 'SL100', teachers: [] }),
];

function installLocks() {
  let lock = Promise.resolve();
  Object.defineProperty(navigator, 'locks', {
    configurable: true,
    value: {
      request: (
        _key: string,
        options: LockOptions | (() => unknown),
        callback?: () => unknown,
      ) => {
        const task = lock.then(typeof options === 'function' ? options : callback);
        lock = task.then(
          () => undefined,
          () => undefined,
        );
        return task;
      },
    },
  });
}

beforeEach(() => {
  clearTronClassTimetableSnapshots();
  state.nuni.session = { platformAccountId: 'pa_1', context: 'c'.repeat(43), courseworkRevision: revision };
  state.nuni.loading = false;
  state.nuni.error = '';
  state.nuni.pendingLogout = false;
  state.connect = true;
  state.scope = { owner: 'platform:pa_1', schoolId: 'pu' };
  state.records = [];
  state.signIn = { campusAccountLogin: false, tronClassWorkspace: false, loading: false };
  state.api.status.mockResolvedValue({ schoolId: 'pu', connected: true, revision, account: 's1', userName: null, expiresAt: null });
  state.api.courses.mockResolvedValue({
    kind: 'course-index', revision, fetchedAt: new Date().toISOString(), courses, errors: [], partial: false,
  });
  state.save.mockResolvedValue({ batchId: 'batch-1', added: 2, duplicates: 0 });
  state.undo.mockResolvedValue(2);
  installLocks();
});
afterEach(() => {
  cleanup();
  clearTronClassTimetableSnapshots();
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
  expect((screen.getByRole('checkbox', { name: '加入 服務學習' }) as HTMLInputElement).checked).toBe(true);
  expect(screen.getByText('未排時間')).toBeTruthy();
  expect(screen.getByText('115 學年度第 1 學期')).toBeTruthy();
  expect((screen.getByRole('button', { name: '加入 2 堂課' }) as HTMLButtonElement).disabled).toBe(false);
});

it('does not offer TronClass non-course spaces for timetable import', async () => {
  state.api.courses.mockResolvedValue({
    kind: 'course-index', revision, fetchedAt: new Date().toISOString(), errors: [], partial: false,
    courses: [
      course({ scheduleText: '星期五 09:10-12:00 資訊館302' }),
      course({ id: 9, name: '115(1) 學生學習社群', semester: null, code: '', teachers: [] }),
    ],
  });
  render(<TimetableImport />);
  await screen.findByRole('heading', { name: 'TronClass 課程' });
  expect(screen.queryByText('115(1) 學生學習社群')).toBeNull();
  expect(screen.getByRole('checkbox', { name: '加入 資料庫管理' })).toBeTruthy();
});

it('imports a TronClass course without meeting times as a no-time entry', async () => {
  render(<TimetableImport />);
  await screen.findByRole('heading', { name: 'TronClass 課程' });
  expect((screen.getByRole('checkbox', { name: '加入 服務學習' }) as HTMLInputElement).checked).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: '加入 2 堂課' }));
  await screen.findByRole('heading', { name: '已加入 2 堂課' });
  const [, rows] = state.save.mock.calls[0];
  expect(rows).toEqual([
    expect.objectContaining({ title: '資料庫管理', dayOfWeek: 5, startPeriod: 2, endPeriod: 4 }),
    expect.objectContaining({
      title: '服務學習',
      academicYear: '115',
      semester: '1',
      id: 'tronclass-2-unscheduled',
    }),
  ]);
  expect(rows[1].dayOfWeek).toBeUndefined();
});

it('lets the student fill in a missing time, then saves both courses at once', async () => {
  render(<TimetableImport />);
  fireEvent.click(await screen.findByRole('button', { name: '修改 服務學習' }));
  const group = screen.getByRole('group', { name: '服務學習 上課時間' });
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
  expect(state.undo).toHaveBeenCalledWith(
    { owner: 'platform:pa_1', schoolId: 'pu' },
    'batch-1',
    expect.any(Function),
  );
});

it('reads a Sunday course and allows reviewing both weekend days without another school fetch', async () => {
  state.api.courses.mockResolvedValue({ kind: 'course-index', revision, fetchedAt: new Date().toISOString(), errors: [], partial: false,
    courses: [course({ scheduleText: '星期日 09:10-12:00 資訊館302' })] });
  state.save.mockResolvedValue({ batchId: 'weekend', added: 1, duplicates: 0 });
  render(<TimetableImport />);
  await screen.findByText('週日 2–4 節');
  fireEvent.click(screen.getByRole('button', { name: '修改 資料庫管理' }));
  const editor = within(screen.getByRole('group', { name: '資料庫管理 上課時間' }));
  const day = editor.getByLabelText('星期') as HTMLSelectElement;
  expect(day.value).toBe('7');
  expect(Array.from(day.options).map(option => option.value)).toContain('6');
  fireEvent.change(day, { target: { value: '6' } });
  fireEvent.change(day, { target: { value: '7' } });
  fireEvent.click(screen.getByRole('button', { name: '加入 1 堂課' }));
  await screen.findByRole('heading', { name: '已加入 1 堂課' });
  expect(state.save.mock.calls[0][1][0]).toMatchObject({ dayOfWeek: 7, startTime: '09:10', endTime: '12:00' });
  expect(state.api.courses).toHaveBeenCalledTimes(1);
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

const otherOwner = { owner: 'platform:pa_2', schoolId: 'pu' };

function switchOwner(view: ReturnType<typeof render>) {
  state.scope = otherOwner;
  view.rerender(<TimetableImport />);
}

it('rejects a save after the session owner changes and does not write the new ledger', async () => {
  let release!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  state.save.mockImplementation(async (scope, rows, active) => {
    await held;
    return actualImports.save!(scope, rows, active);
  });
  const view = render(<TimetableImport />);
  await screen.findByRole('heading', { name: 'TronClass 課程' });
  fireEvent.click(screen.getByRole('button', { name: '加入 2 堂課' }));
  await waitFor(() => expect(state.save).toHaveBeenCalled());
  switchOwner(view);
  release();
  await expect(state.save.mock.results[0].value).rejects.toThrow('帳號或校園已切換');
  expect(localStorage.getItem(personalImportsStorageKey(otherOwner))).toBeNull();
  expect(localStorage.getItem(personalImportsStorageKey({ owner: 'platform:pa_1', schoolId: 'pu' }))).toBeNull();
});

it('rejects undo after the session owner changes and does not write the new ledger', async () => {
  let release!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  state.save.mockImplementation((scope, rows, active) => actualImports.save!(scope, rows, active));
  state.undo.mockImplementation(async (scope, batchId, active) => {
    await held;
    return actualImports.undo!(scope, batchId, active);
  });
  const view = render(<TimetableImport />);
  await screen.findByRole('heading', { name: 'TronClass 課程' });
  fireEvent.click(screen.getByRole('button', { name: '加入 2 堂課' }));
  await screen.findByRole('heading', { name: '已加入 2 堂課' });
  expect(localStorage.getItem(personalImportsStorageKey({ owner: 'platform:pa_1', schoolId: 'pu' }))).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '復原' }));
  await waitFor(() => expect(state.undo).toHaveBeenCalled());
  switchOwner(view);
  release();
  await expect(state.undo.mock.results[0].value).rejects.toThrow('帳號或校園已切換');
  expect(localStorage.getItem(personalImportsStorageKey(otherOwner))).toBeNull();
  expect(localStorage.getItem(personalImportsStorageKey({ owner: 'platform:pa_1', schoolId: 'pu' }))).toBeTruthy();
});

const alice = { owner: 'platform:pa_1', schoolId: 'pu' };
const ntu = { owner: 'platform:pa_1', schoolId: 'ntu' };

function holdSave() {
  let release!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  state.save.mockImplementation(async (scope, rows, active) => {
    await held;
    return actualImports.save!(scope, rows, active);
  });
  return { release };
}

function holdUndo() {
  let release!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  state.save.mockImplementation((scope, rows, active) => actualImports.save!(scope, rows, active));
  state.undo.mockImplementation(async (scope, batchId, active) => {
    await held;
    return actualImports.undo!(scope, batchId, active);
  });
  return { release };
}

it('rejects a save after the same owner switches school and does not write the new campus', async () => {
  const { release } = holdSave();
  const view = render(<TimetableImport />);
  await screen.findByRole('heading', { name: 'TronClass 課程' });
  fireEvent.click(screen.getByRole('button', { name: '加入 2 堂課' }));
  await waitFor(() => expect(state.save).toHaveBeenCalled());
  state.scope = ntu;
  view.rerender(<TimetableImport />);
  release();
  await expect(state.save.mock.results[0].value).rejects.toThrow('帳號或校園已切換');
  expect(localStorage.getItem(personalImportsStorageKey(ntu))).toBeNull();
  expect(localStorage.getItem(personalImportsStorageKey(alice))).toBeNull();
});

it('rejects a save after pendingLogout and does not write the ledger', async () => {
  const { release } = holdSave();
  const view = render(<TimetableImport />);
  await screen.findByRole('heading', { name: 'TronClass 課程' });
  fireEvent.click(screen.getByRole('button', { name: '加入 2 堂課' }));
  await waitFor(() => expect(state.save).toHaveBeenCalled());
  state.nuni.pendingLogout = true;
  view.rerender(<TimetableImport />);
  release();
  await expect(state.save.mock.results[0].value).rejects.toThrow('帳號或校園已切換');
  expect(localStorage.getItem(personalImportsStorageKey(alice))).toBeNull();
});

it('rejects a save after the import screen unmounts and does not write the ledger', async () => {
  const { release } = holdSave();
  const view = render(<TimetableImport />);
  await screen.findByRole('heading', { name: 'TronClass 課程' });
  fireEvent.click(screen.getByRole('button', { name: '加入 2 堂課' }));
  await waitFor(() => expect(state.save).toHaveBeenCalled());
  view.unmount();
  release();
  await expect(state.save.mock.results[0].value).rejects.toThrow('帳號或校園已切換');
  expect(localStorage.getItem(personalImportsStorageKey(alice))).toBeNull();
});

it('rejects a save after A→B→A and does not write the original ledger', async () => {
  const { release } = holdSave();
  const view = render(<TimetableImport />);
  await screen.findByRole('heading', { name: 'TronClass 課程' });
  fireEvent.click(screen.getByRole('button', { name: '加入 2 堂課' }));
  await waitFor(() => expect(state.save).toHaveBeenCalled());
  switchOwner(view);
  state.scope = alice;
  view.rerender(<TimetableImport />);
  release();
  await expect(state.save.mock.results[0].value).rejects.toThrow('帳號或校園已切換');
  expect(localStorage.getItem(personalImportsStorageKey(otherOwner))).toBeNull();
  expect(localStorage.getItem(personalImportsStorageKey(alice))).toBeNull();
});

it('rejects undo after A→B→A and does not write the other ledger', async () => {
  const { release } = holdUndo();
  const view = render(<TimetableImport />);
  await screen.findByRole('heading', { name: 'TronClass 課程' });
  fireEvent.click(screen.getByRole('button', { name: '加入 2 堂課' }));
  await screen.findByRole('heading', { name: '已加入 2 堂課' });
  expect(localStorage.getItem(personalImportsStorageKey(alice))).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '復原' }));
  await waitFor(() => expect(state.undo).toHaveBeenCalled());
  switchOwner(view);
  state.scope = alice;
  view.rerender(<TimetableImport />);
  release();
  await expect(state.undo.mock.results[0].value).rejects.toThrow('帳號或校園已切換');
  expect(localStorage.getItem(personalImportsStorageKey(otherOwner))).toBeNull();
  expect(localStorage.getItem(personalImportsStorageKey(alice))).toBeTruthy();
});

it('clears pasted timetable text when the account switches on the same mount', async () => {
  state.connect = false;
  state.nuni.session = null;
  const view = render(<TimetableImport />);
  const box = await screen.findByLabelText('從校務系統複製的課表');
  fireEvent.change(box, { target: { value: '星期一 第2-4節 程式設計 / 張老師 / 資訊館301' } });
  expect((screen.getByLabelText('從校務系統複製的課表') as HTMLTextAreaElement).value).toContain('程式設計');
  switchOwner(view);
  expect((screen.getByLabelText('從校務系統複製的課表') as HTMLTextAreaElement).value).toBe('');
});

it('saves when the scope stays the same while the lock is held', async () => {
  const { release } = holdSave();
  const view = render(<TimetableImport />);
  await screen.findByRole('heading', { name: 'TronClass 課程' });
  fireEvent.click(screen.getByRole('button', { name: '加入 2 堂課' }));
  await waitFor(() => expect(state.save).toHaveBeenCalled());
  view.rerender(<TimetableImport />);
  release();
  await screen.findByRole('heading', { name: '已加入 2 堂課' });
  expect(localStorage.getItem(personalImportsStorageKey(alice))).toBeTruthy();
});

it('undoes when the scope stays the same while the lock is held', async () => {
  const { release } = holdUndo();
  const view = render(<TimetableImport />);
  await screen.findByRole('heading', { name: 'TronClass 課程' });
  fireEvent.click(screen.getByRole('button', { name: '加入 2 堂課' }));
  await screen.findByRole('heading', { name: '已加入 2 堂課' });
  fireEvent.click(screen.getByRole('button', { name: '復原' }));
  await waitFor(() => expect(state.undo).toHaveBeenCalled());
  view.rerender(<TimetableImport />);
  release();
  await screen.findByRole('heading', { name: '已復原這次匯入' });
  expect(localStorage.getItem(personalImportsStorageKey(alice))).toBeTruthy();
});

it('saves after StrictMode replays mount effects', async () => {
  render(
    <StrictMode>
      <TimetableImport />
    </StrictMode>,
  );
  await screen.findByRole('heading', { name: 'TronClass 課程' });
  fireEvent.click(screen.getByRole('button', { name: '加入 2 堂課' }));
  await screen.findByRole('heading', { name: /^已加入 \d 堂課$/ });
  expect(state.save).toHaveBeenCalled();
});

it('saves a pasted timetable after StrictMode replays mount effects', async () => {
  state.connect = false;
  state.nuni.session = null;
  render(
    <StrictMode>
      <TimetableImport />
    </StrictMode>,
  );
  fireEvent.change(await screen.findByLabelText('從校務系統複製的課表'), {
    target: { value: '星期一 第2-4節 程式設計 / 張老師 / 資訊館301' },
  });
  fireEvent.click(screen.getByRole('button', { name: '讀取' }));
  await screen.findByRole('heading', { name: '貼上的課表' });
  await waitFor(() => expect((screen.getByRole('button', { name: '加入 1 堂課' }) as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(screen.getByRole('button', { name: '加入 1 堂課' }));
  await screen.findByRole('heading', { name: /^已加入 \d 堂課$/ });
});

it('rejects a save after the same account rotates session context', async () => {
  const { release } = holdSave();
  const view = render(<TimetableImport />);
  await screen.findByRole('heading', { name: 'TronClass 課程' });
  fireEvent.click(screen.getByRole('button', { name: '加入 2 堂課' }));
  await waitFor(() => expect(state.save).toHaveBeenCalled());
  const rotated = 'd'.repeat(43);
  state.nuni.session = { ...state.nuni.session!, context: rotated };
  view.rerender(<TimetableImport />);
  release();
  await expect(state.save.mock.results[0].value).rejects.toThrow('帳號或校園已切換');
  expect(localStorage.getItem(personalImportsStorageKey(alice))).toBeNull();
  expect(document.body.textContent).not.toContain(rotated);
});

it('rejects a save after the session enters an error state', async () => {
  const { release } = holdSave();
  const view = render(<TimetableImport />);
  await screen.findByRole('heading', { name: 'TronClass 課程' });
  fireEvent.click(screen.getByRole('button', { name: '加入 2 堂課' }));
  await waitFor(() => expect(state.save).toHaveBeenCalled());
  state.nuni.error = '無法確認登入狀態，請重新連線後再試。';
  view.rerender(<TimetableImport />);
  release();
  await expect(state.save.mock.results[0].value).rejects.toThrow('帳號或校園已切換');
  expect(localStorage.getItem(personalImportsStorageKey(alice))).toBeNull();
});

it('rejects a save after only the review workspace remounts', async () => {
  state.api.courses.mockResolvedValue({
    kind: 'course-index',
    revision,
    fetchedAt: new Date().toISOString(),
    courses: [
      ...courses,
      course({
        id: 3,
        name: '微積分',
        code: 'MA101',
        semester: '115-2',
        scheduleText: '星期一 09:10-12:00 資訊館201',
      }),
    ],
    errors: [],
    partial: false,
  });
  const { release } = holdSave();
  render(<TimetableImport />);
  await screen.findByRole('heading', { name: 'TronClass 課程' });
  fireEvent.click(screen.getByRole('button', { name: '加入 1 堂課' }));
  await waitFor(() => expect(state.save).toHaveBeenCalled());
  fireEvent.change(screen.getByLabelText('學期'), { target: { value: '115-1' } });
  await waitFor(() => expect((screen.getByLabelText('學期') as HTMLSelectElement).value).toBe('115-1'));
  release();
  await expect(state.save.mock.results[0].value).rejects.toThrow('帳號或校園已切換');
  expect(localStorage.getItem(personalImportsStorageKey(alice))).toBeNull();
});
