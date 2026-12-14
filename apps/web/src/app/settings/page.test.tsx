import { AssistantEnabledProvider } from '@/components/AssistantEnabledProvider';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { browserRequest } from '@/features/nuni/Session';
import SettingsPage from './page';
import { clearPlatformAssistantDrafts } from './PlatformAssistantPermissions';
import { defaultNotificationPreferences } from '@campus/shared/src/notifications';
import {
  AGENT_DELETE_MODEL_ACTION,
  AGENT_MODEL_DELETED_TEXT,
  agentConsentStorageKey,
  parseAgentConsent,
  serializeAgentConsent,
} from '@campus/shared/src/todaySenseAgent';
const agentRuntime = vi.hoisted(() => ({
  inspectTodaySenseModelCache: vi.fn<() => Promise<'present' | 'empty' | 'unavailable'>>(),
  deleteTodaySenseModelCache: vi.fn(async () => ({
    released: true,
    message: '模型已刪除，已改回規則版。',
  })),
}));
vi.mock('@/lib/todaySenseAgentRuntime', () => agentRuntime);
const state = vi.hoisted(() => ({
  user: { uid: 'a', displayName: 'Account A', email: 'a@example.test' } as {
    uid: string;
    displayName: string;
    email: string;
    providerData?: { providerId: string }[];
  } | null,
  profiles: {} as Record<string, Record<string, string>>,
  read: vi.fn(),
  saveProfile: vi.fn(),
  saveNotifications: vi.fn(),
  saveAssistantPermissions: vi.fn(),
  signOut: vi.fn(),
  success: vi.fn(),
  error: vi.fn(),
  info: vi.fn(),
  nuni: {
    session: null as {
      platformAccountId: string;
      context: string;
      isPlatformOperator: boolean;
    } | null,
    loading: false,
    pendingLogout: false,
    error: '',
    refresh: vi.fn(),
    logout: vi.fn(),
  },
}));
vi.mock('@/features/nuni/Session', () => ({
  useNuniSession: () => state.nuni,
  useOptionalNuniSession: () => state.nuni,
  browserRequest: vi.fn(async (path: string) => {
    if (path === 'account-demo') return { demo: null };
    if (path === 'memberships') return { memberships: [] };
    if (path === 'class-workspaces') return { workspaces: [] };
    if (path === 'merchant-applications') return { applications: [] };
    if (path === 'merchant-workspaces') return { workspaces: [] };
    if (path === 'assistant-permissions/v3') return {
      scope: 'platform-account', accountId: state.nuni.session?.platformAccountId,
      revision: 0, permissions: { createPersonalEvent: false, prepareFoodOrder: false, submitAssignment: false, submitTronClassHomework: false },
    };
    throw new Error(path);
  }),
}));
vi.mock('@/lib/signInOptions', () => ({
  useSignInOptions: () => ({ google: true, studentId: false, loading: false, retry: vi.fn() }),
  STUDENT_ID_PREPARING_COPY: '學號登入還在準備，目前請用 Google 帳號登入',
}));
vi.mock('@/components/AuthGuard', () => ({
  useAuth: () => ({ user: state.user, loading: false, signOutUser: state.signOut }),
}));
vi.mock('@/components/SiteShell', () => ({
  SiteShell: ({ children }: { children: React.ReactNode }) => <main>{children}</main>,
}));
vi.mock('@/components/ui', () => ({
  useToast: () => ({ success: state.success, error: state.error, info: state.info }),
}));
vi.mock('@/lib/pageContext', () => ({
  resolveSchoolPageContext: () => ({ schoolName: '靜宜大學', schoolSearch: '' }),
}));
vi.mock('@/lib/firebase', () => ({
  getAuth: () => ({ currentUser: state.user }),
  getDb: () => ({}),
  isFirebaseConfigured: () => true,
  saveNotificationPreferences: state.saveNotifications,
  saveAssistantWritePermissions: state.saveAssistantPermissions,
  updateUserProfile: state.saveProfile,
  signOut: state.signOut,
}));
vi.mock('firebase/firestore', () => ({
  doc: (_: unknown, ...path: string[]) => path.join('/'),
  getDocFromServer: state.read,
}));
beforeEach(() => {
  vi.clearAllMocks();
  clearPlatformAssistantDrafts();
  window.history.replaceState({}, '', '/settings');
  localStorage.clear();
  agentRuntime.inspectTodaySenseModelCache.mockResolvedValue('empty');
  agentRuntime.deleteTodaySenseModelCache.mockResolvedValue({
    released: true,
    message: '模型已刪除，已改回規則版。',
  });
  state.user = { uid: 'a', displayName: 'Account A', email: 'a@example.test' };
  state.nuni.session = null;
  state.nuni.loading = false;
  state.nuni.pendingLogout = false;
  state.nuni.error = '';
  state.nuni.logout.mockResolvedValue(undefined);
  state.signOut.mockResolvedValue(undefined);
  state.profiles = {
    a: {
      displayName: 'A private name',
      studentId: 'A001',
      department: 'Dept A',
      grade: '3',
      className: '資管三 A',
      program: '學士班',
      phone: '111',
      bio: 'A private bio',
    },
    b: {
      displayName: 'B private name',
      studentId: 'B001',
      department: 'Dept B',
      grade: '2',
      className: '資工二 B',
      program: '碩士班',
      phone: '222',
      bio: 'B private bio',
    },
  };
  state.read.mockImplementation(async (path: string) => ({
    exists: () => !path.endsWith('/notifications'),
    data: () => state.profiles[path.split('/')[1]],
  }));
  state.saveProfile.mockResolvedValue({ success: true });
});
afterEach(cleanup);
// Every explicit save reports inline: 已儲存 only after a matching read-back.
const saveStatus = (id: string) => document.getElementById(id)?.textContent ?? '';
async function expectSaved(id: string) {
  await waitFor(() => expect(saveStatus(id)).toBe('已儲存'));
}
async function expectUnconfirmed(id: string) {
  await waitFor(() => expect(saveStatus(id)).toContain('未確認'));
  expect(saveStatus(id)).toContain('不會自動重送');
}
async function openProfile() {
  fireEvent.click(screen.getByRole('button', { name: '帳號' }));
  await waitFor(() =>
    expect((screen.getByLabelText('姓名') as HTMLInputElement).disabled).toBe(false),
  );
}
it('opens an addressable settings section and preserves its campus and hash while switching', async () => {
  window.history.replaceState(
    {},
    '',
    '/settings?schoolId=nthu&campus=nthu&section=appearance#reading',
  );
  render(<SettingsPage />);
  expect(screen.getByRole('heading', { name: '外觀設定' })).toBeTruthy();
  expect(screen.getByRole('button', { name: '外觀' }).getAttribute('aria-current')).toBe('page');
  fireEvent.click(screen.getByRole('button', { name: '通知' }));
  const location = new URL(window.location.href);
  expect(location.searchParams.get('section')).toBe('notifications');
  expect(location.searchParams.get('schoolId')).toBe('nthu');
  expect(location.searchParams.get('campus')).toBe('nthu');
  expect(location.hash).toBe('#reading');
  const entries = window.history.length;
  fireEvent.click(screen.getByRole('button', { name: '通知' }));
  expect(window.history.length).toBe(entries);
  await waitFor(() => expect(state.read).toHaveBeenCalled());
});

it('restores the previous category on browser history without losing an unsaved profile draft', async () => {
  render(<SettingsPage />);
  await openProfile();
  fireEvent.change(screen.getByLabelText('姓名'), { target: { value: '還在編輯的姓名' } });
  fireEvent.click(screen.getByRole('button', { name: '外觀' }));
  expect(screen.queryByLabelText('姓名')).toBeNull();
  act(() => window.history.back());
  await waitFor(() => expect(screen.getByLabelText('姓名')).toBeTruthy());
  expect((screen.getByLabelText('姓名') as HTMLInputElement).value).toBe('還在編輯的姓名');
  act(() => window.history.forward());
  await waitFor(() => expect(screen.getByRole('heading', { name: '外觀設定' })).toBeTruthy());
  expect(state.saveProfile).not.toHaveBeenCalled();
});

it('moves through settings categories by keyboard and focuses content reached from an inline action', async () => {
  render(<SettingsPage />);
  const general = screen.getByRole('button', { name: '一般' });
  general.focus();
  fireEvent.keyDown(general, { key: 'ArrowRight' });
  const account = screen.getByRole('button', { name: '帳號' });
  expect(document.activeElement).toBe(account);
  expect(account.getAttribute('aria-current')).toBe('page');
  fireEvent.keyDown(account, { key: 'Home' });
  expect(document.activeElement).toBe(general);
  fireEvent.click(screen.getByRole('button', { name: '調整外觀' }));
  expect(document.activeElement).toBe(screen.getByRole('region', { name: '外觀' }));
  expect(new URLSearchParams(window.location.search).get('section')).toBe('appearance');
  await waitFor(() => expect(state.read).toHaveBeenCalled());
});

it('uses the settings overview for an unknown section without interpreting arbitrary identifiers', async () => {
  window.history.replaceState({}, '', '/settings?section=__proto__&schoolId=nthu');
  render(<SettingsPage />);
  expect(screen.getByRole('region', { name: '設定' })).toBeTruthy();
  expect(screen.queryByRole('heading', { name: '一般設定' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '一般' }));
  const search = new URLSearchParams(window.location.search);
  expect(search.get('section')).toBe('general');
  expect(search.get('schoolId')).toBe('nthu');
  expect(screen.getByRole('heading', { name: '一般設定' })).toBeTruthy();
  await waitFor(() => expect(state.read).toHaveBeenCalled());
});

it('opens the Figma M37 overview with rows, sign-out and assistant buttons that keep the campus', async () => {
  window.history.replaceState({}, '', '/settings?schoolId=nthu&campus=nthu');
  render(<SettingsPage />);
  const list = screen.getByRole('list', { name: '設定' });
  const rows = within(list).getAllByRole('link');
  expect(rows.map((row) => row.querySelector('span:not([aria-hidden])')?.textContent)).toEqual([
    '帳號',
    '通知偏好',
    '外觀',
    '語言',
    '資料與隱私',
    '平台權限',
    '說明與支援',
  ]);
  const sectionOf = (link: HTMLElement) => new URL(link.getAttribute('href')!, 'https://nuni.test');
  expect(sectionOf(rows[1]).searchParams.get('section')).toBe('notifications');
  expect(sectionOf(rows[6]).pathname).toBe('/support');
  expect(within(rows[2]).getByText('依裝置設定')).toBeTruthy();
  expect(within(rows[3]).getByText('繁體中文')).toBeTruthy();
  await waitFor(() => expect(within(rows[1]).getByText('全部類型')).toBeTruthy());
  expect(screen.getByRole('button', { name: '登出' })).toBeTruthy();
  const memory = screen.getByRole('link', { name: '記憶' });
  expect(sectionOf(memory).searchParams.get('section')).toBe('assistant');
  expect(sectionOf(memory).hash).toBe('#agent-perception-memory');
  expect(sectionOf(screen.getByRole('link', { name: '持續留意' })).hash).toBe('#agent-perception-settings');
  expect(screen.queryByText(/\d+ 項/)).toBeNull();

  fireEvent.click(screen.getByRole('link', { name: '助理權限' }));
  expect(new URL(window.location.href).searchParams.get('section')).toBe('assistant');
  expect(new URL(window.location.href).searchParams.get('campus')).toBe('nthu');
  expect(screen.getByRole('button', { name: '儲存助理權限' })).toBeTruthy();
  expect(document.activeElement).toBe(screen.getByRole('region', { name: '助理權限' }));
  fireEvent.click(screen.getByRole('link', { name: '返回設定' }));
  expect(window.location.search).toBe('?schoolId=nthu&campus=nthu');
  expect(screen.getByRole('list', { name: '設定' })).toBeTruthy();

  fireEvent.click(screen.getByRole('link', { name: '記憶' }));
  expect(new URL(window.location.href).searchParams.get('section')).toBe('assistant');
  expect(window.location.hash).toBe('#agent-perception-memory');
});

it('signs out from the overview with the same guarded request', async () => {
  let finish!: () => void;
  state.signOut.mockImplementation(
    () =>
      new Promise<void>((resolve) => {
        finish = resolve;
      }),
  );
  render(<SettingsPage />);
  const signOut = screen.getByRole('button', { name: '登出' });
  fireEvent.click(signOut);
  expect(screen.getByRole('status').textContent).toContain('正在登出');
  expect(screen.queryByRole('button', { name: '登出' })).toBeNull();
  expect(state.signOut).toHaveBeenCalledTimes(1);
  await act(async () => {
    state.user = null;
    finish();
  });
  expect(state.success).toHaveBeenCalledWith('已登出帳號');
});

it('hides overview sign-out from guests', () => {
  state.user = null;
  render(<SettingsPage />);
  expect(screen.getByRole('list', { name: '設定' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: '登出' })).toBeNull();
});

it('removes demo seeding and broad storage deletion from the user settings', async () => {
  render(<SettingsPage />);
  await waitFor(() => expect(state.read).toHaveBeenCalled());
  expect(screen.queryByText('示範工具')).toBeNull();
  expect(screen.queryByText(/一鍵 seed|重置 demo|清空全部本機資料/)).toBeNull();
});
it('clears old profile fields immediately on account switch and waits for the new read', async () => {
  const { rerender } = render(<SettingsPage />);
  await openProfile();
  expect((screen.getByLabelText('姓名') as HTMLInputElement).value).toBe('A private name');
  expect((screen.getByLabelText('班級') as HTMLInputElement).value).toBe('資管三 A');
  expect((screen.getByLabelText('學程') as HTMLInputElement).value).toBe('學士班');
  let finish!: (value: unknown) => void;
  state.read.mockImplementation((path: string) =>
    path.endsWith('/notifications') || path.endsWith('/assistantPermissions')
      ? Promise.resolve({ exists: () => false })
      : new Promise((resolve) => {
          finish = resolve;
        }),
  );
  state.user = { uid: 'b', displayName: 'Account B', email: 'b@example.test' };
  rerender(<SettingsPage />);
  fireEvent.click(screen.getByRole('button', { name: '帳號' }));
  expect(screen.queryByDisplayValue('A private name')).toBeNull();
  expect(screen.queryByDisplayValue('資管三 A')).toBeNull();
  expect(screen.queryByDisplayValue('學士班')).toBeNull();
  expect((screen.getByLabelText('姓名') as HTMLInputElement).disabled).toBe(true);
  await act(async () => finish({ exists: () => true, data: () => state.profiles.b }));
  expect((screen.getByLabelText('姓名') as HTMLInputElement).value).toBe('B private name');
  expect((screen.getByLabelText('班級') as HTMLInputElement).value).toBe('資工二 B');
  expect((screen.getByLabelText('學程') as HTMLInputElement).value).toBe('碩士班');
});

it('shows the saved school class and program without submitting them as editable profile fields', async () => {
  state.saveProfile.mockImplementation(async (uid: string, values: Record<string, string>) => {
    state.profiles[uid] = { ...state.profiles[uid], ...values, className: '資管四 A' };
    return { success: true };
  });
  render(<SettingsPage />);
  await openProfile();
  expect((screen.getByLabelText('班級') as HTMLInputElement).value).toBe('資管三 A');
  expect((screen.getByLabelText('班級') as HTMLInputElement).readOnly).toBe(true);
  expect((screen.getByLabelText('學程') as HTMLInputElement).value).toBe('學士班');
  expect((screen.getByLabelText('學程') as HTMLInputElement).readOnly).toBe(true);
  fireEvent.change(screen.getByLabelText('自我介紹'), { target: { value: '我的介紹' } });
  fireEvent.click(screen.getByRole('button', { name: '儲存資料' }));
  await expectSaved('profile-save-status');
  expect(state.saveProfile).toHaveBeenCalledTimes(1);
  expect(state.saveProfile.mock.calls[0][1]).not.toHaveProperty('className');
  expect(state.saveProfile.mock.calls[0][1]).not.toHaveProperty('program');
  expect((screen.getByLabelText('班級') as HTMLInputElement).value).toBe('資管四 A');
  expect((screen.getByLabelText('學程') as HTMLInputElement).value).toBe('學士班');
});

it('leaves missing class and program empty instead of inferring them from the department or grade', async () => {
  delete state.profiles.a.className;
  delete state.profiles.a.program;
  render(<SettingsPage />);
  await openProfile();
  for (const label of ['班級', '學程']) {
    const field = screen.getByLabelText(label) as HTMLInputElement;
    expect(field.value).toBe('');
    expect(field.placeholder).toBe('學校尚未提供');
  }
});
it('does not report saved when the server readback differs from the draft', async () => {
  render(<SettingsPage />);
  await openProfile();
  fireEvent.change(screen.getByLabelText('姓名'), { target: { value: 'Changed name' } });
  fireEvent.click(screen.getByRole('button', { name: '儲存資料' }));
  await expectUnconfirmed('profile-save-status');
  expect(saveStatus('profile-save-status')).not.toContain('已儲存');
  expect((screen.getByRole('button', { name: '儲存資料' }) as HTMLButtonElement).disabled).toBe(true);
  expect(screen.getAllByRole('button', { name: '重新讀取帳號設定' })).toHaveLength(1);
});
it('rechecks an unknown write without replacing the draft or repeating the mutation', async () => {
  render(<SettingsPage />);
  await openProfile();
  fireEvent.change(screen.getByLabelText('姓名'), { target: { value: 'Draft change' } });
  fireEvent.click(screen.getByRole('button', { name: '儲存資料' }));
  await expectUnconfirmed('profile-save-status');
  state.read.mockRejectedValueOnce(new Error('offline'));
  fireEvent.click(screen.getByRole('button', { name: '重新讀取帳號設定' }));
  await expectUnconfirmed('profile-save-status');
  fireEvent.click(screen.getByRole('button', { name: '重新讀取帳號設定' }));
  await waitFor(() => expect(saveStatus('profile-save-status')).toBe('有未儲存的變更'));
  expect((screen.getByLabelText('姓名') as HTMLInputElement).value).toBe('Draft change');
  expect(state.saveProfile).toHaveBeenCalledTimes(1);
});

it('marks the original profile draft saved when a later server read matches it', async () => {
  render(<SettingsPage />);
  await openProfile();
  fireEvent.change(screen.getByLabelText('姓名'), { target: { value: 'Draft change' } });
  fireEvent.click(screen.getByRole('button', { name: '儲存資料' }));
  await expectUnconfirmed('profile-save-status');
  state.profiles.a = state.saveProfile.mock.calls[0][1];
  fireEvent.click(screen.getByRole('button', { name: '重新讀取帳號設定' }));
  await expectSaved('profile-save-status');
  expect(state.saveProfile).toHaveBeenCalledTimes(1);
});

it('reports a profile update only after matching server readback', async () => {
  state.saveProfile.mockImplementation(async (uid: string, values: Record<string, string>) => {
    state.profiles[uid] = values;
    return { success: true };
  });
  render(<SettingsPage />);
  await openProfile();
  fireEvent.change(screen.getByLabelText('自我介紹'), { target: { value: '' } });
  expect(saveStatus('profile-save-status')).toBe('有未儲存的變更');
  fireEvent.click(screen.getByRole('button', { name: '儲存資料' }));
  await expectSaved('profile-save-status');
  expect(state.profiles.a.bio).toBe('');
});
it('disables account writes when the initial server read fails', async () => {
  state.read.mockRejectedValue(new Error('offline'));
  render(<SettingsPage />);
  await waitFor(() => expect(screen.getByRole('alert')).toBeTruthy());
  fireEvent.click(screen.getByRole('button', { name: '帳號' }));
  expect((screen.getByRole('button', { name: '儲存資料' }) as HTMLButtonElement).disabled).toBe(
    true,
  );
  for (const label of ['班級', '學程']) {
    const field = screen.getByLabelText(label) as HTMLInputElement;
    expect(field.value).toBe('');
    expect(field.placeholder).toBe('');
  }
  expect(state.saveProfile).not.toHaveBeenCalled();
});
it('does not show an old save result after switching accounts', async () => {
  let finish!: (value: unknown) => void;
  state.saveProfile.mockImplementation(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  const { rerender } = render(<SettingsPage />);
  await openProfile();
  fireEvent.click(screen.getByRole('button', { name: '儲存資料' }));
  state.user = { uid: 'b', displayName: 'Account B', email: 'b@example.test' };
  rerender(<SettingsPage />);
  await act(async () => finish({ success: true }));
  expect(state.success).not.toHaveBeenCalled();
  expect(state.error).not.toHaveBeenCalled();
  expect(screen.queryByText('已儲存')).toBeNull();
  expect(screen.queryByText('未確認')).toBeNull();
});
it('requires reloading after an unconfirmed notification save and then verifies the saved values', async () => {
  render(<SettingsPage />);
  fireEvent.click(screen.getByRole('button', { name: '通知' }));
  const save = screen.getByRole('button', { name: '儲存通知設定' }) as HTMLButtonElement;
  await waitFor(() => expect(save.disabled).toBe(false));
  fireEvent.click(save);
  await expectUnconfirmed('notification-save-status');
  expect(save.disabled).toBe(true);
  expect(saveStatus('notification-save-status')).not.toContain('已儲存');
  fireEvent.click(screen.getByRole('button', { name: '重新讀取帳號設定' }));
  await waitFor(() => expect(save.disabled).toBe(false));
  let preferences: unknown;
  state.saveNotifications.mockImplementation(async (_uid: string, value: unknown) => {
    preferences = value;
  });
  state.read.mockImplementation(async (path: string) => ({
    exists: () => true,
    data: () => (path.endsWith('/notifications') ? preferences : state.profiles.a),
  }));
  fireEvent.click(save);
  await expectSaved('notification-save-status');
});
function serveNotificationDoc(read: () => Record<string, unknown> | undefined) {
  state.read.mockImplementation(async (path: string) => {
    const notifications = path.endsWith('/notifications');
    const data = notifications ? read() : state.profiles.a;
    return { exists: () => !!data, data: () => data };
  });
}

async function openNotifications() {
  render(<SettingsPage />);
  fireEvent.click(screen.getByRole('button', { name: '通知' }));
  const save = screen.getByRole('button', { name: '儲存通知設定' }) as HTMLButtonElement;
  await waitFor(() => expect(save.disabled).toBe(false));
  const heading = screen.getByRole('heading', { name: 'TronClass 帳號通知' });
  const description = document.getElementById(heading.getAttribute('aria-describedby')!);
  expect(description?.textContent).toContain('選擇要接收的內容');
  expect(description?.className).toMatch(/srOnly/);
  return save;
}

it('requires explicit consent for the library watch and stores a confirmed pause on the same account', async () => {
  let stored: Record<string, unknown> = { libraryDueWatch: 'true' };
  serveNotificationDoc(() => stored);
  state.saveNotifications.mockImplementation(async (_uid: string, values: Record<string, unknown>) => {
    stored = { ...values };
  });
  window.history.replaceState({}, '', '/settings?campus=pu&schoolId=pu&section=notifications');
  render(<SettingsPage />);
  const save = screen.getByRole('button', { name: '儲存通知設定' }) as HTMLButtonElement;
  await waitFor(() => expect(save.disabled).toBe(false));
  const toggle = screen.getByRole('switch', { name: '讓 nuni 留意站內借閱到期日' });
  expect(toggle.getAttribute('aria-checked')).toBe('false');
  for (const value of [true, false]) {
    fireEvent.click(toggle);
    fireEvent.click(save);
    await waitFor(() => expect(state.saveNotifications).toHaveBeenCalledWith('a', expect.objectContaining({ libraryDueWatch: value })));
    await waitFor(() => expect(save.disabled).toBe(false));
    expect(stored.libraryDueWatch).toBe(value);
  }
});

it.each([true, false])('preserves a newer watch choice from a second device when the loaded watch was %s', async (original) => {
  let stored = { ...defaultNotificationPreferences, libraryDueWatch: original };
  serveNotificationDoc(() => stored);
  state.saveNotifications.mockImplementation(async (_uid: string, updates: Record<string, unknown>) => {
    stored = { ...stored, ...updates };
  });
  const save = await openNotifications();
  const watch = screen.getByRole('switch', { name: '讓 nuni 留意站內借閱到期日' });
  expect(watch.getAttribute('aria-checked')).toBe(String(original));
  stored.libraryDueWatch = !original;
  fireEvent.click(screen.getByRole('switch', { name: '公告' }));
  fireEvent.click(save);
  await expectSaved('notification-save-status');
  expect(state.saveNotifications.mock.calls[0][1]).not.toHaveProperty('libraryDueWatch');
  expect(watch.getAttribute('aria-checked')).toBe(String(!original));
});

const timeInput = (label: '開始時間' | '結束時間') =>
  screen.getByLabelText(label) as HTMLInputElement;

it('blocks an enabled quiet-hours save with an incomplete time, focuses it, and saves once fixed', async () => {
  let stored: Record<string, unknown> | undefined;
  serveNotificationDoc(() => stored);
  state.saveNotifications.mockImplementation(async (_uid: string, value: object) => {
    stored = { ...value, updatedAt: { seconds: 1 } };
  });
  const save = await openNotifications();
  fireEvent.click(screen.getByRole('switch', { name: '勿擾時段' }));
  fireEvent.change(timeInput('結束時間'), { target: { value: '' } });
  fireEvent.change(timeInput('開始時間'), { target: { value: '' } });
  fireEvent.click(save);
  expect(state.saveNotifications).not.toHaveBeenCalled();
  expect(document.activeElement).toBe(timeInput('開始時間'));
  expect(timeInput('開始時間').getAttribute('aria-invalid')).toBe('true');
  expect(timeInput('結束時間').getAttribute('aria-invalid')).toBe('true');
  expect(screen.getByText(/勿擾開始時間/)).toBeTruthy();
  expect(screen.getByText(/勿擾結束時間/)).toBeTruthy();

  fireEvent.change(timeInput('開始時間'), { target: { value: '22:30' } });
  expect(screen.queryByText(/勿擾開始時間/)).toBeNull();
  expect(screen.getByText(/勿擾結束時間/)).toBeTruthy();
  fireEvent.click(save);
  expect(state.saveNotifications).not.toHaveBeenCalled();
  expect(document.activeElement).toBe(timeInput('結束時間'));

  fireEvent.change(timeInput('結束時間'), { target: { value: '07:15' } });
  expect(screen.queryByText(/勿擾結束時間/)).toBeNull();
  fireEvent.click(save);
  await expectSaved('notification-save-status');
  expect(state.saveNotifications).toHaveBeenCalledTimes(1);
  expect(state.saveNotifications.mock.calls[0][1]).toMatchObject({
    quietHoursEnabled: true,
    quietHoursStart: '22:30',
    quietHoursEnd: '07:15',
  });
});

it.each(['勿擾時段', '推播通知'])(
  'saves the %s switch with an unfinished time using the loaded server times and valid edits',
  async (name) => {
    let stored: Record<string, unknown> | undefined = {
      ...defaultNotificationPreferences,
      quietHoursEnabled: true,
      quietHoursStart: '21:15',
      quietHoursEnd: '06:45',
      updatedAt: { seconds: 1 },
    };
    serveNotificationDoc(() => stored);
    state.saveNotifications.mockImplementation(async (_uid: string, value: object) => {
      stored = { ...value, updatedAt: { seconds: 2 } };
    });
    const save = await openNotifications();
    expect(timeInput('開始時間').value).toBe('21:15');
    fireEvent.change(timeInput('開始時間'), { target: { value: '' } });
    fireEvent.change(timeInput('結束時間'), { target: { value: '07:30' } });
    fireEvent.click(screen.getByRole('switch', { name }));
    fireEvent.click(save);
    await expectSaved('notification-save-status');
    expect(state.saveNotifications.mock.calls[0][1]).toMatchObject({
      enabled: name !== '推播通知',
      quietHoursEnabled: name !== '勿擾時段',
      quietHoursStart: '21:15',
      quietHoursEnd: '07:30',
    });
    if (name === '推播通知') fireEvent.click(screen.getByRole('switch', { name }));
    expect(timeInput('開始時間').value).toBe('21:15');
    expect(timeInput('結束時間').value).toBe('07:30');
  },
);

it('falls back to default hours only when the stored hours were invalid', async () => {
  let stored: Record<string, unknown> = {
    ...defaultNotificationPreferences,
    quietHoursStart: 'late',
    quietHoursEnd: '',
  };
  serveNotificationDoc(() => stored);
  state.saveNotifications.mockImplementation(async (_uid: string, value: object) => {
    stored = { ...value };
  });
  const save = await openNotifications();
  fireEvent.click(screen.getByRole('switch', { name: '推播通知' }));
  fireEvent.click(save);
  await expectSaved('notification-save-status');
  expect(state.saveNotifications.mock.calls[0][1]).toMatchObject({
    enabled: false,
    quietHoursStart: '22:00',
    quietHoursEnd: '08:00',
  });
});

it('keeps an unfinished draft time when quiet hours are switched off and back on before saving', async () => {
  const save = await openNotifications();
  fireEvent.click(screen.getByRole('switch', { name: '勿擾時段' }));
  fireEvent.change(timeInput('開始時間'), { target: { value: '' } });
  fireEvent.click(screen.getByRole('switch', { name: '勿擾時段' }));
  expect(timeInput('開始時間').disabled).toBe(true);
  fireEvent.click(screen.getByRole('switch', { name: '勿擾時段' }));
  expect(timeInput('開始時間').disabled).toBe(false);
  expect(timeInput('開始時間').value).toBe('');
  fireEvent.click(save);
  expect(state.saveNotifications).not.toHaveBeenCalled();
  expect(document.activeElement).toBe(timeInput('開始時間'));
});

it('confirms a notification save by known values, ignoring server timestamps and key order, but rejects a mismatch', async () => {
  let stored: Record<string, unknown> | undefined;
  let revision = 0;
  let mismatch = false;
  serveNotificationDoc(() => stored);
  state.saveNotifications.mockImplementation(async (_uid: string, value: Record<string, unknown>) => {
    const entries = Object.entries(mismatch ? { ...value, announcements: !value.announcements } : value);
    stored = { updatedAt: { seconds: ++revision, nanoseconds: 0 }, ...Object.fromEntries(entries.reverse()) };
  });
  const save = await openNotifications();
  fireEvent.click(screen.getByRole('switch', { name: '公告' }));
  fireEvent.click(save);
  await expectSaved('notification-save-status');
  fireEvent.click(screen.getByRole('switch', { name: '公告' }));
  expect(saveStatus('notification-save-status')).toBe('有未儲存的變更');
  fireEvent.click(save);
  await expectSaved('notification-save-status');
  expect(state.saveNotifications).toHaveBeenCalledTimes(2);

  mismatch = true;
  fireEvent.click(screen.getByRole('switch', { name: '活動' }));
  fireEvent.click(save);
  await expectUnconfirmed('notification-save-status');
  expect(state.saveNotifications).toHaveBeenCalledTimes(3);
});

it('does not confirm a partial receipt whose omitted preference would have its default value', async () => {
  let stored: Record<string, unknown> | undefined;
  serveNotificationDoc(() => stored);
  state.saveNotifications.mockImplementation(async (_uid: string, value: Record<string, unknown>) => {
    stored = { ...value };
    delete stored.announcements;
  });
  const save = await openNotifications();
  fireEvent.click(save);
  await expectUnconfirmed('notification-save-status');
  expect(saveStatus('notification-save-status')).not.toContain('已儲存');
});

it('shows assistant write permissions defaulting off and can save an enabled toggle', async () => {
  render(<SettingsPage />);
  fireEvent.click(screen.getByRole('button', { name: '助理權限' }));
  const assistantHeading = screen.getByRole('heading', { name: '助理權限' });
  expect(assistantHeading).toBeTruthy();
  const assistantDescription = document.getElementById(
    assistantHeading.getAttribute('aria-describedby')!,
  );
  expect(assistantDescription?.textContent).toContain('管理記憶');
  expect(assistantDescription?.className).toMatch(/srOnly/);
  const defaultOff = document.getElementById('assistant-default-off');
  expect(defaultOff?.textContent).toMatch(/預設關閉/);
  expect(defaultOff?.className).toMatch(/srOnly/);
  expect(screen.getByRole('heading', { name: '校內助理寫入動作' }).getAttribute('aria-describedby')).toBe(
    'assistant-default-off',
  );
  expect(screen.getByText('了解更多').closest('details')?.textContent).toContain('直接呼叫也會被擋下');
  const todoSwitch = screen.getByRole('switch', { name: '建立個人待辦與提醒' });
  const todoHint = document.getElementById(todoSwitch.getAttribute('aria-describedby')!);
  expect(todoHint?.textContent).toMatch(/涵蓋拆作業待辦、設定提醒/);
  expect(todoHint?.className).toMatch(/srOnly/);
  expect(screen.getByRole('switch', { name: '存成宿舍報修備忘' })).toBeTruthy();
  const dormSwitch = screen.getByRole('switch', { name: '存成宿舍報修備忘' });
  const dormHint = document.getElementById(dormSwitch.getAttribute('aria-describedby')!);
  expect(dormHint?.textContent).toMatch(/確認後只會存成個人備忘/);
  expect(dormHint?.className).toMatch(/srOnly/);
  const leaveToggle = (await screen.findByRole('switch', {
    name: '送出請假申請',
  })) as HTMLButtonElement;
  await waitFor(() => expect(leaveToggle.disabled).toBe(false));
  expect(leaveToggle.getAttribute('aria-checked')).toBe('false');
  fireEvent.click(leaveToggle);
  expect(leaveToggle.getAttribute('aria-checked')).toBe('true');
  let preferences: unknown;
  state.saveAssistantPermissions.mockImplementation(async (_uid: string, value: unknown) => {
    preferences = value;
  });
  state.read.mockImplementation(async (path: string) => ({
    exists: () => true,
    data: () =>
      path.endsWith('/assistantPermissions')
        ? preferences
        : path.endsWith('/notifications')
          ? undefined
          : state.profiles.a,
  }));
  expect(saveStatus('assistant-save-status')).toBe('有未儲存的變更');
  fireEvent.click(screen.getByRole('button', { name: '儲存助理權限' }));
  await expectSaved('assistant-save-status');
  expect(state.saveAssistantPermissions).toHaveBeenCalled();
  expect((preferences as { submitLeaveRequest: boolean }).submitLeaveRequest).toBe(true);
});

it('does not offer ineffective privacy or background-sync switches', async () => {
  render(<SettingsPage />);
  expect(screen.queryByText('自動同步')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '隱私' }));
  expect(screen.queryByRole('switch')).toBeNull();
  expect(screen.queryByRole('button', { name: AGENT_DELETE_MODEL_ACTION })).toBeNull();
  expect(screen.getByRole('link', { name: '查看隱私政策' })).toBeTruthy();
});
it('shows delete-model in privacy after download and returns to the rule list', async () => {
  localStorage.setItem(agentConsentStorageKey('school:a'), serializeAgentConsent('accepted'));
  render(<SettingsPage />);
  fireEvent.click(screen.getByRole('button', { name: '隱私' }));
  expect(await screen.findByRole('button', { name: AGENT_DELETE_MODEL_ACTION })).toBeTruthy();
  expect(screen.queryByRole('switch')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: AGENT_DELETE_MODEL_ACTION }));
  expect(agentRuntime.deleteTodaySenseModelCache).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '保留模型' }));
  expect(parseAgentConsent(localStorage.getItem(agentConsentStorageKey('school:a')))).toBe('accepted');
  fireEvent.click(screen.getByRole('button', { name: AGENT_DELETE_MODEL_ACTION }));
  fireEvent.click(screen.getByRole('button', { name: '確認刪除' }));
  await waitFor(() =>
    expect(screen.queryByRole('button', { name: AGENT_DELETE_MODEL_ACTION })).toBeNull(),
  );
  expect(agentRuntime.deleteTodaySenseModelCache).toHaveBeenCalled();
  expect(parseAgentConsent(localStorage.getItem(agentConsentStorageKey('school:a')))).toBe('unset');
  expect(screen.getByText(AGENT_MODEL_DELETED_TEXT)).toBeTruthy();
});
it('finds leftover model files without consent and preserves a recovery action after a partial deletion', async () => {
  agentRuntime.inspectTodaySenseModelCache.mockResolvedValue('present');
  agentRuntime.deleteTodaySenseModelCache.mockResolvedValueOnce({ released: false, message: 'partial' });
  render(<SettingsPage />);
  fireEvent.click(screen.getByRole('button', { name: '隱私' }));
  await screen.findByText('這台裝置有模型檔案。');
  fireEvent.click(screen.getByRole('button', { name: AGENT_DELETE_MODEL_ACTION }));
  fireEvent.click(screen.getByRole('button', { name: '確認刪除' }));
  await screen.findByText('尚未確認模型檔案與同意紀錄均已清除。');
  expect(screen.queryByText(AGENT_MODEL_DELETED_TEXT)).toBeNull();
  agentRuntime.inspectTodaySenseModelCache.mockResolvedValue('empty');
  fireEvent.click(screen.getByRole('button', { name: '重新確認' }));
  await screen.findByText('裝置尚未安裝模型');
  expect(agentRuntime.deleteTodaySenseModelCache).toHaveBeenCalledTimes(1);
});
it('locks profile fields while a save is pending so readback cannot erase a newer draft', async () => {
  state.saveProfile.mockImplementation(() => new Promise(() => {}));
  render(<SettingsPage />);
  await openProfile();
  fireEvent.click(screen.getByRole('button', { name: '儲存資料' }));
  for (const label of ['姓名', '學號', '系所', '年級', '電話', '自我介紹']) {
    expect((screen.getByLabelText(label) as HTMLInputElement).disabled).toBe(true);
  }
});

it('uses a complete native color value and does not echo a synchronized selection', async () => {
  render(<SettingsPage />);
  await waitFor(() => expect(state.read).toHaveBeenCalled());
  fireEvent.click(screen.getByRole('button', { name: '外觀' }));
  const picker = screen.getByLabelText('自訂色彩') as HTMLInputElement;
  expect(picker.type).toBe('color');
  fireEvent.change(picker, { target: { value: '#ff6b35' } });
  const raw = localStorage.getItem('campus-web-preferences')!;
  expect(JSON.parse(raw).appearance.themeColor).toBe('#FF6B35');
  await act(async () =>
    window.dispatchEvent(new StorageEvent('storage', { key: 'campus-web-preferences' })),
  );
  expect(picker.value).toBe('#ff6b35');
  expect(localStorage.getItem('campus-web-preferences')).toBe(raw);
});

it('shows the authenticated provider instead of implying a school login is connected', async () => {
  state.user = { ...state.user!, providerData: [{ providerId: 'google.com' }] };
  render(<SettingsPage />);
  await openProfile();
  expect(screen.getByText('Google 帳號')).toBeTruthy();
  expect(screen.queryByText('PU 學號登入')).toBeNull();
  expect(screen.queryByText('學校登入')).toBeNull();
});

it.each(['notgoogle.com', 'google.com.evil.test', 'sso.google.com', 'https://google.com'])(
  'does not label a different Firebase provider ID as Google: %s',
  async (providerId) => {
    state.user = {
      ...state.user!,
      providerData: [{ providerId }, { providerId: 'password' }],
    };
    render(<SettingsPage />);
    await openProfile();
    expect(screen.getByText('電子郵件與密碼')).toBeTruthy();
    expect(screen.queryByText('Google 帳號')).toBeNull();
  },
);

it('provides an accessible sign-out button and prevents duplicate requests while pending', async () => {
  let finish!: () => void;
  state.signOut.mockImplementation(
    () =>
      new Promise<void>((resolve) => {
        finish = resolve;
      }),
  );
  render(<SettingsPage />);
  await openProfile();
  const signOut = screen.getByRole('button', { name: '登出帳號' }) as HTMLButtonElement;
  expect(signOut.type).toBe('button');
  fireEvent.click(signOut);
  expect(screen.getByRole('status').textContent).toContain('正在登出');
  expect(screen.queryByRole('button', { name: '儲存資料' })).toBeNull();
  expect(screen.queryByDisplayValue('A private name')).toBeNull();
  fireEvent.click(signOut);
  expect(state.signOut).toHaveBeenCalledTimes(1);
  await act(async () => {
    state.user = null;
    finish();
  });
  expect(state.success).toHaveBeenCalledWith('已登出帳號');
});

it('keeps the account available after a failed sign-out and allows retry', async () => {
  state.signOut.mockRejectedValue(new Error('offline'));
  render(<SettingsPage />);
  await openProfile();
  fireEvent.click(screen.getByRole('button', { name: '登出帳號' }));
  await waitFor(() => expect(state.error).toHaveBeenCalledWith('登出失敗', '請稍後再試一次'));
  expect((screen.getByRole('button', { name: '登出帳號' }) as HTMLButtonElement).disabled).toBe(
    false,
  );
  expect(state.success).not.toHaveBeenCalled();
});

it('keeps account writes and sign-out unavailable to guests', async () => {
  state.user = null;
  render(<SettingsPage />);
  fireEvent.click(screen.getByRole('button', { name: '帳號' }));
  expect(screen.queryByRole('button', { name: '儲存資料' })).toBeNull();
  expect(screen.queryByRole('button', { name: '登出帳號' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '通知' }));
  expect(screen.queryByRole('switch', { name: '推播通知' })).toBeNull();
  expect(screen.queryByRole('button', { name: '儲存通知設定' })).toBeNull();
  expect(state.saveProfile).not.toHaveBeenCalled();
  expect(state.saveNotifications).not.toHaveBeenCalled();
});

it('offers useful account and notification next steps for a course-only account', () => {
  state.user = null;
  state.nuni.session = { platformAccountId: 'pa_a', context: 'a', isPlatformOperator: false };
  render(<SettingsPage />);
  expect(screen.getByRole('list', { name: '設定' })).toBeTruthy();
  expect(screen.getByRole('button', { name: '登出' })).toBeTruthy();
  expect(screen.queryByText(/不代表你的帳號學籍/)).toBeNull();
  expect(screen.queryByText(/靜宜/)).toBeNull();
  expect(screen.queryByText('目前校園')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '帳號' }));
  expect(screen.getByText('nuni 帳號已登入')).toBeTruthy();
  expect(screen.getByRole('link', { name: '帳號與學校資格' }).getAttribute('href')).toBe(
    '/classroom/account',
  );
  expect(screen.queryByRole('link', { name: '連線 TronClass' })).toBeNull();
  expect(screen.queryByText('訪客')).toBeNull();
  expect(screen.queryByLabelText('姓名')).toBeNull();
  expect(screen.queryByRole('button', { name: '儲存資料' })).toBeNull();
  expect(screen.getByRole('button', { name: '登出帳號' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '通知' }));
  expect(screen.getByText('課程通知尚未提供偏好設定')).toBeTruthy();
  expect(screen.getByRole('link', { name: '前往課程查看更新' }).getAttribute('href')).toBe(
    '/classroom',
  );
  expect(screen.queryByRole('switch', { name: '推播通知' })).toBeNull();
  expect(screen.queryByText('登入後查看通知')).toBeNull();
  expect(state.read).not.toHaveBeenCalled();
});

it('preserves browser appearance controls for guests and course-only accounts', () => {
  state.user = null;
  const { rerender } = render(<SettingsPage />);
  fireEvent.click(screen.getByRole('button', { name: '外觀' }));
  const picker = screen.getByLabelText('自訂色彩');
  fireEvent.change(picker, { target: { value: '#41646a' } });
  state.nuni.session = { platformAccountId: 'pa_a', context: 'a', isPlatformOperator: false };
  rerender(<SettingsPage />);
  expect((screen.getByLabelText('自訂色彩') as HTMLInputElement).value).toBe('#41646a');
  expect(state.saveProfile).not.toHaveBeenCalled();
});

it.each(['Google-only', 'Google+Firebase'])(
  'preserves the account-tab qualification draft during same-scope refresh for %s',
  async (accountMode) => {
    if (accountMode === 'Google-only') state.user = null;
    state.nuni.session = { platformAccountId: 'pa_a', context: 'a', isPlatformOperator: false };
    const { rerender } = render(<SettingsPage />);
    fireEvent.click(screen.getByRole('button', { name: '帳號' }));
    expect(screen.getByRole('button', { name: '帳號' }).getAttribute('aria-current')).toBe('page');
    const email = await screen.findByRole('textbox', { name: '學校配發的電子郵件' });
    fireEvent.change(email, { target: { value: 'draft-a@example.test' } });
    expect((email as HTMLInputElement).value).toBe('draft-a@example.test');

    state.nuni.loading = true;
    rerender(<SettingsPage />);
    expect(screen.queryByRole('form', { name: '申請學校資格' })).toBeNull();
    expect(screen.queryByRole('textbox', { name: '學校配發的電子郵件' })).toBeNull();
    expect(screen.queryByRole('button', { name: '送出資格申請' })).toBeNull();

    state.nuni.loading = false;
    rerender(<SettingsPage />);
    const restored = await screen.findByRole('textbox', { name: '學校配發的電子郵件' });
    expect((restored as HTMLInputElement).value).toBe('draft-a@example.test');
    expect((restored as HTMLInputElement).disabled).toBe(false);
    expect(vi.mocked(browserRequest).mock.calls.filter((call) => call[2] !== undefined)).toEqual(
      [],
    );
    expect(state.saveProfile).not.toHaveBeenCalled();
    if (accountMode === 'Google-only') expect(state.read).not.toHaveBeenCalled();
    else expect(state.read).toHaveBeenCalledWith('users/a');
  },
);

it('ends both mixed-account sessions and hides data before either logout finishes', async () => {
  state.nuni.session = { platformAccountId: 'pa_a', context: 'a', isPlatformOperator: true };
  let finishSchool!: () => void;
  let finishCourse!: () => void;
  state.signOut.mockImplementation(
    () =>
      new Promise<void>((resolve) => {
        finishSchool = resolve;
      }),
  );
  state.nuni.logout.mockImplementation(
    () =>
      new Promise<void>((resolve) => {
        finishCourse = resolve;
      }),
  );
  const { rerender } = render(<SettingsPage />);
  await openProfile();
  expect(screen.getByRole('link', { name: /平台管理/ })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '登出帳號' }));
  expect(state.signOut).toHaveBeenCalledTimes(1);
  expect(state.nuni.logout).toHaveBeenCalledTimes(1);
  expect(screen.queryByDisplayValue('A private name')).toBeNull();
  expect(screen.queryByRole('link', { name: /平台管理/ })).toBeNull();
  await act(async () => finishSchool());
  expect(screen.getByRole('status').textContent).toContain('正在登出');
  await act(async () => {
    state.user = null;
    state.nuni.session = null;
    finishCourse();
  });
  rerender(<SettingsPage />);
  fireEvent.click(screen.getByRole('button', { name: '帳號' }));
  expect(screen.queryByText('nuni 帳號已登入')).toBeNull();
  expect(screen.queryByDisplayValue('A private name')).toBeNull();
  expect(state.success).not.toHaveBeenCalled();
});

it('does not claim course logout succeeded when the session reports an unconfirmed result', async () => {
  state.user = null;
  state.nuni.session = { platformAccountId: 'pa_a', context: 'a', isPlatformOperator: true };
  state.nuni.logout.mockImplementation(async () => {
    state.nuni.session = null;
    state.nuni.pendingLogout = true;
    state.nuni.error = '登出尚未完成，請重試以結束這次登入。';
  });
  render(<SettingsPage />);
  fireEvent.click(screen.getByRole('button', { name: '帳號' }));
  fireEvent.click(screen.getByRole('button', { name: '登出帳號' }));
  await screen.findByText('nuni 帳號正在登出');
  expect(screen.queryByRole('link', { name: /平台管理/ })).toBeNull();
  expect(screen.queryByText('nuni 帳號已登入')).toBeNull();
  expect(state.success).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '重試登出 nuni 帳號' }));
  expect(state.nuni.logout).toHaveBeenCalledTimes(2);
  expect(state.signOut).not.toHaveBeenCalled();
});

it('hides course permissions on refresh and supplies recovery without account-edit placeholders', () => {
  state.user = null;
  state.nuni.session = { platformAccountId: 'pa_a', context: 'a', isPlatformOperator: true };
  const { rerender } = render(<SettingsPage />);
  fireEvent.click(screen.getByRole('button', { name: '帳號' }));
  expect(screen.getByRole('link', { name: /平台管理/ })).toBeTruthy();
  state.nuni.loading = true;
  rerender(<SettingsPage />);
  expect(screen.queryByRole('link', { name: /平台管理/ })).toBeNull();
  expect(screen.queryByText('nuni 帳號已登入')).toBeNull();
  state.nuni.loading = false;
  state.nuni.session = null;
  state.nuni.error = '無法確認登入狀態';
  rerender(<SettingsPage />);
  expect(screen.queryByLabelText('姓名')).toBeNull();
  expect(screen.queryByRole('link', { name: '登入課程空間' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '重新確認 nuni 帳號' }));
  expect(state.nuni.refresh).toHaveBeenCalledTimes(1);
});

for (const enabled of [false, true]) {
  it(`keeps account permission settings usable when assistant availability=${enabled}`, async () => {
    state.user = null;
    state.nuni.session = { platformAccountId: 'pa_11111111-1111-4111-8111-111111111111', context: 'fixture-context', isPlatformOperator: false };
    render(<AssistantEnabledProvider enabled={enabled}><SettingsPage /></AssistantEnabledProvider>);
    fireEvent.click(screen.getByRole('button', { name: '助理權限' }));
    await waitFor(() => expect((screen.getByRole('switch', { name: '新增個人行程' }) as HTMLButtonElement).disabled).toBe(false));
    expect(state.read).not.toHaveBeenCalled();
  });
}

it('shows usable Google write permissions directly instead of disabled school switches', async () => {
  state.user = null;
  state.nuni.session = { platformAccountId: 'pa_11111111-1111-4111-8111-111111111111', context: 'a', isPlatformOperator: false };
  render(<AssistantEnabledProvider enabled><SettingsPage /></AssistantEnabledProvider>);
  fireEvent.click(screen.getByRole('button', { name: '助理權限' }));
  expect(screen.getByRole('heading', { name: 'nuni 帳號的代辦動作' })).toBeTruthy();
  expect(screen.queryByRole('link', { name: '前往登入' })).toBeNull();
  expect(screen.queryByRole('switch', { name: '送出請假申請' })).toBeNull();
  await waitFor(() => expect((screen.getByRole('switch', { name: '整理訂餐草稿' }) as HTMLButtonElement).disabled).toBe(false));
  expect(state.read).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '平台權限' }));
  expect(screen.getByRole('heading', { name: '平台權限' })).toBeTruthy();
  expect(new URL(window.location.href).searchParams.get('section')).toBe('platform');
  await waitFor(() => expect((screen.getByRole('switch', { name: '新增個人行程' }) as HTMLButtonElement).disabled).toBe(false));
});

it('separates Google actions from school permissions when both identities are signed in', async () => {
  state.nuni.session = { platformAccountId: 'pa_11111111-1111-4111-8111-111111111111', context: 'a', isPlatformOperator: false };
  render(<SettingsPage />);
  fireEvent.click(screen.getByRole('button', { name: '助理權限' }));
  await waitFor(() => expect((screen.getByRole('switch', { name: '新增個人行程' }) as HTMLButtonElement).disabled).toBe(false));
  expect(screen.getByRole('heading', { name: '校內助理寫入動作' })).toBeTruthy();
  expect(screen.getByRole('switch', { name: '送出請假申請' })).toBeTruthy();
  expect(screen.getByRole('button', { name: '儲存 nuni 帳號的助理權限' })).toBeTruthy();
  expect(screen.getByRole('button', { name: '儲存助理權限' })).toBeTruthy();
});

it('keeps a voluntary home-screen entry in general settings after an install suggestion was dismissed', async () => {
  state.user = null;
  localStorage.setItem('pwa-install-dismissed', 'true');
  window.history.replaceState({}, '', '/settings?section=general');
  render(<SettingsPage />);
  const installation = screen.getByRole('region', { name: '把 nuni 放在主畫面' });
  expect(installation).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '查看加入方式' }));
  expect(screen.getByRole('button', { name: '收起加入方式' }).getAttribute('aria-expanded')).toBe('true');
  expect(localStorage.getItem('pwa-install-dismissed')).toBe('true');
  expect(state.saveProfile).not.toHaveBeenCalled();
});

it('keeps an unsaved assistant permission draft visible across sections and warns before leaving', async () => {
  render(<SettingsPage />);
  fireEvent.click(screen.getByRole('button', { name: '助理權限' }));
  const leave = (await screen.findByRole('switch', { name: '送出請假申請' })) as HTMLButtonElement;
  await waitFor(() => expect(leave.disabled).toBe(false));
  expect(saveStatus('assistant-save-status')).toBe('儲存到目前的 TronClass 帳號。');
  fireEvent.click(leave);
  expect(saveStatus('assistant-save-status')).toBe('有未儲存的變更');
  const nav = screen.getByRole('button', { name: '助理權限' });
  expect(nav.querySelector('[title="有未儲存的變更"]')).toBeTruthy();
  // The dot is decorative; assistive technology reads the same fact.
  expect(document.getElementById(nav.getAttribute('aria-describedby')!)?.textContent).toBe(
    '有未儲存的變更',
  );
  const unload = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(unload);
  expect(unload.defaultPrevented).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: '外觀' }));
  fireEvent.click(screen.getByRole('button', { name: '助理權限' }));
  expect(screen.getByRole('switch', { name: '送出請假申請' }).getAttribute('aria-checked')).toBe('true');
  fireEvent.click(screen.getByRole('switch', { name: '送出請假申請' }));
  expect(saveStatus('assistant-save-status')).toBe('儲存到目前的 TronClass 帳號。');
  expect(screen.getByRole('button', { name: '助理權限' }).getAttribute('aria-describedby')).toBeNull();
  const after = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(after);
  expect(after.defaultPrevented).toBe(false);
  expect(state.saveAssistantPermissions).not.toHaveBeenCalled();
});

it('pauses writes in other sections after an unconfirmed save and explains why there', async () => {
  const save = await openNotifications();
  fireEvent.click(save);
  await expectUnconfirmed('notification-save-status');
  expect(screen.queryByRole('alert')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '帳號' }));
  expect(screen.getByRole('alert').textContent).toContain('通知設定的儲存結果尚未確認');
  expect((screen.getByRole('button', { name: '儲存資料' }) as HTMLButtonElement).disabled).toBe(true);
  expect(screen.getAllByRole('button', { name: '重新讀取帳號設定' })).toHaveLength(1);
});

it('keeps an unsaved Google permission draft when another section opens, and marks it', async () => {
  state.user = null;
  state.nuni.session = { platformAccountId: 'pa_11111111-1111-4111-8111-111111111111', context: 'a', isPlatformOperator: false };
  render(<SettingsPage />);
  fireEvent.click(screen.getByRole('button', { name: '助理權限' }));
  const food = () => screen.getByRole('switch', { name: '整理訂餐草稿' }) as HTMLButtonElement;
  await waitFor(() => expect(food().disabled).toBe(false));
  fireEvent.click(food());
  fireEvent.click(screen.getByRole('button', { name: '外觀' }));
  const nav = screen.getByRole('button', { name: '助理權限' });
  expect(nav.querySelector('[title="有未儲存的變更"]')).toBeTruthy();
  const unload = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(unload);
  expect(unload.defaultPrevented).toBe(true);
  fireEvent.click(nav);
  await waitFor(() => expect(food().disabled).toBe(false));
  expect(food().getAttribute('aria-checked')).toBe('true');
  expect(saveStatus('platform-assistant-save-status')).toBe('有未儲存的變更');
});
