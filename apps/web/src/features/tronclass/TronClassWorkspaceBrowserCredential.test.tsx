import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearTronClassSnapshotContinuity } from '@/lib/tronClassSnapshotContinuity';
import type { TronClassConnection, TronClassSnapshot } from '@/lib/tronClassIntegrationTypes';
import {
  claimSilentBrowserReconnect,
  readBrowserPasswordCredential,
  resetSilentBrowserReconnectForTests,
  SILENT_BROWSER_RECONNECT_INTERVAL_MS,
} from './tronClassBrowserCredential';
import { TronClassWorkspace } from './TronClassWorkspace';

const state = vi.hoisted(() => ({
  platform: {
    session: { platformAccountId: 'account-a', context: 'context-a' },
    loading: false, error: '', pendingLogout: false, refresh: vi.fn(), logout: vi.fn(),
  },
  firebase: { user: null, loading: false, error: null },
}));
vi.mock('next/navigation', () => ({ useSearchParams: () => null }));
vi.mock('@/features/nuni/Session', () => ({ useOptionalNuniSession: () => state.platform }));
vi.mock('@/components/AuthGuard', () => ({ useAuth: () => state.firebase }));
vi.mock('@/components/SiteShell', () => ({
  SiteShell: ({ children }: { children: React.ReactNode }) => <main>{children}</main>,
}));

const REMEMBER = '讓瀏覽器記住這組校方帳號密碼';
const RECONNECT = '用瀏覽器儲存的密碼重新連接';
const REJECTED = '無法登入 TronClass，請確認學校帳號與密碼。';
const PASSWORD = 'synthetic-school-password';
const START = Date.parse('2026-11-13T01:00:00.000Z');
const revision = 'a'.repeat(32);
const nextRevision = 'c'.repeat(32);
const connection: TronClassConnection = {
  schoolId: 'pu', connected: true, revision, account: 'student-a', userName: '同學甲',
  expiresAt: '2026-11-14T01:00:00.000Z', studentKey: 'd'.repeat(64),
};
const expired = { ...connection, connected: false, studentKey: null };
const unconnected = { schoolId: 'pu', connected: false, revision: null, account: null, userName: null, expiresAt: null };
const course = { id: 12, name: '資訊管理', code: 'IM101', teachers: [], semester: '115-1', status: 'ongoing',
  href: 'https://tronclass.pu.edu.tw/course/12/content' };
const snapshot = (value = revision): TronClassSnapshot => ({
  revision: value, fetchedAt: '2026-11-13T01:00:00.000Z', courses: [course], homework: [],
  announcements: [], materials: [], errors: [], partial: false,
});

class FakePasswordCredential {
  readonly type = 'password';
  readonly id: string;
  readonly password: string;
  readonly name?: string;
  constructor(data: { id: string; password: string; name?: string }) {
    this.id = data.id;
    this.password = data.password;
    this.name = data.name;
  }
}
const browser = {
  get: vi.fn<(options: Record<string, unknown>) => Promise<unknown>>(),
  store: vi.fn<(credential: unknown) => Promise<unknown>>(),
  preventSilentAccess: vi.fn<() => Promise<void>>(),
};
function supportBrowserCredentials() {
  vi.stubGlobal('PasswordCredential', FakePasswordCredential);
  Object.defineProperty(window.navigator, 'credentials', { configurable: true, value: browser });
}
const saved = (id: string, password = PASSWORD) => new FakePasswordCredential({ id, password });
const mediations = () => browser.get.mock.calls.map(([options]) => options.mediation);

const fetchMock = vi.fn<typeof fetch>();
let status: unknown = connection;
let connectReply: (() => Promise<Response>) | null = null;
const json = (value: unknown, code = 200) => new Response(JSON.stringify(value), {
  status: code, headers: { 'Content-Type': 'application/json' },
});
const body = (init?: RequestInit): Record<string, unknown> =>
  typeof init?.body === 'string' ? JSON.parse(init.body) : {};
const calls = (action: string) => fetchMock.mock.calls.filter(([url, init]) =>
  String(url) === '/api/tronclass' && body(init).action === action);

async function respond(url: Parameters<typeof fetch>[0], init?: RequestInit): Promise<Response> {
  const input = body(init);
  const current = calls('connect').length ? nextRevision : revision;
  if (String(url) === '/api/tronclass/agent-permissions') return json({
    revision: current, version: null, updatedAt: null,
    permissions: { readCourseData: false, downloadMaterials: false, prepareHomework: false },
  });
  if (input.action === 'status') return json(status);
  if (input.action === 'connect') return connectReply ? connectReply() : json({ ...connection, revision: nextRevision });
  if (input.action === 'disconnect') return json({ ...unconnected, revision: 'b'.repeat(32) });
  if (input.action === 'courses') return json({ kind: 'course-index', revision: current,
    fetchedAt: '2026-11-13T01:00:00.000Z', courses: [course], errors: [], partial: false });
  if (input.action === 'sync') return json(snapshot(current));
  throw new Error(`Unexpected request: ${String(input.action)}`);
}

async function fillAndConnect(remember: boolean) {
  fireEvent.change(await screen.findByLabelText('學校帳號'), { target: { value: ' student-a ' } });
  fireEvent.change(screen.getByLabelText('學校密碼'), { target: { value: PASSWORD } });
  if (remember) fireEvent.click(screen.getByLabelText(REMEMBER));
  fireEvent.click(screen.getByRole('button', { name: '連接 TronClass' }));
  expect((screen.getByLabelText('學校密碼') as HTMLInputElement).value).toBe('');
}
function expectNothingStored() {
  expect(localStorage.length).toBe(0);
  expect(sessionStorage.length).toBe(0);
  expect(document.cookie).toBe('');
}

beforeEach(() => {
  clearTronClassSnapshotContinuity();
  resetSilentBrowserReconnectForTests();
  vi.spyOn(Date, 'now').mockReturnValue(START);
  sessionStorage.clear();
  status = connection;
  connectReply = null;
  browser.get.mockReset().mockResolvedValue(null);
  browser.store.mockReset().mockResolvedValue(undefined);
  browser.preventSilentAccess.mockReset().mockResolvedValue(undefined);
  fetchMock.mockReset();
  fetchMock.mockImplementation(respond);
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  delete (window.navigator as { credentials?: unknown }).credentials;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('browser password manager module', () => {
  it('returns only a password credential and treats browser errors as no login', async () => {
    supportBrowserCredentials();
    browser.get.mockResolvedValueOnce({ type: 'federated', id: 'student-a' });
    expect(await readBrowserPasswordCredential('optional')).toBeNull();
    browser.get.mockRejectedValueOnce(new DOMException('blocked', 'NotAllowedError'));
    expect(await readBrowserPasswordCredential('silent')).toBeNull();
    browser.get.mockResolvedValueOnce(saved('student-a'));
    expect(await readBrowserPasswordCredential('silent')).toEqual({ id: 'student-a', password: PASSWORD });
    expect(browser.get).toHaveBeenLastCalledWith({ password: true, mediation: 'silent' });
  });

  it('claims a silent attempt once per scope and once per ten minutes', () => {
    expect(claimSilentBrowserReconnect('a', START)).toBe(true);
    expect(claimSilentBrowserReconnect('a', START + SILENT_BROWSER_RECONNECT_INTERVAL_MS * 3)).toBe(false);
    expect(claimSilentBrowserReconnect('b', START + SILENT_BROWSER_RECONNECT_INTERVAL_MS - 1)).toBe(false);
    expect(claimSilentBrowserReconnect('b', START + SILENT_BROWSER_RECONNECT_INTERVAL_MS)).toBe(true);
  });
});

describe('TronClass browser password manager', () => {
  it('shows neither the remember option nor the browser reconnect without the credential API', async () => {
    status = expired;
    render(<TronClassWorkspace />);
    await screen.findByText('TronClass 登入已失效，請重新連接後繼續。');
    expect(screen.queryByLabelText(REMEMBER)).toBeNull();
    expect(screen.queryByRole('button', { name: RECONNECT })).toBeNull();
    expect(screen.getByLabelText('學校帳號').getAttribute('autocomplete')).toBe('username');
    expect(screen.getByLabelText('學校密碼').getAttribute('autocomplete')).toBe('current-password');
  });

  it('offers the login to the browser only when asked and only after the school accepts it', async () => {
    supportBrowserCredentials();
    status = unconnected;
    const view = render(<TronClassWorkspace />);
    expect((await screen.findByLabelText(REMEMBER) as HTMLInputElement).checked).toBe(false);
    await fillAndConnect(false);
    await screen.findByText('已連接');
    expect(browser.store).not.toHaveBeenCalled();
    view.unmount();

    let accept!: () => void;
    connectReply = () => new Promise((done) => { accept = () => done(json({ ...connection, revision: nextRevision })); });
    render(<TronClassWorkspace />);
    await fillAndConnect(true);
    await waitFor(() => expect(calls('connect')).toHaveLength(2));
    expect(browser.store).not.toHaveBeenCalled();
    await act(async () => accept());
    await screen.findByText('已連接');
    expect(browser.store).toHaveBeenCalledTimes(1);
    const stored = browser.store.mock.calls[0][0] as FakePasswordCredential;
    expect(stored).toBeInstanceOf(FakePasswordCredential);
    expect({ id: stored.id, password: stored.password, name: stored.name })
      .toEqual({ id: 'student-a', password: PASSWORD, name: '靜宜 TronClass' });
    expectNothingStored();
  });

  it('does not offer a rejected password to the browser and stops automatic sign-in', async () => {
    supportBrowserCredentials();
    status = unconnected;
    connectReply = async () => json({ error: 'TRONCLASS_INVALID_CREDENTIALS', message: REJECTED }, 401);
    render(<TronClassWorkspace />);
    await fillAndConnect(true);
    await screen.findByText(REJECTED);
    expect(browser.store).not.toHaveBeenCalled();
    expect(browser.preventSilentAccess).toHaveBeenCalledTimes(1);
    expect(screen.getByLabelText('學校密碼')).toBeTruthy();
  });

  it('reconnects the bound account with the login the student picks in the browser', async () => {
    supportBrowserCredentials();
    status = expired;
    render(<TronClassWorkspace />);
    await waitFor(() => expect(mediations()).toEqual(['silent']));
    browser.get.mockResolvedValueOnce(saved(' Student-A '));
    fireEvent.click(await screen.findByRole('button', { name: RECONNECT }));
    await screen.findByText('已連接');
    expect(mediations()).toEqual(['silent', 'optional']);
    expect(browser.get).toHaveBeenLastCalledWith({ password: true, mediation: 'optional' });
    expect(calls('connect')).toHaveLength(1);
    expect(body(calls('connect')[0][1])).toMatchObject({ account: 'student-a', password: PASSWORD, expectedRevision: revision });
    expect(screen.getByText('已用瀏覽器儲存的密碼重新連接。')).toBeTruthy();
    expect(browser.store).not.toHaveBeenCalled();
    expectNothingStored();
  });

  it('keeps the manual form when the browser has no login or one for another account', async () => {
    supportBrowserCredentials();
    status = expired;
    render(<TronClassWorkspace />);
    const button = await screen.findByRole('button', { name: RECONNECT });
    browser.get.mockResolvedValueOnce(saved('student-b'));
    fireEvent.click(button);
    await screen.findByText('瀏覽器提供的不是這個學校帳號的密碼，請在下方輸入密碼。');
    browser.get.mockResolvedValueOnce(null);
    fireEvent.click(screen.getByRole('button', { name: RECONNECT }));
    await screen.findByText('瀏覽器沒有提供這個學校帳號的密碼，請在下方輸入密碼。');
    expect(calls('connect')).toHaveLength(0);
    expect((screen.getByLabelText('學校密碼') as HTMLInputElement).value).toBe('');
    expect((screen.getByLabelText('學校帳號') as HTMLInputElement).value).toBe('student-a');
    expect(screen.getByRole('button', { name: '連接 TronClass' })).toBeTruthy();
  });

  it('silently reconnects after the school login lapses mid-visit when automatic sign-in is allowed', async () => {
    supportBrowserCredentials();
    let lapsed = false;
    fetchMock.mockImplementation((url, init) => body(init).action === 'sync' && lapsed && !calls('connect').length
      ? Promise.resolve(json({ error: 'TRONCLASS_RECONNECT_REQUIRED', message: '學校登入已到期。' }, 401))
      : respond(url, init));
    render(<TronClassWorkspace />);
    fireEvent.click(await screen.findByRole('button', { name: '讀取跨課程作業' }));
    await waitFor(() => expect(calls('sync')).toHaveLength(1));
    expect(browser.get).not.toHaveBeenCalled();
    lapsed = true;
    browser.get.mockResolvedValueOnce(saved('student-a'));
    fireEvent.click(screen.getByRole('button', { name: '讀取跨課程作業' }));
    await waitFor(() => expect(calls('connect')).toHaveLength(1));
    expect(mediations()).toEqual(['silent']);
    expect(body(calls('connect')[0][1])).toMatchObject({ account: 'student-a', password: PASSWORD, expectedRevision: revision });
    await screen.findByText('已連接');
  });

  it('tries silently once per account and revision, at most every ten minutes, and shows nothing when declined', async () => {
    supportBrowserCredentials();
    status = expired;
    const first = render(<TronClassWorkspace />);
    await waitFor(() => expect(mediations()).toEqual(['silent']));
    await screen.findByRole('button', { name: RECONNECT });
    expect(screen.queryByText(/瀏覽器沒有提供/)).toBeNull();
    expect(calls('connect')).toHaveLength(0);
    first.unmount();

    // Same binding again on this page load: no second attempt.
    const second = render(<TronClassWorkspace />);
    await screen.findByRole('button', { name: RECONNECT });
    second.unmount();
    // Another revision within ten minutes: still throttled.
    status = { ...expired, revision: 'e'.repeat(32) };
    const third = render(<TronClassWorkspace />);
    await screen.findByRole('button', { name: RECONNECT });
    expect(mediations()).toEqual(['silent']);
    third.unmount();

    vi.mocked(Date.now).mockReturnValue(START + SILENT_BROWSER_RECONNECT_INTERVAL_MS);
    browser.get.mockResolvedValueOnce(saved('student-a'));
    render(<TronClassWorkspace />);
    await waitFor(() => expect(calls('connect')).toHaveLength(1));
    expect(mediations()).toEqual(['silent', 'silent']);
    expect(body(calls('connect')[0][1])).toMatchObject({ expectedRevision: 'e'.repeat(32) });
  });

  it('does not use a saved password for a nuni sign-in problem', async () => {
    supportBrowserCredentials();
    fetchMock.mockImplementation((url, init) => body(init).action === 'sync'
      ? Promise.resolve(json({ error: 'SESSION_EXPIRED', message: '請重新登入 nuni。' }, 401))
      : respond(url, init));
    render(<TronClassWorkspace />);
    fireEvent.click(await screen.findByRole('button', { name: '讀取跨課程作業' }));
    await screen.findByText('請重新登入 nuni。');
    expect(screen.queryByRole('button', { name: RECONNECT })).toBeNull();
    expect(browser.get).not.toHaveBeenCalled();
  });

  it('stops automatic sign-in when a silent login is rejected, without retrying', async () => {
    supportBrowserCredentials();
    status = expired;
    connectReply = async () => json({ error: 'TRONCLASS_INVALID_CREDENTIALS', message: REJECTED }, 401);
    browser.get.mockResolvedValueOnce(saved('student-a', 'outdated-password'));
    render(<TronClassWorkspace />);
    await screen.findByText(REJECTED);
    expect(browser.preventSilentAccess).toHaveBeenCalledTimes(1);
    expect(calls('connect')).toHaveLength(1);
    expect(mediations()).toEqual(['silent']);
    expect(screen.getByLabelText('學校密碼')).toBeTruthy();
  });

  it('stops automatic sign-in when the student unlinks', async () => {
    supportBrowserCredentials();
    render(<TronClassWorkspace />);
    fireEvent.click(await screen.findByRole('button', { name: '解除連接' }));
    expect(browser.preventSilentAccess).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: '確認解除連接' }));
    await waitFor(() => expect(calls('disconnect')).toHaveLength(1));
    expect(browser.preventSilentAccess).toHaveBeenCalledTimes(1);
    await screen.findByLabelText('學校帳號');
    expect(browser.get).not.toHaveBeenCalled();
  });
});
