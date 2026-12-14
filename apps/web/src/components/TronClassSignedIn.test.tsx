import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useContext, useLayoutEffect } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { AuthGuard, GuestAuthProvider, useAuth } from './AuthGuard';
import {
  SchoolSessionNoticeProvider,
  useSchoolSessionNoticePublisher,
  type SchoolSessionBridgeStatus,
} from './SchoolSessionNotice';
import { SchoolSessionSignInPublisherContext } from './SchoolSessionSettling';
import { SignInPrompt, TronClassSignedInNotice } from './TronClassSignedIn';

vi.mock('@/features/auth/client', () => ({ getAuth: vi.fn(() => null) }));
vi.mock('firebase/auth', () => ({ onAuthStateChanged: vi.fn(), signOut: vi.fn() }));

afterEach(cleanup);

type Bridge = {
  settling?: boolean;
  tronClass?: boolean;
  status?: SchoolSessionBridgeStatus;
  message?: string;
  busy?: boolean;
  retry?: () => void;
};

/** Stands in for TronClassSchoolSessionBridge: publishes what it would publish. */
function FakeBridge({ settling = false, tronClass = false, status, message = '', busy = false, retry }: Bridge) {
  const publishSignIn = useContext(SchoolSessionSignInPublisherContext);
  const publishNotice = useSchoolSessionNoticePublisher();
  useLayoutEffect(() => publishSignIn({ settling, tronClass }), [publishSignIn, settling, tronClass]);
  useLayoutEffect(() => {
    if (!status) return;
    return publishNotice({ status, message, busy, retry: retry ?? (() => undefined), visible: false });
  }, [publishNotice, status, message, busy, retry]);
  return null;
}

function LoginPrompt() {
  return (
    <section>
      <h2>登入後查看訂單</h2>
      <a href="/login?returnUrl=%2Forders">登入</a>
    </section>
  );
}

function renderPrompt(bridge: Bridge, prompt = <SignInPrompt><LoginPrompt /></SignInPrompt>) {
  return render(
    <SchoolSessionNoticeProvider>
      <FakeBridge {...bridge} />
      {prompt}
    </SchoolSessionNoticeProvider>,
  );
}

it('shows the page sign-in prompt unchanged outside the providers and to someone not signed in', () => {
  const view = render(<SignInPrompt><LoginPrompt /></SignInPrompt>);
  expect(screen.getByRole('link', { name: '登入' }).getAttribute('href')).toBe('/login?returnUrl=%2Forders');
  view.unmount();

  renderPrompt({ settling: false, tronClass: false });
  expect(screen.getByRole('heading', { name: '登入後查看訂單' })).toBeTruthy();
  expect(screen.queryByText('TronClass 已登入')).toBeNull();
});

it('never asks someone signed in with TronClass to sign in while the campus identity is checked', () => {
  renderPrompt({ tronClass: true, status: 'syncing' });
  expect(screen.getByRole('heading', { name: 'TronClass 已登入' })).toBeTruthy();
  expect(screen.getByRole('status').textContent).toBe('正在確認校園身分…');
  expect(screen.queryByRole('link')).toBeNull();
  expect(screen.queryByRole('button')).toBeNull();
  expect(screen.queryByText('登入後查看訂單')).toBeNull();
});

it.each<SchoolSessionBridgeStatus>(['error', 'unverified', 'idle'])(
  'offers a campus identity retry instead of the login page when the check ends as %s',
  (status) => {
    const retry = vi.fn();
    renderPrompt({ tronClass: true, status, message: '暫時無法確認校園身分，請稍後再試。', retry });
    expect(screen.getByRole('status').textContent).toBe(
      status === 'idle' ? '暫時無法確認校園身分，請稍後再試。' : '暫時無法確認校園身分，請稍後再試。',
    );
    fireEvent.click(screen.getByRole('button', { name: '重新確認校園身分' }));
    expect(retry).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('link')).toBeNull();
  },
);

it('keeps the retry hidden while a retry is running and uses a fallback line without a message', () => {
  const { rerender } = renderPrompt({ tronClass: true, status: 'error', busy: true });
  expect(screen.getByRole('status').textContent).toBe('正在確認校園身分…');
  expect(screen.queryByRole('button')).toBeNull();
  rerender(
    <SchoolSessionNoticeProvider>
      <FakeBridge tronClass status="idle" />
      <SignInPrompt><LoginPrompt /></SignInPrompt>
    </SchoolSessionNoticeProvider>,
  );
  expect(screen.getByRole('heading', { name: 'TronClass 已登入' })).toBeTruthy();
});

it('fits inline spots and pages whose title already says TronClass is signed in', () => {
  renderPrompt(
    { tronClass: true, status: 'error', message: '校園身分同步失敗。' },
    <>
      <SignInPrompt compact><a href="/login">登入</a></SignInPrompt>
      <TronClassSignedInNotice headingLevel={3} title={false} />
    </>,
  );
  expect(screen.queryByRole('link')).toBeNull();
  expect(screen.queryByRole('heading')).toBeNull();
  expect(screen.getAllByRole('status').map((node) => node.textContent)).toEqual([
    '校園身分同步失敗。',
    '校園身分同步失敗。',
  ]);
  expect(screen.getAllByRole('button', { name: '重新確認校園身分' })).toHaveLength(2);
});

function Status() {
  const { user, loading } = useAuth();
  return <p>{loading ? '確認中' : user ? user.uid : '未登入'}</p>;
}

it('reports the school session as loading, not signed out, while a TronClass sign-in settles', () => {
  const view = render(
    <GuestAuthProvider>
      <SchoolSessionNoticeProvider>
        <FakeBridge settling tronClass />
        <Status />
      </SchoolSessionNoticeProvider>
    </GuestAuthProvider>,
  );
  expect(screen.getByText('確認中')).toBeTruthy();
  view.rerender(
    <GuestAuthProvider>
      <SchoolSessionNoticeProvider>
        <FakeBridge settling={false} tronClass={false} />
        <Status />
      </SchoolSessionNoticeProvider>
    </GuestAuthProvider>,
  );
  expect(screen.getByText('未登入')).toBeTruthy();
});

it('does not send a TronClass sign-in whose campus identity failed back to the login page', async () => {
  const location = { pathname: '/orders', search: '', hash: '', href: '' };
  const retry = vi.fn();
  vi.stubGlobal('window', new Proxy(window, {
    get(target, property) {
      return property === 'location' ? location : Reflect.get(target, property);
    },
  }));
  try {
    const page = (guarded: boolean) => (
      <GuestAuthProvider>
        <SchoolSessionNoticeProvider>
          <FakeBridge tronClass status="error" message="校園身分同步失敗。" retry={retry} />
          {guarded && <AuthGuard fallback={<p>等待登入</p>}><p>我的訂單</p></AuthGuard>}
        </SchoolSessionNoticeProvider>
      </GuestAuthProvider>
    );
    // The bridge publishes before any page reads the sign-in, as in CampusProviders.
    const view = render(page(false));
    view.rerender(page(true));
    await act(async () => undefined);
    expect(location.href).toBe('');
    expect(screen.getByText('校園身分同步失敗。')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '重新確認校園身分' }));
    expect(retry).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('等待登入')).toBeNull();
    expect(screen.queryByText('我的訂單')).toBeNull();
  } finally {
    vi.unstubAllGlobals();
  }
});
