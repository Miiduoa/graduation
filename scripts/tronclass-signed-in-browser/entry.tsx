import { useContext, useLayoutEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import '@/app/globals.css';
import { GuestAuthProvider, useAuth } from '@/components/AuthGuard';
import { SchoolAccountRequired } from '@/components/SchoolAccountRequired';
import {
  SchoolSessionNotice,
  SchoolSessionNoticeProvider,
  useSchoolSessionNoticePublisher,
  type SchoolSessionBridgeStatus,
} from '@/components/SchoolSessionNotice';
import { SchoolSessionSignInPublisherContext } from '@/components/SchoolSessionSettling';
import { SignInPrompt } from '@/components/TronClassSignedIn';
import { SiteShell } from '@/components/SiteShell';
import { useOptionalNuniSession } from '@/features/nuni/Session';

const params = new URLSearchParams(window.location.search);
document.documentElement.dataset.theme = params.get('theme') === 'dark' ? 'dark' : 'light';
// guest: nobody signed in. settling: TronClass sign-in, campus identity not checked yet.
// failed: TronClass sign-in whose campus identity check failed.
const mode = params.get('state') ?? 'guest';

/**
 * Publishes what TronClassSchoolSessionBridge publishes, without Firebase or
 * TronClass: the sign-in state and the bridge notice. Retry goes back to checking.
 */
function FixtureBridge() {
  const publishSignIn = useContext(SchoolSessionSignInPublisherContext);
  const publishNotice = useSchoolSessionNoticePublisher();
  const session = useOptionalNuniSession()?.session;
  // The real bridge scopes its notice to the platform session it checked.
  const scopeKey = session ? JSON.stringify([session.platformAccountId, session.context]) : null;
  const [status, setStatus] = useState<SchoolSessionBridgeStatus>(mode === 'failed' ? 'error' : 'syncing');
  const [retries, setRetries] = useState(0);
  const tronClass = mode !== 'guest';
  useLayoutEffect(() => {
    publishSignIn({ settling: mode === 'settling', tronClass });
  }, [publishSignIn, tronClass]);
  useLayoutEffect(() => {
    if (!tronClass) return;
    return publishNotice({
      status,
      scopeKey,
      busy: status === 'syncing',
      message: status === 'error' ? '暫時無法確認校園身分，請重新確認。' : '',
      visible: status === 'error',
      retry: () => {
        setRetries((value) => value + 1);
        setStatus('syncing');
      },
    });
  }, [publishNotice, scopeKey, status, tronClass]);
  return <output hidden data-retries={retries} />;
}

/** The same shape as the orders, wallet and course pages: content needs the school session. */
function SchoolPage() {
  const { user, loading } = useAuth();
  if (loading) return <p role="status">正在確認登入狀態…</p>;
  if (!user) {
    return (
      <SignInPrompt>
        <section aria-label="需要登入">
          <h2>登入後查看訂單</h2>
          <a className="btn primary" href="/login?returnUrl=%2Forders">登入 TronClass</a>
        </section>
      </SignInPrompt>
    );
  }
  return <p>訂單內容</p>;
}

function InlinePrompt() {
  const { user, loading } = useAuth();
  if (loading || user) return null;
  return (
    <p>
      <SignInPrompt compact>
        <a href="/login?returnUrl=%2Flibrary">登入 TronClass 查看站內借閱</a>
      </SignInPrompt>
    </p>
  );
}

createRoot(document.getElementById('root')!).render(
  <GuestAuthProvider>
    <SchoolSessionNoticeProvider>
      <FixtureBridge />
      <SiteShell title="我的訂單">
        <SchoolSessionNotice />
        <SchoolPage />
        <InlinePrompt />
        <SchoolAccountRequired returnUrl="/appeals" headingLevel={2} />
      </SiteShell>
    </SchoolSessionNoticeProvider>
  </GuestAuthProvider>,
);
