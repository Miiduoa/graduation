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
  list: vi.fn(),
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
  collection: (_: unknown, ...parts: string[]) => parts.join('/'),
  query: (ref: string, school: string) => ({ ref, school }),
  where: (_field: string, _op: string, school: string) => school,
  getDocsFromServer: api.list,
  serverTimestamp: () => 'server',
  doc: (ref: unknown, ...parts: string[]) =>
    (typeof ref === 'string' ? [ref, ...parts] : parts).join('/'),
  runTransaction: (_: unknown, work: (tx: unknown) => unknown) =>
    work({ get: api.txGet, set: api.set, update: api.update, delete: api.del }),
}));
const legacyPath = 'users/alice/lectureWatches/pu';
const assignmentPath = 'users/alice/assignmentWatches/pu';
let path = legacyPath;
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
  path = legacyPath;
  api.list.mockImplementation(async ({ ref, school }: { ref: string; school: string }) => ({
    metadata: { hasPendingWrites: false },
    docs: [...api.docs.entries()]
      .filter(([key, row]) => key.startsWith(ref + '/') && row.schoolId === school)
      .map(([key]) => ({ ...snapshot(key), id: key.split('/').at(-1)! })),
  }));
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
function Chat({ text = query }: { text?: string }) {
  const result = answerAssistantLocally(text, school);
  if (!result) throw new Error('講座提醒未進入助理的本機服務處理');
  return <LocalAssistantLinks result={result} schoolId="pu" />;
}
async function activate() {
  fireEvent.click(await screen.findByRole('button', { name: '確認啟用講座提醒' }));
  await screen.findByText('伺服器已儲存講座提醒。');
  path = api.set.mock.calls.at(-1)![0];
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

it('saves the assignment and lecture rules independently; moves only the named legacy lecture and preserves its original period', async () => {
  const assignment = render(<Chat text="作業明天到期但我還沒交就提醒我" />);
  fireEvent.click(await screen.findByRole('button', { name: '確認啟用' }));
  await screen.findByText('伺服器已儲存未繳作業提醒。');
  const unchanged = structuredClone(api.docs.get(assignmentPath));
  assignment.unmount();
  const lecture = render(<Chat text="週三下午有空就提醒我關注的講座" />);
  await activate();
  const original = api.docs.get(path)!;
  api.docs.delete(path);
  api.docs.set(legacyPath, original);
  lecture.unmount();
  const move = render(<Chat text="把講座改到週四" />);
  expect(((await screen.findByLabelText('提醒星期')) as HTMLSelectElement).value).toBe('4');
  expect(api.docs.get(legacyPath)?.weekday).toBe(3);
  fireEvent.click(screen.getByRole('button', { name: '確認更新講座提醒' }));
  await screen.findByText('伺服器已儲存講座提醒。');
  expect(api.docs.get(legacyPath)).toMatchObject({
    weekday: 4,
    startMinute: 720,
    endMinute: 1080,
    sourceId: original.sourceId,
  });
  expect(api.docs.get(assignmentPath)).toEqual(unchanged);
  move.unmount();
  render(<Chat text="我有哪些提醒條件" />);
  expect(await screen.findByRole('heading', { name: '未繳作業提醒已啟用' })).toBeTruthy();
  expect(await screen.findByLabelText('已啟用的講座提醒')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '停止提醒' }));
  await screen.findByText('已停止未繳作業提醒。');
  expect(screen.getByRole('heading', { name: '未繳作業提醒已停止' })).toBeTruthy();
  expect(screen.getByRole('button', { name: '重新啟用' })).toBeTruthy();
  expect(api.docs.get(legacyPath)?.weekday).toBe(4);
  expect(api.docs.has(assignmentPath)).toBe(false);
});

it('asks which lecture to move, writes only the selected stable ID, and stops that one without losing its sibling', async () => {
  const first = render(<Chat />);
  await activate();
  const earlier = path,
    unchanged = structuredClone(api.docs.get(path));
  first.unmount();
  const second = render(<Chat text="週一上午有空就提醒我關注的講座" />);
  await activate();
  const chosen = path;
  expect(chosen).not.toBe(earlier);
  second.unmount();
  render(<Chat text="把講座改到週四" />);
  await screen.findByText('請選擇要改到星期四的那一條講座提醒。');
  expect(screen.queryByLabelText('提醒星期')).toBeNull();
  expect(api.docs.get(chosen)?.weekday).toBe(1);
  fireEvent.click(screen.getByRole('button', { name: /選擇講座提醒 每週一上午/ }));
  fireEvent.click(screen.getByRole('button', { name: '確認更新講座提醒' }));
  await screen.findByText('伺服器已儲存講座提醒。');
  expect(api.docs.get(chosen)).toMatchObject({ weekday: 4, startMinute: 480, endMinute: 720 });
  expect(api.docs.get(earlier)).toEqual(unchanged);
  fireEvent.click(screen.getByRole('button', { name: '停止講座提醒' }));
  await screen.findByText('已停止講座提醒。');
  expect(api.docs.get(earlier)).toEqual(unchanged);
  expect(api.docs.has(chosen)).toBe(false);
});

it('refreshes each matching source independently and ignores the other device', async () => {
  const first = render(<Chat />);
  await activate();
  const a = path;
  first.unmount();
  const second = render(<Chat text="週四下午有空就提醒我關注的講座" />);
  await activate();
  const b = path;
  second.unmount();
  const third = legacyPath;
  api.docs.set(third, { ...api.docs.get(a)!, sourceId: 'another-device' });
  const old = structuredClone(api.docs.get(third));
  localStorage.setItem(ledger, 'bad');
  render(<LectureWatchBridge />);
  await waitFor(() =>
    expect((api.docs.get(a)?.availability as { days: unknown }).days).toEqual({}),
  );
  await waitFor(() =>
    expect((api.docs.get(b)?.availability as { days: unknown }).days).toEqual({}),
  );
  expect(api.docs.get(third)).toEqual(old);
});

it('presents both rules for a paired request, allowing the assignment condition to be confirmed first', async () => {
  render(<Chat text="週三下午有空就提醒我關注的講座，還有作業明天到期但我還沒交就提醒我" />);
  expect(await screen.findByRole('button', { name: '確認啟用講座提醒' })).toBeTruthy();
  expect(api.set).not.toHaveBeenCalled();
  fireEvent.click(await screen.findByRole('button', { name: '確認啟用' }));
  await screen.findByText('伺服器已儲存未繳作業提醒。');
  expect([...api.docs.keys()].filter((key) => key.includes('/lectureWatches/'))).toHaveLength(0);
  await activate();
  expect(api.docs.get(assignmentPath)?.enabled).toBe(true);
});

it('selects the named weekday and time part even when another rule uses the same weekday', async () => {
  const first = render(<Chat />);
  await activate();
  const afternoon = path;
  first.unmount();
  const second = render(<Chat text="週三上午有空就提醒我關注的講座" />);
  await activate();
  const morning = path;
  second.unmount();
  render(<Chat text="把週三下午的講座改到週四" />);
  expect(((await screen.findByLabelText('提醒時段')) as HTMLSelectElement).value).toBe('下午');
  fireEvent.click(screen.getByRole('button', { name: '確認更新講座提醒' }));
  await screen.findByText('伺服器已儲存講座提醒。');
  expect(api.docs.get(afternoon)?.weekday).toBe(4);
  expect(api.docs.get(morning)?.weekday).toBe(3);
});

it('lets an assignment-only condition run even when the lecture list and local schedule are unreadable', async () => {
  api.docs.delete(interestPath);
  localStorage.setItem(ledger, 'corrupt');
  api.list.mockRejectedValue(new Error('lecture list unavailable'));
  render(<Chat text="我有哪些提醒條件" />);
  await screen.findByText('無法讀取講座提醒，請重新讀取。');
  fireEvent.click(await screen.findByRole('button', { name: '確認啟用' }));
  await screen.findByText('伺服器已儲存未繳作業提醒。');
  expect(api.docs.get(assignmentPath)?.kind).toBe('unsubmitted-due-tomorrow');
  expect([...api.docs.keys()].filter((key) => key.includes('/lectureWatches/'))).toHaveLength(0);
});
