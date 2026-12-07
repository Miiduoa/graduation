'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { browserRequest, useNuniSession } from '@/features/nuni/Session';
import { platformDestination } from '@/lib/accountDestination';
import { ACCOUNT_TERMS } from '@campus/shared/src/accountWork';
import { getLoginIssueCopy, type LoginIssue } from '@/lib/loginIssue';
import { AccountConsent } from '@/components/legal/AccountConsent';
import { Button } from '@/components/ui/Button';
import { StatusView } from '@/components/ui/StatusView';
import styles from './NuniSignIn.module.css';

function signInPurpose(path: string): string {
  if (path.startsWith('/merchant')) return '登入後繼續店家申請、查看審核進度與授權門市。';
  if (path === '/admin' || path.startsWith('/admin/'))
    return '登入後確認管理權限，再回到管理台。';
  if (path === '/school/admin')
    return '登入後回到學校管理頁。請使用平台營運人員替你加入學校時填的那個 Google 帳號。';
  if (path === '/tronclass') return '登入後會回到靜宜玩課雲連接頁，再使用自己的校方帳號取得課程資料。';
  if (path.startsWith('/classroom/course/'))
    return '登入後回到這門課，繼續查看或繳交作業。';
  if (path === '/classroom/grades' || path === '/grades')
    return '登入後查看各門課目前的成績、等待公布與老師回饋。';
  if (path === '/social') return '登入後回到公開交流，閱讀貼文、參與討論與分享近況。';
  if (path === '/lost-found' || path.startsWith('/lost-found/platform'))
    return '登入後查看、刊登與管理失物招領，不需要先綁定學校帳號。';
  if (['/food', '/shops', '/shops/'].includes(path))
    return '登入後回到餐飲服務，查看自己的訂單與取餐進度。';
  if (path === '/map') return '登入後回到地圖，在此裝置收藏常用地點。';
  if (['/timetable', '/calendar', '/import'].includes(path))
    return '登入後回到你的課表、行程或資料匯入，不需要先綁定學校帳號。';
  if (path === '/dormitory') return '登入後整理自己的住宿備忘、設備問題與入住退宿清單。';
  if (path === '/classroom/material-bookmarks') return '登入後回到你收藏的課程教材。';
  return '繼續課程、作業與公開看板。';
}

/** The one honesty-critical sentence that stays visible next to the Google button. */
export const GOOGLE_SCOPE_NOTE = 'Google 登入不會取得校籍或管理權限。';

/**
 * What a Google sign-in shares and grants. The OAuth request asks only for
 * `openid email profile`, so name, email and profile picture are all Google sends.
 */
export function GoogleSignInFacts({ signedIn = false }: { signedIn?: boolean }) {
  return (
    <ul className={styles.facts}>
      <li>
        Google 會提供你的名稱、電子郵件與大頭貼，用來建立與辨識帳號；nuni 不會取得你的 Google 密碼。
      </li>
      {!signedIn && (
        <li>
          第一次使用？透過 Google 繼續即可建立帳號，不必另外設定密碼。之後請使用同一個 Google
          帳號登入。
        </li>
      )}
      <li>不需要先登入學校，也不要求學號或學校信箱。</li>
      <li>
        學生、教師與店家共用這個帳號入口。店家身分須另行申請及審核；課程身分依每門課的成員資格決定。
      </li>
    </ul>
  );
}

export function SignInPolicyLinks({
  privacyHref = '/privacy',
  termsHref = '/terms',
}: {
  privacyHref?: string;
  termsHref?: string;
}) {
  return (
    <p className={styles.policy}>
      {/* A new tab keeps the sign-in confirmations chosen on this page. */}
      <Link href={privacyHref} target="_blank" rel="noopener noreferrer">
        隱私政策（另開分頁）
      </Link>
      <Link href={termsHref} target="_blank" rel="noopener noreferrer">
        服務條款（另開分頁）
      </Link>
    </p>
  );
}

function ShieldGlyph() {
  return (
    <svg viewBox="0 0 20 20" width="16" height="16" fill="none" aria-hidden="true" focusable="false">
      <path
        d="M10 2.5 4 4.75v4.5c0 3.6 2.55 6.6 6 7.75 3.45-1.15 6-4.15 6-7.75v-4.5L10 2.5Z"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function CheckGlyph() {
  return (
    <svg viewBox="0 0 20 20" width="18" height="18" fill="none" aria-hidden="true" focusable="false">
      <circle cx="10" cy="10" r="7.5" stroke="currentColor" strokeWidth="1.5" />
      <path
        d="m6.75 10.25 2.25 2.25 4.25-4.5"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function NuniSignIn({
  returnUrl,
  issue,
  disabled = false,
  onStart,
  showFacts = true,
}: {
  returnUrl?: string;
  issue?: LoginIssue;
  disabled?: boolean;
  onStart?: () => boolean;
  /** The login page lists Google and school facts together in one disclosure. */
  showFacts?: boolean;
}) {
  const auth = useNuniSession();
  // A failed check is an error (Google may still be on); only the server's own
  // answer can say Google sign-in is unavailable.
  const [availability, setAvailability] = useState<
    'checking' | 'available' | 'unavailable' | 'error'
  >('checking');
  const [attempt, setAttempt] = useState(0);
  const submitting = useRef(false);
  const [starting, setStarting] = useState(false);
  const [consented, setConsented] = useState(false);
  const destination = platformDestination(returnUrl);
  const platformReady = !!auth.session && !auth.loading && !auth.pendingLogout && !auth.error;
  const issueCopy = getLoginIssueCopy(issue);
  const taskUrl = new URL(destination, 'https://campus.local');
  const taskPath = taskUrl.pathname;
  const purpose = signInPurpose(taskPath);
  useEffect(() => {
    const restore = () => {
      submitting.current = false;
      setStarting(false);
    };
    window.addEventListener('pageshow', restore);
    return () => window.removeEventListener('pageshow', restore);
  }, []);
  useEffect(() => {
    if (auth.session || auth.pendingLogout || auth.loading || auth.error) return;
    let active = true;
    void browserRequest('sign-in-options')
      .then((value) => {
        if (!active) return;
        const google =
          !!value && typeof value === 'object' && 'google' in value && value.google === true;
        setAvailability(google ? 'available' : 'unavailable');
      })
      .catch(() => {
        if (active) setAvailability('error');
      });
    return () => {
      active = false;
    };
  }, [auth.session, auth.pendingLogout, auth.loading, auth.error, attempt]);

  // Account recovery must not race a credential check owned by the page. The
  // disabled fieldset below disables these buttons; the guard covers scripts.
  const guarded = (action: () => unknown) => () => {
    if (!disabled) void action();
  };
  const recheck = guarded(() => {
    setAvailability('checking');
    setAttempt((value) => value + 1);
  });

  let state;
  if (auth.loading) {
    state = <StatusView kind="loading" size="inline" title="正在確認帳號…" />;
  } else if (auth.pendingLogout) {
    state = (
      <StatusView
        kind="error"
        size="inline"
        headingLevel={3}
        title="上一次登出尚未完成"
        description="請先結束登入，再選擇帳號。"
        retryLabel="重試登出"
        onRetry={guarded(() => auth.logout())}
      />
    );
  } else if (auth.error) {
    state = (
      <StatusView
        kind="error"
        size="inline"
        headingLevel={3}
        title="暫時無法確認帳號"
        description={auth.error}
        retryLabel="重新確認帳號"
        onRetry={guarded(() => auth.refresh())}
      />
    );
  } else if (auth.session) {
    state = (
      <div className={styles.signedIn}>
        <p className={styles.account}>
          <CheckGlyph />
          你已登入 nuni 帳號。
        </p>
        <div className={styles.actions}>
          <Link className="btn primary" href={destination}>
            繼續使用
          </Link>
          <button className="btn" type="button" disabled={disabled} onClick={() => void auth.logout()}>
            登出並切換帳號
          </button>
        </div>
      </div>
    );
  } else if (availability === 'available') {
    state = (
      <form
        className={styles.form}
        action={`/auth/platform/start?returnUrl=${encodeURIComponent(destination)}`}
        method="post"
        aria-busy={starting}
        onSubmit={(event) => {
          if (!consented || disabled || submitting.current || onStart?.() === false) {
            event.preventDefault();
            return;
          }
          submitting.current = true;
          setStarting(true);
        }}
      >
        <AccountConsent disabled={disabled} onChange={setConsented} />
        <Button
          variant="primary"
          type="submit"
          fullWidth
          loading={starting}
          disabled={disabled}
          icon={<GoogleMark />}
        >
          {starting ? '正在前往 Google…' : '使用 Google 帳號繼續'}
        </Button>
      </form>
    );
  } else if (availability === 'checking') {
    state = <StatusView kind="loading" size="inline" title="正在確認登入服務…" />;
  } else if (availability === 'error') {
    state = (
      <StatusView
        kind="error"
        size="inline"
        headingLevel={3}
        title="暫時無法確認登入服務"
        retryLabel="重新確認"
        onRetry={recheck}
      />
    );
  } else {
    state = (
      <StatusView
        kind="unavailable"
        size="inline"
        headingLevel={3}
        title="目前無法使用 Google 登入"
        description="請稍後再試，或先瀏覽不需登入的校園資訊。"
        action={{ label: '重新確認', onClick: recheck }}
      />
    );
  }

  return (
    <section className={styles.method} aria-labelledby="platform-sign-in-title">
      <div className={styles.heading}>
        <h2 id="platform-sign-in-title">
          {platformReady
            ? `你的 ${ACCOUNT_TERMS.platformAccount}`
            : `登入 ${ACCOUNT_TERMS.platformAccount}`}
        </h2>
        <p>{purpose}</p>
      </div>
      {issueCopy && (
        <div role="alert" className={styles.issue}>
          <p>{issueCopy.title}</p>
          <p>
            {platformReady
              ? '你可以直接選擇「繼續使用」；若要改用另一個帳號，請先「登出並切換帳號」。'
              : issueCopy.recovery}
          </p>
          {!platformReady && <Link href="/search">先瀏覽公開資訊</Link>}
        </div>
      )}
      <fieldset className={styles.slot} disabled={disabled}>
        {state}
      </fieldset>
      {!platformReady && (
        <p className={styles.scope}>
          <ShieldGlyph />
          {GOOGLE_SCOPE_NOTE}
        </p>
      )}
      {showFacts && !platformReady && (
        <details className={styles.more}>
          <summary>登入會分享什麼？</summary>
          <GoogleSignInFacts />
          <SignInPolicyLinks />
        </details>
      )}
    </section>
  );
}

/** The provider's mark, so the button reads as a Google sign-in before its label is read. */
function GoogleMark() {
  return (
    <span className={styles.googleMark} aria-hidden="true">
      <svg viewBox="0 0 18 18" width="18" height="18" focusable="false">
        <path
          fill="#4285F4"
          d="M17.64 9.2c0-.64-.06-1.25-.16-1.84H9v3.48h4.84a4.14 4.14 0 0 1-1.8 2.72v2.26h2.92c1.7-1.57 2.68-3.88 2.68-6.62Z"
        />
        <path
          fill="#34A853"
          d="M9 18c2.43 0 4.47-.8 5.96-2.18l-2.92-2.26c-.8.54-1.84.86-3.04.86-2.34 0-4.33-1.58-5.04-3.71H.96v2.33A9 9 0 0 0 9 18Z"
        />
        <path
          fill="#FBBC05"
          d="M3.96 10.71a5.41 5.41 0 0 1 0-3.42V4.96H.96a9 9 0 0 0 0 8.08l3-2.33Z"
        />
        <path
          fill="#EA4335"
          d="M9 3.58c1.32 0 2.5.45 3.44 1.35l2.58-2.58C13.46.89 11.43 0 9 0A9 9 0 0 0 .96 4.96l3 2.33C4.67 5.16 6.66 3.58 9 3.58Z"
        />
      </svg>
    </span>
  );
}
