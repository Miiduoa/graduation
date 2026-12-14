'use client';

import { useWebLanguage } from '@/lib/useWebLanguage';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { browserRequest, useNuniSession } from '@/features/nuni/Session';
import { getTronClassLoginSchool } from '@campus/shared/src/tronClassLoginSchools';
import { campusLoginDestination, isStudentLoginDestination, platformDestination } from '@/lib/accountDestination';
import { resolveBrowseQuerySchoolId, useOptionalSelectedSchool } from '@/components/SelectedSchoolProvider';
import { useSignInOptions } from '@/lib/signInOptions';
import { getLoginIssueCopy, type LoginIssue } from '@/lib/loginIssue';
import { ACCOUNT_TERMS } from '@campus/shared/src/accountWork';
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
  if (path === '/tronclass') return '登入後回到 TronClass，查看自己的課程。';
  if (path.startsWith('/classroom/course/'))
    return '登入後回到這門課，繼續查看或繳交作業。';
  if (path === '/classroom/grades' || path === '/grades')
    return '登入後查看各門課目前的成績、等待公布與老師回饋。';
  if (path === '/social') return '登入後回到公開交流，閱讀貼文、參與討論與分享近況。';
  if (path === '/lost-found' || path.startsWith('/lost-found/platform'))
    return '登入後查看、刊登與管理失物招領，不需要先綁定 TronClass。';
  if (['/food', '/shops', '/shops/'].includes(path))
    return '登入後回到餐飲服務，查看自己的訂單與取餐進度。';
  if (path === '/map') return '登入後回到地圖，在此裝置收藏常用地點。';
  if (['/timetable', '/calendar', '/import'].includes(path))
    return '登入後回到你的課表、行程或資料匯入，不需要先綁定 TronClass。';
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
      <Link href={privacyHref} aria-label="隱私政策（另開分頁）" target="_blank" rel="noopener noreferrer">
        隱私政策
      </Link>
      <Link href={termsHref} aria-label="服務條款（另開分頁）" target="_blank" rel="noopener noreferrer">
        服務條款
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

/** The same student sign-in order at entry points embedded in protected pages. */
export function StudentSignIn({ returnUrl, issue }: { returnUrl?: string; issue?: LoginIssue | boolean }) {
  const { session, loading, error, pendingLogout } = useNuniSession();
  const selection = useOptionalSelectedSchool();
  const destination = platformDestination(returnUrl);
  const { pathname, searchParams } = new URL(destination, 'https://campus.local');
  const schoolId = resolveBrowseQuerySchoolId(selection?.schools ?? [], {
    campus: searchParams.get('campus'),
    schoolId: searchParams.get('schoolId'),
    school: searchParams.get('school'),
  }, selection?.selectedSchoolId ?? null);
  const guest = !session && !loading && !error && !pendingLogout;
  const eligible = guest && isStudentLoginDestination(pathname) && !selection?.requestedUnavailable &&
    getTronClassLoginSchool(schoolId) !== null;
  // 沒選學校、清掉學校或學校不在 TronClass 登入清單上時不顯示；清單上的學校有沒有開放由伺服器回報。
  const options = useSignInOptions(schoolId, eligible && !selection?.loading, 'school');
  if (eligible && (selection?.loading || options.loading)) {
    return <StatusView kind="loading" size="inline" title="正在確認登入方式…" />;
  }
  const loginIssue: LoginIssue | undefined = typeof issue === 'boolean'
    ? (issue ? 'expired' : undefined) : issue;
  const google = <NuniSignIn returnUrl={destination} issue={loginIssue} campusLoginAvailable={false} />;
  if (eligible && options.error) {
    // Google sign-in stays available; a failed school-options read must not
    // surface as a login-issue alert for untrusted `issue` query values.
    return google;
  }
  if (!eligible || !options.campusAccountLogin) return google;
  const campusSchoolId = getTronClassLoginSchool(schoolId)?.schoolId ?? 'pu';
  const campusReturn = returnUrl
    ? campusLoginDestination(returnUrl) : `/tronclass?${new URLSearchParams({ campus: campusSchoolId })}`;
  return (
    <section className={styles.method} aria-label="登入方式">
      <Link
        className="btn primary"
        href={`/auth/platform/campus?${new URLSearchParams({ returnUrl: campusReturn, school: campusSchoolId })}`}
      >
        使用 TronClass 登入
      </Link>
      <details className={styles.more} open={loginIssue ? true : undefined}>
        <summary>使用既有 nuni 帳號</summary>
        {google}
      </details>
    </section>
  );
}

export function NuniSignIn({
  returnUrl,
  issue,
  disabled = false,
  onStart,
  showFacts = true,
  campusLoginAvailable,
}: {
  returnUrl?: string;
  issue?: LoginIssue;
  disabled?: boolean;
  onStart?: () => boolean;
  /** The login page lists Google and school facts together in one disclosure. */
  showFacts?: boolean;
  /** Supplied by login pages that have already checked the selected campus. */
  campusLoginAvailable?: boolean;
}) {
  const t = useWebLanguage();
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
  const selection = useOptionalSelectedSchool();
  const schoolId = taskUrl.searchParams.get('campus') || taskUrl.searchParams.get('schoolId') || selection?.selectedSchoolId;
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

  const canStartCampusLogin = !disabled && !auth.session && !auth.pendingLogout && !auth.loading && !auth.error &&
    (!selection || (!selection.loading && !selection.requestedUnavailable && selection.catalogStatus === 'ready')) &&
    (!schoolId || schoolId === 'all' || getTronClassLoginSchool(schoolId) !== null) &&
    taskPath !== '/school/admin' && !taskPath.startsWith('/admin') && !taskPath.startsWith('/merchant');
  // 選了 TronClass 登入清單上的學校就看那間學校有沒有開放；沒選學校時沿用靜宜。
  const campusSchoolId = schoolId && schoolId !== 'all' ? getTronClassLoginSchool(schoolId)?.schoolId ?? null : null;
  const campusOptions = useSignInOptions(
    campusSchoolId ?? 'pu', canStartCampusLogin && campusLoginAvailable === undefined, 'school');
  const campusAvailable = canStartCampusLogin && (campusLoginAvailable ?? campusOptions.campusAccountLogin);

  // Account recovery must not race a credential check owned by the page. The
  // disabled fieldset below disables these buttons; the guard covers scripts.
  const guarded = (action: () => unknown) => () => {
    if (!disabled) void action();
  };
  const recheck = guarded(() => {
    setAvailability('checking');
    campusOptions.retry();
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
          你已登入 {ACCOUNT_TERMS.platformAccount}。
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
        <Button variant={campusAvailable ? 'default' : 'primary'} type="submit" fullWidth loading={starting} disabled={disabled || !consented}>
          {starting ? t('正在前往 Google…', 'Opening Google…') : t('使用 Google 帳號繼續', 'Continue with Google')}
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
          {platformReady ? `你的 ${ACCOUNT_TERMS.platformAccount}` : `登入 ${ACCOUNT_TERMS.platformAccount}`}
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
        {campusAvailable && !starting && (
          <Link
            className="btn primary"
            href={`/auth/platform/campus?${new URLSearchParams({
              returnUrl: campusLoginDestination(returnUrl),
              ...(campusSchoolId ? { school: campusSchoolId } : {}),
            })}`}
          >
            使用 TronClass 登入 nuni
          </Link>
        )}
        {(availability === 'available' || !campusAvailable) && state}
      </fieldset>
      {!platformReady && (!campusAvailable || availability === 'available') && (
        <p className={styles.scope}>
          <ShieldGlyph />
          {GOOGLE_SCOPE_NOTE}
        </p>
      )}
      {showFacts && !platformReady && (!campusAvailable || availability === 'available') && (
        <details className={styles.more}>
          <summary>登入會分享什麼？</summary>
          <GoogleSignInFacts />
          <SignInPolicyLinks />
        </details>
      )}
    </section>
  );
}
