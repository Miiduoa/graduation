import React from 'react';
import { Linking } from 'react-native';
import { fireEventAsync, renderAsync } from '@testing-library/react-native';
import type { useNuniSession } from '../state/nuniSession';
import LoginLandingScreen from '../screens/LoginLandingScreen';
import { safeNavigate } from '../utils/safeNavigate';
import { loadSchoolLoginProviderKinds } from '../services/schoolLoginAvailability';

const mockNavigation = { navigate: jest.fn() };
let mockAuth: ReturnType<typeof useNuniSession>;
let mockProviderAvailable = false;
let mockTronClassEnabled = false;
let mockAvailabilityState: 'unknown' | 'loading' | 'error' | undefined;
let mockSchool = { id: 'pu', name: '靜宜大學' };

jest.mock('@react-navigation/native', () => ({
  useNavigation: () => mockNavigation,
}));
jest.mock('react-native-safe-area-context', () => ({
  SafeAreaView: require('react-native').View,
}));
jest.mock('../utils/safeNavigate', () => ({ safeNavigate: jest.fn() }));
jest.mock('../state/nuniSession', () => ({ useNuniSession: () => mockAuth }));
jest.mock('../state/school', () => ({
  useSchool: () => ({ school: mockSchool }),
}));
jest.mock('../ui/useThemeStyleSheet', () => ({
  useThemeStyleSheet: <T,>(create: () => T) => create(),
}));
jest.mock('../services/tronClassDataEnabled', () => ({
  ...jest.requireActual('../services/tronClassDataEnabled'),
  isTronClassDataFetchEnabled: () => mockTronClassEnabled,
}));
jest.mock('../services/schoolLoginAvailability', () => ({
  getSchoolLoginAvailabilityState: (schoolId: string) => schoolId !== 'pu'
    ? 'unavailable' : mockAvailabilityState ?? (mockProviderAvailable ? 'available' : 'unavailable'),
  isSchoolLoginEntryAvailable: (schoolId: string) => schoolId === 'pu' && mockProviderAvailable,
  loadSchoolLoginProviderKinds: jest.fn(async () => []),
}));
jest.mock('../components/SchoolBrowsingControl', () => ({
  SchoolBrowsingControl: () => null,
}));
let mockPanelProps: Record<string, unknown> | undefined;
jest.mock('../components/TodayTimetablePanel', () => ({
  TodayTimetablePanel: (props: Record<string, unknown>) => {
    mockPanelProps = props;
    return require('react').createElement(
      require('react-native').Text, { testID: 'today-timetable-panel' }, '今天的課表',
    );
  },
}));

beforeEach(() => {
  jest.clearAllMocks();
  mockPanelProps = undefined;
  mockProviderAvailable = false;
  mockTronClassEnabled = false;
  mockAvailabilityState = undefined;
  mockSchool = { id: 'pu', name: '靜宜大學' };
  mockAuth = {
    session: null,
    loading: false,
    pendingLogout: false,
    error: '',
    refresh: jest.fn(),
    signIn: jest.fn(),
    logout: jest.fn(),
    request: jest.fn(),
    upload: jest.fn(),
    bffRequest: jest.fn(),
    isSessionCurrent: jest.fn(),
  };
});

function landing() {
  return renderAsync(<LoginLandingScreen />);
}

// Import, school portals, staff and demo entries sit behind the 更多入口 disclosure.
async function openMoreEntries(view: Awaited<ReturnType<typeof landing>>) {
  const more = view.getByRole('button', { name: '更多入口' });
  if (!more.props.accessibilityState?.expanded) await fireEventAsync.press(more);
  expect(view.getByRole('button', { name: '更多入口' }).props.accessibilityState.expanded).toBe(true);
}

const WORK_EVIDENCE_PATHS = ['class-workspaces', 'merchant-applications', 'merchant-workspaces'];

/** Signed-in landing reads only the account's own work evidence with the current session context. */
function expectOnlyWorkEvidenceReads(context: string) {
  for (const call of jest.mocked(mockAuth.request).mock.calls) {
    expect(WORK_EVIDENCE_PATHS).toContain(call[0]);
    expect(call[1]).toBe(context);
  }
}

function workEvidence({
  teaching = [] as { id: string; title: string; memberRole: string }[],
  stores = [] as Record<string, unknown>[],
  applications = [] as Record<string, unknown>[],
  fail = [] as string[],
} = {}) {
  return jest.fn(async (path: string) => {
    if (fail.includes(path)) throw new Error('offline');
    if (path === 'class-workspaces')
      return { workspaces: teaching.map((course) => ({ ...course, state: 'active' })) };
    if (path === 'merchant-applications') return { applications };
    if (path === 'merchant-workspaces') return { workspaces: stores };
    throw new Error(`unexpected ${path}`);
  });
}

// A missing entry must not accidentally pass an order assertion (indexOf returns -1).
// One primary action leads: the Google account, then the school's own entries, then manual import.
async function expectGuestSchoolEntryOrder(view: Awaited<ReturnType<typeof landing>>, lmsEnabled: boolean) {
  await openMoreEntries(view);
  const tree = JSON.stringify(view.toJSON());
  const position = (id: string) => {
    expect(view.getAllByTestId(id)).toHaveLength(1);
    const index = tree.indexOf(`"testID":"${id}"`);
    expect(index).toBeGreaterThanOrEqual(0);
    return index;
  };
  const school = position('school-login-start');
  const account = position('login-start');
  const manualImport = position('school-import-start');
  expect(account).toBeLessThan(school);
  expect(school).toBeLessThan(manualImport);
  if (lmsEnabled) {
    const connect = position('school-tronclass-connect');
    expect(connect).toBeGreaterThan(account);
    expect(connect).toBeLessThan(manualImport);
  } else {
    expect(view.queryByTestId('school-tronclass-connect')).toBeNull();
  }
}

it('checks the newly selected school without keeping the previous school entry', async () => {
  mockProviderAvailable = true;
  const view = await landing();
  expect(loadSchoolLoginProviderKinds).toHaveBeenLastCalledWith('pu');
  expect(view.getByTestId('school-login-start')).toBeTruthy();
  mockSchool = { id: 'nthu', name: '國立清華大學' };
  await view.rerenderAsync(<LoginLandingScreen />);
  expect(loadSchoolLoginProviderKinds).toHaveBeenLastCalledWith('nthu');
  expect(view.queryByTestId('school-login-start')).toBeNull();
  expect(view.getByTestId('school-login-hint')).toBeTruthy();
  await openMoreEntries(view);
  expect(view.getByTestId('school-import-start')).toBeTruthy();
});

it.each([false, true])('offers a retry after a failed availability check without claiming the school is closed (LMS enabled: %s)', async (lmsEnabled) => {
  mockTronClassEnabled = lmsEnabled;
  mockAvailabilityState = 'error';
  const view = await landing();
  expect(view.queryByText('尚未開放學號登入，可在「更多入口」手動匯入。')).toBeNull();
  expect(view.queryByTestId('school-login-start')).toBeNull();
  jest.mocked(loadSchoolLoginProviderKinds).mockImplementationOnce(async () => {
    mockAvailabilityState = undefined;
    mockProviderAvailable = true;
    return ['student-id'];
  });
  await fireEventAsync.press(view.getByTestId('school-login-check-retry'));
  expect(view.queryByTestId('school-login-check-retry')).toBeNull();
  expect(view.getAllByTestId('school-login-start')).toHaveLength(1);
  await expectGuestSchoolEntryOrder(view, lmsEnabled);
  expect(view.getAllByTestId('school-import-start')).toHaveLength(1);
  expect(safeNavigate).not.toHaveBeenCalled();
  expect(mockAuth.signIn).not.toHaveBeenCalled();
});

it('lets the school picker handle the first result tap while its keyboard is open', async () => {
  const view = await landing();
  // Modal touches still pass through the landing ScrollView's responder capture.
  const pageScroll = view.getByTestId('login-landing-scroll');
  expect(pageScroll.props.keyboardShouldPersistTaps).toBe('handled');
  expect(pageScroll.props.nestedScrollEnabled).toBe(false);
  expect(view.getByLabelText('想交給 nuni 的事').props.scrollEnabled).toBe(false);
});

it('leads with the one account action, then guest shortcuts, and keeps school imports one tap further', async () => {
  const view = await landing();
  expect(view.queryByTestId('school-import-start')).toBeNull();
  await openMoreEntries(view);
  const tree = JSON.stringify(view.toJSON());
  const importIndex = tree.indexOf('"testID":"school-import-start"');
  const accountIndex = tree.indexOf('"testID":"login-start"');
  const servicesIndex = tree.indexOf('"testID":"public-Map"');
  expect(importIndex).toBeGreaterThanOrEqual(0);
  expect(accountIndex).toBeGreaterThanOrEqual(0);
  expect(importIndex).toBeGreaterThan(accountIndex);
  expect(servicesIndex).toBeGreaterThanOrEqual(0);
  expect(servicesIndex).toBeGreaterThan(accountIndex);
  expect(importIndex).toBeGreaterThan(servicesIndex);
  expect(view.getAllByTestId('public-Map')).toHaveLength(1);
  expect(view.getAllByTestId('public-BusSchedule')).toHaveLength(1);
  expect(view.getAllByTestId('public-Library')).toHaveLength(1);
  expect(view.getAllByTestId('public-appearance-settings')).toHaveLength(1);
  expect(view.getAllByTestId(/^public-/).filter((entry) => entry.props.testID !== 'public-appearance-settings')).toHaveLength(12);
  expect(view.getByTestId('public-StudentCard').props.accessibilityLabel).toBe('數位學生證');
  expect(view.getByTestId('public-活動總覽').props.accessibilityLabel).toBe('校園活動');
  expect(safeNavigate).not.toHaveBeenCalled();
  await fireEventAsync.press(view.getByTestId('public-appearance-settings'));
  expect(safeNavigate).toHaveBeenLastCalledWith(mockNavigation, 'DeviceSettings');
});

it.each([false, true])('prioritizes the available course entry without moving manual import ahead of Google (LMS enabled: %s)', async (lmsEnabled) => {
  mockTronClassEnabled = lmsEnabled;
  mockProviderAvailable = true;
  const view = await landing();
  await expectGuestSchoolEntryOrder(view, lmsEnabled);
  expect(view.getByText('使用學校帳號登入')).toBeTruthy();
  expect(view.queryByText('學號登入（尚未開放）')).toBeNull();
  await fireEventAsync.press(view.getByTestId('school-login-start'));
  expect(safeNavigate).toHaveBeenCalledWith(mockNavigation, 'SSOLogin');
  expect(mockAuth.signIn).not.toHaveBeenCalled();
});

it.each([
  { label: '確認 nuni 帳號', patch: { loading: true } },
  { label: '處理未完成的登出', patch: { pendingLogout: true } },
  { label: '查看登入問題', patch: { error: '目前無法連線' } },
])('keeps $label above school entry and never starts either login automatically', async ({ label, patch }) => {
  mockProviderAvailable = true;
  mockAuth = { ...mockAuth, ...patch };
  const view = await landing();
  const tree = JSON.stringify(view.toJSON());
  expect(view.getAllByTestId('school-login-start')).toHaveLength(1);
  expect(tree.indexOf('"testID":"login-start"')).toBeLessThan(tree.indexOf('"testID":"school-login-start"'));
  expect(view.getByText(label)).toBeTruthy();
  expect(safeNavigate).not.toHaveBeenCalled();
  expect(mockAuth.signIn).not.toHaveBeenCalled();
});

it('provides a named header shortcut to the platform workspace without starting sign-in', async () => {
  const view = await landing();
  const shortcut = view.getByTestId('platform-workspace-start');
  expect(shortcut.props.accessibilityRole).toBe('button');
  expect(shortcut.props.accessibilityLabel).toBe('開啟課程與作業');
  await fireEventAsync.press(shortcut);
  expect(safeNavigate).toHaveBeenCalledWith(mockNavigation, 'NuniWorkspace', { tab: 'courses' });
  expect(mockAuth.signIn).not.toHaveBeenCalled();
});

it.each([false, true])('keeps manual import independent of provider availability (%s)', async (available) => {
  mockProviderAvailable = available;
  const view = await landing();
  expect(Boolean(view.queryByTestId('school-login-start'))).toBe(available);
  expect(Boolean(view.queryByTestId('school-login-hint'))).toBe(!available);
  await openMoreEntries(view);
  await fireEventAsync.press(view.getByTestId('school-import-start'));
  expect(safeNavigate).toHaveBeenCalledWith(mockNavigation, 'PersonalImport', {
    kind: 'timetable',
  });
  expect(mockAuth.signIn).not.toHaveBeenCalled();
});

it.each([
  { label: '登入或建立帳號', patch: {} },
  { label: '確認 nuni 帳號', patch: { loading: true } },
  { label: '處理未完成的登出', patch: { pendingLogout: true } },
  { label: '查看登入問題', patch: { error: '目前無法連線' } },
])('preserves the account recovery state: $label', async ({ label, patch }) => {
  mockAuth = { ...mockAuth, ...patch };
  const view = await landing();
  expect(view.getByText(label)).toBeTruthy();
  await fireEventAsync.press(view.getByTestId('login-start'));
    expect(safeNavigate).toHaveBeenCalledWith(mockNavigation, 'NuniWorkspace');
  expect(mockAuth.signIn).not.toHaveBeenCalled();
});

it.each(['Map', 'StudentCard'])(
  'opens public %s without starting an account or school login',
  async (route) => {
    const view = await landing();
    await fireEventAsync.press(view.getByTestId(`public-${route}`));
    expect(safeNavigate).toHaveBeenCalledTimes(1);
    expect(safeNavigate).toHaveBeenCalledWith(mockNavigation, route);
    expect(mockAuth.signIn).not.toHaveBeenCalled();
  },
);

it('offers student card verification when the selected school has no official card service', async () => {
  mockSchool = { id: 'ntu', name: '國立臺灣大學' };
  const view = await landing();
  expect(view.queryByText('出示學生證，或核對對方的校園身分')).toBeNull();
  expect(view.getByTestId('public-StudentCard').props.accessibilityHint).toBe(
    '出示學生證，或核對對方的校園身分',
  );
  await fireEventAsync.press(view.getByTestId('public-StudentCard'));
  expect(safeNavigate).toHaveBeenCalledWith(mockNavigation, 'StudentCard');
  expect(mockAuth.signIn).not.toHaveBeenCalled();
});

it('opens a task-specific login without asking for school credentials or granting a role', async () => {
  const web = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
  try {
    const view = await landing();
    expect(view.queryByTestId('account-work')).toBeNull();
    const work = view.getByRole('button', { name: '其他身分與工作入口' });
    expect(work.props.accessibilityState.expanded).toBe(false);
    expect(view.queryByRole('button', { name: '店家進駐與門市管理' })).toBeNull();
    await fireEventAsync.press(work);
    await fireEventAsync.press(view.getByRole('button', { name: '店家進駐與門市管理' }));
    expect(safeNavigate).toHaveBeenLastCalledWith(mockNavigation, 'NuniWorkspace', { tab: 'merchant' });
    await fireEventAsync.press(view.getByRole('button', { name: '教師課程' }));
    expect(safeNavigate).toHaveBeenLastCalledWith(mockNavigation, 'NuniWorkspace', { tab: 'courses' });
    await fireEventAsync.press(view.getByRole('link', { name: '校方人員登入（網頁）' }));
    expect(web).toHaveBeenLastCalledWith('https://nuni.tw/login?reconnect=school&returnUrl=%2F');
    await fireEventAsync.press(view.getByRole('link', { name: '平台管理員登入（網頁）' }));
    expect(web).toHaveBeenLastCalledWith('https://nuni.tw/admin/login');
    expect(mockAuth.signIn).not.toHaveBeenCalled();
  } finally {
    web.mockRestore();
  }
});

it.each([false, true])('opens the platform without selecting or verifying a school (Google session: %s)', async (signedIn) => {
  mockSchool = { id: '', name: '選擇學校' };
  if (signedIn) {
    mockAuth.session = {
      platformAccountId: 'pa_11111111-1111-4111-8111-111111111111',
      isPlatformOperator: false,
      context: 'google-platform-context',
      expiresAt: Date.now() + 60_000,
    };
  }
  const sessionBeforeNavigation = mockAuth.session;
  const view = await landing();
  expect(view.getByText(signedIn ? '回到我的課程' : '登入或建立帳號')).toBeTruthy();
  expect(view.getByTestId('login-start').props.accessibilityLabel).toBe(
    signedIn ? '回到我的課程' : '登入或建立帳號',
  );
  if (!signedIn) {
    const googleHeading = view.getByTestId('login-google-account');
    expect(googleHeading.props.accessible).toBe(true);
    expect(googleHeading.props.accessibilityLabel).toBe('nuni 帳號');
    expect(view.getByLabelText('nuni 帳號')).toBe(googleHeading);
    expect(view.getByText('nuni 帳號')).toBeTruthy();
    expect(view.queryByText('網頁與 App 共用同一個 nuni 帳號。')).toBeNull();
    expect(view.getByTestId('login-google-account').props.accessibilityHint).toBe(
      '網頁與 App 共用同一個 nuni 帳號。',
    );
  }
  await fireEventAsync.press(view.getByTestId('login-start'));
  expect(safeNavigate).toHaveBeenCalledTimes(1);
  if (signedIn) expect(safeNavigate).toHaveBeenCalledWith(mockNavigation, 'NuniWorkspace', { tab: 'courses' });
  else expect(safeNavigate).toHaveBeenCalledWith(mockNavigation, 'NuniWorkspace');
  expect(mockAuth.signIn).not.toHaveBeenCalled();
  if (signedIn) expectOnlyWorkEvidenceReads('google-platform-context');
  else expect(mockAuth.request).not.toHaveBeenCalled();
  expect(mockAuth.bffRequest).not.toHaveBeenCalled();
  expect(mockAuth.session).toBe(sessionBeforeNavigation);
  expect(view.queryByTestId('school-login-start')).toBeNull();
});

it('a verified Google account resumes named tasks before setup without querying or assuming a school role', async () => {
  mockProviderAvailable = true;
  mockAuth.session = {
    platformAccountId: 'pa_student', context: 'account-a', isPlatformOperator: false,
    expiresAt: Date.now() + 60_000,
  };
  const view = await landing();
  expect(view.getByRole('header', { name: '我的校園' })).toBeTruthy();
  expect(view.getByText('nuni 帳號')).toBeTruthy();
  expect(view.queryByText('Google 帳號')).toBeNull();
  expect(view.queryByText('網頁與 App 共用同一個 nuni 帳號。')).toBeNull();
  expect(view.getAllByTestId('today-timetable-panel')).toHaveLength(1);
  expect(view.getAllByTestId('public-PersonalCalendar')).toHaveLength(1);
  await openMoreEntries(view);
  const tree = JSON.stringify(view.toJSON());
  expect(view.getAllByTestId('school-login-start')).toHaveLength(1);
  expect(tree.indexOf('"testID":"login-start"')).toBeLessThan(tree.indexOf('"testID":"school-login-start"'));
  expect(tree.indexOf('today-timetable-panel')).toBeGreaterThanOrEqual(0);
  expect(tree.indexOf('today-timetable-panel')).toBeLessThan(tree.indexOf('school-import-start'));
  for (const [label, tab] of [['回到我的課程', 'courses'], ['點餐與訂單', 'food'], ['帳號與資格', 'account']]) {
    await fireEventAsync.press(view.getByText(label));
    expect(safeNavigate).toHaveBeenLastCalledWith(mockNavigation, 'NuniWorkspace', { tab });
  }
  expect(mockAuth.signIn).not.toHaveBeenCalled();
  expectOnlyWorkEvidenceReads('account-a');
  expect(mockAuth.bffRequest).not.toHaveBeenCalled();
});

it('hands only a generic prompt to the existing assistant route for the verified account, without sending or reading', async () => {
  mockAuth.session = {
    platformAccountId: 'pa_student', context: 'account-a', isPlatformOperator: false,
    expiresAt: Date.now() + 60_000,
  };
  jest.mocked(mockAuth.isSessionCurrent).mockReturnValue(true);
  const view = await landing();
  expect(mockPanelProps).toMatchObject({ assistantAccountId: 'pa_student' });
  const ask = mockPanelProps!.onAskCoursework as (prompt: string) => void;
  for (const prompt of ['現在這堂課有什麼作業？', '查下一堂課的作業']) {
    ask(prompt);
    expect(safeNavigate).toHaveBeenLastCalledWith(mockNavigation, 'NuniTimetableAssistant', { prompt });
  }
  expect(safeNavigate).toHaveBeenCalledTimes(2);
  // The general assistant entry is unchanged.
  await fireEventAsync.press(view.getByRole('button', { name: '開啟課表助理' }));
  expect(safeNavigate).toHaveBeenLastCalledWith(mockNavigation, 'NuniTimetableAssistant');
  expect(mockAuth.signIn).not.toHaveBeenCalled();
  expectOnlyWorkEvidenceReads('account-a');
  expect(mockAuth.bffRequest).not.toHaveBeenCalled();
});

it.each([
  { name: 'signed out', patch: {} },
  { name: 'account check running', patch: { loading: true } },
  { name: 'pending logout', patch: { pendingLogout: true } },
  { name: 'account error', patch: { error: '無法確認登入' } },
])('does not wire the assistant handoff when %s', async ({ patch }) => {
  Object.assign(mockAuth, patch);
  if (patch.loading || patch.pendingLogout || patch.error) {
    mockAuth.session = {
      platformAccountId: 'pa_student', context: 'account-a', isPlatformOperator: false,
      expiresAt: Date.now() + 60_000,
    };
  }
  await landing();
  expect(mockPanelProps).toBeDefined();
  expect(mockPanelProps).not.toHaveProperty('onAskCoursework');
  expect(mockPanelProps!.assistantAccountId).toBeUndefined();
  expect(safeNavigate).not.toHaveBeenCalled();
});

it.each([
  { operator: true, patch: {}, visible: true },
  { operator: false, patch: {}, visible: false },
  { operator: true, patch: { loading: true }, visible: false },
  { operator: true, patch: { pendingLogout: true }, visible: false },
  { operator: true, patch: { error: '無法確認登入' }, visible: false },
])('only a verified operator session gets the direct platform work entry: %p', async ({ operator, patch, visible }) => {
  mockAuth.session = {
    platformAccountId: 'pa_operator', context: 'account-a', isPlatformOperator: operator,
    expiresAt: Date.now() + 60_000,
  };
  Object.assign(mockAuth, patch);
  const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
  try {
    const view = await landing();
    const entry = view.queryByRole('link', { name: /平台管理（網頁）/ });
    expect(Boolean(entry)).toBe(visible);
    if (entry) {
      await fireEventAsync.press(entry);
      expect(open).toHaveBeenCalledWith('https://nuni.tw/admin');
    }
    expectOnlyWorkEvidenceReads('account-a');
    expect(mockAuth.signIn).not.toHaveBeenCalled();
  } finally {
    open.mockRestore();
  }
});

it('keeps the school credential action available without duplicating the primary LMS action', async () => {
  mockTronClassEnabled = true;
  mockProviderAvailable = true;
  const view = await landing();
  await expectGuestSchoolEntryOrder(view, true);
  expect(view.getByText('使用學校帳號登入')).toBeTruthy();
  expect(view.queryByText('學號登入（尚未開放）')).toBeNull();
  await fireEventAsync.press(view.getByTestId('school-login-start'));
  expect(safeNavigate).toHaveBeenCalledWith(mockNavigation, 'SSOLogin');
  expect(mockAuth.signIn).not.toHaveBeenCalled();
});

describe('我的工作 from confirmed account evidence', () => {
  const session = (patch: Partial<NonNullable<typeof mockAuth.session>> = {}) => ({
    platformAccountId: 'pa_11111111-1111-4111-8111-111111111111',
    context: 'account-a',
    isPlatformOperator: false,
    expiresAt: Date.now() + 60_000,
    ...patch,
  });
  const courseId = (n: number) => `cw_00000000-0000-4000-8000-00000000000${n}`;
  const store = {
    tenantId: 'tenant-1', tenantName: '靜宜', merchantName: '阿英餐廳', locationId: 'loc-1',
    locationName: '主館', campusName: '靜宜', merchantStatus: 'active', locationStatus: 'open',
    publicAccess: true, activated: true, missingRequirements: [],
  };

  beforeEach(() => {
    jest.mocked(mockAuth.isSessionCurrent).mockReturnValue(true);
  });

  it('a student-only account gets no empty work list', async () => {
    mockAuth.session = session();
    mockAuth.request = workEvidence({ teaching: [{ id: courseId(1), title: '資料庫', memberRole: 'student' }] });
    const view = await landing();
    await view.findByText('nuni 帳號');
    expect(view.queryByTestId('account-work')).toBeNull();
    expect(view.queryByText('我的工作')).toBeNull();
    expectOnlyWorkEvidenceReads('account-a');
  });

  it('lists teaching, merchant and platform work in a fixed order and opens each destination', async () => {
    const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
    try {
      mockAuth.session = session({ isPlatformOperator: true });
      mockAuth.request = workEvidence({
        teaching: [{ id: courseId(1), title: '資料庫', memberRole: 'owner-teacher' }],
        stores: [store],
      });
      const view = await landing();
      await view.findByTestId('account-work-teaching');
      const tree = JSON.stringify(view.toJSON());
      const order = ['account-work-teaching', 'account-work-merchant', 'account-work-platform']
        .map((id) => tree.indexOf(`"testID":"${id}"`));
      expect(order.every((index) => index >= 0)).toBe(true);
      expect([...order].sort((a, b) => a - b)).toEqual(order);
      const teaching = view.getByTestId('account-work-teaching');
      expect(teaching.props.accessibilityLabel).toContain('資料庫');
      expect(view.queryByText('資料庫')).toBeNull();
      await fireEventAsync.press(teaching);
      expect(safeNavigate).toHaveBeenLastCalledWith(mockNavigation, 'NuniWorkspace', {
        tab: 'courses', workspaceId: courseId(1),
      });
      await fireEventAsync.press(view.getByTestId('account-work-merchant'));
      expect(safeNavigate).toHaveBeenLastCalledWith(mockNavigation, 'NuniWorkspace', { tab: 'merchant' });
      await fireEventAsync.press(view.getByRole('link', { name: /平台管理（網頁）/ }));
      expect(open).toHaveBeenLastCalledWith('https://nuni.tw/admin');
      expectOnlyWorkEvidenceReads('account-a');
    } finally {
      open.mockRestore();
    }
  });

  it('opens the course list when the account teaches several courses', async () => {
    mockAuth.session = session();
    mockAuth.request = workEvidence({
      teaching: [
        { id: courseId(1), title: '資料庫', memberRole: 'owner-teacher' },
        { id: courseId(2), title: '程式設計', memberRole: 'co-teacher' },
      ],
    });
    const view = await landing();
    const teaching = await view.findByTestId('account-work-teaching');
    expect(teaching.props.accessibilityLabel).toContain('2 門授課課程');
    expect(view.queryByText('2 門授課課程')).toBeNull();
    await fireEventAsync.press(teaching);
    expect(safeNavigate).toHaveBeenLastCalledWith(mockNavigation, 'NuniWorkspace', { tab: 'courses' });
  });

  it('keeps a failed lookup as unknown with a retry, then shows the confirmed work', async () => {
    mockAuth.session = session();
    mockAuth.request = workEvidence({ fail: ['merchant-workspaces'] });
    const view = await landing();
    expect(await view.findByText('暫時查不到你的老師或店家身分')).toBeTruthy();
    expect(view.queryByText('不影響一般功能，請稍後再試一次')).toBeNull();
    mockAuth.request = workEvidence({ stores: [store] });
    await fireEventAsync.press(view.getByRole('button', { name: '再試一次' }));
    expect(await view.findByTestId('account-work-merchant')).toBeTruthy();
    expect(view.queryByText('暫時查不到你的老師或店家身分')).toBeNull();
  });

  it('never shows a previous account\'s work after switching accounts', async () => {
    mockAuth.session = session();
    mockAuth.request = workEvidence({ stores: [store] });
    const view = await landing();
    await view.findByTestId('account-work-merchant');
    let resolveNext: (value: unknown) => void = () => undefined;
    mockAuth.request = jest.fn(() => new Promise((resolve) => { resolveNext = resolve; }));
    mockAuth.session = session({ platformAccountId: 'pa_22222222-2222-4222-8222-222222222222', context: 'account-b' });
    await view.rerenderAsync(<LoginLandingScreen />);
    expect(view.queryByTestId('account-work-merchant')).toBeNull();
    expect(view.queryByTestId('account-work')).toBeNull();
    resolveNext({ workspaces: [], applications: [] });
    expectOnlyWorkEvidenceReads('account-b');
  });

  it('removes owned work from the access guide but keeps the school staff entry', async () => {
    mockAuth.session = session();
    mockAuth.request = workEvidence({ stores: [store] });
    const view = await landing();
    await view.findByTestId('account-work-merchant');
    await fireEventAsync.press(view.getByTestId('account-work-guide'));
    expect(view.queryByRole('button', { name: '店家進駐與門市管理' })).toBeNull();
    expect(view.getByRole('button', { name: '教師課程' })).toBeTruthy();
    expect(view.getByRole('link', { name: '校方人員登入（網頁）' })).toBeTruthy();
  });
});


it('opens TronClass workspace from the Providence landing and keeps it after a campus session', async () => {
  mockTronClassEnabled = true;
  mockSchool = { id: 'pu', name: '靜宜大學' };
  const view = await landing();
  expect(view.getByTestId('school-tronclass-connect')).toBeTruthy();
  await fireEventAsync.press(view.getByTestId('school-tronclass-connect'));
  expect(safeNavigate).toHaveBeenLastCalledWith(mockNavigation, 'TronClassWorkspace');
  mockAuth.session = {
    platformAccountId: 'pa_11111111-1111-4111-8111-111111111111', isPlatformOperator: false,
    context: 'campus-context', expiresAt: Date.now() + 60_000, campusLogin: true,
  };
  await view.rerenderAsync(<LoginLandingScreen />);
  await fireEventAsync.press(view.getByTestId('school-tronclass-connect'));
  await fireEventAsync.press(view.getByTestId('login-start'));
  await fireEventAsync.press(view.getByTestId('platform-workspace-start'));
  expect(jest.mocked(safeNavigate).mock.calls.map(call => call[1])).toEqual([
    'TronClassWorkspace', 'TronClassWorkspace', 'NuniWorkspace', 'NuniWorkspace',
  ]);
});
