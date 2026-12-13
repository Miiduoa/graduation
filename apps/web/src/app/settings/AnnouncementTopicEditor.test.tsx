import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AnnouncementTopicEditor } from './AnnouncementTopicEditor';

const api = vi.hoisted(() => ({
  uid: 'alice',
  school: 'tw-pu',
  get: vi.fn(),
  txGet: vi.fn(),
  set: vi.fn(),
  rows: new Map<string, string[]>(),
}));
vi.mock('@/components/SelectedSchoolProvider', () => ({
  useOptionalSelectedSchool: () => ({
    loading: false,
    catalogStatus: 'ready',
    selectedSchool: { id: api.school, name: '目前校園' },
  }),
}));
vi.mock('@/lib/firebase', () => ({
  getAuth: () => ({ currentUser: { uid: api.uid } }),
  getDb: () => ({}),
}));
vi.mock('firebase/firestore', () => ({
  doc: (_db: unknown, ...parts: string[]) => parts.join('/'),
  getDocFromServer: api.get,
  serverTimestamp: () => 'timestamp',
  runTransaction: (
    _db: unknown,
    callback: (tx: { get: typeof api.txGet; set: typeof api.set }) => unknown,
  ) => callback({ get: api.txGet, set: api.set }),
}));

const alice = 'users/alice/settings/announcementTopics_pu';
const snapshot = (topics: string[] | undefined, pending = false) => ({
  metadata: { hasPendingWrites: pending },
  data: () => (topics ? { topics } : undefined),
});
const editor = (uid = 'alice', schoolId = 'pu', initialTopic?: string) => (
  <AnnouncementTopicEditor uid={uid} schoolId={schoolId} initialTopic={initialTopic} />
);
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((accept) => {
    resolve = accept;
  });
  return { resolve, promise };
}
async function add(value: string) {
  fireEvent.change(await screen.findByLabelText('公告關鍵字'), { target: { value } });
  fireEvent.click(screen.getByRole('button', { name: '新增追蹤' }));
}
beforeEach(() => {
  vi.resetAllMocks();
  api.uid = 'alice';
  api.school = 'tw-pu';
  api.rows.clear();
  api.get.mockImplementation(async (key: string) => snapshot(api.rows.get(key)));
  api.txGet.mockImplementation(async (key: string) => snapshot(api.rows.get(key)));
  api.set.mockImplementation((key: string, data: { topics: string[] }) =>
    api.rows.set(key, data.topics),
  );
});
afterEach(cleanup);

it('prefills an editable chat suggestion without activating it and merges remote edits on add and remove', async () => {
  api.rows.set(alice, ['選課']);
  render(editor('alice', 'pu', '  獎學金  '));
  expect(((await screen.findByLabelText('公告關鍵字')) as HTMLInputElement).value).toBe('獎學金');
  expect(api.get).toHaveBeenCalledWith(alice);
  expect(api.set).not.toHaveBeenCalled();
  api.rows.set(alice, ['選課', '停水']);
  await add('交換生');
  await screen.findByText('已追蹤「交換生」。');
  expect(api.set).toHaveBeenCalledWith(
    alice,
    { topics: ['選課', '停水', '交換生'], updatedAt: 'timestamp' },
    { merge: true },
  );
  api.rows.set(alice, ['停水', '交換生', '畢業']);
  fireEvent.click(screen.getByRole('button', { name: '停止追蹤停水' }));
  expect(screen.getByRole('heading', { name: '停止追蹤公告關鍵字' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '確認停止' }));
  await screen.findByText('已停止追蹤「停水」。');
  expect(api.rows.get(alice)).toEqual(['交換生', '畢業']);
  expect(screen.queryByText('選課')).toBeNull();
});

it('keeps the submitted term unconfirmed when a server readback omits it or still has a pending write', async () => {
  render(editor());
  await screen.findByLabelText('公告關鍵字');
  const readback = deferred<ReturnType<typeof snapshot>>();
  api.get.mockImplementationOnce(() => readback.promise);
  await add('獎學金');
  await waitFor(() => expect(api.set).toHaveBeenCalled());
  expect(screen.queryByText('已追蹤「獎學金」。')).toBeNull();
  await act(async () => {
    readback.resolve(snapshot(['停水']));
  });
  await screen.findByText('其他裝置已更新設定，請核對目前的關鍵字。');
  api.get.mockResolvedValueOnce(snapshot(['獎學金'], true));
  await add('獎學金');
  await screen.findByRole('button', { name: '重新讀取' });
  expect(screen.queryByText('已追蹤「獎學金」。')).toBeNull();
});

it('validates terms and enforces the limit against the transaction snapshot on another device', async () => {
  render(editor());
  await add('甲');
  await screen.findByText(/請輸入 2 到 32/);
  expect(api.set).not.toHaveBeenCalled();
  api.rows.set(alice, ['主題一', '主題二', '主題三', '主題四', '主題五']);
  await add('新增主題');
  fireEvent.click(await screen.findByRole('button', { name: '重新讀取' }));
  await screen.findByText('主題五');
  expect((screen.getByRole('button', { name: '新增追蹤' }) as HTMLButtonElement).disabled).toBe(
    true,
  );
  expect(api.set).not.toHaveBeenCalled();
});

it.each(['account', 'campus'])(
  'ignores an outstanding transaction read after %s changes',
  async (changed) => {
    api.rows.set(alice, ['原帳號主題']);
    const view = render(editor());
    await screen.findByText('原帳號主題');
    const transaction = deferred<ReturnType<typeof snapshot>>();
    api.txGet.mockImplementationOnce(() => transaction.promise);
    await add('離開前的主題');
    if (changed === 'campus') api.school = 'nthu';
    else api.uid = 'bob';
    view.rerender(editor(api.uid, api.school));
    await screen.findByLabelText('公告關鍵字');
    expect(screen.queryByText('原帳號主題')).toBeNull();
    await act(async () => {
      transaction.resolve(snapshot(['原帳號主題']));
    });
    expect(api.set).not.toHaveBeenCalled();
    expect(screen.queryByText(/已追蹤/)).toBeNull();
  },
);

it('requires the supplied campus to match the current selection and the Firebase user to match the owner', async () => {
  const view = render(editor('alice', 'nthu'));
  expect(screen.queryByLabelText('公告關鍵字')).toBeNull();
  expect(api.get).not.toHaveBeenCalled();
  view.rerender(editor('bob'));
  expect(api.get).not.toHaveBeenCalled();
  expect(api.set).not.toHaveBeenCalled();
});

it('SV717D/SV720D/SV721D: empty, full and read-failure states are distinct', async () => {
  const first = render(editor());
  expect(await screen.findByRole('heading', { name: '尚未追蹤公告關鍵字' })).toBeTruthy();
  first.unmount();
  api.rows.set(alice, ['一一', '二二', '三三', '四四', '五五']);
  const second = render(editor());
  expect(await screen.findByRole('heading', { name: '公告追蹤已達上限' })).toBeTruthy();
  second.unmount();
  api.get.mockRejectedValueOnce(new Error('offline'));
  render(editor());
  expect(await screen.findByRole('heading', { name: '公告關鍵字讀取失敗' })).toBeTruthy();
  expect(screen.queryByRole('heading', { name: '尚未追蹤公告關鍵字' })).toBeNull();
});
