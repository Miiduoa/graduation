import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { SchoolAccountRequired, SCHOOL_FEATURE_CLOSED_COPY } from './SchoolAccountRequired';

const nuni: { value: { session: unknown } | null } = { value: null };
const options = { studentId: false, campusAccountLogin: false, loading: false, error: false, retry: vi.fn() };
vi.mock('@/features/nuni/Session', () => ({ useOptionalNuniSession: () => nuni.value }));
vi.mock('@/lib/signInOptions', () => ({
  useSignInOptions: () => options,
}));

beforeEach(() => {
  nuni.value = null;
  options.studentId = false;
  options.campusAccountLogin = false;
  options.loading = false;
  options.error = false;
  options.retry.mockClear();
});

it('offers retry on a lookup failure instead of announcing the feature is closed', () => {
  options.error = true;
  render(<SchoolAccountRequired returnUrl="/friends" alternative="先向同學確認。" />);
  expect(screen.getByRole('alert').textContent).toContain('暫時無法確認學校服務');
  expect(screen.queryByText(SCHOOL_FEATURE_CLOSED_COPY)).toBeNull();
  expect(screen.queryByRole('link', { name: /TronClass 登入/ })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '重新確認' }));
  expect(options.retry).toHaveBeenCalledOnce();
});

it('does not open a school login form when student ID is unavailable', () => {
  nuni.value = { session: { platformAccountId: 'g-1' } };
  render(
    <SchoolAccountRequired returnUrl="/appeals" alternative="申訴請先向授課老師或系辦反映。" />,
  );
  expect(screen.getByRole('heading', { name: SCHOOL_FEATURE_CLOSED_COPY })).toBeTruthy();
  expect(screen.getByText('申訴請先向授課老師或系辦反映。')).toBeTruthy();
  expect(screen.queryByRole('link', { name: /TronClass 登入/ })).toBeNull();
});

it('tells a Google account user what switching to the school account keeps', () => {
  options.studentId = true;
  nuni.value = { session: { platformAccountId: 'g-1' } };
  render(
    <SchoolAccountRequired returnUrl="/appeals" alternative="申訴請先向授課老師或系辦反映。" />,
  );
  expect(screen.getByRole('heading', { name: '這個功能要用 TronClass 登入才能用' })).toBeTruthy();
  expect(
    screen.getByText('改用 TronClass 登入不會登出你的 nuni 帳號，這台瀏覽器上的課表也會留著。'),
  ).toBeTruthy();
  const login = new URL(screen.getByRole('link', { name: '改用 TronClass 登入' }).getAttribute('href')!, 'https://campus.local');
  expect(Object.fromEntries(login.searchParams)).toEqual({ reconnect: 'school', returnUrl: '/appeals' });
});

it('offers the school login without the switch note when nobody is signed in', () => {
  options.studentId = true;
  render(
    <SchoolAccountRequired returnUrl="/friends" alternative="找同學請先用課堂或通訊軟體聯絡。" />,
  );
  expect(screen.getByRole('heading', { name: '這個功能要用 TronClass 登入才能用' })).toBeTruthy();
  expect(screen.queryByText(/不會登出你的 nuni 帳號/)).toBeNull();
  const login = new URL(screen.getByRole('link', { name: '用 TronClass 登入' }).getAttribute('href')!, 'https://campus.local');
  expect(Object.fromEntries(login.searchParams)).toEqual({ reconnect: 'school', returnUrl: '/friends' });
});

it('preserves the school course destination and campus when opening school login', () => {
  options.studentId = true;
  const returnUrl = '/school-courses?school=pu&schoolId=pu&campus=pu';
  render(<SchoolAccountRequired returnUrl={returnUrl} alternative="請先至 WOW Class 查看課程。" />);
  const href = screen.getByRole('link', { name: '用 TronClass 登入' }).getAttribute('href');
  expect(Object.fromEntries(new URL(href!, 'https://campus.local').searchParams)).toEqual({
    reconnect: 'school', returnUrl, school: 'pu', schoolId: 'pu', campus: 'pu',
  });
});

it('counts a TronClass sign-in as the school account when the student ID form is closed', () => {
  options.campusAccountLogin = true;
  render(<SchoolAccountRequired returnUrl="/friends?schoolId=pu" alternative="找同學請先用課堂或通訊軟體聯絡。" />);
  expect(screen.getByRole('heading', { name: '這個功能要用 TronClass 登入才能用' })).toBeTruthy();
  expect(screen.queryByText(SCHOOL_FEATURE_CLOSED_COPY)).toBeNull();
  const link = new URL(
    screen.getByRole('link', { name: '使用靜宜 TronClass 登入' }).getAttribute('href')!,
    'https://campus.local',
  );
  expect(link.pathname).toBe('/auth/platform/campus');
  expect(link.searchParams.get('returnUrl')).toBe('/friends?schoolId=pu');
});

it('does not tell an already-linked TronClass account to sign in or connect again', () => {
  options.campusAccountLogin = true;
  nuni.value = {
    session: { platformAccountId: 'pa-1', context: 'ctx', courseworkRevision: 'rev-1' },
    loading: false, error: '', pendingLogout: false,
  } as never;
  render(<SchoolAccountRequired returnUrl="/friends" />);
  expect(screen.getByRole('heading', { name: 'TronClass 已登入' })).toBeTruthy();
  expect(screen.getByText(/校園身分同步中/)).toBeTruthy();
  expect(screen.queryByRole('link', { name: /連接 TronClass|TronClass 登入/ })).toBeNull();
});

it('sends a signed-in nuni account without a school identity to connect TronClass', () => {
  options.campusAccountLogin = true;
  nuni.value = { session: { platformAccountId: 'g-1' } };
  render(<SchoolAccountRequired returnUrl="/appeals?schoolId=pu" alternative="申訴請先向授課老師或系辦反映。" />);
  expect(screen.getByRole('link', { name: '連接 TronClass' }).getAttribute('href')).toBe('/tronclass?campus=pu');
  expect(screen.queryByText(/不會登出你的 nuni 帳號/)).toBeNull();
});
