import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import LoginPage from './page';
import {
  SCHOOL_LOGIN_GENERIC_ERROR,
  SchoolLoginHttpError,
  TEACHER_LMS_UNAVAILABLE_CODE,
  TEACHER_LMS_UNAVAILABLE_COPY,
} from '@/lib/schoolLoginErrorCopy';
import {
  isPuEcampusDataFetchEnabled,
  PU_ECAMPUS_DATA_PAUSED_CODE,
  PU_ECAMPUS_DATA_PAUSED_MESSAGE,
} from '@campus/shared/src/puEcampusDataPolicy';
import { STUDENT_ID_PREPARING_COPY } from '@/lib/signInOptions';
import { loginHref } from '@/lib/navigation';
import { useContext, useLayoutEffect } from 'react';
import { SchoolSessionNoticeProvider, useSchoolSessionNoticePublisher } from '@/components/SchoolSessionNotice';
import { SchoolSessionSignInPublisherContext } from '@/components/SchoolSessionSettling';

// The closed-login copy is one status: a title plus the import action (no explanatory paragraph).
function expectSchoolLoginClosed() {
  const title = screen.getByRole('heading', { name: 'TronClass 登入目前未開放' });
  const status = title.closest('[role="status"]')!;
  expect(status.textContent).toBe('TronClass 登入目前未開放匯入課表或成績');
  expect(status.textContent).not.toContain('你原本要開啟的頁面已保留');
  expect(title.closest('[data-kind]')?.getAttribute('data-kind')).toBe('unavailable');
}
// The not-open copy leads with its fact as the state title.
const NOT_OPEN_TITLE = STUDENT_ID_PREPARING_COPY.slice(0, STUDENT_ID_PREPARING_COPY.indexOf('。'));
function notOpenState() {
  return screen.queryByRole('heading', { name: NOT_OPEN_TITLE });
}
const { replace, signIn, state } = vi.hoisted(() => ({
  replace: vi.fn(),
  signIn: vi.fn(),
  state: {
    params: new URLSearchParams('returnUrl=%2Fgrades%3Ftab%3Dsemester'),
    user: { uid: 'one' } as { uid: string } | null,
    studentId: false,
    tronClassWorkspace: false,
    campusAccountLogin: false,
    loading: false,
    optionsLoading: false,
    optionsError: false,
    retryOptions: vi.fn(),
    selectedSchoolId: null as string | null,
    selectedNameOverride: '',
    catalogStatus: 'ready',
    schoolDirectoryLoading: false,
    requestedUnavailable: false,
    emulator: false,
    selectSchool: vi.fn(),
    platformSession: null as { platformAccountId: string } | null,
    platformLoading: false,
    platformError: '',
    platformPendingLogout: false,
  },
}));
vi.mock('@campus/shared/src/puEcampusDataPolicy', async (original) => ({
  ...(await original<typeof import('@campus/shared/src/puEcampusDataPolicy')>()),
  isPuEcampusDataFetchEnabled: vi.fn(),
}));
vi.mock('next/navigation', () => ({
  usePathname: () => '/login',
  useRouter: () => ({ replace }),
  useSearchParams: () => state.params,
}));
vi.mock('@/components/AppHeader', () => ({ AppHeader: () => <header>nuni</header> }));
vi.mock('@/components/NuniSignIn', async (original) => ({
  ...(await original<typeof import('@/components/NuniSignIn')>()),
  NuniSignIn: ({
    returnUrl,
    disabled,
    onStart,
    campusLoginAvailable,
  }: {
    campusLoginAvailable?: boolean;
    returnUrl: string;
    disabled: boolean;
    onStart: () => boolean;
  }) => (
    <section data-testid="platform-sign-in" data-return-url={returnUrl} data-campus-login={campusLoginAvailable}>
      課程與跨校交流
      <button disabled={disabled} onClick={onStart}>
        使用 Google 帳號繼續
      </button>
    </section>
  ),
}));
vi.mock('@/components/PWAInstallBanner', () => ({ PWAInstallBanner: () => null }));
vi.mock('@/components/AuthGuard', () => ({
  useAuth: () => ({ user: state.user, loading: state.loading }),
}));
vi.mock('@/features/nuni/Session', async (original) => ({
  ...(await original<typeof import('@/features/nuni/Session')>()),
  useNuniSession: () => ({
    session: state.platformSession,
    loading: state.platformLoading,
    error: state.platformError,
    pendingLogout: state.platformPendingLogout,
  }),
}));
vi.mock('@/features/auth/client', () => ({
  isFirebaseConfigured: () => true,
  isEmulatorTestEnv: () => state.emulator,
  signInWithPuStudentId: signIn,
}));
const { schools } = vi.hoisted(() => ({
  schools: [
    { id: 'pu', name: '靜宜大學' },
    { id: 'ntu', name: '國立臺灣大學' },
    { id: 'fju', name: '輔仁大學' },
    { id: 'ttu', name: '大同大學' },
  ],
}));
vi.mock('@/components/SelectedSchoolProvider', () => ({
  useOptionalSelectedSchool: () => ({
    selectedSchoolId: state.selectedSchoolId,
    selectedSchool: state.selectedNameOverride
      ? { id: state.selectedSchoolId, name: state.selectedNameOverride }
      : schools.find(({ id }) => id === state.selectedSchoolId) ?? null,
    loading: state.schoolDirectoryLoading,
    catalogStatus: state.catalogStatus,
    requestedUnavailable: state.requestedUnavailable,
    selectSchool: state.selectSchool,
    schools,
  }),
}));
vi.mock('@/lib/signInOptions', async (original) => ({
  ...(await original<typeof import('@/lib/signInOptions')>()),
  useSignInOptions: (schoolId?: string | null, ready = true) => ({
    google: true,
    studentId: ready && state.studentId && schoolId !== 'ntu',
    tronClassWorkspace: state.tronClassWorkspace,
    campusAccountLogin: state.campusAccountLogin,
    loading: state.optionsLoading || !ready,
    error: state.optionsError,
    retry: state.retryOptions,
  }),
}));
beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(isPuEcampusDataFetchEnabled).mockReturnValue(true);
  state.params = new URLSearchParams('returnUrl=%2Fgrades%3Ftab%3Dsemester');
  state.user = { uid: 'one' };
  state.studentId = false;
  state.tronClassWorkspace = false;
  state.campusAccountLogin = false;
  state.loading = false;
  state.optionsLoading = false;
  state.optionsError = false;
  state.selectedSchoolId = null;
  state.schoolDirectoryLoading = false;
  state.selectedNameOverride = '';
  state.catalogStatus = 'ready';
  state.requestedUnavailable = false;
  state.emulator = false;
  state.platformSession = null;
  state.platformLoading = false;
  state.platformError = '';
  state.platformPendingLogout = false;
  signIn.mockResolvedValue({ uid: 'one' });
  vi.stubGlobal('location', { ...window.location, replace });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.useRealTimers();
});
it('signs in the development emulator fixture through the normal SDK path without prefilling school fields', async () => {
  vi.stubEnv('NODE_ENV', 'development');
  state.emulator = true;
  state.user = null;
  state.studentId = true;
  state.selectedSchoolId = 'pu';
  state.params = new URLSearchParams({ returnUrl: '/tronclass' });
  render(<LoginPage />);
  expect((screen.getByLabelText('帳號') as HTMLInputElement).value).toBe('');
  expect((screen.getByLabelText('密碼') as HTMLInputElement).value).toBe('');
  fireEvent.click(screen.getByRole('button', { name: '使用本機測試學生甲' }));
  await waitFor(() => expect(signIn).toHaveBeenCalledExactlyOnceWith(
    'S0000001', 'campus-test-1234', expect.any(AbortSignal), 'pu',
  ));
  await waitFor(() => expect(replace).toHaveBeenCalledWith('/tronclass'));
});
it.each<[string, boolean]>([
  ['production', true],
  ['development', false],
  ['test', true],
])('does not render a local test login in %s with emulator=%s', (environment, emulator) => {
  vi.stubEnv('NODE_ENV', environment);
  state.emulator = emulator;
  render(<LoginPage />);
  expect(screen.queryByRole('button', { name: '使用本機測試學生甲' })).toBeNull();
  expect(signIn).not.toHaveBeenCalled();
});
it('shows a retryable emulator login error without navigating or filling school credentials', async () => {
  vi.stubEnv('NODE_ENV', 'development');
  state.emulator = true;
  state.user = null;
  state.studentId = true;
  state.params = new URLSearchParams({ returnUrl: '/tronclass' });
  signIn.mockRejectedValueOnce(new Error('local-auth-unavailable'));
  render(<LoginPage />);
  fireEvent.click(screen.getByRole('button', { name: '使用本機測試學生甲' }));
  await waitFor(() => expect(screen.getByRole('alert').textContent).toBe(SCHOOL_LOGIN_GENERIC_ERROR));
  expect(replace).not.toHaveBeenCalled();
  expect((screen.getByRole('button', { name: '使用本機測試學生甲' }) as HTMLButtonElement).disabled).toBe(false);
  expect((screen.getByLabelText('帳號') as HTMLInputElement).value).toBe('');
  expect((screen.getByLabelText('密碼') as HTMLInputElement).value).toBe('');
});
it('states student-id login is not open and never claims direct school-id connection', () => {
  state.user = null;
  state.studentId = false;
  const { container } = render(<LoginPage />);
  expectSchoolLoginClosed();
  expect(screen.getByRole('link', { name: '匯入課表或成績' })).toBeTruthy();
  expect(screen.queryByText('可自行匯入課表、成績與活動')).toBeNull();
  expect(container.textContent).not.toContain('提供學號直接連線');
  expect(container.textContent).not.toContain('直接連線：靜宜大學');
  expect(container.textContent).not.toContain('可連線');
  expect(container.textContent).not.toContain('使用學號連線');
});
it('describes the available school sign-in accurately while preserving the original task', () => {
  state.user = null;
  state.studentId = true;
  const { container } = render(<LoginPage />);
  expect(screen.getByRole('heading', { name: 'TronClass 帳號' })).toBeTruthy();
  expect(screen.queryByText('輸入學號與密碼，完成後返回原本的頁面。')).toBeNull();
  expect(screen.getByRole('button', { name: '登入' })).toBeTruthy();
  expect(container.textContent).not.toContain('學號直接登入目前尚未開放');
  expect(container.textContent).not.toContain('尚未開放學號直接登入');
  expect(screen.queryByTestId('platform-sign-in')).toBeNull();
  expect(signIn).not.toHaveBeenCalled();
});
it('keeps a school return destination during an availability failure instead of offering the wrong account', () => {
  state.user = null;
  state.optionsError = true;
  render(<LoginPage />);
  expect(screen.queryByRole('navigation', { name: '課務導覽' })).toBeNull();
  expect(screen.queryByTestId('platform-sign-in')).toBeNull();
  expect(notOpenState()).toBeNull();
  expect(screen.queryByLabelText('帳號')).toBeNull();
  expect(replace).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '重新確認登入方式' }));
  expect(state.retryOptions).toHaveBeenCalledOnce();
});
it('returns an already signed-in school user to the requested page only when student ID is available', async () => {
  state.user = { uid: 'pu-one' };
  state.studentId = true;
  render(<LoginPage />);
  await waitFor(() => expect(replace).toHaveBeenCalledWith('/grades?tab=semester'));
});
it.each(['', 'schoolId=pu'])(
  'returns home after school sign-in when the login URL has no returnUrl (%s)',
  async (search) => {
    state.user = null;
    state.studentId = true;
    state.params = new URLSearchParams(search);
    state.selectedSchoolId = search.includes('pu') ? 'pu' : null;
    render(<LoginPage />);
    fillSchoolLogin();
    submitSchoolLogin(screen.getByLabelText('帳號').closest('form')!);
    await waitFor(() => expect(replace).toHaveBeenCalledWith('/'));
    expect(replace).toHaveBeenCalledOnce();
  },
);
it('still returns home if campus selection rehydrates while school sign-in is finishing', async () => {
  state.user = null;
  state.studentId = true;
  state.params = new URLSearchParams();
  state.selectedSchoolId = 'pu';
  let finish!: (value: unknown) => void;
  signIn.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  const view = render(<LoginPage />);
  fillSchoolLogin();
  submitSchoolLogin(screen.getByLabelText('帳號').closest('form')!);
  expect(signIn).toHaveBeenCalledOnce();
  state.schoolDirectoryLoading = true;
  state.selectedSchoolId = null;
  view.rerender(<LoginPage />);
  state.schoolDirectoryLoading = false;
  state.selectedSchoolId = 'pu';
  view.rerender(<LoginPage />);
  await act(async () => finish({ uid: 'pu-one' }));
  expect(replace).toHaveBeenCalledOnce();
  expect(replace).toHaveBeenCalledWith('/');
});
it('returns home instead of honoring an off-site returnUrl after school sign-in', async () => {
  state.user = null;
  state.studentId = true;
  state.params = new URLSearchParams({ returnUrl: 'https://evil.test' });
  render(<LoginPage />);
  fillSchoolLogin();
  submitSchoolLogin(screen.getByLabelText('帳號').closest('form')!);
  await waitFor(() => expect(replace).toHaveBeenCalledWith('/'));
  expect(replace.mock.calls.some((call) => String(call[0]).includes('evil.test'))).toBe(false);
});
it('does not show the student-id form when the selected school is ntu', () => {
  state.user = null;
  state.studentId = true;
  state.selectedSchoolId = 'ntu';
  render(<LoginPage />);
  expect(screen.queryByLabelText('帳號')).toBeNull();
  expect(screen.queryByRole('button', { name: '登入' })).toBeNull();
  expect(replace).not.toHaveBeenCalled();
});
it('does not send a Google-only session into a school form that cannot sign in', () => {
  render(<LoginPage />);
  expect(replace).not.toHaveBeenCalled();
  expectSchoolLoginClosed();
  expect(notOpenState()).toBeNull();
  expect(screen.queryByLabelText('帳號')).toBeNull();
  expect(screen.queryByRole('button', { name: '登入' })).toBeNull();
  expect(screen.queryByText('使用靜宜大學學號登入')).toBeNull();
  expect(screen.queryByTestId('platform-sign-in')).toBeNull();
  expect(screen.getByRole('link', { name: '改用一般登入' }).getAttribute('href')).toBe('/login?campus=all');
  expect(screen.getByRole('link', { name: '先逛逛' })).toBeTruthy();
});
it('allows a signed-in user to reconnect to school before returning', async () => {
  state.studentId = true;
  state.params.set('reconnect', 'school');
  render(<LoginPage />);
  expect(replace).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText('帳號'), { target: { value: 'a1234567' } });
  fireEvent.change(screen.getByLabelText('密碼'), { target: { value: 'test-only-password' } });
  acceptSchoolConsent();
  fireEvent.click(screen.getByRole('button', { name: '登入並回到原頁面' }));
  await waitFor(() =>
    expect(signIn).toHaveBeenCalledWith('A1234567', 'test-only-password', expect.any(AbortSignal)),
  );
  await waitFor(() => expect(replace).toHaveBeenCalledWith('/grades?tab=semester'));
  // M03: the confirmed state replaces the form (and its password) while the page leaves.
  expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('校園身分已確認');
  expect(screen.queryByLabelText('密碼')).toBeNull();
});
it('lets a school-only user choose the platform account for a social or classroom task', () => {
  state.params = new URLSearchParams('returnUrl=%2Fsocial');
  render(<LoginPage />);
  expect(replace).not.toHaveBeenCalled();
  expect(screen.getByText('課程與跨校交流')).toBeTruthy();
});
it('offers Google for course feedback while retaining the requested campus and tab', () => {
  state.user = null;
  const destination = '/grades?schoolId=tw-pu&tab=feedback';
  state.params = new URLSearchParams({ returnUrl: destination });
  render(<LoginPage />);
  expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('登入 nuni');
  expect(screen.getByTestId('platform-sign-in').getAttribute('data-return-url')).toBe(destination);
  expect(screen.queryByText('這個頁面要用 TronClass，nuni 帳號無法代替。')).toBeNull();
  expect(replace).not.toHaveBeenCalled();
});

it.each([
  '/orders?campus=pu',
  '/profile/work?schoolId=pu&campus=pu',
  '/profile/saved?campus=pu',
  '/me/workspaces?campus=pu',
  '/school/admin/members?tenantId=school-one',
  '/school/admin/review?tenantId=school-one',
  '/school/admin/records?tenantId=school-two',
  '/school/admin/settings?tenantId=school-two',
  '/student-card?campus=pu',
  '/ai-assistant?campus=pu',
  '/timetable?schoolId=ntu#today',
  '/calendar?campus=nthu#week',
  '/import?schoolId=pu',
  '/dormitory?schoolId=ntu',
  '/food?tenant=pu&order=order-1',
  '/shops?schoolId=pu&campus=nthu',
  '/lost-found?schoolId=pu',
  '/lost-found/platform?schoolId=nthu&mine=1',
  '/lost-found/platform/post?schoolId=pu',
  '/lost-found/platform/plf_11111111-1111-4111-8111-111111111111?schoolId=pu#contact',
  '/grades',
  '/classroom/material-bookmarks?campus=pu',
])('starts the platform task %s with Google while school login is unavailable', (destination) => {
  state.user = null;
  state.params = new URLSearchParams({ returnUrl: destination });
  const { container } = render(<LoginPage />);
  const platform = screen.getByTestId('platform-sign-in');
  const school = container.querySelector('section[aria-label="TronClass 登入"]')!;
  expect(platform.getAttribute('data-return-url')).toBe(destination);
  // No page intro under the title (AGENTS.md).
  expect(screen.queryByText('登入後會返回原本的頁面。')).toBeNull();
  // Figma M02 order: the school account card first, then 使用 Google 登入.
  expect(school.compareDocumentPosition(platform) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(screen.queryByRole('textbox', { name: '帳號' })).toBeNull();
  expect(signIn).not.toHaveBeenCalled();
  expect(replace).not.toHaveBeenCalled();
});
it('keeps Google available when switching work from a campus that also offers TronClass', () => {
  state.user = null;
  state.selectedSchoolId = 'pu';
  state.campusAccountLogin = true;
  const destination = '/profile/work?schoolId=pu&campus=pu';
  state.params = new URL(loginHref(destination), 'https://nuni.test').searchParams;
  render(<LoginPage />);
  expect(screen.getByRole('button', { name: '使用 Google 帳號繼續' })).toBeTruthy();
  expect(screen.getByTestId('platform-sign-in').getAttribute('data-return-url')).toBe(destination);
  expect(screen.queryByRole('link', { name: '改用一般登入' })).toBeNull();
  expect(signIn).not.toHaveBeenCalled();
  expect(replace).not.toHaveBeenCalled();
});

it('keeps Google usable while the separate school-login lookup fails', () => {
  state.user = null;
  state.optionsError = true;
  state.params = new URLSearchParams({ returnUrl: '/calendar?campus=ntu' });
  render(<LoginPage />);
  expect(screen.getByRole('button', { name: '使用 Google 帳號繼續' })).toBeTruthy();
  expect(screen.getByTestId('platform-sign-in').getAttribute('data-return-url')).toBe('/calendar?campus=ntu');
  expect(replace).not.toHaveBeenCalled();
});

it.each([
  { selectedSchoolId: 'pu', available: true, lookupError: false, first: true },
  { selectedSchoolId: 'pu', available: false, lookupError: false, first: false },
  { selectedSchoolId: 'pu', available: true, lookupError: true, first: false },
  { selectedSchoolId: null, available: true, lookupError: false, first: true },
])('shows the school account card before Google on general entry (%o)', ({
  selectedSchoolId, available, lookupError, first,
}) => {
  state.user = null;
  state.studentId = available;
  state.selectedSchoolId = selectedSchoolId;
  state.optionsError = lookupError;
  state.params = new URLSearchParams({ returnUrl: '/' });
  render(<LoginPage />);
  const school = screen.getByLabelText('TronClass 登入');
  const platform = screen.getByTestId('platform-sign-in');
  // The card is never collapsed; the form shows only when the campus can sign in.
  expect(school.tagName).toBe('SECTION');
  expect(!!screen.queryByLabelText('帳號')).toBe(first);
  // Method order is stable: the school card stays first, Google second.
  expect(school.compareDocumentPosition(platform) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(signIn).not.toHaveBeenCalled();
  expect(replace).not.toHaveBeenCalled();
});

it('shows optional school sign-in without a disclosure to open first', () => {
  state.user = null;
  state.studentId = true;
  state.params = new URLSearchParams({ returnUrl: '/calendar' });
  render(<LoginPage />);
  const school = screen.getByLabelText('TronClass 登入');
  // The card itself is not a disclosure; only the age/consent note inside the form collapses.
  expect(school.tagName).toBe('SECTION');
  expect(school.closest('details')).toBeNull();
  expect(school.querySelector(':scope > summary, :scope > details')).toBeNull();
  expect(screen.getByRole('button', { name: '登入' })).toBeTruthy();
  // The removed 「登入會分享什麼？」 block's policy links stay with the consent the form requires.
  expect(screen.getByRole('link', { name: '隱私權政策（另開分頁）' }).getAttribute('href')).toBe('/privacy');
  expect(screen.getByRole('link', { name: '服務條款（另開分頁）' }).getAttribute('href')).toBe('/terms');
  expect((screen.getByRole('button', { name: '登入' }) as HTMLButtonElement).disabled).toBe(true);
  expect(signIn).not.toHaveBeenCalled();
});

it.each([
  '/admin/ops',
  '/admin/ops?tab=people&campus=pu#people',
  '/admin/school-review',
  '/admin/school-review?campus=pu#pending',
])('offers platform sign-in for the administrator return destination %s', (destination) => {
  state.user = null;
  state.params = new URLSearchParams({ returnUrl: destination });
  render(<LoginPage />);
  expect(screen.getByTestId('platform-sign-in').getAttribute('data-return-url')).toBe(destination);
  expect(screen.getByRole('button', { name: '使用 Google 帳號繼續' })).toBeTruthy();
  expect(screen.queryByText('這個頁面要用 TronClass，nuni 帳號無法代替。')).toBeNull();
  expect(replace).not.toHaveBeenCalled();
});

it.each([
  '/admin/ops/private',
  '/admin/school-review/private',
  '/admin/ops-extra',
  '/admin/school-review-extra',
])('does not expand platform login eligibility to the unlisted administrator path %s', (destination) => {
  state.user = null;
  state.params = new URLSearchParams({ returnUrl: destination });
  render(<LoginPage />);
  expect(screen.queryByTestId('platform-sign-in')).toBeNull();
  expect(replace).not.toHaveBeenCalled();
});
it('honors an explicit school sign-in for course feedback without offering Google instead', async () => {
  state.user = null;
  state.studentId = true;
  const destination = '/grades?tab=feedback';
  state.params = new URLSearchParams({ returnUrl: destination, reconnect: 'school' });
  render(<LoginPage />);
  expect(screen.queryByTestId('platform-sign-in')).toBeNull();
  expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('登入 nuni');
  fillSchoolLogin();
  submitSchoolLogin(screen.getByLabelText('帳號').closest('form')!);
  await waitFor(() => expect(replace).toHaveBeenCalledWith(destination));
});
it('retains the reconnection form after a rejected school login', async () => {
  state.studentId = true;
  state.params.set('reconnect', 'school');
  signIn.mockRejectedValue(new Error('school unavailable'));
  render(<LoginPage />);
  fireEvent.change(screen.getByLabelText('帳號'), { target: { value: '1234567' } });
  fireEvent.change(screen.getByLabelText('密碼'), { target: { value: 'test-only-password' } });
  acceptSchoolConsent();
  fireEvent.click(screen.getByRole('button', { name: '登入並回到原頁面' }));
  expect((await screen.findByRole('alert')).textContent).toBe(SCHOOL_LOGIN_GENERIC_ERROR);
  expect(replace).not.toHaveBeenCalled();
});

it('navigates after an 11-second school verification instead of bouncing back to login', async () => {
  vi.useFakeTimers();
  state.user = null;
  state.studentId = true;
  let finish!: (value: unknown) => void;
  signIn.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  render(<LoginPage />);
  fillSchoolLogin();
  submitSchoolLogin(screen.getByLabelText('帳號').closest('form')!);
  expect(replace).not.toHaveBeenCalled();
  expect(screen.queryByRole('alert')).toBeNull();
  await act(async () => {
    await vi.advanceTimersByTimeAsync(11_000);
    finish({ uid: 'pu-one' });
  });
  expect(replace).toHaveBeenCalledOnce();
  expect(replace).toHaveBeenCalledWith('/grades?tab=semester');
});

it('shows a school timeout notice and stays on the login form', async () => {
  state.user = null;
  state.studentId = true;
  signIn.mockRejectedValue(new SchoolLoginHttpError(503, '學校系統暫時無法連線'));
  render(<LoginPage />);
  fillSchoolLogin();
  submitSchoolLogin(screen.getByLabelText('帳號').closest('form')!);
  expect((await screen.findByRole('alert')).textContent).toBe('學校系統暫時連不上，請稍後再試');
  expect(replace).not.toHaveBeenCalled();
  expect(screen.getByRole('button', { name: '登入' })).toBeTruthy();
  expect(screen.getByLabelText('帳號')).toBeTruthy();
});

it.each([
  [401, '學號或密碼錯誤', '學號或密碼錯誤'],
  [401, '<img src=x onerror=alert(1)>', '學號或密碼錯誤'],
  [503, '尚未開放', '這間學校尚未開放學號登入'],
  [503, '學校系統暫時無法連線', '學校系統暫時連不上，請稍後再試'],
  [503, TEACHER_LMS_UNAVAILABLE_COPY, TEACHER_LMS_UNAVAILABLE_COPY],
  [503, '老師登入暫未開放；學生請輸入純數字學號', TEACHER_LMS_UNAVAILABLE_COPY],
  [429, 'Too many requests', '嘗試太多次，請稍後再試'],
  [503, '暫時無法驗證老師身分', SCHOOL_LOGIN_GENERIC_ERROR],
  [500, 'PU student login failed', SCHOOL_LOGIN_GENERIC_ERROR],
] as const)(
  'shows a fixed school login notice for HTTP %s',
  async (status, serverError, copy) => {
    state.user = null;
    state.studentId = true;
    signIn.mockRejectedValue(new SchoolLoginHttpError(status, serverError));
    render(<LoginPage />);
    fillSchoolLogin();
    submitSchoolLogin(screen.getByLabelText('帳號').closest('form')!);
    const notice = (await screen.findByRole('alert')).textContent;
    expect(notice).toBe(copy);
    expect(notice).not.toContain('<');
    expect(notice).not.toContain('onerror');
    expect(replace).not.toHaveBeenCalled();
  },
);

it('shows the E-campus pause notice instead of a credential failure', async () => {
  state.user = null;
  state.studentId = true;
  signIn.mockRejectedValue(
    new SchoolLoginHttpError(503, PU_ECAMPUS_DATA_PAUSED_MESSAGE, PU_ECAMPUS_DATA_PAUSED_CODE),
  );
  render(<LoginPage />);
  fillSchoolLogin();
  submitSchoolLogin(screen.getByLabelText('帳號').closest('form')!);
  expect((await screen.findByRole('alert')).textContent).toBe(PU_ECAMPUS_DATA_PAUSED_MESSAGE);
  expect(screen.queryByText(/學號或密碼錯誤|登入失敗/)).toBeNull();
  expect(replace).not.toHaveBeenCalled();
});

it('shows the teacher LMS notice from the error code even if the server body is unknown', async () => {
  state.user = null;
  state.studentId = true;
  signIn.mockRejectedValue(
    new SchoolLoginHttpError(503, '<script>evil</script>', TEACHER_LMS_UNAVAILABLE_CODE),
  );
  render(<LoginPage />);
  fillSchoolLogin();
  submitSchoolLogin(screen.getByLabelText('帳號').closest('form')!);
  expect((await screen.findByRole('alert')).textContent).toBe(TEACHER_LMS_UNAVAILABLE_COPY);
});

it('takes a guest from a private task to the service directory for the selected campus', () => {
  state.user = null;
  state.selectedSchoolId = 'ntu';
  const view = render(<LoginPage />);
  const link = screen.getByRole('link', { name: '先逛逛' });
  const destination = new URL(link.getAttribute('href')!, 'https://campus.local');
  expect(destination.pathname).toBe('/search');
  expect(destination.searchParams.get('schoolId')).toBe('ntu');
  state.selectedSchoolId = 'pu';
  view.rerender(<LoginPage />);
  const afterSwitch = new URL(link.getAttribute('href')!, 'https://campus.local');
  expect(afterSwitch.pathname).toBe('/search');
  expect(afterSwitch.searchParams.get('schoolId')).toBe('pu');
  expect(replace).not.toHaveBeenCalled();
});

it('keeps an explicit all-campus selection for a guest', () => {
  state.user = null;
  state.params = new URLSearchParams({ returnUrl: '/grades?tab=semester', campus: 'all' });
  render(<LoginPage />);
  const destination = new URL(screen.getByRole('link', { name: '先逛逛' }).getAttribute('href')!, 'https://campus.local');
  expect(destination.pathname).toBe('/search');
  expect(destination.searchParams.get('campus')).toBe('all');
});

it.each(['pu', null])('keeps browsing campus %s when leaving login without signing in', (schoolId) => {
  state.user = null;
  state.selectedSchoolId = schoolId;
  state.params = new URLSearchParams({
    returnUrl: '/groups/photography/club/overview',
    campus: schoolId || 'all',
    token: 'private',
  });
  render(<LoginPage />);
  const expected = schoolId
    ? { schoolId: 'pu', campus: 'pu', school: 'PU' }
    : { campus: 'all' };
  // The public-service link list left this screen; 先逛逛 carries the campus instead.
  expect(screen.queryByRole('link', { name: '校園地圖' })).toBeNull();
  for (const [name, pathname] of [
    ['先逛逛', '/search'],
    ['改用一般登入', '/login'],
    [/返回首頁/, '/'],
  ] as const) {
    const target = new URL(screen.getByRole('link', { name }).getAttribute('href')!, 'https://campus.local');
    expect(target.pathname).toBe(pathname);
    expect(Object.fromEntries(target.searchParams)).toEqual(expected);
  }
});

it('keeps the requested campus while the directory is loading', () => {
  state.user = null;
  state.schoolDirectoryLoading = true;
  state.params = new URLSearchParams({ returnUrl: '/grades?tab=semester', schoolId: 'ntu' });
  render(<LoginPage />);
  const destination = new URL(screen.getByRole('link', { name: '先逛逛' }).getAttribute('href')!, 'https://campus.local');
  expect(destination.pathname).toBe('/search');
  expect(destination.searchParams.get('schoolId')).toBe('ntu');
});

it('keeps an unavailable campus request for the school selector', () => {
  state.user = null;
  state.requestedUnavailable = true;
  state.params = new URLSearchParams({ returnUrl: '/grades?tab=semester', schoolId: 'unknown-campus' });
  render(<LoginPage />);
  const destination = new URL(screen.getByRole('link', { name: '先逛逛' }).getAttribute('href')!, 'https://campus.local');
  expect(destination.searchParams.get('schoolId')).toBe('unknown-campus');
  expect(destination.searchParams.has('campus')).toBe(false);
});

it('offers school verification for an academic task without a misleading Google alternative', () => {
  state.user = null;
  state.studentId = true;
  render(<LoginPage />);
  expect(screen.queryByTestId('platform-sign-in')).toBeNull();
  expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('登入 nuni');
  expect(screen.getByRole('button', { name: '登入' })).toBeTruthy();
  expect(replace).not.toHaveBeenCalled();
  expect(screen.getByRole('link', { name: '先逛逛' }).getAttribute('href')).toBe(
    '/search?campus=all',
  );
});

it('keeps a school task school-only when student ID is not available', () => {
  state.user = null;
  render(<LoginPage />);
  expect(screen.queryByTestId('platform-sign-in')).toBeNull();
  expect(screen.queryByRole('link', { name: '在 TronClass 官網選校（另開分頁）' })).toBeNull();
  expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('登入 nuni');
  expectSchoolLoginClosed();
  expect(notOpenState()).toBeNull();
  expect(screen.queryByLabelText('帳號')).toBeNull();
  expect(screen.getByRole('link', { name: '改用一般登入' }).getAttribute('href')).toBe('/login?campus=all');
  expect(screen.getByRole('link', { name: '先逛逛' })).toBeTruthy();
  expect(replace).not.toHaveBeenCalled();
});

it.each([
  '/lost-found?source=school&schoolId=pu',
  '/lost-found?source=platform&source=school&schoolId=pu',
  '/lost-found/post?schoolId=pu',
  '/lost-found/legacy-item?schoolId=pu',
])('keeps the retained school lost-found destination %s out of Google sign-in', (destination) => {
  state.user = null;
  state.params = new URLSearchParams({ returnUrl: destination });
  render(<LoginPage />);
  expect(screen.queryByTestId('platform-sign-in')).toBeNull();
  expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('登入 nuni');
  expect(screen.queryByText('這個頁面要用 TronClass，nuni 帳號無法代替。')).toBeNull();
  expect(screen.getByRole('link', { name: '先逛逛' }).getAttribute('href')).toBe(
    '/search?campus=all',
  );
  expect(replace).not.toHaveBeenCalled();
});

it('keeps an explicit school reconnect channel without auto-return', () => {
  state.user = { uid: 'one' };
  state.studentId = true;
  state.params = new URLSearchParams({
    returnUrl: '/lost-found?schoolId=pu',
    reconnect: 'school',
  });
  render(<LoginPage />);
  expect(replace).not.toHaveBeenCalled();
  expect(screen.queryByTestId('platform-sign-in')).toBeNull();
  expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('重新登入');
  expect(screen.getByRole('button', { name: '登入並回到原頁面' })).toBeTruthy();
});

it('does not repeatedly redirect while school options are still loading', () => {
  state.user = { uid: 'one' };
  state.studentId = false;
  state.optionsLoading = true;
  render(<LoginPage />);
  expect(replace).not.toHaveBeenCalled();
  expect(screen.queryByTestId('platform-sign-in')).toBeNull();
  expect(screen.getByText('正在確認登入方式…')).toBeTruthy();
  expect(screen.queryByLabelText('帳號')).toBeNull();
});

it.each([
  '/connect?campus=pu&group=topics&q=campus',
  '/map?school=pu&focus=library#route',
  '/bus?schoolId=tw-pu',
  '/announcements/news-123?schoolId=tw-pu',
  '/cafeteria',
  '/cafeteria/stall?schoolId=pu',
  '/library',
  '/career?schoolId=pu&campus=pu#deadlines',
  '/school-info',
])(
  'keeps public destination %s optional and preserves the task with either account or guest browsing',
  (destination) => {
    state.user = null;
    state.params = new URLSearchParams({ returnUrl: destination });
    render(<LoginPage />);
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('登入 nuni');
    expect(screen.getByTestId('platform-sign-in').getAttribute('data-return-url')).toBe(
      destination,
    );
    expect(screen.getByRole('link', { name: '先逛逛' }).getAttribute('href')).toBe(
      destination,
    );
    expect(replace).not.toHaveBeenCalled();
    expect(signIn).not.toHaveBeenCalled();
  },
);

it('keeps guest services accessible while school identity is loading or unavailable', () => {
  state.user = null;
  state.loading = true;
  render(<LoginPage />);
  expect(screen.getByRole('link', { name: '先逛逛' }).getAttribute('href')).toBe('/search?campus=all');
  expect(screen.queryByRole('link', { name: '校園地圖' })).toBeNull();
  expect(screen.queryByLabelText('密碼')).toBeNull();
  expect(signIn).not.toHaveBeenCalled();
});

it('uses school identity only for the explicit legacy map favorite action and returns to that place', async () => {
  state.user = null;
  state.studentId = true;
  const destination = '/map?schoolId=pu&route=gate%2Clibrary&focus=library#directions';
  state.params = new URLSearchParams({ returnUrl: destination, reconnect: 'school' });
  render(<LoginPage />);
  expect(screen.queryByTestId('platform-sign-in')).toBeNull();
  expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('登入 nuni');
  expect(screen.queryByText('你選擇的個人功能仍使用 TronClass；瀏覽校園資訊不需登入。')).toBeNull();
  expect(screen.getByRole('link', { name: '先逛逛' }).getAttribute('href')).toBe(
    destination,
  );
  fillSchoolLogin();
  submitSchoolLogin(screen.getByLabelText('帳號').closest('form')!);
  await waitFor(() => expect(replace).toHaveBeenCalledWith(destination));
  expect(signIn).toHaveBeenCalledOnce();
});
it('returns to the original assignment after school sign-in', async () => {
  state.user = null;
  state.studentId = true;
  const destination = '/course/cs101#assignment-hw-1';
  state.params = new URLSearchParams({ returnUrl: destination });
  render(<LoginPage />);
  expect(screen.queryByTestId('platform-sign-in')).toBeNull();
  fillSchoolLogin();
  submitSchoolLogin(screen.getByLabelText('帳號').closest('form')!);
  await waitFor(() => expect(replace).toHaveBeenCalledWith(destination));
  expect(signIn).toHaveBeenCalledOnce();
});

it('returns to the assignment once when the course page stacked the hash onto login', async () => {
  state.user = null;
  state.studentId = true;
  window.history.replaceState(
    null,
    '',
    '/login?returnUrl=%2Fcourse%2Fcs101%23assignment-hw-3#assignment-hw-3',
  );
  state.params = new URLSearchParams({
    returnUrl: '/course/cs101#assignment-hw-3#assignment-hw-3',
  });
  try {
    render(<LoginPage />);
    fillSchoolLogin();
    submitSchoolLogin(screen.getByLabelText('帳號').closest('form')!);
    await waitFor(() => expect(replace).toHaveBeenCalledWith('/course/cs101#assignment-hw-3'));
    expect(replace.mock.calls[0][0]).not.toContain('#assignment-hw-3#assignment-hw-3');
    expect(window.location.hash).toBe('');
  } finally {
    window.history.replaceState(null, '', '/');
  }
});

it('returns to the same storefront after a platform login', () => {
  state.user = null;
  const destination = '/cafeteria/stall?schoolId=pu';
  state.params = new URLSearchParams({ returnUrl: destination });
  render(<LoginPage />);
  expect(screen.getByTestId('platform-sign-in').getAttribute('data-return-url')).toBe(destination);
  expect(screen.getByRole('link', { name: '先逛逛' }).getAttribute('href')).toBe(
    destination,
  );
});

it.each([
  'https://evil.test',
  '//evil.test',
  '/\\evil.test',
  'https://evil.test/admin/ops',
  '//evil.test/admin/school-review',
])(
  'does not honor an off-site returnUrl %s',
  (target) => {
    state.user = null;
    state.params = new URLSearchParams({ returnUrl: target });
    render(<LoginPage />);
    expect(screen.getByTestId('platform-sign-in').getAttribute('data-return-url')).toBe('/');
    expect(replace).not.toHaveBeenCalled();
  },
);

it.each([
  '/login',
  '/login/',
  '/log%69n?returnUrl=%2Flogin',
  '/classroom/login',
  '/admin/login',
  '/auth/platform/start',
  '/api/nuni/logout',
  '/sso-callback',
])('does not return a school user into an authentication loop: %s', (target) => {
  state.params = new URLSearchParams({ returnUrl: target });
  render(<LoginPage />);
  expect(replace).not.toHaveBeenCalled();
  expect(screen.getByTestId('platform-sign-in').getAttribute('data-return-url')).toBe('/');
});
it('retains the full original academic task after school verification', async () => {
  state.user = null;
  state.studentId = true;
  state.params = new URLSearchParams({ returnUrl: '/timetable?school=pu&schoolId=tw-pu#today', reconnect: 'school' });
  render(<LoginPage />);
  fireEvent.change(screen.getByLabelText('帳號'), { target: { value: ' a1234567 ' } });
  fireEvent.change(screen.getByLabelText('密碼'), { target: { value: 'test-only-password' } });
  acceptSchoolConsent();
  fireEvent.click(screen.getByRole('button', { name: '登入並回到原頁面' }));
  await waitFor(() =>
    expect(replace).toHaveBeenCalledWith('/timetable?school=pu&schoolId=tw-pu#today'),
  );
});
it('uses school credentials and returns to WOW Class courses with the selected campus', async () => {
  state.user = null;
  state.studentId = true;
  state.selectedSchoolId = 'pu';
  const destination = '/school-courses?school=pu&schoolId=pu&campus=pu';
  state.params = new URLSearchParams({ returnUrl: destination });
  render(<LoginPage />);
  expect(screen.queryByTestId('platform-sign-in')).toBeNull();
  fillSchoolLogin();
  submitSchoolLogin(screen.getByLabelText('帳號').closest('form')!);
  await waitFor(() => expect(replace).toHaveBeenCalledWith(destination));
  expect(signIn).toHaveBeenCalledWith('A1234567', 'test-only-password', expect.any(AbortSignal), 'pu');
});
it('returns a school reconnect to the same explicitly scoped profile', async () => {
  state.user = null;
  state.studentId = true;
  state.selectedSchoolId = 'pu';
  const destination = '/profile?schoolId=pu&campus=pu&school=PU';
  state.params = new URLSearchParams({
    reconnect: 'school',
    returnUrl: destination,
    schoolId: 'pu',
    campus: 'pu',
    school: 'PU',
  });
  render(<LoginPage />);
  expect(screen.queryByTestId('platform-sign-in')).toBeNull();
  fillSchoolLogin();
  submitSchoolLogin(screen.getByLabelText('帳號').closest('form')!);
  await waitFor(() => expect(replace).toHaveBeenCalledWith(destination));
  expect(signIn).toHaveBeenCalledWith('A1234567', 'test-only-password', expect.any(AbortSignal), 'pu');
});
it('does not accept school credentials while student ID is unavailable', () => {
  state.user = null;
  render(<LoginPage />);
  expectSchoolLoginClosed();
  expect(screen.queryByLabelText('密碼')).toBeNull();
  expect(screen.queryByText('使用靜宜大學學號登入')).toBeNull();
  expect(screen.queryByTestId('platform-sign-in')).toBeNull();
  expect(signIn).not.toHaveBeenCalled();
});

it('still offers Google for ordinary platform tasks when student ID is unavailable', () => {
  state.user = null;
  state.params = new URLSearchParams('returnUrl=%2Fsocial');
  render(<LoginPage />);
  expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('登入 nuni');
  expect(screen.getByTestId('platform-sign-in').getAttribute('data-return-url')).toBe('/social');
  const notOpen = notOpenState()!;
  // Only the fact is the title; the explanation after it is no longer shown (AGENTS.md).
  expect(notOpen.closest('[role="status"]')?.textContent).toBe(`${NOT_OPEN_TITLE}匯入課表或成績`);
  expect(notOpen.closest('[data-kind]')?.getAttribute('data-kind')).toBe('unavailable');
  expect(replace).not.toHaveBeenCalled();
});

function acceptSchoolConsent() {
  for (const checkbox of screen.queryAllByRole('checkbox') as HTMLInputElement[]) {
    if (['termsAccepted', 'adultConfirmed'].includes(checkbox.name) && !checkbox.checked) fireEvent.click(checkbox);
  }
}
function submitSchoolLogin(form: HTMLElement) {
  acceptSchoolConsent();
  return fireEvent.submit(form);
}

function fillSchoolLogin() {
  // The school account card is always open (no disclosure) in the 2026.12 layout.
  expect(screen.getByLabelText('TronClass 登入')).toBeTruthy();
  fireEvent.change(screen.getByLabelText('帳號'), { target: { value: 'a1234567' } });
  fireEvent.change(screen.getByLabelText('密碼'), { target: { value: 'test-only-password' } });
}
it.each(['none', 'termsAccepted', 'adultConfirmed'])(
  'does not send school credentials when only %s is confirmed',
  (checked) => {
    state.user = null;
    state.studentId = true;
    render(<LoginPage />);
    fillSchoolLogin();
    const checkboxes = screen.getAllByRole('checkbox') as HTMLInputElement[];
    expect(checkboxes.every((checkbox) => !checkbox.checked)).toBe(true);
    const selected = checkboxes.find((checkbox) => checkbox.name === checked);
    if (selected) fireEvent.click(selected);
    fireEvent.submit(screen.getByLabelText('帳號').closest('form')!);
    expect(signIn).not.toHaveBeenCalled();
    expect(replace).not.toHaveBeenCalled();
  },
);
it('waits for restored school identity before redirecting or accepting credentials', () => {
  state.user = { uid: 'pu-one' };
  state.studentId = true;
  state.loading = true;
  const view = render(<LoginPage />);
  expect(replace).not.toHaveBeenCalled();
  expect(
    (screen.getByRole('button', { name: '正在確認 TronClass 帳號…' }) as HTMLButtonElement).disabled,
  ).toBe(true);
  submitSchoolLogin(screen.getByLabelText('帳號').closest('form')!);
  expect(signIn).not.toHaveBeenCalled();
  state.loading = false;
  view.rerender(<LoginPage />);
  expect(replace).toHaveBeenCalledOnce();
  expect(replace).toHaveBeenCalledWith('/grades?tab=semester');
});
it.each(['unmount', 'change task'])(
  'does not navigate from a late school response after %s',
  async (action) => {
    state.user = null;
    state.studentId = true;
    let finish!: (value: unknown) => void;
    signIn.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const view = render(<LoginPage />);
    fillSchoolLogin();
    submitSchoolLogin(screen.getByLabelText('帳號').closest('form')!);
    const signal = signIn.mock.calls[0][2] as AbortSignal;
    if (action === 'unmount') view.unmount();
    else {
      state.params = new URLSearchParams('returnUrl=%2Fmerchant');
      view.rerender(<LoginPage />);
      expect(screen.queryByLabelText('密碼')).toBeNull();
    }
    expect(signal.aborted).toBe(true);
    await act(async () => finish({ uid: 'one' }));
    expect(replace).not.toHaveBeenCalled();
  },
);
it('admits one school request and waits for its completion before redirecting', async () => {
  state.user = null;
  state.studentId = true;
  let finish!: (value: unknown) => void;
  signIn.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  const view = render(<LoginPage />);
  fillSchoolLogin();
  const form = screen.getByLabelText('帳號').closest('form')!;
  acceptSchoolConsent();
  fireEvent.submit(form);
  fireEvent.submit(form);
  expect(signIn).toHaveBeenCalledOnce();
  state.user = { uid: 'one' };
  view.rerender(<LoginPage />);
  expect(replace).not.toHaveBeenCalled();
  await act(async () => finish({ uid: 'one' }));
  expect(replace).toHaveBeenCalledOnce();
});
it('blocks Google while school credentials are being checked and permits retry on failure', async () => {
  state.user = null;
  state.studentId = true;
  state.params = new URLSearchParams('returnUrl=%2Fsocial');
  let fail!: (reason: unknown) => void;
  signIn.mockImplementationOnce(
    () =>
      new Promise((_, reject) => {
        fail = reject;
      }),
  );
  render(<LoginPage />);
  fillSchoolLogin();
  submitSchoolLogin(screen.getByLabelText('帳號').closest('form')!);
  expect(
    (screen.getByRole('button', { name: '使用 Google 帳號繼續' }) as HTMLButtonElement).disabled,
  ).toBe(true);
  await act(async () => fail(new Error('offline')));
  expect(
    (screen.getByRole('button', { name: '使用 Google 帳號繼續' }) as HTMLButtonElement).disabled,
  ).toBe(false);
});
it('blocks school submission during Google navigation and unlocks on browser return', () => {
  state.user = null;
  state.studentId = true;
  state.params = new URLSearchParams('returnUrl=%2Fsocial');
  render(<LoginPage />);
  fillSchoolLogin();
  fireEvent.click(screen.getByRole('button', { name: '使用 Google 帳號繼續' }));
  submitSchoolLogin(screen.getByLabelText('帳號').closest('form')!);
  expect(signIn).not.toHaveBeenCalled();
  fireEvent(window, new Event('pageshow'));
  submitSchoolLogin(screen.getByLabelText('帳號').closest('form')!);
  expect(signIn).toHaveBeenCalledOnce();
});

it('can change the campus from the school sign-in form', () => {
  state.studentId = true;
  state.user = null;
  state.selectedSchoolId = 'pu';
  render(<LoginPage />);
  fireEvent.change(screen.getByLabelText('學校'), { target: { value: 'ntu' } });
  expect(state.selectSchool).toHaveBeenCalledWith('ntu');
});

it('offers an import path for a campus without student ID sign-in', () => {
  state.studentId = true;
  state.user = null;
  state.selectedSchoolId = 'ntu';
  render(<LoginPage />);
  expect(screen.queryByLabelText('帳號')).toBeNull();
  expect(screen.getByRole('link', { name: '匯入課表或成績' }).getAttribute('href')).toBe('/import?schoolId=ntu&campus=ntu&school=NTU');
  expect(screen.queryByText(/直接複製網頁表格貼上，或匯入從學校下載的 HTML、PDF、CSV 與截圖/)).toBeNull();
});

it('clears the rejected school password while preserving the student ID', async () => {
  state.user = null;
  state.studentId = true;
  signIn.mockRejectedValueOnce(new SchoolLoginHttpError(401, '學號或密碼錯誤'));
  render(<LoginPage />);
  fillSchoolLogin();
  submitSchoolLogin(screen.getByLabelText('帳號').closest('form')!);
  await screen.findByText('學號或密碼錯誤');
  expect((screen.getByLabelText('密碼') as HTMLInputElement).value).toBe('');
  expect((screen.getByLabelText('帳號') as HTMLInputElement).value).toBe('a1234567');
});

it('does not treat another Firebase user as a verified school session', () => {
  state.user = { uid: 'external-google-account' };
  state.studentId = true;
  render(<LoginPage />);
  expect(screen.getByLabelText('帳號')).toBeTruthy();
  expect(replace).not.toHaveBeenCalled();
});

it('puts account sign-in first and reveals specialist work entries on request', () => {
  state.params = new URLSearchParams();
  state.user = null;
  render(<LoginPage />);
  const roles = screen.getByLabelText('其他身分與工作入口') as HTMLDetailsElement;
  const platform = screen.getByTestId('platform-sign-in');
  expect(roles.open).toBe(false);
  expect(screen.getByRole('link', { name: '第一次申請店家進駐' }).closest('details')).toBe(roles);
  expect(platform.compareDocumentPosition(roles) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  fireEvent.click(roles.querySelector('summary')!);
  expect(roles.open).toBe(true);
  expect(screen.getByRole('link', { name: '第一次申請店家進駐' }).getAttribute('href')).toBe('/merchant/apply');
  expect(screen.getByRole('link', { name: '在 nuni 開店' }).getAttribute('href')).toBe('/merchant/start');
  expect(screen.getByRole('link', { name: '查看申請或進入門市' }).getAttribute('href')).toBe('/merchant/workspace?view=locations');
  expect(screen.getByRole('link', { name: '學生與教師進入課程' }).getAttribute('href')).toBe('/classroom');
  // 校方工作由學校連線授權；登入後回首頁「我的工作」。
  expect(screen.getByRole('link', { name: '校方人員登入' }).getAttribute('href')).toBe('/login?reconnect=school&returnUrl=%2F');
  expect(screen.getByRole('link', { name: '平台管理員登入' }).getAttribute('href')).toBe('/admin/login');
  fireEvent.click(roles.querySelector('summary')!);
  expect(roles.open).toBe(false);
  expect(screen.getByRole('button', { name: '使用 Google 帳號繼續' })).toBeTruthy();
});

it.each(['pu', 'ntu'])('keeps public alternatives on the selected %s campus without copying login parameters', (schoolId) => {
  state.user = null;
  state.selectedSchoolId = schoolId;
  state.params = new URLSearchParams({ returnUrl: '/calendar#week', session: 'private-marker' });
  render(<LoginPage />);
  // The public-service list left the sign-in screen; 先逛逛 keeps the campus without login data.
  expect(screen.queryByRole('link', { name: '校園地圖' })).toBeNull();
  for (const name of ['先逛逛']) {
    const target = new URL(screen.getByRole('link', { name }).getAttribute('href')!, 'https://campus.local');
    expect(target.searchParams.get('schoolId')).toBe(schoolId);
    expect(target.searchParams.get('campus')).toBe(schoolId);
    expect(target.searchParams.has('returnUrl')).toBe(false);
    expect(target.searchParams.has('session')).toBe(false);
  }
  expect(screen.getByTestId('platform-sign-in').getAttribute('data-return-url')).toBe('/calendar#week');
  expect(replace).not.toHaveBeenCalled();
});

it('preserves an unavailable campus when opening a public alternative from sign-in', () => {
  state.user = null;
  state.requestedUnavailable = true;
  state.params = new URLSearchParams({ schoolId: 'unknown-campus', returnUrl: '/grades?tab=semester' });
  render(<LoginPage />);
  expect(screen.getByRole('link', { name: '先逛逛' }).getAttribute('href')).toBe('/search?schoolId=unknown-campus');
  expect(screen.queryByTestId('platform-sign-in')).toBeNull();
  expect(signIn).not.toHaveBeenCalled();
});

it.each([
  '/merchant',
  '/merchant/apply',
  '/merchant/start',
  '/merchant/workspace',
  '/merchant/workspace?view=locations',
  '/merchant/workspace?view=applications#merchant-applications-title',
])(
  'keeps the merchant task %s on platform sign-in even if student login is available',
  (returnUrl) => {
    state.params = new URLSearchParams({ returnUrl });
    state.studentId = true;
    render(<LoginPage />);
    expect(screen.getByTestId('platform-sign-in').getAttribute('data-return-url')).toBe(returnUrl);
    expect(screen.queryByRole('link', { name: '在 TronClass 官網選校（另開分頁）' })).toBeNull();
    expect(screen.queryByLabelText('帳號')).toBeNull();
    expect(screen.queryByLabelText('密碼')).toBeNull();
    expect(replace).not.toHaveBeenCalled();
  },
);

it('shows the confirmed selected school form at general login without removing Google', () => {
  state.params = new URLSearchParams();
  state.user = null;
  state.selectedSchoolId = 'pu';
  state.studentId = true;
  render(<LoginPage />);
  const school = screen.getByLabelText('TronClass 登入');
  const google = screen.getByTestId('platform-sign-in');
  expect(school.compareDocumentPosition(google) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(screen.getByRole('button', { name: '登入' })).toBeTruthy();
  expect(signIn).not.toHaveBeenCalled();
});

it.each(['session', 'loading', 'error', 'pendingLogout'] as const)(
  'keeps platform continuation or recovery first when the account has %s',
  (condition) => {
    const destination = '/?schoolId=pu#today';
    state.params = new URLSearchParams({ returnUrl: destination });
    state.user = null;
    state.selectedSchoolId = 'pu';
    state.studentId = true;
    const view = render(<LoginPage />);
    const school = screen.getByLabelText('TronClass 登入');
    const platform = screen.getByTestId('platform-sign-in');

    if (condition === 'session') state.platformSession = { platformAccountId: 'existing-account' };
    if (condition === 'loading') state.platformLoading = true;
    if (condition === 'error') state.platformError = '無法確認登入狀態';
    if (condition === 'pendingLogout') state.platformPendingLogout = true;
    view.rerender(<LoginPage />);

    expect(screen.getByTestId('platform-sign-in')).toBe(platform);
    expect(platform.getAttribute('data-return-url')).toBe(destination);
    expect(school.compareDocumentPosition(platform) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(signIn).not.toHaveBeenCalled();
    expect(replace).not.toHaveBeenCalled();

    state.platformSession = null;
    state.platformLoading = false;
    state.platformError = '';
    state.platformPendingLogout = false;
    view.rerender(<LoginPage />);
    expect(school.compareDocumentPosition(platform) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  },
);

it('retries campus availability into a single expanded school entry while keeping the home return context', () => {
  const destination = '/?schoolId=fju#today';
  state.params = new URLSearchParams({ returnUrl: destination, schoolId: 'fju' });
  state.user = null;
  state.selectedSchoolId = 'fju';
  state.studentId = true;
  state.optionsError = true;
  const view = render(<LoginPage />);
  const platform = screen.getByTestId('platform-sign-in');
  const school = screen.getByLabelText('TronClass 登入');
  expect(school.compareDocumentPosition(platform) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '重新確認登入方式' }));
  expect(state.retryOptions).toHaveBeenCalledOnce();
  expect(signIn).not.toHaveBeenCalled();

  state.optionsError = false;
  view.rerender(<LoginPage />);
  expect(screen.getByTestId('platform-sign-in')).toBe(platform);
  expect(platform.getAttribute('data-return-url')).toBe(destination);
  expect(school.compareDocumentPosition(platform) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(screen.getAllByRole('button', { name: '登入' })).toHaveLength(1);
  expect(screen.getByRole('link', { name: /輔大 TronClass/ }).getAttribute('href')).toBe('https://elearn2.fju.edu.tw/');
  // Import is offered only when school login is paused or not enabled.
  expect(screen.queryByRole('link', { name: /前往資料匯入|匯入課表或成績/ })).toBeNull();
  expect(signIn).not.toHaveBeenCalled();
  expect(replace).not.toHaveBeenCalled();
});

it.each(['loading', 'error', 'unavailable'])(
  'keeps the school card first and removes the old LMS entry while the selected campus is %s',
  (condition) => {
    state.params = new URLSearchParams();
    state.user = null;
    state.selectedSchoolId = 'fju';
    state.studentId = true;
    const view = render(<LoginPage />);
    const platform = screen.getByTestId('platform-sign-in');
    const school = screen.getByLabelText('TronClass 登入');

    if (condition === 'loading') state.schoolDirectoryLoading = true;
    else if (condition === 'error') state.catalogStatus = 'error';
    else state.requestedUnavailable = true;
    view.rerender(<LoginPage />);

    expect(screen.getByTestId('platform-sign-in')).toBe(platform);
    expect(school.compareDocumentPosition(platform) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(view.container.querySelector('a[href="https://elearn2.fju.edu.tw/"]')).toBeNull();
    expect(signIn).not.toHaveBeenCalled();
    expect(replace).not.toHaveBeenCalled();
  },
);

it.each(['pu', null])('keeps the school card first during the PU student pause and blocks student credentials (%s)', (schoolId) => {
  vi.mocked(isPuEcampusDataFetchEnabled).mockReturnValue(false);
  state.studentId = true;
  state.selectedSchoolId = schoolId;
  state.params = new URLSearchParams();
  render(<LoginPage />);
  const platform = screen.getByTestId('platform-sign-in');
  const school = screen.getByLabelText('TronClass 登入');
  expect(school.compareDocumentPosition(platform) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(screen.getByText('靜宜學生 E 校園登入暫停')).toBeTruthy();
  expect(screen.queryByText(/靜宜學生的 E 校園登入已暫停/)).toBeNull();
  const account = screen.getByLabelText('教師帳號');
  const password = screen.getByLabelText('密碼') as HTMLInputElement;
  expect(screen.queryByLabelText('帳號')).toBeNull();
  for (const student of ['1110700321', 's1234567', 'S1234567@pu.edu.tw']) {
    fireEvent.change(account, { target: { value: student } });
    expect(password.disabled).toBe(true);
    fireEvent.submit(account.closest('form')!);
  }
  expect(signIn).not.toHaveBeenCalled();
});

it('keeps teacher verification on the requested school route during the PU student pause', async () => {
  vi.mocked(isPuEcampusDataFetchEnabled).mockReturnValue(false);
  state.user = null;
  state.studentId = true;
  state.selectedSchoolId = 'pu';
  state.params = new URLSearchParams({ reconnect: 'school', returnUrl: '/profile?schoolId=pu' });
  render(<LoginPage />);
  expect(screen.getByLabelText('TronClass 登入')).toBeTruthy();
  expect(screen.queryByTestId('platform-sign-in')).toBeNull();
  fireEvent.change(screen.getByLabelText('教師帳號'), { target: { value: 'teacher.yang' } });
  fireEvent.change(screen.getByLabelText('密碼'), { target: { value: 'test-only-password' } });
  acceptSchoolConsent();
  fireEvent.click(screen.getByRole('button', { name: '使用教師帳號登入' }));
  await waitFor(() => expect(replace).toHaveBeenCalledWith('/profile?schoolId=pu'));
  expect(signIn).toHaveBeenCalledWith('TEACHER.YANG', 'test-only-password', expect.any(AbortSignal), 'pu');
});

it('does not prioritize a selected school when its sign-in is unavailable', () => {
  state.params = new URLSearchParams();
  state.user = null;
  state.selectedSchoolId = 'pu';
  state.studentId = false;
  render(<LoginPage />);
  const school = screen.getByLabelText('TronClass 登入');
  const google = screen.getByTestId('platform-sign-in');
  expect(school.compareDocumentPosition(google) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(screen.queryByLabelText('帳號')).toBeNull();
});

it('opens the external TronClass institution directory without a selected nuni school', () => {
  state.params = new URLSearchParams();
  state.user = null;
  render(<LoginPage />);
  const directory = screen.getByRole('link', { name: '在 TronClass 官網選校（另開分頁）' });
  expect(directory.getAttribute('href')).toBe('https://az.tronclass.com/login#/');
  expect(directory.getAttribute('target')).toBe('_blank');
  expect(directory.getAttribute('rel')).toContain('noreferrer');
  expect(directory.closest('details')).toBeNull();
  expect(directory.closest('form')).toBeNull();
  expect(screen.queryByText(/在 TronClass 官網搜尋學校或機構/)).toBeNull();
  expect(screen.queryByLabelText('密碼')).toBeNull();
  expect(screen.queryByRole('link', { name: '在 nuni 連接 TronClass' })).toBeNull();
  expect(screen.queryByRole('link', { name: '連接 TronClass' })).toBeNull();
});

function loginParamsFromTab(returnPath: string) {
  return new URL(loginHref(returnPath), 'https://campus.local').searchParams;
}

function expectPuWorkspacePrimary() {
  const workspace = screen.getByRole('link', { name: '在 nuni 連接 TronClass' });
  const external = screen.getByRole('link', { name: /前往 玩課雲 WOW Class/ });
  expect(workspace.getAttribute('href')).toBe('/tronclass');
  expect(workspace.className.split(/\s+/)).toContain('primary');
  expect(external.className.split(/\s+/)).not.toContain('primary');
  expect(workspace.compareDocumentPosition(external) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(
    screen.queryByText('登入 nuni 並連接自己的靜宜帳號後，可從課程清單選擇要讀取的資料。'),
  ).toBeNull();
  expect(
    screen.queryByText('在校方網站登入即可查看自己的課程。此入口不會將資料同步到 nuni。'),
  ).toBeNull();
  expect(workspace.closest('details')).toBeNull();
  expect(workspace.closest('form')).toBeNull();
}

function renderLoggedOutPuLogin(params: URLSearchParams) {
  state.user = null;
  state.platformSession = null;
  state.studentId = false;
  state.tronClassWorkspace = true;
  state.selectedSchoolId = 'pu';
  state.params = params;
  return render(<LoginPage />);
}

it('offers the internal workspace only for an enabled, confirmed Providence campus', () => {
  state.params = new URLSearchParams();
  state.user = null;
  state.selectedSchoolId = 'pu';
  const view = render(<LoginPage />);
  const workspace = () => screen.queryByRole('link', { name: '在 nuni 連接 TronClass' });
  expect(workspace()).toBeNull();
  state.tronClassWorkspace = true;
  view.rerender(<LoginPage />);
  expectPuWorkspacePrimary();
  state.selectedNameOverride = '輔仁大學';
  view.rerender(<LoginPage />);
  expect(workspace()).toBeNull();
  state.selectedNameOverride = '';
  view.rerender(<LoginPage />);
  expect(view.container.querySelector('a[href="https://tronclass.pu.edu.tw/"]')).toBeTruthy();
  state.requestedUnavailable = true;
  view.rerender(<LoginPage />);
  expect(workspace()).toBeNull();
  state.requestedUnavailable = false;
  state.selectedSchoolId = 'fju';
  view.rerender(<LoginPage />);
  expect(workspace()).toBeNull();
  expect(view.container.querySelector('a[href="https://elearn2.fju.edu.tw/"]')).toBeTruthy();
  state.selectedSchoolId = 'pu';
  state.params = new URLSearchParams({ returnUrl: '/grades?tab=semester' });
  view.rerender(<LoginPage />);
  expect(workspace()).toBeNull();
  expect(screen.queryByTestId('platform-sign-in')).toBeNull();
});

it.each([
  ['plain /login', new URLSearchParams()],
  ['今天', loginParamsFromTab('/')],
  ['課務', loginParamsFromTab('/timetable')],
  ['我的', loginParamsFromTab('/profile')],
] as const)(
  'shows the in-nuni Providence TronClass connect entry for a logged-out visitor from %s',
  (_label, params) => {
    renderLoggedOutPuLogin(params);
    expectPuWorkspacePrimary();
  },
);

it('hides the in-nuni workspace link when the selected campus is not Providence', () => {
  state.user = null;
  state.tronClassWorkspace = true;
  state.selectedSchoolId = 'ttu';
  state.params = loginParamsFromTab('/timetable');
  render(<LoginPage />);
  expect(screen.queryByRole('link', { name: '在 nuni 連接 TronClass' })).toBeNull();
  expect(screen.getByRole('link', { name: /大同大學 TronClass/ })).toBeTruthy();
  expect(
    screen.queryByText('在校方網站登入即可查看自己的課程。此入口不會將資料同步到 nuni。'),
  ).toBeNull();
});

it('returns an existing school session to the workspace without starting a new login', async () => {
  state.params = new URLSearchParams({ returnUrl: '/tronclass' });
  state.user = { uid: 'pu-student' };
  state.selectedSchoolId = 'pu';
  render(<LoginPage />);
  await waitFor(() => expect(replace).toHaveBeenCalledWith('/tronclass'));
  expect(signIn).not.toHaveBeenCalled();
});

it('offers platform login when the requested destination is the TronClass workspace', () => {
  state.params = new URLSearchParams({ returnUrl: '/tronclass' });
  state.user = null;
  render(<LoginPage />);
  expect(screen.getByTestId('platform-sign-in').getAttribute('data-return-url')).toBe('/tronclass');
});

it('shows the school picker inside the school card before Google, with TronClass entries visible', () => {
  state.params = new URLSearchParams();
  state.user = null;
  const view = render(<LoginPage />);
  const picker = screen.getByRole('combobox', { name: '學校' });
  const google = screen.getByTestId('platform-sign-in');
  const school = screen.getByLabelText('TronClass 登入');
  expect(screen.getAllByRole('combobox', { name: '學校' })).toHaveLength(1);
  expect(picker.closest('section')).toBe(school);
  expect(picker.compareDocumentPosition(google) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  fireEvent.change(picker, { target: { value: 'ttu' } });
  expect(state.selectSchool).toHaveBeenCalledWith('ttu');
  state.selectedSchoolId = 'ttu';
  view.rerender(<LoginPage />);
  // Changing the school inside the panel never collapses it under the person.
  const portal = screen.getByRole('link', { name: /大同大學 TronClass/ });
  expect(portal.getAttribute('href')).toBe('https://ilearn.ttu.edu.tw/');
  expect(portal.closest('details')).toBeNull();
  expect(google.compareDocumentPosition(portal) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(view.container.querySelectorAll('a[href="https://ilearn.ttu.edu.tw/"]')).toHaveLength(1);
  expect(screen.queryByRole('link', { name: '連接 TronClass' })).toBeNull();
  expect(view.container.querySelector('a[href="/tronclass"]')).toBeNull();
  expect(screen.getByRole('heading', { name: '我的學校課程' })).toBeTruthy();
  expect(screen.queryByText('在校方網站登入即可查看自己的課程。此入口不會將資料同步到 nuni。')).toBeNull();
  expect(signIn).not.toHaveBeenCalled();
});

it('drops the sharing disclosure and the guest paragraph, keeping one 先逛逛 link after the sign-in choices', () => {
  state.params = new URLSearchParams();
  state.user = null;
  render(<LoginPage />);
  expect(screen.queryByText('登入會分享什麼？')).toBeNull();
  expect(screen.queryByText(/地圖、公車、公告、餐廳與圖書館不需登入/)).toBeNull();
  const google = screen.getByTestId('platform-sign-in');
  const browse = screen.getByRole('link', { name: '先逛逛' });
  expect(google.compareDocumentPosition(browse) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(screen.getByRole('link', { name: '返回首頁' }).closest('details')).toBeNull();
});

it('offers the selected school’s official LMS even when in-app school login is closed', () => {
  state.params = new URLSearchParams();
  state.selectedSchoolId = 'fju';
  const view = render(<LoginPage />);
  const link = screen.getByRole('link', { name: /輔大 TronClass/ });
  expect(link.getAttribute('href')).toBe('https://elearn2.fju.edu.tw/');
  expect(link.getAttribute('rel')).toContain('noreferrer');
  expect(screen.queryByLabelText('密碼')).toBeNull();
  expect(screen.getByRole('button', { name: '使用 Google 帳號繼續' })).toBeTruthy();

  state.selectedSchoolId = 'ntu';
  view.rerender(<LoginPage />);
  expect(screen.queryByRole('link', { name: /輔大 TronClass/ })).toBeNull();
  const ntuPortal = screen.getByRole('link', { name: /前往 NTU COOL/ });
  expect(ntuPortal.getAttribute('href')).toBe('https://cool.ntu.edu.tw/');
  expect(ntuPortal.closest('details')).toBeNull();
  expect(ntuPortal.closest('form')).toBeNull();
  expect(screen.queryByRole('link', { name: '在 TronClass 官網選校（另開分頁）' })).toBeNull();
  expect(signIn).not.toHaveBeenCalled();
});

it('hides a previously selected LMS while the campus is unresolved or unavailable', () => {
  state.params = new URLSearchParams();
  state.selectedSchoolId = 'pu';
  state.studentId = true;
  const view = render(<LoginPage />);
  const officialLink = 'a[href="https://tronclass.pu.edu.tw/"]';
  expect(view.container.querySelector(officialLink)).toBeTruthy();
  state.schoolDirectoryLoading = true;
  view.rerender(<LoginPage />);
  expect(view.container.querySelector(officialLink)).toBeNull();
  state.schoolDirectoryLoading = false;
  state.requestedUnavailable = true;
  view.rerender(<LoginPage />);
  expect(view.container.querySelector(officialLink)).toBeNull();
  state.requestedUnavailable = false;
  state.catalogStatus = 'error';
  view.rerender(<LoginPage />);
  expect(view.container.querySelector(officialLink)).toBeNull();
});


it('keeps the development emulator fixture usable while actual PU student login stays paused', async () => {
  vi.stubEnv('NODE_ENV', 'development');
  vi.mocked(isPuEcampusDataFetchEnabled).mockReturnValue(false);
  state.emulator = true;
  state.user = null;
  state.studentId = true;
  state.selectedSchoolId = 'pu';
  state.params = new URLSearchParams({ returnUrl: '/tronclass' });
  render(<LoginPage />);
  fireEvent.change(screen.getByLabelText('教師帳號'), { target: { value: '410000001' } });
  expect((screen.getByLabelText('密碼') as HTMLInputElement).disabled).toBe(true);
  fireEvent.submit(screen.getByLabelText('密碼').closest('form')!);
  expect(signIn).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '使用本機測試學生甲' }));
  await waitFor(() => expect(signIn).toHaveBeenCalledExactlyOnceWith(
    'S0000001', 'campus-test-1234', expect.any(AbortSignal), 'pu',
  ));
  await waitFor(() => expect(replace).toHaveBeenCalledWith('/tronclass'));
});

function tronClassLoginReturn(): string | null {
  const link = screen.getByRole('link', { name: '使用 TronClass 登入' });
  const href = new URL(link.getAttribute('href')!, 'https://campus.local');
  expect(href.pathname).toBe('/auth/platform/campus');
  return href.searchParams.get('returnUrl');
}

it('offers TronClass as the first login method when campus sign-in is available', () => {
  state.params = new URLSearchParams({ campus: 'pu', returnUrl: '/student-card?campus=pu' });
  state.selectedSchoolId = 'pu';
  state.campusAccountLogin = true;
  state.user = null;
  render(<LoginPage />);
  // TronClass is the school account, so it sits in the school section; Google stays for everyone else.
  expect(tronClassLoginReturn()).toBe('/student-card?campus=pu');
  const entry = screen.getByTestId('platform-sign-in');
  expect(entry.getAttribute('data-campus-login')).not.toBe('true');
  expect(entry.getAttribute('data-return-url')).toBe('/student-card?campus=pu');
  expect(screen.queryByRole('heading', { name: '我的學校課程' })).toBeNull();
  expect(screen.queryByRole('link', { name: '在 nuni 連接 TronClass' })).toBeNull();
});

it('opens campus login with the home destination when the login URL has no returnUrl', () => {
  state.params = new URLSearchParams();
  state.selectedSchoolId = 'pu';
  state.campusAccountLogin = true;
  state.user = null;
  render(<LoginPage />);
  expect(tronClassLoginReturn()).toBe('/');
  expect(screen.getByTestId('platform-sign-in').getAttribute('data-return-url')).toBe('/');
});

it.each(['all', 'personal'])('does not offer Providence login for an explicitly cleared %s campus even when the capability is available', campus => {
  state.user = null;
  state.params = new URLSearchParams({ campus, returnUrl: '/profile' });
  state.selectedSchoolId = null;
  state.campusAccountLogin = true;
  render(<LoginPage />);
  expect(screen.getByTestId('platform-sign-in').getAttribute('data-campus-login')).not.toBe('true');
  expect(screen.getByTestId('platform-sign-in').getAttribute('data-return-url')).toBe('/profile');
});

it('offers TronClass when the confirmed campus uses the internal Providence id', () => {
  state.params = new URLSearchParams({ returnUrl: '/timetable?campus=tw-pu' });
  state.selectedSchoolId = 'tw-pu';
  state.selectedNameOverride = '靜宜大學';
  state.campusAccountLogin = true;
  state.user = null;
  render(<LoginPage />);
  expect(screen.getByTestId('platform-sign-in').getAttribute('data-return-url')).toBe('/timetable?campus=tw-pu');
});

it.each([
  '/classroom/school/41?campus=pu&homework=7',
  '/classroom/school/41?campus=pu&tab=materials',
])('offers both platform login methods without losing the school course destination %s', destination => {
  state.user = null;
  state.params = new URLSearchParams({ returnUrl: destination, campus: 'pu' });
  state.selectedSchoolId = 'pu';
  state.campusAccountLogin = true;
  render(<LoginPage />);
  expect(tronClassLoginReturn()).toBe(destination);
  const entry = screen.getByTestId('platform-sign-in');
  expect(entry.getAttribute('data-campus-login')).not.toBe('true');
  expect(entry.getAttribute('data-return-url')).toBe(destination);
  expect(screen.queryByRole('heading', { name: '確認你的 TronClass 帳號' })).toBeNull();
});

it('keeps the teacher account form one step behind TronClass sign-in', () => {
  vi.mocked(isPuEcampusDataFetchEnabled).mockReturnValue(false);
  state.studentId = true;
  state.user = null;
  state.params = new URLSearchParams({ campus: 'pu', returnUrl: '/timetable?campus=pu' });
  state.selectedSchoolId = 'pu';
  state.campusAccountLogin = true;
  render(<LoginPage />);
  expect(tronClassLoginReturn()).toBe('/timetable?campus=pu');
  expect(screen.queryByLabelText('教師帳號')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '使用教師帳號登入' }));
  expect(screen.getByLabelText('教師帳號')).toBeTruthy();
  expect(screen.queryByText('靜宜學生 E 校園登入暫停')).toBeNull();
});

it.each(['/admin', '/school/admin', '/merchant'])('retains the existing account entry for %s', (destination) => {
  state.params = new URLSearchParams({ returnUrl: destination, campus: 'pu' });
  state.selectedSchoolId = 'pu';
  state.campusAccountLogin = true;
  state.user = null;
  render(<LoginPage />);
  expect(screen.getByTestId('platform-sign-in').getAttribute('data-campus-login')).not.toBe('true');
  expect(screen.getByTestId('platform-sign-in').getAttribute('data-return-url')).toBe(destination);
});

it('offers TronClass sign-in for a school-only task instead of the paused student form', () => {
  state.user = null;
  state.params = new URLSearchParams({ reconnect: 'school', returnUrl: '/friends?schoolId=pu', campus: 'pu' });
  state.selectedSchoolId = 'pu';
  state.campusAccountLogin = true;
  render(<LoginPage />);
  expect(screen.queryByTestId('platform-sign-in')).toBeNull();
  expect(screen.queryByRole('heading', { name: 'TronClass 登入目前未開放' })).toBeNull();
  expect(notOpenState()).toBeNull();
  const link = new URL(
    screen.getByRole('link', { name: '使用 TronClass 登入' }).getAttribute('href')!,
    'https://campus.local',
  );
  expect(link.pathname).toBe('/auth/platform/campus');
  expect(link.searchParams.get('returnUrl')).toBe('/friends?schoolId=pu');
});

it.each([
  '/grades?tab=semester&campus=pu',
  '/lost-found?source=school&schoolId=pu',
])('sends TronClass campus login the school task %s', (returnUrl) => {
  state.user = null;
  state.params = new URLSearchParams({ returnUrl, campus: 'pu' });
  state.selectedSchoolId = 'pu';
  state.campusAccountLogin = true;
  render(<LoginPage />);
  expect(screen.queryByTestId('platform-sign-in')).toBeNull();
  const link = new URL(
    screen.getByRole('link', { name: '使用 TronClass 登入' }).getAttribute('href')!,
    'https://campus.local',
  );
  expect(link.pathname).toBe('/auth/platform/campus');
  expect(link.searchParams.get('returnUrl')).toBe(returnUrl);
});

it('sends a nuni account without a school identity to connect TronClass for a school task', () => {
  state.user = null;
  state.platformSession = { platformAccountId: 'pa_1' };
  state.params = new URLSearchParams({ reconnect: 'school', returnUrl: '/appeals?schoolId=pu', campus: 'pu' });
  state.selectedSchoolId = 'pu';
  state.campusAccountLogin = true;
  render(<LoginPage />);
  expect(screen.getByRole('link', { name: '連接 TronClass' }).getAttribute('href')).toBe('/tronclass?campus=pu');
  expect(screen.queryByRole('link', { name: '使用 TronClass 登入' })).toBeNull();
});

it('returns a TronClass school identity to a school task without asking again', async () => {
  state.user = { uid: 'pu-410000001' };
  state.platformSession = { platformAccountId: 'pa_1' };
  state.params = new URLSearchParams({ returnUrl: '/friends?schoolId=pu', campus: 'pu' });
  state.selectedSchoolId = 'pu';
  state.campusAccountLogin = true;
  render(<LoginPage />);
  await waitFor(() => expect(replace).toHaveBeenCalledWith('/friends?schoolId=pu'));
});

it('keeps the paused notice when TronClass sign-in is not offered', () => {
  state.user = null;
  state.params = new URLSearchParams({ reconnect: 'school', returnUrl: '/friends?schoolId=pu', campus: 'pu' });
  state.selectedSchoolId = 'pu';
  state.campusAccountLogin = false;
  render(<LoginPage />);
  expect(screen.queryByRole('link', { name: '使用 TronClass 登入' })).toBeNull();
  expectSchoolLoginClosed();
});

/** Publishes what TronClassSchoolSessionBridge publishes for a TronClass sign-in. */
function TronClassSignedIn({ status, retry = () => undefined }: {
  status: 'syncing' | 'ready' | 'error';
  retry?: () => void;
}) {
  const publishSignIn = useContext(SchoolSessionSignInPublisherContext);
  const publishNotice = useSchoolSessionNoticePublisher();
  useLayoutEffect(() => publishSignIn({ settling: false, tronClass: true }), [publishSignIn]);
  useLayoutEffect(() => publishNotice({
    status, retry, message: status === 'error' ? '暫時無法確認校園身分，請重新確認。' : '', busy: status === 'syncing',
  }), [publishNotice, retry, status]);
  return null;
}

it('does not ask someone signed in with TronClass to sign in or connect TronClass again', () => {
  const retry = vi.fn();
  state.user = null;
  state.campusAccountLogin = true;
  state.selectedSchoolId = 'ntu';
  state.platformSession = { platformAccountId: 'pa_1' };
  state.params = new URLSearchParams({ returnUrl: '/orders', reconnect: 'school' });
  render(
    <SchoolSessionNoticeProvider>
      <TronClassSignedIn status="error" retry={retry} />
      <LoginPage />
    </SchoolSessionNoticeProvider>,
  );
  const notice = document.querySelector('[data-tronclass-signed-in]')!;
  expect(notice.querySelector('[role="status"]')?.textContent).toBe('暫時無法確認校園身分，請重新確認。');
  expect(screen.getByRole('heading', { name: 'TronClass 已登入' })).toBeTruthy();
  fireEvent.click(within(notice as HTMLElement).getByRole('button', { name: '重新確認校園身分' }));
  expect(retry).toHaveBeenCalledTimes(1);
  expect(screen.getByRole('button', { name: '登出並切換帳號' })).toBeTruthy();
  expect(screen.queryByTestId('platform-sign-in')).toBeNull();
  expect(screen.queryByText(/連接 TronClass|使用 TronClass 登入|學校帳號/)).toBeNull();
  expect(screen.queryByRole('textbox')).toBeNull();
  expect(replace).not.toHaveBeenCalled();
});

it('returns a TronClass sign-in to the page that asked once its campus identity is ready, at any school', async () => {
  state.user = { uid: 'ntu-s1234567' };
  state.selectedSchoolId = 'ntu';
  state.platformSession = { platformAccountId: 'pa_1' };
  state.params = new URLSearchParams({ returnUrl: '/orders?tab=open' });
  render(
    <SchoolSessionNoticeProvider>
      <TronClassSignedIn status="ready" />
      <LoginPage />
    </SchoolSessionNoticeProvider>,
  );
  expect(screen.getByText('正在回到原頁面…')).toBeTruthy();
  await waitFor(() => expect(replace).toHaveBeenCalledWith('/orders?tab=open'));
  expect(screen.queryByTestId('platform-sign-in')).toBeNull();
});
