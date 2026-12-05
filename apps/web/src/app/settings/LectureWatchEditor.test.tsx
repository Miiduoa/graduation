import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { answerAssistantLocally } from '@/lib/assistantLocalActions';
import { LocalAssistantLinks } from '@/components/AssistantServiceLinks';
import { LectureWatchBridge } from '@/components/LectureWatchBridge';
import { LectureWatchEditor } from './LectureWatchEditor';
import { personalImportsStorageKey, PERSONAL_IMPORT_CHANGE } from '@/lib/personalImports';
import { savePersonalTimetable, type StoredTimetable } from '@/lib/timetable/store';

const api = vi.hoisted(() => ({
  uid: 'alice',
  platform: '',
  school: 'pu',
  get: vi.fn(),
  txGet: vi.fn(),
  set: vi.fn(),
  update: vi.fn(),
  del: vi.fn(),
  docs: new Map<string, Record<string, unknown>>(),
}));
vi.mock('@/lib/firebase', () => ({
  getAuth: () => ({ currentUser: { uid: api.uid } }),
  getDb: () => ({}),
}));
vi.mock('@/components/AuthGuard', () => ({
  useAuth: () => ({ user: { uid: api.uid }, loading: false }),
}));
vi.mock('@/features/nuni/Session', () => ({
  useOptionalNuniSession: () => ({
    loading: false,
    session: api.platform ? { platformAccountId: api.platform } : null,
  }),
}));
vi.mock('@/components/SelectedSchoolProvider', () => ({
  useOptionalSelectedSchool: () => ({
    loading: false,
    catalogStatus: 'ready',
    selectedSchoolId: api.school,
    selectedSchool: { id: api.school },
  }),
}));
vi.mock('firebase/firestore', () => ({
  getDocFromServer: api.get,
  serverTimestamp: () => 'server',
  doc: (_: unknown, ...parts: string[]) => parts.join('/'),
  runTransaction: (_: unknown, work: (tx: unknown) => unknown) =>
    work({ get: api.txGet, set: api.set, update: api.update, delete: api.del }),
}));
const path = 'users/alice/lectureWatches/pu';
const interestPath = 'users/alice/settings/announcementTopics_pu';
const ledger = personalImportsStorageKey({ owner: 'school:alice', schoolId: 'pu' });
const manualKey = 'campus-one-personal-timetable:school:alice:pu';
const query = '週三下午我有空，又有我關注的講座就提醒我';
const fitsDate = '2026-11-18';
const personal: StoredTimetable = {
  schoolId: 'pu',
  shareWithFriends: false,
  updatedAt: '2026-11-10T09:00:00Z',
  meta: { school: 'PU', year: '115', semester: '1', className: '', credits: 2, title: '' },
  courses: [
    {
      id: 'class-1',
      name: '私人課名',
      day: 1,
      start: 1,
      end: 2,
      room: 'PRIVATE ROOM',
      teacher: '王老師',
      color: 'blue',
    },
  ],
};
const event = {
  schoolId: 'pu',
  id: 'private-event',
  kind: 'events',
  title: '私人行程',
  date: fitsDate,
  startTime: '13:00',
  endTime: '14:00',
  allDay: false,
  academicYear: '',
  semester: '',
  batchId: 'batch',
  importedAt: '2026-11-10T09:00:00Z',
  source: { type: 'paste', line: 1, rawText: 'PRIVATE INPUT' },
};
const snapshot = (key: string) => ({
  data: () => api.docs.get(key),
  metadata: { hasPendingWrites: false },
});
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-11-17T05:00:00Z'));
  localStorage.clear();
  api.docs.clear();
  vi.resetAllMocks();
  Object.assign(api, { uid: 'alice', school: 'pu', platform: '' });
  api.docs.set(interestPath, { topics: ['人工智慧'] });
  localStorage.setItem(manualKey, JSON.stringify(personal));
  localStorage.setItem(ledger, JSON.stringify({ version: 1, records: [event] }));
  api.get.mockImplementation(async (key: string) => snapshot(key));
  api.txGet.mockImplementation(async (key: string) => snapshot(key));
  api.set.mockImplementation((key: string, data: Record<string, unknown>) =>
    api.docs.set(key, data),
  );
  api.update.mockImplementation((key: string, patch: Record<string, unknown>) =>
    api.docs.set(key, { ...api.docs.get(key), ...patch }),
  );
  api.del.mockImplementation((key: string) => api.docs.delete(key));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});
const school = { owner: 'school:alice', schoolId: 'pu' };
function Chat() {
  const result = answerAssistantLocally(query, school);
  if (!result) throw new Error('講座提醒未進入助理的本機服務處理');
  return <LocalAssistantLinks result={result} schoolId="pu" />;
}
async function activate() {
  fireEvent.click(await screen.findByRole('button', { name: '確認啟用講座提醒' }));
  await screen.findByText('伺服器已儲存講座提醒。');
}
const days = () => (api.docs.get(path)?.availability as { days: Record<string, number[]> })?.days;

it('turns the spoken Wednesday request into an unsaved draft, saves only free minutes and does not expose class or event details', async () => {
  render(<Chat />);
  expect(((await screen.findByLabelText('提醒星期')) as HTMLSelectElement).value).toBe('3');
  expect((screen.getByLabelText('提醒時段') as HTMLSelectElement).value).toBe('下午');
  expect(api.set).not.toHaveBeenCalled();
  await activate();
  expect(days()[fitsDate]).toEqual([720, 780, 840, 1080]);
  expect(JSON.stringify(api.docs.get(path))).not.toMatch(
    /私人行程|王老師|PRIVATE|class-1|private-event/,
  );
  fireEvent.change(screen.getByLabelText('提醒時段'), { target: { value: '上午' } });
  fireEvent.click(screen.getByRole('button', { name: '確認更新講座提醒' }));
  await waitFor(() => expect(api.docs.get(path)?.startMinute).toBe(480));
  fireEvent.click(await screen.findByRole('button', { name: '停止講座提醒' }));
  await screen.findByText('已停止講座提醒。');
  expect(api.docs.has(path)).toBe(false);
});

it('refreshes on calendar and manual timetable edits outside settings, withholds unreadable data, and never recreates a remotely disabled watch', async () => {
  const page = render(
    <>
      <LectureWatchBridge />
      <LectureWatchEditor schoolId="pu" />
    </>,
  );
  await activate();
  page.rerender(<LectureWatchBridge />);
  await act(async () => {
    localStorage.setItem(ledger, JSON.stringify({ version: 1, records: [] }));
    window.dispatchEvent(new Event(PERSONAL_IMPORT_CHANGE));
  });
  await waitFor(() => expect(days()[fitsDate]).toEqual([720, 1080]));
  await act(async () => {
    await savePersonalTimetable(
      'alice',
      { ...personal, courses: [{ ...personal.courses[0], day: 3, start: 6, end: 7 }] },
      'school:alice',
    );
  });
  await waitFor(() => expect(days()[fitsDate]).not.toEqual([720, 1080]));
  await act(async () => {
    localStorage.setItem(ledger, 'corrupt');
    window.dispatchEvent(new Event(PERSONAL_IMPORT_CHANGE));
  });
  await waitFor(() => expect(days()).toEqual({}));
  api.docs.delete(path);
  await act(async () => {
    localStorage.removeItem(ledger);
    window.dispatchEvent(new Event('focus'));
  });
  expect(api.docs.has(path)).toBe(false);
});

it('requires explicit device takeover and does not disable a rule replaced after the editor opened', async () => {
  const original = render(<LectureWatchEditor schoolId="pu" />);
  await activate();
  original.unmount();
  const watch = api.docs.get(path)!;
  api.docs.set(path, { ...watch, sourceId: 'other-device-id-0000' });
  api.update.mockClear();
  const view = render(
    <>
      <LectureWatchBridge />
      <LectureWatchEditor schoolId="pu" />
    </>,
  );
  const take = await screen.findByRole('button', { name: '確認改用此瀏覽器並儲存' });
  await act(async () => {
    window.dispatchEvent(new Event('focus'));
  });
  expect(api.update).not.toHaveBeenCalled();
  expect(api.docs.get(path)?.sourceId).toBe('other-device-id-0000');
  fireEvent.click(take);
  await screen.findByText('伺服器已儲存講座提醒。');
  expect(api.docs.get(path)?.sourceId).toBe(watch.sourceId);
  api.docs.set(path, {
    ...watch,
    weekday: 4,
    availability: {
      fromDate: '2026-11-17',
      throughDate: '2026-11-19',
      days: { '2026-11-19': [720, 1080] },
    },
  });
  fireEvent.click(screen.getByRole('button', { name: '停止講座提醒' }));
  await screen.findByText(/設定已在其他分頁/);
  expect(api.docs.get(path)?.weekday).toBe(4);
  view.unmount();
});

it('requires verified topics and rejects a mixed platform account or wrong campus', async () => {
  api.docs.delete(interestPath);
  const view = render(<LectureWatchEditor schoolId="pu" />);
  expect(
    ((await screen.findByRole('button', { name: '確認啟用講座提醒' })) as HTMLButtonElement)
      .disabled,
  ).toBe(true);
  expect(screen.getByRole('link', { name: '設定公告關鍵字' }).getAttribute('href')).toContain(
    '#announcement-topics',
  );
  api.platform = 'p1';
  api.get.mockClear();
  view.rerender(<LectureWatchEditor schoolId="pu" />);
  expect(screen.queryByLabelText('提醒星期')).toBeNull();
  expect(api.get).not.toHaveBeenCalled();
  api.platform = '';
  api.school = 'nthu';
  view.rerender(<LectureWatchEditor schoolId="pu" />);
  expect(api.get).not.toHaveBeenCalled();
});

it('drops an outstanding transaction before write after the school identity changes', async () => {
  const page = render(<LectureWatchEditor schoolId="pu" />);
  const enable = await screen.findByRole('button', { name: '確認啟用講座提醒' });
  let finish!: () => void;
  const stopped = new Promise<void>((resolve) => {
    finish = resolve;
  });
  api.txGet.mockImplementationOnce(async (key: string) => {
    await stopped;
    return snapshot(key);
  });
  fireEvent.click(enable);
  api.uid = 'bob';
  page.rerender(<LectureWatchEditor schoolId="pu" />);
  await act(async () => {
    finish();
  });
  expect(api.set).not.toHaveBeenCalled();
});

it('prevents an alias with a different local ledger from silently replacing the confirmed source', async () => {
  const page = render(<LectureWatchEditor schoolId="pu" />);
  await activate();
  page.unmount();
  api.school = 'tw-pu';
  const saved = api.docs.get(path)?.availability;
  render(
    <>
      <LectureWatchBridge />
      <LectureWatchEditor schoolId="tw-pu" />
    </>,
  );
  await screen.findByRole('button', { name: '確認改用此瀏覽器並儲存' });
  expect(api.docs.get(path)?.availability).toEqual(saved);
  expect(api.update).not.toHaveBeenCalled();
});

it('withholds success when the server cannot confirm a submitted rule', async () => {
  render(<LectureWatchEditor schoolId="pu" />);
  const enable = await screen.findByRole('button', { name: '確認啟用講座提醒' });
  api.get.mockRejectedValueOnce(new Error('offline'));
  fireEvent.click(enable);
  await screen.findByText('未能確認儲存結果，請重新讀取。');
  expect(screen.queryByText('伺服器已儲存講座提醒。')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '重新讀取講座提醒' }));
  await screen.findByRole('button', { name: '停止講座提醒' });
});
