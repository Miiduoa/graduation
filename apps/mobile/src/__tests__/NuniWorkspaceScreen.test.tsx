import { Linking } from 'react-native';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import { NavigationContainer, createNavigationContainerRef } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { NuniWorkspaceScreen } from '../screens/NuniWorkspaceScreen';
import { isTronClassDataFetchEnabled } from '../services/tronClassDataEnabled';
import { safeNavigate } from '../utils/safeNavigate';
import type { PreAuthStackParamList } from '../screens/preAuthTypes';
import { NuniError } from '@campus/shared/src/nuni';
import type { NativeNuniState } from '../services/nuniSessionController';
import { sha256 } from 'js-sha256';
import { hasAdmittedTronClassSchoolSession, prepareSchoolSessionUser, TronClassSchoolSessionController, TronClassSchoolSessionError, type SchoolSessionUser } from '@campus/shared/src/tronClassSchoolSession';
import { SchoolSessionOwnerContext } from '../state/schoolSessionOwner';

const mockCampusLoginAvailable = jest.fn();
jest.mock('../services/schoolLoginAvailability', () => ({
  isCampusAccountLoginAvailable: () => mockCampusLoginAvailable(),
}));
const mockSetSelection = jest.fn();
let mockBrowsingSchool: { selectionReady: boolean; schoolId: string | null; setSelection: typeof mockSetSelection } | null = null;
jest.mock('../state/school', () => ({ useOptionalSchool: () => mockBrowsingSchool }));

const mockCapability = jest.fn();
let mockSchool: { user: SchoolSessionUser | null; loading: boolean } = { user: null, loading: false };
jest.mock('../state/auth', () => ({ useAuth: () => mockSchool }));
const schoolControllers: TronClassSchoolSessionController<SchoolSessionUser>[] = [];
const mockHaptics = {
  enabled: true,
  selection: jest.fn(),
  commit: jest.fn(),
  success: jest.fn(),
  warning: jest.fn(),
  destructive: jest.fn(),
};
jest.mock('../ui/haptics', () => ({
  ...jest.requireActual('../ui/haptics'),
  useHaptics: () => mockHaptics,
}));
jest.mock('../services/tronClassDataEnabled', () => ({ isTronClassDataFetchEnabled: jest.fn() }));
jest.mock('@react-navigation/native', () => jest.requireActual('@react-navigation/native'));
const mockClearFoodPending = jest.fn();
let mockAuth: NativeNuniState & {
  signIn: jest.Mock;
  signInCampus: jest.Mock;
  isSessionCurrent: jest.Mock;
  logout: jest.Mock;
  refresh: jest.Mock;
  request: jest.Mock;
};
jest.mock('../state/nuniSession', () => ({ useNuniSession: () => mockAuth }));
jest.mock('../state/foodPersistence', () => ({
  clearAllFoodPendingForAccount: (...args: unknown[]) => mockClearFoodPending(...args),
}));
jest.mock('../services/nuniGoogle', () => ({
  getGoogleCredentialCapability: () => mockCapability(),
}));
jest.mock('../screens/nuni/NuniCourses', () => ({
  NuniCourses: ({
    initialWorkspaceId,
    initialAssignmentId,
    initialMaterialId,
  }: {
    initialWorkspaceId?: string;
    initialAssignmentId?: string;
    initialMaterialId?: string;
  }) => {
    const { Text, TextInput } = require('react-native');
    const { useNuniDraftState } = jest.requireActual('../state/nuniDrafts');
    const [draft, setDraft] = useNuniDraftState('test:course-draft', '');
    return (
      <>
        {initialWorkspaceId ? <Text>{`workspace:${initialWorkspaceId}`}</Text> : null}
        {initialAssignmentId ? <Text>{`assignment:${initialAssignmentId}`}</Text> : null}
        {initialMaterialId ? <Text>{`material:${initialMaterialId}`}</Text> : null}
        <TextInput testID="course-draft" value={draft} onChangeText={setDraft} />
      </>
    );
  },
}));
jest.mock('../screens/nuni/NuniFood', () => ({
  NuniFood: () => {
    const { TextInput } = require('react-native');
    const { useNuniDraftState } = jest.requireActual('../state/nuniDrafts');
    const [draft, setDraft] = useNuniDraftState('test:food-intent', '');
    return <TextInput testID="food-intent" value={draft} onChangeText={setDraft} />;
  },
}));
jest.mock('../screens/nuni/NuniMerchant', () => ({
  NuniMerchant: () => {
    const { Text } = require('react-native');
    return <Text>我的店家資料</Text>;
  },
}));

const principal = {
  platformAccountId: 'pa_student',
  context: 'account-a',
  isPlatformOperator: false,
};
const membership = (state: string) => ({
  membershipId: `m-${state}`,
  tenantId: `t-${state}`,
  campusName: `學校-${state}`,
  state,
  assurance: 'school-verified',
});
beforeEach(() => {
  mockSchool = { user: null, loading: false };
  mockBrowsingSchool = null;
  mockSetSelection.mockReset();
  mockCampusLoginAvailable.mockReset().mockResolvedValue(false);
  jest.mocked(isTronClassDataFetchEnabled).mockReturnValue(false);
  mockCapability.mockReturnValue({ available: true });
  mockClearFoodPending.mockReset().mockResolvedValue(undefined);
  mockAuth = {
    session: null,
    loading: false,
    error: '',
    pendingLogout: false,
    signIn: jest.fn().mockResolvedValue('cancelled'),
    signInCampus: jest.fn(),
    linkGoogle: jest.fn().mockResolvedValue('cancelled'),
    isSessionCurrent: jest.fn(() => true),
    logout: jest.fn().mockResolvedValue(undefined),
    refresh: jest.fn().mockResolvedValue(undefined),
    request: jest.fn().mockResolvedValue({ memberships: [] }),
  };
});
test('the real account tab exposes the current Google-link inventory without a campus-login hint', async () => {
  const accountId = 'pa_11111111-1111-4111-8111-111111111111';
  mockAuth.session = { ...principal, platformAccountId: accountId, expiresAt: Date.now() + 60_000 };
  mockAuth.isSessionCurrent = jest.fn((account: string, context: string) => account === accountId && context === principal.context);
  mockAuth.request.mockImplementation(async (path: string) => path === 'account-links/google/status'
    ? { platformAccountId: accountId, currentMethod: 'google', methods: ['google'], googleLink: 'linked' }
    : { memberships: [] });
  const view = render(<NuniWorkspaceScreen route={{ params: { tab: 'account' } }} />);
  await view.findByRole('button', { name: '重新確認綁定' });
  expect(view.getByTestId('campus-google-link')).toBeTruthy();
  expect(view.getAllByText('已綁定')).toHaveLength(2);
  expect(mockAuth.request).toHaveBeenCalledWith('account-links/google/status', principal.context, undefined);
  expect(view.getByText('目前沒有學校資格紀錄。')).toBeTruthy();
});
afterEach(() => jest.restoreAllMocks());
afterEach(async () => {
  for (const controller of schoolControllers.splice(0)) {
    controller.setScope(null);
    await controller.refresh(true);
    controller.dispose();
  }
});

async function admittedSchool() {
  const ownerKey = `platform:${principal.platformAccountId}`;
  const scope = JSON.stringify([principal.platformAccountId, principal.context]);
  mockSchool.user = {
    uid: 'pu-410000001',
    getIdTokenResult: async () => ({ claims: {
      schoolId: 'pu', schoolIdentitySource: 'tronclass', schoolIdentityAuthorityVersion: '2', role: 'student',
      tronClassOwnerKey: ownerKey, tronClassGrantId: sha256(ownerKey),
      bindingRevision: 'a'.repeat(32), schoolIdentityExpiresAt: String(Date.now() + 60_000),
    } }),
  };
  await prepareSchoolSessionUser(mockSchool.user, () => true);
  const controller = new TronClassSchoolSessionController({
    currentUser: () => mockSchool.user,
    signIn: async () => { throw new Error('Retained identity does not exchange'); },
    signOut: async () => { mockSchool.user = null; },
    verifyExisting: async () => true,
    refresh: async () => {},
    changed: () => {},
  });
  schoolControllers.push(controller);
  controller.setScope({
    key: scope, ownerKey, isCurrent: () => true,
    status: async () => ({ connected: false, revision: null, account: null, expiresAt: null }),
    exchange: async () => { throw new Error('No active cookie binding'); },
  });
  await controller.refresh(true);
  return scope;
}

async function verifiedSchoolAccount(proof: unknown = true) {
  const scope = JSON.stringify([principal.platformAccountId, principal.context]);
  const signIn = jest.fn(async (): Promise<SchoolSessionUser> => { throw new Error('An unknown role cannot sign in'); });
  const controller = new TronClassSchoolSessionController({
    currentUser: () => mockSchool.user, signIn,
    signOut: async () => { mockSchool.user = null; },
    verifyExisting: async () => false, refresh: async () => {}, changed: () => {},
  });
  schoolControllers.push(controller);
  controller.setScope({
    key: scope, ownerKey: `platform:${principal.platformAccountId}`, isCurrent: () => true,
    status: async () => ({ connected: true, revision: 'a'.repeat(32), account: 'private-school-account', expiresAt: new Date(Date.now() + 60_000).toISOString() }),
    exchange: async () => { throw new TronClassSchoolSessionError(403, 'TRONCLASS_CAMPUS_ROLE_UNVERIFIED', proof); },
  });
  await controller.refresh(true);
  return { scope, controller, signIn };
}

test('shows the verified account and pending qualification without admitting a school identity', async () => {
  mockAuth.session = principal;
  const { scope, controller, signIn } = await verifiedSchoolAccount();
  const view = render(
    <SchoolSessionOwnerContext.Provider value={scope}>
      <NuniWorkspaceScreen route={{ params: { tab: 'account' } }} />
    </SchoolSessionOwnerContext.Provider>,
  );
  await view.findByRole('button', { name: '申請其他學校資格' });
  expect(view.getByText('學校帳號已驗證')).toBeTruthy();
  expect(view.getByText('學生／教師資格待確認')).toBeTruthy();
  expect(view.queryByText(/沒有學校資格紀錄|private-school-account/)).toBeNull();
  expect(hasAdmittedTronClassSchoolSession(mockSchool.user, scope)).toBe(false);
  expect(signIn).not.toHaveBeenCalled();
  expect(mockAuth.request.mock.calls.every(call => call[2] === undefined)).toBe(true);
  act(() => { controller.setScope(undefined); });
  expect(view.queryByText('學校帳號已驗證')).toBeNull();
  expect(view.queryByText('學生／教師資格待確認')).toBeNull();
  expect(view.getByText('目前沒有學校資格紀錄。')).toBeTruthy();
});

test.each(['owner', 'context'])('hides the previous account verification immediately when its %s changes', async kind => {
  mockAuth.session = principal;
  const { scope } = await verifiedSchoolAccount();
  const content = (key: string) => (
    <SchoolSessionOwnerContext.Provider value={key}>
      <NuniWorkspaceScreen route={{ params: { tab: 'account' } }} />
    </SchoolSessionOwnerContext.Provider>
  );
  const view = render(content(scope));
  await view.findByText('學校帳號已驗證');
  mockAuth.session = { ...principal,
    platformAccountId: kind === 'owner' ? 'replacement-account' : principal.platformAccountId,
    context: kind === 'context' ? 'replacement-context' : principal.context,
  };
  view.rerender(content(JSON.stringify([mockAuth.session.platformAccountId, mockAuth.session.context])));
  expect(view.queryByText('學校帳號已驗證')).toBeNull();
  expect(view.queryByText('學生／教師資格待確認')).toBeNull();
  await view.findByText('目前沒有學校資格紀錄。');
});

test.each(['loading', 'error', 'logout', 'expired'])('hides account-only verification during %s', async state => {
  mockAuth.session = principal;
  const { scope } = await verifiedSchoolAccount();
  if (state === 'expired') mockAuth.request.mockRejectedValueOnce(new NuniError(401, 'SESSION_EXPIRED'));
  if (state === 'loading') mockAuth.loading = true;
  if (state === 'error') mockAuth.error = '無法確認登入狀態';
  if (state === 'logout') mockAuth.pendingLogout = true;
  const view = render(
    <SchoolSessionOwnerContext.Provider value={scope}>
      <NuniWorkspaceScreen route={{ params: { tab: 'account' } }} />
    </SchoolSessionOwnerContext.Provider>,
  );
  if (state === 'expired') await view.findByText('目前無法確認學校資格，請重新讀取。');
  expect(view.queryByText('學校帳號已驗證')).toBeNull();
  expect(view.queryByText('學生／教師資格待確認')).toBeNull();
});

test.each([false, undefined])('does not display school account verification without positive proof (%s)', async proof => {
  mockAuth.session = principal;
  const { scope } = await verifiedSchoolAccount(proof === undefined ? null : proof);
  const view = render(
    <SchoolSessionOwnerContext.Provider value={scope}>
      <NuniWorkspaceScreen route={{ params: { tab: 'account' } }} />
    </SchoolSessionOwnerContext.Provider>,
  );
  await view.findByText('目前沒有學校資格紀錄。');
  expect(view.queryByText('學校帳號已驗證')).toBeNull();
  expect(view.queryByText('學生／教師資格待確認')).toBeNull();
});

test('shows the current verified school connection without requesting verification again', async () => {
  mockAuth.session = principal;
  const scope = await admittedSchool();
  const view = render(
    <SchoolSessionOwnerContext.Provider value={scope}>
      <NuniWorkspaceScreen route={{ params: { tab: 'account' } }} />
    </SchoolSessionOwnerContext.Provider>,
  );
  expect(await view.findByText('靜宜大學')).toBeTruthy();
  expect(view.getByText('學校帳號已登入・已驗證')).toBeTruthy();
  expect(view.getByRole('button', { name: '登出帳號' })).toBeTruthy();
  expect(view.queryByText('登出 Google 帳號')).toBeNull();
  expect(view.queryByText('學生／教師資格待確認')).toBeNull();
  expect(view.getByRole('button', { name: '申請其他學校資格' })).toBeTruthy();
  expect(view.queryByText(/沒有學校資格紀錄|學校服務需另外驗證/)).toBeNull();
  expect(mockAuth.request.mock.calls.every((call) => call[2] === undefined)).toBe(true);
});

test('does not carry a verified school badge into a replacement platform session', async () => {
  mockAuth.session = principal;
  const scope = await admittedSchool();
  const content = (value: string) => (
    <SchoolSessionOwnerContext.Provider value={value}>
      <NuniWorkspaceScreen route={{ params: { tab: 'account' } }} />
    </SchoolSessionOwnerContext.Provider>
  );
  const view = render(content(scope));
  await view.findByText('學校帳號已登入・已驗證');
  mockAuth.session = { ...principal, context: 'account-b' };
  view.rerender(content(JSON.stringify([principal.platformAccountId, 'account-b'])));
  expect(view.queryByText('學校帳號已登入・已驗證')).toBeNull();
  await view.findByText('目前沒有學校資格紀錄。');
  expect(view.getByRole('button', { name: '申請學校資格' })).toBeTruthy();
});

test('hides the linked school when the platform membership session is rejected', async () => {
  mockAuth.session = principal;
  const scope = await admittedSchool();
  mockAuth.request.mockRejectedValueOnce(new NuniError(401, 'SESSION_EXPIRED'));
  const view = render(
    <SchoolSessionOwnerContext.Provider value={scope}>
      <NuniWorkspaceScreen route={{ params: { tab: 'account' } }} />
    </SchoolSessionOwnerContext.Provider>,
  );
  await view.findByText('目前無法確認學校資格，請重新讀取。');
  expect(view.queryByText('學校帳號已登入・已驗證')).toBeNull();
});

test('shows registration semantics and catches a failed sign-in instead of leaving an unhandled promise', async () => {
  mockAuth.signIn.mockRejectedValueOnce(new Error('native failure'));
  const view = render(<NuniWorkspaceScreen />);
  expect(view.getByText(/首次使用 Google 繼續時會建立帳號/)).toBeTruthy();
  expect(view.getByText('從你的課程開始')).toBeTruthy();
  expect(view.queryByText('點餐與訂單')).toBeNull();
  await act(async () => fireEvent.press(view.getByText('使用 Google 繼續')));
  expect(mockAuth.signIn).toHaveBeenCalledTimes(1);
  expect(view.getByRole('alert')).toHaveTextContent(/操作未完成/);
  await act(async () => fireEvent.press(view.getByText('重新確認登入狀態')));
  expect(mockAuth.refresh).toHaveBeenCalledTimes(1);
  expect(view.getByText('使用 Google 繼續')).toBeTruthy();
});

test('the success haptic plays only after the provider confirms a signed-in session', async () => {
  mockHaptics.success.mockClear();
  const view = render(<NuniWorkspaceScreen />);
  await act(async () => fireEvent.press(view.getByText('使用 Google 繼續')));
  expect(mockAuth.signIn).toHaveBeenCalledTimes(1);
  // A cancelled Google sheet is not a success.
  expect(mockHaptics.success).not.toHaveBeenCalled();
  let finish!: (result: 'signed-in') => void;
  mockAuth.signIn.mockImplementationOnce(
    () => new Promise((resolve) => {
      finish = resolve;
    }),
  );
  await act(async () => {
    fireEvent.press(view.getByText('使用 Google 繼續'));
  });
  expect(mockHaptics.success).not.toHaveBeenCalled();
  await act(async () => finish('signed-in'));
  expect(mockHaptics.success).toHaveBeenCalledTimes(1);
  mockAuth.signIn.mockRejectedValueOnce(new Error('native failure'));
  view.rerender(<NuniWorkspaceScreen />);
  await act(async () => fireEvent.press(view.getByText('使用 Google 繼續')));
  expect(mockHaptics.success).toHaveBeenCalledTimes(1);
});

test('missing native configuration opens the real Web login and never attempts a native login', async () => {
  mockCapability.mockReturnValue({ available: false, reason: 'ios-not-configured' });
  const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
  const view = render(<NuniWorkspaceScreen />);
  expect(view.queryByText('使用 Google 繼續')).toBeNull();
  expect(view.getByText(/這個 App 版本目前無法使用 Google 登入/)).toBeTruthy();
  await act(async () => fireEvent.press(view.getByText('開啟網頁版登入')));
  expect(open).toHaveBeenCalledWith('https://nuni.tw/login');
  expect(mockAuth.signIn).not.toHaveBeenCalled();
});

test('an enabled TronClass sign-in opens its Web return path when native Google is unavailable', async () => {
  jest.mocked(isTronClassDataFetchEnabled).mockReturnValue(true);
  mockCapability.mockReturnValue({ available: false, reason: 'ios-not-configured' });
  const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
  const view = render(<NuniWorkspaceScreen route={{ params: { returnTo: 'TronClassWorkspace' } }} />);
  await act(async () => fireEvent.press(view.getByText('開啟網頁版登入')));
  expect(open).toHaveBeenCalledWith('https://nuni.tw/classroom/login?returnUrl=%2Ftronclass');
  expect(mockAuth.signIn).not.toHaveBeenCalled();
});

test('attendance login fallback preserves only its fixed TronClass tab return URL', async () => {
  jest.mocked(isTronClassDataFetchEnabled).mockReturnValue(true);
  mockCapability.mockReturnValue({ available: false, reason: 'ios-not-configured' });
  const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
  const params = { returnTo: 'TronClassWorkspace' as const, tronClassTab: 'attendance' as const,
    courseId: 'cw_untrusted', studentId: 'other-student', revision: 'untrusted' };
  const view = render(<NuniWorkspaceScreen route={{ params }} />);
  await act(async () => fireEvent.press(view.getByText('開啟網頁版登入')));
  expect(open).toHaveBeenCalledWith('https://nuni.tw/classroom/login?returnUrl=%2Ftronclass%3Ftab%3Dattendance');
  expect(mockAuth.signIn).not.toHaveBeenCalled();
});

test.each([{ loading: true }, { error: 'session could not be checked' }, { pendingLogout: true }])(
  'masks existing data whenever session validation is incomplete: %p',
  (patch) => {
    Object.assign(mockAuth, { session: principal }, patch);
    const view = render(<NuniWorkspaceScreen />);
    expect(view.queryByTestId('course-draft')).toBeNull();
    expect(view.queryByText('我的店家資料')).toBeNull();
    expect(mockAuth.request).not.toHaveBeenCalled();
  },
);

test('preserves course drafts across tabs, but resets them and account data when the session changes', async () => {
  mockAuth.session = principal;
  const view = render(<NuniWorkspaceScreen />);
  fireEvent.changeText(view.getByTestId('course-draft'), '帳號 A 的草稿');
  fireEvent.press(view.getByRole('tab', { name: '帳號' }));
  await view.findByText(/目前沒有學校資格紀錄/);
  fireEvent.press(view.getByRole('tab', { name: '課程' }));
  expect(view.getByTestId('course-draft').props.value).toBe('帳號 A 的草稿');
  mockAuth.session = { ...principal, platformAccountId: 'pa_other', context: 'account-b' };
  view.rerender(<NuniWorkspaceScreen />);
  expect(view.getByTestId('course-draft').props.value).toBe('');
  await waitFor(() => expect(mockAuth.request).toHaveBeenCalledWith('memberships', 'account-b'));
});

test('a new explicit course entry returns from another tab without clearing drafts or resetting normal tab changes', async () => {
  mockAuth.session = principal;
  const route = { params: { tab: 'courses' as const } };
  const view = render(<NuniWorkspaceScreen route={route} />);
  fireEvent.changeText(view.getByTestId('course-draft'), '保留這份作業草稿');
  fireEvent.press(view.getByRole('tab', { name: '店家' }));
  expect(view.getByRole('tab', { name: '店家' }).props.accessibilityState.selected).toBe(true);
  view.rerender(<NuniWorkspaceScreen route={route} />);
  expect(view.getByRole('tab', { name: '店家' }).props.accessibilityState.selected).toBe(true);
  view.rerender(<NuniWorkspaceScreen route={{ params: { tab: 'courses' } }} />);
  expect(view.getByRole('tab', { name: '課程' }).props.accessibilityState.selected).toBe(true);
  expect(view.getByTestId('course-draft').props.value).toBe('保留這份作業草稿');
  expect(mockAuth.signIn).not.toHaveBeenCalled();
  expect(mockAuth.logout).not.toHaveBeenCalled();
  await waitFor(() => expect(mockAuth.request).toHaveBeenCalledWith('memberships', 'account-a'));
});

test('account intent survives a verified login and its browser fallback returns to account qualifications', async () => {
  mockCapability.mockReturnValue({ available: false, reason: 'ios-not-configured' });
  const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
  const route = { params: { tab: 'account' as const } };
  const view = render(<NuniWorkspaceScreen route={route} />);
  expect(view.getByText('帳號與資格')).toBeTruthy();
  expect(view.queryByText('從你的課程開始')).toBeNull();
  await act(async () => fireEvent.press(view.getByText('開啟網頁版登入')));
  expect(open).toHaveBeenCalledWith('https://nuni.tw/login?returnUrl=%2Fclassroom%2Faccount');
  expect(mockAuth.signIn).not.toHaveBeenCalled();
  mockAuth.session = principal;
  view.rerender(<NuniWorkspaceScreen route={route} />);
  expect(view.getByRole('tab', { name: '帳號' }).props.accessibilityState.selected).toBe(true);
  expect(await view.findByText(/目前沒有學校資格紀錄/)).toBeTruthy();
});

test.each([undefined, 'attendance'] as const)('successful native login returns to the originating TronClass screen (%s), while cancellation stays at login', async (tab) => {
  jest.mocked(isTronClassDataFetchEnabled).mockReturnValue(true);
  type Routes = Pick<PreAuthStackParamList, 'NuniWorkspace' | 'TronClassWorkspace'>;
  const Stack = createNativeStackNavigator<Routes>();
  const navigation = createNavigationContainerRef<Routes>();
  const view = render(
    <NavigationContainer ref={navigation}>
      <Stack.Navigator id={undefined} screenOptions={{ headerShown: false }}>
        <Stack.Screen name="TronClassWorkspace" initialParams={tab ? { tab } : undefined}>{() => null}</Stack.Screen>
        <Stack.Screen name="NuniWorkspace" component={NuniWorkspaceScreen} />
      </Stack.Navigator>
    </NavigationContainer>,
  );
  await waitFor(() => expect(navigation.isReady()).toBe(true));
  const origin = navigation.getCurrentRoute()?.key;
  act(() => navigation.navigate('NuniWorkspace', { returnTo: 'TronClassWorkspace', ...(tab && { tronClassTab: tab }) }));
  expect(view.getByText('靜宜玩課雲')).toBeTruthy();
  await act(async () => fireEvent.press(view.getByText('使用 Google 繼續')));
  expect(navigation.getCurrentRoute()?.name).toBe('NuniWorkspace');
  mockAuth.signIn.mockImplementationOnce(async () => {
    mockAuth.session = principal;
    return 'signed-in';
  });
  await act(async () => fireEvent.press(view.getByText('使用 Google 繼續')));
  await waitFor(() => expect(navigation.getCurrentRoute()).toMatchObject({ key: origin, name: 'TronClassWorkspace' }));
  expect(navigation.getCurrentRoute()?.params).toEqual(tab ? { tab: 'attendance' } : undefined);
  expect(navigation.canGoBack()).toBe(false);
  expect(mockAuth.request).not.toHaveBeenCalled();
});

test('attendance login without an originating route resumes the native workspace with only the tab', async () => {
  jest.mocked(isTronClassDataFetchEnabled).mockReturnValue(true);
  type Routes = Pick<PreAuthStackParamList, 'NuniWorkspace' | 'TronClassWorkspace'>;
  const Stack = createNativeStackNavigator<Routes>();
  const navigation = createNavigationContainerRef<Routes>();
  const view = render(<NavigationContainer ref={navigation}>
    <Stack.Navigator id={undefined} screenOptions={{ headerShown: false }}>
      <Stack.Screen name="NuniWorkspace" component={NuniWorkspaceScreen}
        initialParams={{ returnTo: 'TronClassWorkspace', tronClassTab: 'attendance' }} />
      <Stack.Screen name="TronClassWorkspace">{() => null}</Stack.Screen>
    </Stack.Navigator>
  </NavigationContainer>);
  await waitFor(() => expect(navigation.isReady()).toBe(true));
  mockAuth.signIn.mockImplementationOnce(async () => {
    mockAuth.session = principal;
    return 'signed-in';
  });
  await act(async () => fireEvent.press(view.getByText('使用 Google 繼續')));
  await waitFor(() => expect(navigation.getCurrentRoute()?.name).toBe('TronClassWorkspace'));
  expect(navigation.getCurrentRoute()?.params).toEqual({ tab: 'attendance' });
  const login = navigation.getRootState().routes.find((route) => route.name === 'NuniWorkspace');
  expect(login?.params).toEqual({ returnTo: undefined, tronClassTab: undefined });
});

test('the signed-in courses tab offers the Providence connector only when enabled', async () => {
  mockAuth.session = principal;
  const view = render(<NuniWorkspaceScreen />);
  expect(view.queryByText('開啟靜宜玩課雲')).toBeNull();
  jest.mocked(isTronClassDataFetchEnabled).mockReturnValue(true);
  view.rerender(<NuniWorkspaceScreen />);
  expect(view.getByRole('button', { name: '開啟靜宜玩課雲' })).toBeTruthy();
  await view.findByText(/目前沒有學校資格紀錄/, { includeHiddenElements: true });
});

test('real navigation reopens the named tab on the existing route without retaining an old course target', async () => {
  mockAuth.session = principal;
  const Stack = createNativeStackNavigator<Pick<PreAuthStackParamList, 'NuniWorkspace'>>();
  const navigation = createNavigationContainerRef<Pick<PreAuthStackParamList, 'NuniWorkspace'>>();
  const unhandled = jest.fn();
  const view = render(
    <NavigationContainer ref={navigation} onUnhandledAction={unhandled}>
      <Stack.Navigator id={undefined} screenOptions={{ headerShown: false }}>
        <Stack.Screen name="NuniWorkspace" component={NuniWorkspaceScreen} />
      </Stack.Navigator>
    </NavigationContainer>,
  );
  await waitFor(() => expect(navigation.isReady()).toBe(true));
  act(() => navigation.navigate('NuniWorkspace', {
    tab: 'courses', workspaceId: 'cw_previous', assignmentId: 'cwa_previous',
  }));
  expect(view.getByText('workspace:cw_previous')).toBeTruthy();
  const originalRoute = navigation.getCurrentRoute()?.key;
  fireEvent.changeText(view.getByTestId('course-draft'), '保留原課程的輸入');
  fireEvent.press(view.getByRole('tab', { name: '店家' }));
  expect(view.getByRole('tab', { name: '店家' }).props.accessibilityState.selected).toBe(true);
  act(() => {
    expect(safeNavigate(navigation, 'NuniWorkspace', { tab: 'courses' })).toBe(true);
  });
  expect(navigation.getCurrentRoute()).toMatchObject({ key: originalRoute, params: { tab: 'courses' } });
  expect(navigation.getCurrentRoute()?.params).toEqual({ tab: 'courses' });
  expect(view.getByRole('tab', { name: '課程' }).props.accessibilityState.selected).toBe(true);
  expect(view.queryByText('workspace:cw_previous')).toBeNull();
  expect(view.queryByText('assignment:cwa_previous')).toBeNull();
  expect(view.getByTestId('course-draft').props.value).toBe('保留原課程的輸入');
  expect(unhandled).not.toHaveBeenCalled();
  expect(mockAuth.request.mock.calls.filter((call) => call[2])).toEqual([]);
});

test('shows every membership state without converting it into a global teacher or administrator role', async () => {
  mockAuth.session = principal;
  mockAuth.request.mockResolvedValue({
    memberships: ['pending', 'verified', 'rejected', 'revoked'].map(membership),
  });
  const view = render(<NuniWorkspaceScreen />);
  fireEvent.press(view.getByRole('tab', { name: '帳號' }));
  await view.findByText('已驗證');
  for (const label of ['待驗證', '已驗證', '未通過', '已撤銷'])
    expect(view.getByText(label)).toBeTruthy();
  expect(view.queryByText('開啟網頁管理工作台')).toBeNull();
  expect(view.queryByRole('button', { name: '查閱操作紀錄' })).toBeNull();
  expect(mockAuth.request).toHaveBeenCalledWith('memberships', 'account-a');
});

test('a failed membership read offers retry without reporting no qualifications', async () => {
  mockAuth.session = principal;
  mockAuth.request.mockRejectedValueOnce(new Error('offline'));
  const view = render(<NuniWorkspaceScreen />);
  fireEvent.press(view.getByRole('tab', { name: '帳號' }));
  await view.findByText('目前無法確認學校資格，請重新讀取。');
  expect(view.queryByText(/目前沒有學校資格紀錄/)).toBeNull();
  expect(view.getByLabelText('學校配發信箱').props.editable).toBe(false);
  expect(view.getByRole('button', { name: '申請學校資格' })).toBeDisabled();
  await act(async () => fireEvent.press(view.getByText('重新讀取學校資格')));
  expect(view.getByText(/目前沒有學校資格紀錄/)).toBeTruthy();
});

test('a delayed response from an old account cannot replace the new account membership', async () => {
  mockAuth.session = principal;
  let finish!: (value: unknown) => void;
  mockAuth.request.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  const view = render(<NuniWorkspaceScreen />);
  mockAuth.session = { ...principal, platformAccountId: 'pa_other', context: 'account-b' };
  mockAuth.request.mockResolvedValue({ memberships: [membership('verified')] });
  view.rerender(<NuniWorkspaceScreen />);
  fireEvent.press(view.getByRole('tab', { name: '帳號' }));
  await view.findByText('學校-verified');
  await act(async () => finish({ memberships: [membership('pending')] }));
  expect(view.queryByText('學校-pending')).toBeNull();
  expect(view.getByText('學校-verified')).toBeTruthy();
});

test('logout hides data immediately and retries an unconfirmed server logout', async () => {
  mockAuth.session = principal;
  let finish!: () => void;
  mockAuth.logout.mockImplementationOnce(
    () =>
      new Promise<void>((resolve) => {
        finish = resolve;
      }),
  );
  const view = render(<NuniWorkspaceScreen />);
  fireEvent.press(view.getByRole('tab', { name: '帳號' }));
  await view.findByText('登出帳號');
  fireEvent.press(view.getByText('登出帳號'));
  expect(view.queryByTestId('course-draft')).toBeNull();
  expect(view.queryByText('我的店家資料')).toBeNull();
  Object.assign(mockAuth, { session: null, pendingLogout: true, error: '無法完成登出' });
  await act(async () => finish());
  view.rerender(<NuniWorkspaceScreen />);
  await act(async () => fireEvent.press(view.getByText('重試登出')));
  expect(mockAuth.logout).toHaveBeenCalledTimes(2);
  expect(view.queryByText('使用 Google 繼續')).toBeNull();
});

test('logout starts before slow storage cleanup and reports its failure only after auth revocation', async () => {
  mockAuth.session = principal;
  let rejectCleanup!: (error: Error) => void;
  mockClearFoodPending.mockImplementationOnce(
    () =>
      new Promise<void>((_resolve, reject) => {
        rejectCleanup = reject;
      }),
  );
  mockAuth.logout.mockImplementation(async () => {
    mockAuth.session = null;
  });
  const view = render(<NuniWorkspaceScreen />);
  fireEvent.press(view.getByRole('tab', { name: '帳號' }));
  await view.findByText('登出帳號');
  fireEvent.press(view.getByText('登出帳號'));
  expect(mockAuth.logout).toHaveBeenCalledTimes(1);
  expect(mockClearFoodPending).toHaveBeenCalledWith(principal.platformAccountId);
  expect(view.queryByTestId('course-draft')).toBeNull();
  await act(async () => rejectCleanup(new Error('keychain unavailable')));
  expect(view.getByRole('alert')).toHaveTextContent(/未能清除裝置上的訂餐重試紀錄/);
  expect(mockAuth.logout).toHaveBeenCalledTimes(1);
  expect(mockClearFoodPending).toHaveBeenCalledTimes(1);
});

test.each([
  {
    session: { ...principal, platformAccountId: 'pa_other', context: 'other-login' },
    logoutFails: true,
  },
  { session: { ...principal, context: 'same-account-new-login' }, logoutFails: false },
])(
  'late logout results and cleanup failure cannot mask a new session: %p',
  async ({ session: newSession, logoutFails }) => {
    mockAuth.session = principal;
    let finishLogout!: () => void;
    let rejectCleanup!: (error: Error) => void;
    mockAuth.logout.mockImplementationOnce(
      () =>
        new Promise<void>((resolve, reject) => {
          finishLogout = () => (logoutFails ? reject(new Error('old logout failed')) : resolve());
        }),
    );
    mockClearFoodPending.mockImplementationOnce(
      () =>
        new Promise<void>((_resolve, reject) => {
          rejectCleanup = reject;
        }),
    );
    const view = render(<NuniWorkspaceScreen />);
    fireEvent.press(view.getByRole('tab', { name: '帳號' }));
    await view.findByText('登出帳號');
    fireEvent.press(view.getByText('登出帳號'));
    mockAuth.session = newSession;
    view.rerender(<NuniWorkspaceScreen />);
    expect(view.getByTestId('course-draft').props.value).toBe('');
    await act(async () => {
      rejectCleanup(new Error('old cleanup failed'));
      finishLogout();
    });
    expect(view.getByTestId('course-draft')).toBeTruthy();
    expect(view.queryByRole('alert')).toBeNull();
  },
);

test('background cleanup after a confirmed identity leave cannot report failure on another account', async () => {
  mockAuth.session = principal;
  let rejectCleanup!: (error: Error) => void;
  mockClearFoodPending.mockImplementationOnce(
    () =>
      new Promise<void>((_resolve, reject) => {
        rejectCleanup = reject;
      }),
  );
  const view = render(<NuniWorkspaceScreen />);
  mockAuth.pendingLogout = true;
  view.rerender(<NuniWorkspaceScreen />);
  expect(mockClearFoodPending).toHaveBeenCalledWith(principal.platformAccountId);
  mockAuth.pendingLogout = false;
  mockAuth.session = { ...principal, platformAccountId: 'pa_other', context: 'other-login' };
  view.rerender(<NuniWorkspaceScreen />);
  await act(async () => rejectCleanup(new Error('old cleanup failed')));
  expect(view.getByTestId('course-draft')).toBeTruthy();
  expect(view.queryByRole('alert')).toBeNull();
});

test('late cleanup rejection after unmount is handled', async () => {
  mockAuth.session = principal;
  let rejectCleanup!: (error: Error) => void;
  mockClearFoodPending.mockImplementationOnce(
    () =>
      new Promise<void>((_resolve, reject) => {
        rejectCleanup = reject;
      }),
  );
  const view = render(<NuniWorkspaceScreen />);
  mockAuth.pendingLogout = true;
  view.rerender(<NuniWorkspaceScreen />);
  view.unmount();
  await act(async () => rejectCleanup(new Error('unmounted cleanup failed')));
});

const membershipReceipt = {
  membershipId: 'pm_11111111-1111-4111-8111-111111111111',
  tenantId: 'school-one',
  state: 'pending',
  created: true,
};

test('membership requests send only normalized school email and report the confirmed server state', async () => {
  mockAuth.session = principal;
  mockAuth.request.mockImplementation(async (_path: string, _context: string, input: unknown) =>
    input ? membershipReceipt : { memberships: [] },
  );
  const view = render(<NuniWorkspaceScreen />);
  fireEvent.press(view.getByRole('tab', { name: '帳號' }));
  await view.findByText(/目前沒有學校資格紀錄/);
  fireEvent.changeText(view.getByLabelText('學校配發信箱'), ' Student@School.edu.tw ');
  await act(async () => fireEvent.press(view.getByRole('button', { name: '申請學校資格' })));
  expect(mockAuth.request).toHaveBeenCalledWith('memberships', 'account-a', {
    claimedEmail: 'student@school.edu.tw',
  });
  expect(view.getByText(/申請已收件，等待學校驗證/)).toBeTruthy();
  expect(view.getByLabelText('學校配發信箱').props.value).toBe('');
});

test('an unknown membership result locks the original payload and retries without granting a role', async () => {
  mockAuth.session = principal;
  let submissions = 0;
  mockAuth.request.mockImplementation(async (_path: string, _context: string, input: unknown) => {
    if (!input) return { memberships: [] };
    if (++submissions === 1) throw new Error('connection lost');
    return { ...membershipReceipt, created: false, state: 'verified' };
  });
  const view = render(<NuniWorkspaceScreen />);
  fireEvent.press(view.getByRole('tab', { name: '帳號' }));
  await view.findByText(/目前沒有學校資格紀錄/);
  fireEvent.changeText(view.getByLabelText('學校配發信箱'), 'Student@School.edu.tw');
  await act(async () => fireEvent.press(view.getByRole('button', { name: '申請學校資格' })));
  expect(view.getByLabelText('學校配發信箱').props.editable).toBe(false);
  expect(view.queryByText(/申請已收件/)).toBeNull();
  await act(async () => fireEvent.press(view.getByRole('button', { name: '重試確認申請' })));
  const writes = mockAuth.request.mock.calls.filter((call: unknown[]) => call[2]);
  expect(writes).toHaveLength(2);
  expect(writes[0]).toEqual(writes[1]);
  expect(view.getByText(/這所學校已有資格紀錄：已驗證/)).toBeTruthy();
  expect(view.queryByText(/申請已收件/)).toBeNull();
  expect(view.queryByText('開啟網頁管理工作台')).toBeNull();
  expect(view.getByLabelText('學校配發信箱').props.editable).toBe(true);
});

test('an unmatched school email is a rejected request that can be corrected', async () => {
  mockAuth.session = principal;
  mockAuth.request.mockImplementation(async (_path: string, _context: string, input: unknown) => {
    if (!input) return { memberships: [] };
    throw new NuniError(400, 'MEMBERSHIP_CLAIM_INVALID');
  });
  const view = render(<NuniWorkspaceScreen />);
  fireEvent.press(view.getByRole('tab', { name: '帳號' }));
  await view.findByText(/目前沒有學校資格紀錄/);
  fireEvent.changeText(view.getByLabelText('學校配發信箱'), 'wrong@example.com');
  await act(async () => fireEvent.press(view.getByRole('button', { name: '申請學校資格' })));
  expect(view.getByText(/這個信箱無法對應目前合作的學校/)).toBeTruthy();
  expect(view.getByLabelText('學校配發信箱').props.editable).toBe(true);
  expect(view.queryByText('重試確認申請')).toBeNull();
});

test('membership lookup in progress disables applications without discarding an existing draft', async () => {
  mockAuth.session = principal;
  let finish!: (value: unknown) => void;
  mockAuth.request.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  const view = render(<NuniWorkspaceScreen />);
  fireEvent.press(view.getByRole('tab', { name: '帳號' }));
  expect(view.getByLabelText('學校配發信箱').props.editable).toBe(false);
  expect(view.getByRole('button', { name: '申請學校資格' })).toBeDisabled();
  await act(async () => finish({ memberships: [] }));
  expect(view.getByLabelText('學校配發信箱').props.editable).toBe(true);
});

test('retains only same-account drafts across a masked revalidation with a new request context', async () => {
  mockAuth.session = principal;
  const view = render(<NuniWorkspaceScreen />);
  fireEvent.changeText(view.getByTestId('course-draft'), '暫時切出去查資料');
  fireEvent.press(view.getByRole('tab', { name: '帳號' }));
  await view.findByText(/目前沒有學校資格紀錄/);
  fireEvent.changeText(view.getByLabelText('學校配發信箱'), 'me@school.edu.tw');
  Object.assign(mockAuth, { session: null, loading: true });
  view.rerender(<NuniWorkspaceScreen />);
  expect(view.queryByTestId('course-draft')).toBeNull();
  expect(view.queryByLabelText('學校配發信箱')).toBeNull();
  Object.assign(mockAuth, {
    session: { ...principal, context: 'account-a-rechecked' },
    loading: false,
  });
  view.rerender(<NuniWorkspaceScreen />);
  await view.findByText(/目前沒有學校資格紀錄/);
  expect(view.getByLabelText('學校配發信箱').props.value).toBe('me@school.edu.tw');
  expect(mockAuth.request).toHaveBeenCalledWith('memberships', 'account-a-rechecked');
  fireEvent.press(view.getByRole('tab', { name: '課程' }));
  expect(view.getByTestId('course-draft').props.value).toBe('暫時切出去查資料');
});

test('keeps the Web recovery entry usable when native session validation repeatedly fails', async () => {
  mockAuth.error = '無法確認登入狀態，請重新連線後再試。';
  mockCapability.mockReturnValue({ available: false, reason: 'unsupported-platform' });
  const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
  const view = render(<NuniWorkspaceScreen />);
  await act(async () => fireEvent.press(view.getByText('重新確認登入狀態')));
  await act(async () => fireEvent.press(view.getByText('開啟網頁版登入')));
  expect(open).toHaveBeenCalledWith('https://nuni.tw/login');
  expect(mockAuth.signIn).not.toHaveBeenCalled();
});

test('a pending school application keeps its exact email after same-account revalidation', async () => {
  mockAuth.session = principal;
  mockAuth.request.mockImplementation(async (_path, _context, input) => {
    if (input) throw new Error('unknown receipt');
    return { memberships: [] };
  });
  const view = render(<NuniWorkspaceScreen />);
  fireEvent.press(view.getByRole('tab', { name: '帳號' }));
  await view.findByText(/目前沒有學校資格紀錄/);
  fireEvent.changeText(view.getByLabelText('學校配發信箱'), ' Original@School.edu.tw ');
  await act(async () => fireEvent.press(view.getByRole('button', { name: '申請學校資格' })));
  Object.assign(mockAuth, { session: null, loading: true });
  view.rerender(<NuniWorkspaceScreen />);
  Object.assign(mockAuth, { session: { ...principal, context: 'rechecked' }, loading: false });
  view.rerender(<NuniWorkspaceScreen />);
  await view.findByText(/目前沒有學校資格紀錄/);
  expect(view.getByLabelText('學校配發信箱').props.editable).toBe(false);
  await act(async () => fireEvent.press(view.getByRole('button', { name: '重試確認申請' })));
  const writes = mockAuth.request.mock.calls.filter((call) => call[2]);
  expect(writes).toHaveLength(2);
  expect(writes[1][2]).toEqual(writes[0][2]);
  expect(writes[1][1]).toBe('rechecked');
});

test('an uncertain school application cannot be edited after a later rejected retry', async () => {
  mockAuth.session = principal;
  let submitted = 0;
  mockAuth.request.mockImplementation(async (_path, _context, input) => {
    if (input) throw new NuniError(++submitted === 1 ? 503 : 404, 'UNAVAILABLE');
    return { memberships: [] };
  });
  const view = render(<NuniWorkspaceScreen />);
  fireEvent.press(view.getByRole('tab', { name: '帳號' }));
  await view.findByText(/目前沒有學校資格紀錄/);
  fireEvent.changeText(view.getByLabelText('學校配發信箱'), 'original@school.edu.tw');
  await act(async () => fireEvent.press(view.getByRole('button', { name: '申請學校資格' })));
  await act(async () => fireEvent.press(view.getByRole('button', { name: '重試確認申請' })));
  expect(view.getByLabelText('學校配發信箱').props.editable).toBe(false);
  expect(view.getByRole('button', { name: '重試確認申請' })).toBeTruthy();
  const writes = mockAuth.request.mock.calls.filter((call) => call[2]);
  expect(writes[1][2]).toEqual(writes[0][2]);
});

test('explicit logout drops same-account drafts before that account signs in again', async () => {
  mockAuth.session = principal;
  const view = render(<NuniWorkspaceScreen />);
  fireEvent.changeText(view.getByTestId('course-draft'), '登出前的草稿');
  fireEvent.press(view.getByRole('tab', { name: '帳號' }));
  await view.findByText('登出帳號');
  mockAuth.logout.mockImplementation(async () => {
    Object.assign(mockAuth, { session: null, loading: false });
  });
  await act(async () => fireEvent.press(view.getByText('登出帳號')));
  mockAuth.session = { ...principal, context: 'same-account-new-login' };
  view.rerender(<NuniWorkspaceScreen />);
  expect(view.getByTestId('course-draft').props.value).toBe('');
});

test('forwards class-workspace and assignment ids into the courses tab', () => {
  mockAuth.session = principal;
  const view = render(
    <NuniWorkspaceScreen
      route={{
        params: {
          tab: 'courses',
          workspaceId: 'cw_11111111-1111-4111-8111-111111111111',
          assignmentId: 'cwa_22222222-2222-4222-8222-222222222222',
        },
      }}
    />,
  );
  expect(view.getByText('workspace:cw_11111111-1111-4111-8111-111111111111')).toBeTruthy();
  expect(view.getByText('assignment:cwa_22222222-2222-4222-8222-222222222222')).toBeTruthy();
});

test('forwards materialId into the courses tab without dropping assignment deep links', () => {
  mockAuth.session = principal;
  const view = render(
    <NuniWorkspaceScreen
      route={{
        params: {
          tab: 'courses',
          workspaceId: 'cw_11111111-1111-4111-8111-111111111111',
          assignmentId: 'cwa_22222222-2222-4222-8222-222222222222',
          materialId: 'cwm_66666666-6666-4666-8666-000000000180',
        },
      }}
    />,
  );
  expect(view.getByText('workspace:cw_11111111-1111-4111-8111-111111111111')).toBeTruthy();
  expect(view.getByText('assignment:cwa_22222222-2222-4222-8222-222222222222')).toBeTruthy();
  expect(view.getByText('material:cwm_66666666-6666-4666-8666-000000000180')).toBeTruthy();
});

test('restaurant entry selects food and retains its retry intent through temporary validation only', async () => {
  mockAuth.session = principal;
  const view = render(<NuniWorkspaceScreen route={{ params: { tab: 'food' } }} />);
  const input = await view.findByTestId('food-intent');
  fireEvent.changeText(input, 'same-order-key');
  mockAuth.session = null;
  mockAuth.error = 'temporary';
  view.rerender(<NuniWorkspaceScreen route={{ params: { tab: 'food' } }} />);
  expect(view.queryByTestId('food-intent')).toBeNull();
  mockAuth.error = '';
  mockAuth.session = { ...principal, context: 'renewed' };
  view.rerender(<NuniWorkspaceScreen route={{ params: { tab: 'food' } }} />);
  expect((await view.findByTestId('food-intent')).props.value).toBe('same-order-key');
  mockAuth.pendingLogout = true;
  view.rerender(<NuniWorkspaceScreen route={{ params: { tab: 'food' } }} />);
  mockAuth.pendingLogout = false;
  mockAuth.session = { ...principal, platformAccountId: 'pa-new', context: 'new' };
  view.rerender(<NuniWorkspaceScreen route={{ params: { tab: 'food' } }} />);
  expect((await view.findByTestId('food-intent')).props.value).toBe('');
});

test.each([
  ['signed out', { session: null, loading: false, error: '', pendingLogout: false }],
  ['checking account', { session: null, loading: true, error: '', pendingLogout: false }],
  [
    'unconfirmed session',
    { session: null, loading: false, error: '無法確認登入狀態', pendingLogout: false },
  ],
  ['signed in', { session: principal, loading: false, error: '', pendingLogout: false }],
])('identifies the platform account destination even when %s', (_label, state) => {
  Object.assign(mockAuth, state);
  const view = render(<NuniWorkspaceScreen />);
  expect(view.getByTestId('nuni-workspace')).toBeTruthy();
  // A status check that failed must not show a false Google sign-in success.
  if (state.error) {
    expect(view.getByText('目前無法確認登入狀態')).toBeTruthy();
    expect(view.queryByText('登入或建立帳號')).toBeNull();
  }
});

test('keeps the merchant destination through native sign-in', async () => {
  const screen = () => <NuniWorkspaceScreen route={{ params: { tab: 'merchant' } }} />;
  const view = render(screen());
  expect(view.getByText('店家進駐與門市管理')).toBeTruthy();
  expect(view.queryByText('點餐與訂單')).toBeNull();
  expect(mockAuth.request).not.toHaveBeenCalled();
  await act(async () => fireEvent.press(view.getByRole('button', { name: '使用 Google 繼續' })));
  expect(mockAuth.signIn).toHaveBeenCalledTimes(1);
  mockAuth.session = principal;
  view.rerender(screen());
  await view.findByText('我的店家資料');
  expect(view.getByRole('tab', { name: '店家' }).props.accessibilityState.selected).toBe(true);
  expect(view.queryByText('開啟網頁管理工作台')).toBeNull();
});

test('explains the food task and resumes its tab after native sign-in', async () => {
  const screen = () => <NuniWorkspaceScreen route={{ params: { tab: 'food' } }} />;
  const view = render(screen());
  expect(view.getByText('點餐與訂單')).toBeTruthy();
  expect(view.getByText('登入後回到點餐頁；可用服務依店家實際開放狀態顯示。')).toBeTruthy();
  expect(view.queryByText('從你的課程開始')).toBeNull();
  expect(view.queryByText(/學生可加入老師的課程與繳交作業/)).toBeNull();
  expect(mockAuth.request).not.toHaveBeenCalled();
  await act(async () => fireEvent.press(view.getByRole('button', { name: '使用 Google 繼續' })));
  expect(mockAuth.signIn).toHaveBeenCalledTimes(1);
  mockAuth.session = principal;
  view.rerender(screen());
  await view.findByTestId('food-intent');
  expect(view.getByRole('tab', { name: '點餐' }).props.accessibilityState.selected).toBe(true);
});

test.each([{}, { error: '無法確認帳號' }])('preserves merchant intent on browser fallback (%p)', async (change) => {
  Object.assign(mockAuth, change);
  mockCapability.mockReturnValue({ available: false });
  const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
  const view = render(<NuniWorkspaceScreen route={{ params: { tab: 'merchant' } }} />);
  await act(async () => fireEvent.press(view.getByRole('button', { name: '開啟網頁版登入' })));
  expect(open).toHaveBeenCalledWith('https://nuni.tw/merchant');
  expect(mockAuth.signIn).not.toHaveBeenCalled();
});

test.each([{}, { error: '無法確認帳號' }, { pendingLogout: true }])(
  'preserves food intent through the existing browser login contract (%p)',
  async (change) => {
    Object.assign(mockAuth, change);
    mockCapability.mockReturnValue({ available: false });
    const open = jest.spyOn(Linking, 'openURL').mockReset().mockResolvedValue(undefined);
    const view = render(<NuniWorkspaceScreen route={{ params: { tab: 'food' } }} />);
    await act(async () => fireEvent.press(view.getByRole('button', { name: '開啟網頁版登入' })));
    expect(open).toHaveBeenCalledWith('https://nuni.tw/login?returnUrl=%2Ffood');
    expect(open).toHaveBeenCalledTimes(1);
    expect(mockAuth.signIn).not.toHaveBeenCalled();
    expect(mockAuth.request).not.toHaveBeenCalled();
    expect(mockAuth.session).toBeNull();
  },
);

test.each([null, principal])(
  'drops a previous account food intent before opening browser login (%p)',
  async (session) => {
    mockAuth.session = session;
    mockAuth.error = '無法確認帳號';
    mockCapability.mockReturnValue({ available: false });
    const open = jest.spyOn(Linking, 'openURL').mockReset().mockResolvedValue(undefined);
    const view = render(
      <NuniWorkspaceScreen
        route={{ params: { tab: 'food', assistantAccountId: 'pa_previous' } }}
      />,
    );
    await act(async () => fireEvent.press(view.getByRole('button', { name: '開啟網頁版登入' })));
    expect(open).toHaveBeenCalledWith('https://nuni.tw/login');
    expect(open).toHaveBeenCalledTimes(1);
    expect(mockAuth.signIn).not.toHaveBeenCalled();
    expect(mockAuth.request).not.toHaveBeenCalled();
  },
);

test('opens the operator audit log directly and offers the same action after a browser failure', async () => {
  mockAuth.session = { ...principal, isPlatformOperator: true };
  const open = jest.spyOn(Linking, 'openURL')
    .mockReset()
    .mockRejectedValueOnce(new Error('browser unavailable'))
    .mockResolvedValue(undefined);
  const view = render(<NuniWorkspaceScreen />);
  fireEvent.press(view.getByRole('tab', { name: '帳號' }));
  await view.findByText(/目前沒有學校資格紀錄/);
  await act(async () => fireEvent.press(view.getByRole('button', { name: '查閱操作紀錄' })));
  expect(open).toHaveBeenCalledWith('https://nuni.tw/admin#audit');
  expect(view.getByText('無法開啟網頁，請稍後重試。')).toBeTruthy();
  await act(async () => fireEvent.press(view.getByRole('button', { name: '查閱操作紀錄' })));
  expect(open).toHaveBeenCalledTimes(2);
  expect(view.queryByText('無法開啟網頁，請稍後重試。')).toBeNull();
});

test.each(['admitted', 'account-only'])('does not send a second PU verification request for an already verified %s school account', async kind => {
  mockAuth.session = principal;
  const scope = kind === 'admitted' ? await admittedSchool() : (await verifiedSchoolAccount()).scope;
  const view = render(<SchoolSessionOwnerContext.Provider value={scope}><NuniWorkspaceScreen route={{ params: { tab: 'account' } }} /></SchoolSessionOwnerContext.Provider>);
  const button = await view.findByRole('button', { name: '申請其他學校資格' });
  expect(view.getByText('我的帳號')).toBeTruthy();
  fireEvent.changeText(view.getByLabelText('學校配發信箱'), ' Student@PU.EDU.TW ');
  await act(async () => fireEvent.press(button));
  expect(view.getByText('你的靜宜學校帳號已透過 TronClass 驗證，不需要再次申請。')).toBeTruthy();
  expect(mockAuth.request.mock.calls.every(call => call[2] === undefined)).toBe(true);
  mockAuth.request.mockImplementation(async (_path, _context, input) => input ? { membershipId: 'pm_11111111-1111-4111-8111-111111111111', tenantId: 'other-school', state: 'pending', created: true } : { memberships: [] });
  fireEvent.changeText(view.getByLabelText('學校配發信箱'), 'student@other.edu.tw');
  await act(async () => fireEvent.press(view.getByRole('button', { name: '申請其他學校資格' })));
  expect(mockAuth.request).toHaveBeenCalledWith('memberships', principal.context, { claimedEmail: 'student@other.edu.tw' });
});

test.each(['courses', 'food'] as const)('school sign-in from the platform %s entry returns to the requested work', async (tab) => {
  mockBrowsingSchool = { selectionReady: true, schoolId: 'pu', setSelection: mockSetSelection };
  jest.mocked(isTronClassDataFetchEnabled).mockReturnValue(true);
  mockCampusLoginAvailable.mockResolvedValue(true);
  mockAuth.signIn.mockImplementation(async () => {
    const accountId = 'pa_11111111-1111-4111-8111-111111111111';
    mockAuth.session = { ...principal, platformAccountId: accountId, expiresAt: Date.now() + 60_000 };
    mockAuth.request.mockImplementation(async (path: string) => path === 'account-links/google/status'
      ? { platformAccountId: accountId, currentMethod: 'tronclass', methods: ['tronclass'], googleLink: 'available' }
      : { memberships: [] });
    return 'signed-in';
  });
  type Routes = Pick<PreAuthStackParamList, 'NuniWorkspace' | 'TronClassWorkspace'>;
  const Stack = createNativeStackNavigator<Routes>();
  const navigation = createNavigationContainerRef<Routes>();
  const view = render(
    <NavigationContainer ref={navigation}>
      <Stack.Navigator id={undefined} screenOptions={{ headerShown: false }}>
        <Stack.Screen name="NuniWorkspace" component={NuniWorkspaceScreen} initialParams={{ tab }} />
        <Stack.Screen name="TronClassWorkspace">{() => null}</Stack.Screen>
      </Stack.Navigator>
    </NavigationContainer>,
  );
  const submit = await view.findByRole('button', { name: '使用 TronClass 登入' });
  fireEvent.changeText(view.getByLabelText('TronClass 帳號'), 'student');
  fireEvent.changeText(view.getByLabelText('TronClass 密碼'), 'test-password');
  fireEvent.press(view.getByRole('checkbox'));
  await act(async () => fireEvent.press(submit));
  expect(mockAuth.signIn).toHaveBeenCalledWith({ account: 'student', password: 'test-password', consent: true });
  if (tab === 'courses') {
    await waitFor(() => expect(navigation.getCurrentRoute()?.name).toBe('TronClassWorkspace'));
  } else {
    await view.findByTestId('food-intent');
    expect(navigation.getCurrentRoute()?.name).toBe('NuniWorkspace');
    fireEvent.press(view.getByLabelText('帳號'));
    expect(await view.findByRole('button', { name: '綁定 Google 帳號' })).toBeTruthy();
  }
});

test.each([null, 'pu'])('uses primary TronClass login from workspace with selected campus %p', async schoolId => {
  mockBrowsingSchool = { selectionReady: true, schoolId, setSelection: mockSetSelection };
  jest.mocked(isTronClassDataFetchEnabled).mockReturnValue(true);
  mockCampusLoginAvailable.mockResolvedValue(true);
  mockAuth.signIn.mockResolvedValue('signed-in');
  const view = render(<NuniWorkspaceScreen />);
  const submit = await view.findByRole('button', { name: '使用 TronClass 登入' });
  expect(submit).toBeDisabled();
  const checkbox = view.getByRole('checkbox');
  fireEvent.changeText(view.getByLabelText('TronClass 帳號'), 'student-fixture');
  fireEvent.changeText(view.getByLabelText('TronClass 密碼'), 'fixture-password');
  fireEvent.press(checkbox);
  fireEvent.changeText(view.getByLabelText('TronClass 帳號'), 'corrected-account');
  expect(submit).toBeDisabled();
  fireEvent.press(checkbox);
  await act(async () => fireEvent.press(submit));
  expect(mockAuth.signIn).toHaveBeenCalledWith({ account: 'corrected-account', password: 'fixture-password', consent: true });
  if (schoolId) expect(mockSetSelection).not.toHaveBeenCalled();
  else expect(mockSetSelection).toHaveBeenCalledWith({ schoolId: 'pu', code: 'PU' });
});

test('retains a newly selected campus if it changes during primary sign-in', async () => {
  jest.mocked(isTronClassDataFetchEnabled).mockReturnValue(true);
  mockCampusLoginAvailable.mockResolvedValue(true);
  mockBrowsingSchool = { selectionReady: true, schoolId: null, setSelection: mockSetSelection };
  let finish!: () => void;
  mockAuth.signIn.mockReturnValue(new Promise<string>(resolve => { finish = () => resolve('signed-in'); }));
  const view = render(<NuniWorkspaceScreen />);
  const submit = await view.findByRole('button', { name: '使用 TronClass 登入' });
  fireEvent.changeText(view.getByLabelText('TronClass 帳號'), 'student-fixture');
  fireEvent.changeText(view.getByLabelText('TronClass 密碼'), 'fixture-password');
  fireEvent.press(view.getByRole('checkbox'));
  fireEvent.press(submit);
  mockBrowsingSchool = { ...mockBrowsingSchool, schoolId: 'nthu' };
  view.rerender(<NuniWorkspaceScreen />);
  await act(async () => finish());
  expect(mockSetSelection).not.toHaveBeenCalled();
});
