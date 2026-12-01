import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { tronClassActivityHref } from '@campus/shared/src/puLmsReadonly';
import { createTronClassClient, TronClassRequestError } from '@/lib/tronClassIntegrationClient';
import type { TronClassConnection, TronClassSnapshot } from '@/lib/tronClassIntegrationTypes';
import { TodaySchoolCoursework } from './TodaySchoolCoursework';

const api = vi.hoisted(() => ({ status: vi.fn(), sync: vi.fn() }));
vi.mock('@/lib/tronClassIntegrationClient', async (original) => ({
  ...(await original<typeof import('@/lib/tronClassIntegrationClient')>()),
  createTronClassClient: vi.fn(() => api),
}));
const revision = 'a'.repeat(32);
const session = { accountId: 'pa_alice', context: 'a'.repeat(43) };
function connection(overrides: Partial<TronClassConnection> = {}): TronClassConnection {
  return { schoolId: 'pu', connected: true, revision, account: 'student-one', userName: '目前學生',
    studentKey: 'b'.repeat(64), expiresAt: new Date(Date.now() + 60_000).toISOString(), ...overrides };
}
function snapshot(overrides: Partial<TronClassSnapshot> = {}): TronClassSnapshot {
  return {
    revision, fetchedAt: '2026-12-01T11:00:00Z', partial: false, errors: [],
    courses: [{ id: 12, name: '資料庫', code: 'DB', teachers: [], semester: null, status: 'ongoing', href: 'https://tronclass.pu.edu.tw/course/12' }],
    homework: [
      { id: 51, courseId: 12, courseName: '資料庫', title: '待交報告', deadline: '2026-12-02T15:59:00Z',
        deadlineLabel: '12/2 23:59', submitted: false, description: '', href: 'https://wrong.example/homework' },
      { id: 52, courseId: 12, courseName: '資料庫', title: '已交報告', deadline: null,
        deadlineLabel: '', submitted: true, description: '', href: 'https://tronclass.pu.edu.tw/' },
      { id: 53, courseId: 12, courseName: '資料庫', title: '尚待核對報告', deadline: null,
        deadlineLabel: '', submitted: null, description: '', href: 'https://tronclass.pu.edu.tw/' },
    ],
    announcements: [], materials: [], ...overrides,
  };
}
function element(overrides: Partial<Parameters<typeof TodaySchoolCoursework>[0]> = {}) {
  return <TodaySchoolCoursework session={session} schoolId="pu" {...overrides} />;
}
async function read() {
  fireEvent.click(await screen.findByRole('button', { name: '讀取校方待辦' }));
  return screen.findByRole('link', { name: '查看原作業：待交報告' });
}
beforeEach(() => {
  api.status.mockReset().mockImplementation(() => Promise.resolve(connection()));
  api.sync.mockReset().mockImplementation(() => Promise.resolve(snapshot()));
  vi.mocked(createTronClassClient).mockClear();
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.useRealTimers(); });

it('checks only the platform binding before an explicit read, then keeps submission states and source links distinct', async () => {
  const persist = vi.spyOn(Storage.prototype, 'setItem');
  render(element());
  await screen.findByRole('button', { name: '讀取校方待辦' });
  expect(api.status).toHaveBeenCalledTimes(1);
  expect(api.sync).not.toHaveBeenCalled();
  expect(createTronClassClient).toHaveBeenCalledWith({ kind: 'platform', context: session.context });
  const original = await read();
  expect(api.status).toHaveBeenCalledTimes(2);
  expect(api.sync).toHaveBeenCalledWith(undefined, expect.any(AbortSignal), revision);
  expect(original.getAttribute('href')).toBe(tronClassActivityHref(12, 51));
  expect(original.getAttribute('target')).toBe('_blank');
  expect(screen.getByRole('heading', { name: '已確認待交 1' })).toBeTruthy();
  expect(screen.getByRole('heading', { name: '繳交狀態待確認 1' })).toBeTruthy();
  expect(screen.queryByRole('link', { name: '查看原作業：已交報告' })).toBeNull();
  expect(screen.getByText('另有 1 份已繳交，未列入待辦。')).toBeTruthy();
  expect(screen.getByText(/來源：靜宜大學玩課雲/)).toBeTruthy();
  expect(screen.getByText(/19:00/)).toBeTruthy();
  expect(persist).not.toHaveBeenCalled();
});

it('does not call coursework sync for a disconnected binding or an unavailable campus', async () => {
  api.status.mockResolvedValue(connection({ connected: false, revision: null, account: null, studentKey: null }));
  const view = render(element());
  expect(await screen.findByRole('link', { name: '連接靜宜玩課雲' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: '讀取校方待辦' })).toBeNull();
  view.rerender(element({ schoolId: 'nchu' }));
  expect(screen.queryByRole('region', { name: '靜宜玩課雲待辦' })).toBeNull();
  expect(api.status).toHaveBeenCalledTimes(1);
  expect(api.sync).not.toHaveBeenCalled();
});

it('requires another explicit read when status discovers a different school account', async () => {
  const next = connection({ revision: 'c'.repeat(32), account: 'student-two', userName: '另一位學生' });
  api.status.mockResolvedValueOnce(connection()).mockResolvedValue(next);
  api.sync.mockResolvedValue(snapshot({ revision: next.revision! }));
  render(element());
  fireEvent.click(await screen.findByRole('button', { name: '讀取校方待辦' }));
  await screen.findByText(/連接的學校帳號已變更/);
  expect(api.sync).not.toHaveBeenCalled();
  await read();
  expect(api.sync).toHaveBeenCalledWith(undefined, expect.any(AbortSignal), next.revision);
});

it('rejects a snapshot from a different binding revision without showing its private rows', async () => {
  api.sync.mockResolvedValue(snapshot({ revision: 'c'.repeat(32) }));
  render(element());
  fireEvent.click(await screen.findByRole('button', { name: '讀取校方待辦' }));
  await screen.findByText(/連接已變更，請重新確認/);
  expect(screen.queryByText('待交報告')).toBeNull();
  expect(screen.getByRole('button', { name: '重新確認連接' })).toBeTruthy();
});

it.each(['account', 'context', 'campus', 'pause', 'logout'])(
  'aborts the read and rejects its late result after a %s boundary', async (boundary) => {
    let finish!: (value: TronClassSnapshot) => void;
    api.sync.mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
    const view = render(element());
    fireEvent.click(await screen.findByRole('button', { name: '讀取校方待辦' }));
    await waitFor(() => expect(api.sync).toHaveBeenCalledTimes(1));
    const signal = api.sync.mock.calls[0][1] as AbortSignal;
    view.rerender(element(boundary === 'account' ? { session: { ...session, accountId: 'pa_other' } }
      : boundary === 'context' ? { session: { ...session, context: 'c'.repeat(43) } }
        : boundary === 'campus' ? { schoolId: 'nchu' }
          : boundary === 'pause' ? { paused: true } : { session: null }));
    expect(signal.aborted).toBe(true);
    await act(async () => finish(snapshot()));
    expect(screen.queryByText('待交報告')).toBeNull();
  },
);

it.each(['account', 'campus'])('cannot revive the first read after switching %s away and back', async boundary => {
  let finish!: (value: TronClassSnapshot) => void;
  api.sync.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  const view = render(element());
  fireEvent.click(await screen.findByRole('button', { name: '讀取校方待辦' }));
  await waitFor(() => expect(api.sync).toHaveBeenCalledTimes(1));
  view.rerender(element(boundary === 'account'
    ? { session: { ...session, accountId: 'pa_other' } } : { schoolId: 'nchu' }));
  view.rerender(element());
  await screen.findByRole('button', { name: '讀取校方待辦' });
  await act(async () => finish(snapshot()));
  expect(screen.queryByText('待交報告')).toBeNull();
  expect(api.sync).toHaveBeenCalledTimes(1);
});

it('deduplicates an explicit read and clears data before rechecking the binding on focus', async () => {
  let finish!: (value: TronClassConnection) => void;
  api.status.mockResolvedValueOnce(connection()).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  const view = render(element());
  const button = await screen.findByRole('button', { name: '讀取校方待辦' });
  fireEvent.click(button);
  fireEvent.click(button);
  expect(api.status).toHaveBeenCalledTimes(2);
  expect(api.sync).not.toHaveBeenCalled();
  await act(async () => finish(connection()));
  await screen.findByText('待交報告');
  api.status.mockResolvedValue(connection({ connected: false, studentKey: null }));
  fireEvent.focus(window);
  expect(screen.queryByText('待交報告')).toBeNull();
  await screen.findByRole('link', { name: '重新連接玩課雲' });
  expect(api.sync).toHaveBeenCalledTimes(1);
  view.unmount();
});

it('keeps rejected school cookies disconnected even when local binding status has not expired', async () => {
  api.sync.mockRejectedValue(new TronClassRequestError('TRONCLASS_RECONNECT_REQUIRED', '校方登入已失效', 401));
  render(element());
  fireEvent.click(await screen.findByRole('button', { name: '讀取校方待辦' }));
  await screen.findByRole('link', { name: '重新連接玩課雲' });
  fireEvent.focus(window);
  await screen.findByRole('link', { name: '重新連接玩課雲' });
  expect(screen.queryByRole('button', { name: '讀取校方待辦' })).toBeNull();
  expect(api.sync).toHaveBeenCalledTimes(1);
});

it.each([true, false])('labels errors with partial:%s as incomplete instead of claiming there is no homework', async partial => {
  api.sync.mockResolvedValue(snapshot({ homework: [], partial,
    errors: [{ courseId: 12, area: 'homework', message: '資料庫的作業尚未完整讀取。' }] }));
  render(element());
  fireEvent.click(await screen.findByRole('button', { name: '讀取校方待辦' }));
  await screen.findByText(/這次僅讀到部分課程資料/);
  expect(screen.getByText(/不能據此判定校方作業都已完成/)).toBeTruthy();
  expect(screen.queryByText(/沒有作業|全部完成/)).toBeNull();
});

it('clears private rows and cancels a read when the known school binding expires', async () => {
  vi.useFakeTimers();
  render(element());
  await act(async () => {});
  fireEvent.click(screen.getByRole('button', { name: '讀取校方待辦' }));
  await act(async () => {});
  expect(screen.getByText('待交報告')).toBeTruthy();
  let finish!: (value: TronClassSnapshot) => void;
  api.sync.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  fireEvent.click(screen.getByRole('button', { name: '重新讀取校方待辦' }));
  await act(async () => {});
  const signal = api.sync.mock.calls[1][1] as AbortSignal;
  act(() => vi.advanceTimersByTime(60_000));
  expect(signal.aborted).toBe(true);
  expect(screen.queryByText('待交報告')).toBeNull();
  expect(screen.getByRole('link', { name: '重新連接玩課雲' })).toBeTruthy();
  await act(async () => finish(snapshot()));
  expect(screen.queryByText('待交報告')).toBeNull();
});

it('supports the existing connected status contract when the local expiry is unavailable', async () => {
  api.status.mockResolvedValue(connection({ expiresAt: null }));
  render(element());
  expect(await read()).toBeTruthy();
});

it('requests app session recovery without reading another identity after a revoked session', async () => {
  const onSessionInvalidated = vi.fn();
  api.sync.mockRejectedValue(new TronClassRequestError('SESSION_CHANGED', '登入已變更', 409));
  render(element({ onSessionInvalidated }));
  fireEvent.click(await screen.findByRole('button', { name: '讀取校方待辦' }));
  await screen.findByText('登入狀態已變更，請重新確認帳號。');
  expect(onSessionInvalidated).toHaveBeenCalledTimes(1);
  expect(screen.queryByText('待交報告')).toBeNull();
  expect(createTronClassClient).toHaveBeenCalledTimes(1);
  expect(createTronClassClient).toHaveBeenCalledWith({ kind: 'platform', context: session.context });
});

it('shows one row for duplicated homework and rejects conflicting or foreign course rows', async () => {
  const data = snapshot();
  api.sync.mockResolvedValue({ ...data, homework: [...data.homework, data.homework[0]] });
  render(element());
  await read();
  expect(screen.getAllByRole('link', { name: '查看原作業：待交報告' })).toHaveLength(1);
  api.sync.mockResolvedValue(snapshot({ homework: [{ ...data.homework[0], courseId: 999 }] }));
  fireEvent.click(screen.getByRole('button', { name: '重新讀取校方待辦' }));
  await screen.findByText(/這次作業來源無法核對/);
  expect(screen.queryByText('待交報告')).toBeNull();
});

it('clears an already displayed snapshot before an unsuccessful refresh', async () => {
  render(element());
  await read();
  api.sync.mockRejectedValue(new TronClassRequestError('TRONCLASS_SOURCE_UNAVAILABLE', '校方暫時無法回應', 503));
  fireEvent.click(screen.getByRole('button', { name: '重新讀取校方待辦' }));
  expect(screen.queryByText('待交報告')).toBeNull();
  await screen.findByText('校方暫時無法回應');
  expect(screen.queryByText('待交報告')).toBeNull();
  expect(within(screen.getByRole('region', { name: '靜宜玩課雲待辦' })).getByRole('button', { name: '讀取校方待辦' })).toBeTruthy();
});

it('rejects duplicated homework with contradictory submission states', async () => {
  const data = snapshot();
  api.sync.mockResolvedValue({ ...data, homework: [data.homework[0], { ...data.homework[0], submitted: true }] });
  render(element());
  fireEvent.click(await screen.findByRole('button', { name: '讀取校方待辦' }));
  await screen.findByText(/這次作業來源無法核對/);
  expect(screen.queryByText('待交報告')).toBeNull();
});
