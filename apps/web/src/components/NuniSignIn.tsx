'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { browserRequest, useNuniSession } from '@/features/nuni/Session';
import { platformDestination } from '@/lib/accountDestination';
import { ACCOUNT_TERMS } from '@campus/shared/src/accountWork';
import { getLoginIssueCopy, type LoginIssue } from '@/lib/loginIssue';
import { AccountConsent } from '@/components/legal/AccountConsent';
import styles from '@/app/servicePages.module.css';
import own from './NuniSignIn.module.css';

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

export function NuniSignIn({
  returnUrl,
  issue,
  disabled = false,
  onStart,
}: {
  returnUrl?: string;
  issue?: LoginIssue;
  disabled?: boolean;
  onStart?: () => boolean;
}) {
  const auth = useNuniSession();
  const [available, setAvailable] = useState<boolean | null>(null);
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
        if (active)
          setAvailable(
            !!value && typeof value === 'object' && 'google' in value && value.google === true,
          );
      })
      .catch(() => {
        if (active) setAvailable(false);
      });
    return () => {
      active = false;
    };
  }, [auth.session, auth.pendingLogout, auth.loading, auth.error, attempt]);

  return (
    <section className={`${styles.loginHelp} ${own.signIn}`} aria-labelledby="platform-sign-in-title">
      <h2 id="platform-sign-in-title">{platformReady ? `你的 ${ACCOUNT_TERMS.platformAccount}` : `登入 ${ACCOUNT_TERMS.platformAccount}`}</h2>
      <p>{purpose}</p>
        {issueCopy && (
          <div role="alert">
            <p>{issueCopy.title}</p>
            <p>
              {platformReady
                ? '你可以直接選擇「繼續使用」；若要改用另一個帳號，請先「登出並切換帳號」。'
                : issueCopy.recovery}
            </p>
            {!platformReady && <Link href="/search">先瀏覽公開資訊</Link>}
          </div>
        )}
      <div className={own.action}>
        {auth.loading ? (
          <p role="status">正在確認帳號…</p>
        ) : auth.pendingLogout ? (
          <div role="alert">
            <p>上一次登出尚未完成。請先結束登入，再選擇帳號。</p>
            <button className="btn" disabled={disabled} onClick={() => void auth.logout()}>
              重試登出
            </button>
          </div>
        ) : auth.error ? (
          <div role="alert">
            <p>{auth.error}</p>
            <button className="btn" disabled={disabled} onClick={() => void auth.refresh()}>
              重新確認帳號
            </button>
          </div>
        ) : auth.session ? (
          <>
            <p>你已登入 nuni 帳號。</p>
            <div className={own.sessionActions}>
              <Link className="btn primary" href={destination}>
                繼續使用
              </Link>
              <button className="btn" disabled={disabled} onClick={() => void auth.logout()}>
                登出並切換帳號
              </button>
            </div>
          </>
        ) : available ? (
          <form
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
            <button
              className={`btn primary ${own.google}`}
              type="submit"
              disabled={disabled || starting}
            >
              <GoogleMark />
              {starting ? '正在前往 Google…' : '使用 Google 帳號繼續'}
            </button>
          </form>
        ) : available === null ? (
          <p role="status">正在確認登入服務…</p>
        ) : (
          <div role="status">
            <p>目前無法使用帳號登入，請稍後再試。</p>
            <button
              className="btn"
              disabled={disabled}
              onClick={() => {
                setAvailable(null);
                setAttempt((value) => value + 1);
              }}
            >
              重新確認
            </button>
          </div>
        )}
      </div>
      <div className={own.notes}>
        <p>不需要先登入學校，也不要求學號或學校信箱。</p>
        {!platformReady && <p>
          第一次使用？透過 Google 繼續即可建立帳號，不必另外設定密碼。之後請使用同一個 Google
          帳號登入。
        </p>}
        <p>
          學生、教師與店家共用這個帳號入口。店家身分須另行申請及審核；課程身分依每門課的成員資格決定。Google
          登入不會自動取得校籍或管理權限。
        </p>
        <p>
          <Link href="/privacy" target="_blank" rel="noopener noreferrer">
            隱私政策（另開分頁）
          </Link>{' '}
          ·{' '}
          <Link href="/terms" target="_blank" rel="noopener noreferrer">
            服務條款（另開分頁）
          </Link>
        </p>
      </div>
    </section>
  );
}

/** The provider's mark, so the button reads as a Google sign-in before its label is read. */
function GoogleMark() {
  return (
    <span className={own.googleMark} aria-hidden="true">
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
