'use client';

import { AccountConsent } from '@/components/legal/AccountConsent';
import { readLoginIssue, type LoginIssue } from '@/lib/loginIssue';

import { Suspense, useEffect, useRef, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { AccountRoleLinks } from '@/components/AccountRoleLinks';
import { SiteShell } from '@/components/SiteShell';
import { Input, Select } from '@/components/ui/Input';
import { Button } from '@/components/ui/Button';
import { StatusView } from '@/components/ui/StatusView';
import { useSearchParams } from 'next/navigation';
import {
  getSchoolLearningEntry,
  getSchoolTronClassEntry,
  TRONCLASS_LOGIN_DIRECTORY,
} from '@campus/shared/src/schoolLearningPlatforms';
import { isProvidenceSchoolId } from '@campus/shared/src/schoolIds';
import { isPuEcampusDataFetchEnabled } from '@campus/shared/src/puEcampusDataPolicy';
import { isPuTeacherAccount } from '@/lib/server/puIdentity';
import { useAuth } from '@/components/AuthGuard';
import { isEmulatorTestEnv, isFirebaseConfigured, signInWithPuStudentId } from '@/features/auth/client';
import {
  collapseInternalPathHash,
  navigateAfterLogin,
  readLoginReturnParam,
  sanitizeInternalPath,
} from '@/lib/navigation';
import { ACCOUNT_TERMS } from '@campus/shared/src/accountWork';
import loginStyles from './login.module.css';
import { GoogleSignInFacts, NuniSignIn, SignInPolicyLinks } from '@/components/NuniSignIn';
import { useNuniSession } from '@/features/nuni/Session';
import { isStudentLoginDestination, platformDestination } from '@/lib/accountDestination';
import { isPublicCampusPath, publicCampusServices } from '@/lib/publicCampusServices';
import { useOptionalSelectedSchool } from '@/components/SelectedSchoolProvider';
import { SchoolLoginHttpError, schoolLoginFailureCopy } from '@/lib/schoolLoginErrorCopy';
import { STUDENT_ID_PREPARING_COPY, useSignInOptions } from '@/lib/signInOptions';
import {
  buildCampusNavigationSearch,
  campusServiceHref,
  useCampusNavigationSearch,
} from '@/lib/campusNavigation';
import { isLoginTronClassWorkspaceAvailable } from '@/lib/tronClassConnectEntry';

function loginDestination(value: string | null): string {
  const safe = collapseInternalPathHash(
    sanitizeInternalPath(value && value.length <= 1200 ? value : null),
  );
  try {
    const path = decodeURIComponent(new URL(safe, 'https://campus.local').pathname).replace(
      /\/+$/,
      '',
    );
    if (
      ['/login', '/classroom/login', '/admin/login', '/sso-callback'].includes(path) ||
      /^\/(?:auth|api|_next)(?:\/|$)/.test(path)
    )
      return '/';
    return safe;
  } catch {
    return '/';
  }
}

function DisclosureChevron() {
  return (
    <svg
      className={loginStyles.disclosureChevron}
      viewBox="0 0 20 20"
      width="18"
      height="18"
      fill="none"
      aria-hidden="true"
      focusable="false"
    >
      <path
        d="m5.5 7.75 4.5 4.5 4.5-4.5"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function RowChevron() {
  return (
    <svg
      className={loginStyles.rowChevron}
      viewBox="0 0 20 20"
      width="18"
      height="18"
      fill="none"
      aria-hidden="true"
      focusable="false"
    >
      <path
        d="m7.75 5.5 4.5 4.5-4.5 4.5"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

// The shared copy leads with the fact; show it as the state's title and the
// rest (what still works) as its description.
const notOpenBreak = STUDENT_ID_PREPARING_COPY.indexOf('。');
const notOpenTitle =
  notOpenBreak > 0 ? STUDENT_ID_PREPARING_COPY.slice(0, notOpenBreak) : STUDENT_ID_PREPARING_COPY;
const notOpenDetail = notOpenBreak > 0 ? STUDENT_ID_PREPARING_COPY.slice(notOpenBreak + 1) : '';

function goAfterLogin(destination: string) {
  // App Router 的 router.replace 在登入後帳號／校園狀態更新時可能被取消，
  // 回到「/」時可見 /?_rsc 中斷、畫面停在 /login。改以整頁導向離開登入頁。
  navigateAfterLogin((href) => window.location.replace(href), destination);
}

function LoginForm({
  destination,
  reconnect,
  issue,
}: {
  destination: string;
  reconnect: boolean;
  issue?: LoginIssue;
}) {
  const { user, loading: schoolLoading } = useAuth();
  const platformAuth = useNuniSession();
  const selection = useOptionalSelectedSchool();
  const params = useSearchParams();
  const campusSearch = useCampusNavigationSearch(params);
  const selectedSchoolId = selection?.selectedSchoolId ?? null;
  const schoolDirectoryReady = !selection || !selection.loading;
  const navigationSearch = selection?.requestedUnavailable
    ? buildCampusNavigationSearch(params)
    : campusSearch;
  const href = (path: string) => campusServiceHref(path, navigationSearch);
  const importHref = href('/import');
  const options = useSignInOptions(selectedSchoolId, schoolDirectoryReady, 'school');
  const [studentId, setStudentId] = useState('');
  const [password, setPassword] = useState('');
  const [consented, setConsented] = useState(false);
  const busyRef = useRef<'school' | 'platform' | null>(null);
  const returning = useRef(false);
  const request = useRef<AbortController | null>(null);
  const [busy, setBusy] = useState(false);
  const [platformBusy, setPlatformBusy] = useState(false);
  const [error, setError] = useState('');
  const previousSchoolId = useRef(selectedSchoolId);
  const schoolTask = reconnect || platformDestination(destination) !== destination;
  const schoolAvailable = options.studentId;
  const localEmulator = process.env.NODE_ENV === 'development' && isEmulatorTestEnv();
  const puStudentPaused = schoolAvailable && (!selectedSchoolId || selectedSchoolId === 'pu') &&
    !isPuEcampusDataFetchEnabled();
  const acceptsAccount = !puStudentPaused || isPuTeacherAccount(studentId.trim());
  const schoolRequired = schoolTask && schoolAvailable;
  const hasSchoolIdentity = Boolean(
    user?.uid.startsWith('pu-') && (!selectedSchoolId || selectedSchoolId === 'pu'),
  );
  const schoolUnavailable = schoolTask && !options.loading && !options.error && !schoolAvailable;
  // School destinations stay school-only; Google must not appear to fulfill them.
  const hideGoogle = schoolTask;
  const taskPath = new URL(destination, 'https://campus.local').pathname;
  const confirmedSchool =
    selectedSchoolId &&
    schoolDirectoryReady &&
    selection?.catalogStatus === 'ready' &&
    !selection.requestedUnavailable &&
    selection.selectedSchool?.id === selectedSchoolId
      ? selection.selectedSchool
      : null;
  const generalEntry = !schoolTask && taskPath === '/';
  const guestEntry = generalEntry && !platformAuth.session && !platformAuth.loading &&
    !platformAuth.error && !platformAuth.pendingLogout;
  const schoolFirst = guestEntry && !!confirmedSchool && !options.loading && !options.error &&
    schoolAvailable && !puStudentPaused;
  const officialLms = confirmedSchool
    ? getSchoolTronClassEntry(confirmedSchool.id, confirmedSchool.name)
    : null;
  const otherSchoolEntry = guestEntry && confirmedSchool && !officialLms
    ? getSchoolLearningEntry(confirmedSchool.id, confirmedSchool.name)
    : null;
  const workspaceAvailable = isLoginTronClassWorkspaceAvailable({
    schoolTask,
    officialLms: Boolean(officialLms),
    schoolId: confirmedSchool?.id,
    tronClassWorkspace: options.tronClassWorkspace,
    optionsLoading: options.loading,
    optionsError: Boolean(options.error),
  });
  // A general or explicitly cleared campus scope is not a verified Providence selection.
  const campusLoginAvailable = isProvidenceSchoolId(confirmedSchool?.id) && options.campusAccountLogin &&
    !schoolTask && isStudentLoginDestination(taskPath) && !options.loading && !options.error && !platformAuth.loading &&
    !platformAuth.error && !platformAuth.pendingLogout;
  const campusReturn = generalEntry ? '/tronclass?campus=pu' : destination;
  let schoolHeading = '用學校帳號登入';
  if (puStudentPaused) schoolHeading = '靜宜教師登入';
  else if (schoolTask) schoolHeading = '確認你的學校帳號';
  const continueSchoolSession = schoolRequired || (
    taskPath === '/tronclass' && !platformAuth.session && !platformAuth.loading &&
    !platformAuth.pendingLogout && !platformAuth.error
  );
  const publicDestination = isPublicCampusPath(taskPath);
  const merchantTask =
    !reconnect && ['/merchant', '/merchant/apply', '/merchant/workspace'].includes(taskPath);
  const directoryDestination = href('/search');
  const guestDestination = publicDestination ? destination : directoryDestination;
  useEffect(() => {
    const restore = () => {
      if (busyRef.current === 'platform') {
        busyRef.current = null;
        setPlatformBusy(false);
      }
    };
    window.addEventListener('pageshow', restore);
    return () => {
      request.current?.abort();
      window.removeEventListener('pageshow', restore);
    };
  }, []);
  useEffect(() => {
    // 登入成功後帳號作用域會重讀校園偏好，目錄會短暫未就緒並清空 selectedSchoolId。
    // 那不是使用者改選校園，不能中斷正在進行的學號登入或登入後導頁。
    if (!schoolDirectoryReady) return;
    if (previousSchoolId.current === selectedSchoolId) return;
    previousSchoolId.current = selectedSchoolId;
    if (returning.current) return;
    request.current?.abort();
    request.current = null;
    if (busyRef.current === 'school') {
      busyRef.current = null;
      setBusy(false);
    }
    setStudentId('');
    setPassword('');
    setError('');
  }, [selectedSchoolId, schoolDirectoryReady]);
  useEffect(() => {
    if (
      !schoolLoading &&
      !busyRef.current &&
      !returning.current &&
      hasSchoolIdentity &&
      continueSchoolSession &&
      !reconnect
    ) {
      returning.current = true;
      goAfterLogin(destination);
    }
  }, [hasSchoolIdentity, schoolLoading, destination, reconnect, continueSchoolSession]);
  async function login(event: FormEvent) {
    event.preventDefault();
    if (!acceptsAccount || !consented) return;
    await runSchoolLogin(studentId.trim().toUpperCase(), password);
  }
  async function runSchoolLogin(account: string, secret: string, targetSchoolId = selectedSchoolId) {
    if (busyRef.current || returning.current || schoolLoading || !schoolAvailable) return;
    setError('');
    if (!isFirebaseConfigured()) {
      setError('登入服務尚未連線，請稍後再試。');
      return;
    }
    busyRef.current = 'school';
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    try {
      const authenticated = targetSchoolId
        ? await signInWithPuStudentId(
            account,
            secret,
            controller.signal,
            targetSchoolId,
          )
        : await signInWithPuStudentId(account, secret, controller.signal);
      if (controller.signal.aborted) return;
      if (!authenticated) throw new Error('登入服務尚未連線。');
      setPassword('');
      returning.current = true;
      goAfterLogin(destination);
    } catch (error) {
      if (controller.signal.aborted) return;
      if (error instanceof SchoolLoginHttpError && error.status === 401) setPassword('');
      setError(schoolLoginFailureCopy(error));
    } finally {
      if (!controller.signal.aborted && !returning.current) {
        busyRef.current = null;
        setBusy(false);
      }
    }
  }
  // Auto-expand school sign-in only when it is the task or the chosen campus
  // supports it; once the person toggles it, their choice wins so the panel
  // never collapses under them while they change the school inside it.
  const autoOpenSchool = schoolTask || schoolFirst;
  const [schoolToggled, setSchoolToggled] = useState<boolean | null>(null);
  const schoolOpen = schoolToggled ?? autoOpenSchool;
  if (merchantTask) {
    return (
      <SiteShell
        title="店家帳號登入"
        subtitle="第一次使用可透過 Google 建立帳號。已申請店家請用原帳號登入。"
      >
        <div className={loginStyles.flow}>
          <NuniSignIn returnUrl={destination} issue={issue} />
          <nav className={loginStyles.footerLinks} aria-label="其他登入方式">
            <Link href={href('/login')} transitionTypes={['nav-back']}>
              查看其他身分入口
            </Link>
          </nav>
        </div>
      </SiteShell>
    );
  }
  const locked = busy || platformBusy || schoolLoading;
  const platformSignIn = !hideGoogle ? (
    <NuniSignIn
      returnUrl={destination}
      issue={issue}
      disabled={busy}
      showFacts={false}
      onStart={() => {
        if (busyRef.current) return false;
        busyRef.current = 'platform';
        setPlatformBusy(true);
        return true;
      }}
    />
  ) : null;
  const schoolPicker = (selection?.schools?.length ?? 0) > 0 && (
    <Select
      id="login-school"
      label="選擇學校"
      value={selectedSchoolId ?? ''}
      onChange={(event) => selection?.selectSchool(event.target.value || null)}
      disabled={locked || !schoolDirectoryReady}
      options={[
        { value: '', label: '全部校園／未指定' },
        ...(selection?.schools ?? []).map((school) => ({ value: school.id, label: school.name })),
      ]}
    />
  );
  const externalLink = (url: string, label: string, primary = false) => (
    <a
      key={url}
      className={primary ? 'btn primary' : 'btn'}
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      referrerPolicy="no-referrer"
    >
      {label} <span aria-hidden="true">↗</span>
    </a>
  );
  const directoryEntry = !schoolTask && !officialLms && otherSchoolEntry?.kind !== 'platform';
  const nuniWorkspaceLink = workspaceAvailable && !campusLoginAvailable ? (
    <Link className="btn primary" href="/tronclass" transitionTypes={['nav-forward']}>
      在 nuni 連接靜宜玩課雲
    </Link>
  ) : null;
  const schoolPortals = officialLms ? (
    <div className={loginStyles.portal}>
      <p className={loginStyles.note}>
        {campusLoginAvailable ? '登入後即可查看玩課雲課務。' : workspaceAvailable
          ? '登入 nuni 並連接自己的靜宜帳號後，可從課程清單選擇要讀取的資料。'
          : '在校方網站登入即可查看自己的課程。此入口不會將資料同步到 nuni。'}
      </p>
      <div className={loginStyles.actions}>
        {nuniWorkspaceLink}
        {externalLink(officialLms.url, `前往 ${officialLms.label}`)}
      </div>
    </div>
  ) : otherSchoolEntry || directoryEntry ? (
    <div className={loginStyles.portal}>
      {directoryEntry && <p className={loginStyles.note}>{TRONCLASS_LOGIN_DIRECTORY.description}</p>}
      <div className={loginStyles.actions}>
        {otherSchoolEntry?.links.map((link) => externalLink(link.url, `前往 ${link.label}`))}
        {directoryEntry &&
          externalLink(TRONCLASS_LOGIN_DIRECTORY.url, TRONCLASS_LOGIN_DIRECTORY.label)}
      </div>
    </div>
  ) : null;
  const courseEntry =
    !schoolTask && (nuniWorkspaceLink || schoolPortals) ? (
      <section className={loginStyles.courseEntry} aria-labelledby="school-course-title">
        <div className={loginStyles.browseHead}>
          <h2 id="school-course-title">我的學校課程</h2>
          <p>連接 nuni 的靜宜玩課雲，或前往校方網站查看課程。</p>
        </div>
        {schoolPortals}
      </section>
    ) : null;
  let schoolState;
  if (options.loading) {
    schoolState = <StatusView kind="loading" size="inline" title="正在確認登入方式…" />;
  } else if (options.error) {
    schoolState = (
      <StatusView
        kind="error"
        size="inline"
        headingLevel={3}
        title="暫時無法確認登入方式"
        description="請重新連線後再試。"
        retryLabel="重新確認登入方式"
        onRetry={options.retry}
      />
    );
  } else if (schoolAvailable) {
    schoolState = (
      <form className={loginStyles.form} onSubmit={login} aria-busy={busy}>
        <p className={loginStyles.note}>
          {puStudentPaused
            ? '靜宜學生的 E 校園登入已暫停。你仍可匯入自己的課表與成績。教師可用校方教師帳號，透過玩課雲驗證身分。'
            : '輸入學號與密碼，完成後返回原本的頁面。'}
        </p>
        <Input
          id="student-id"
          name="studentId"
          label={puStudentPaused ? '教師帳號' : '學號'}
          value={studentId}
          onChange={(e) => {
            setStudentId(e.target.value);
            if (puStudentPaused && !isPuTeacherAccount(e.target.value.trim())) setPassword('');
            setError('');
          }}
          maxLength={64}
          required
          autoComplete="username"
          autoCapitalize="characters"
          spellCheck={false}
          disabled={locked}
        />
        <Input
          id="password"
          name="password"
          label="密碼"
          type="password"
          value={password}
          onChange={(e) => {
            setPassword(e.target.value);
            setError('');
          }}
          required
          autoComplete="current-password"
          disabled={locked || !acceptsAccount}
        />
        <AccountConsent disabled={locked} onChange={setConsented} />
        {busy && (
          <p role="status" className={loginStyles.progress}>
            {puStudentPaused ? '正在驗證教師帳號…' : '正在驗證帳號與建立校務資料連線…'}
          </p>
        )}
        {error && !localEmulator && (
          <p role="alert" className={loginStyles.error}>
            {error}
          </p>
        )}
        <Button
          variant={hideGoogle ? 'primary' : 'default'}
          type="submit"
          fullWidth
          loading={busy}
          disabled={locked || !acceptsAccount || !studentId.trim() || !password || !consented}
        >
          {schoolLoading
            ? '正在確認學校帳號…'
            : busy
              ? '連線中…'
              : puStudentPaused
                ? '使用教師帳號登入'
                : '連線學校帳號'}
        </Button>
      </form>
    );
  } else if (schoolUnavailable) {
    schoolState = (
      <div role="status">
        <StatusView
          kind="unavailable"
          size="inline"
          headingLevel={3}
          title="學校帳號登入目前未開放"
          description="暫時無法連線這項服務。你原本要開啟的頁面已保留。"
        />
      </div>
    );
  } else {
    schoolState = (
      <div role="status">
        <StatusView
          kind="unavailable"
          size="inline"
          headingLevel={3}
          title={notOpenTitle}
          description={notOpenDetail || undefined}
        />
      </div>
    );
  }
  const schoolMeta = puStudentPaused
    ? '學生校務登入暫停'
    : confirmedSchool
      ? confirmedSchool.name
      : '選擇你的學校';
  const schoolSignIn = (
    <details
      className={loginStyles.school}
      aria-label="學校帳號登入"
      open={schoolOpen}
      onToggle={(event) => {
        const next = event.currentTarget.open;
        if (next !== schoolOpen) setSchoolToggled(next);
      }}
    >
      <summary className={loginStyles.schoolSummary}>
        <h2>{schoolHeading}</h2>
        <span className={loginStyles.schoolMeta}>{schoolMeta}</span>
        <DisclosureChevron />
      </summary>
      <div className={loginStyles.schoolBody}>
        {schoolPicker}
        <div className={loginStyles.schoolState}>{schoolState}</div>
        <div className={loginStyles.importRoute}>
          <Link href={importHref} className={loginStyles.rowLink} transitionTypes={['nav-forward']}>
            <span className={loginStyles.rowText}>
              <strong>前往資料匯入</strong>
              <span>可自行匯入課表、成績與活動</span>
            </span>
            <RowChevron />
          </Link>
          <p className={loginStyles.hint}>
            直接複製網頁表格貼上，或匯入從學校下載的 HTML、PDF、CSV 與截圖，不必提供學校密碼。
          </p>
        </div>
      </div>
    </details>
  );
  return (
    <SiteShell
      title={
        reconnect && user && schoolAvailable
          ? '重新連線學校帳號'
          : schoolTask
            ? '連線學校帳號'
            : '登入'
      }
      subtitle={
        schoolRequired
          ? publicDestination
            ? '你選擇的個人功能仍使用學校帳號；瀏覽校園資訊不需登入。'
            : '驗證學校帳號後，返回你原本的頁面。'
          : schoolTask
            ? `這個頁面要用學校帳號，${ACCOUNT_TERMS.platformAccount}無法代替。`
            : destination !== '/'
              ? '登入後會返回原本的頁面。'
              : campusLoginAvailable ? '使用靜宜 TronClass 登入後，可綁定 Google 帳號。'
              : guestEntry
                ? '選擇學校查看課程入口，或使用 Google 登入 nuni。'
                : `不登入也能看校園資訊。需要課程、交流或店家服務時，用 Google 登入 ${ACCOUNT_TERMS.platformAccount}。`
      }
    >
      <div className={loginStyles.flow}>
        {localEmulator && (
          <section className={loginStyles.emulator} aria-label="本機測試登入">
            <h2>本機測試環境</h2>
            <p>使用隔離的測試學生帳號登入 nuni。下一頁連接 TronClass 時，再另外輸入你本人的學校帳密。</p>
            <Button
              type="button"
              variant="primary"
              loading={busy}
              disabled={locked || !schoolAvailable || options.loading || options.error}
              onClick={() => {
                if (!localEmulator) return;
                // gitleaks:allow Public Auth emulator fixture; never a school credential.
                void runSchoolLogin('S0000001', 'campus-test-1234', 'pu');
              }}
            >
              使用本機測試學生甲
            </Button>
            {error && (
              <p role="alert" className={loginStyles.error}>
                {error}
              </p>
            )}
          </section>
        )}
        <div className={loginStyles.methods}>
          {campusLoginAvailable && (
            <Link className="btn primary" href={`/auth/platform/campus?${new URLSearchParams({ returnUrl: campusReturn })}`}>
              {platformAuth.session ? '綁定靜宜 TronClass 帳號' : '使用靜宜 TronClass 登入'}
            </Link>
          )}
          {campusLoginAvailable && !platformAuth.session ? (
            <details className={loginStyles.disclosure} open={issue ? true : undefined}>
              <summary>使用既有 nuni 帳號</summary>
              {platformSignIn}
            </details>
          ) : platformSignIn}
          {schoolSignIn}
        </div>
        {courseEntry}
        <section className={loginStyles.browse} aria-labelledby="guest-access-title">
          <div className={loginStyles.browseHead}>
            <h2 id="guest-access-title">先逛逛</h2>
            <p>地圖、公車、公告、餐廳與圖書館不需登入，資料依各校來源提供。</p>
          </div>
          <Link href={guestDestination} className={loginStyles.rowLink}>
            <span className={loginStyles.rowText}>
              <strong>不登入，繼續瀏覽</strong>
            </span>
            <RowChevron />
          </Link>
          <nav className={loginStyles.services} aria-label="不需登入的校園服務">
            {publicCampusServices.map((service) => (
              <Link key={service.href} href={href(service.href)}>
                {service.title}
              </Link>
            ))}
          </nav>
        </section>
        <div className={loginStyles.more}>
          <details className={loginStyles.disclosure}>
            <summary>
              <strong>登入會分享什麼？</strong>
              <DisclosureChevron />
            </summary>
            <div className={loginStyles.disclosureBody}>
              {!hideGoogle && (
                <>
                  <h3>Google 帳號</h3>
                  <GoogleSignInFacts />
                </>
              )}
              <h3>學校帳號</h3>
              <ul className={loginStyles.facts}>
                <li>
                  {puStudentPaused
                    ? '教學課程依校方提供的授課紀錄顯示。學生課表、歷年成績與學分紀錄目前暫停讀取。'
                    : '使用所選學校的帳號驗證身分，依學校當次提供的資料查看個人紀錄。課程成員、教師與平台管理權限會分別確認。'}
                </li>
                <li>
                  密碼會透過加密連線送至驗證服務使用；不會存成個人匯入草稿。忘記密碼請前往學校原本的帳號服務處理。
                </li>
                <li>Google 帳號不會自動取得校務權限，兩個帳號分別管理。</li>
              </ul>
              <SignInPolicyLinks privacyHref={href('/privacy')} termsHref={href('/terms')} />
            </div>
          </details>
          {!schoolTask && <AccountRoleLinks showSchool />}
        </div>
        <nav className={loginStyles.footerLinks} aria-label="離開登入">
          {schoolTask && (
            <Link href={href('/login')} transitionTypes={['nav-back']}>
              改用一般登入
            </Link>
          )}
          <Link href={href('/')} transitionTypes={['nav-back']}>
            <span aria-hidden="true">←</span> 返回首頁
          </Link>
        </nav>
      </div>
    </SiteShell>
  );
}
function LoginRoute() {
  const params = useSearchParams();
  const destination = loginDestination(readLoginReturnParam(params));
  const reconnect = params.get('reconnect') === 'school';
  return (
    <LoginForm
      key={`${destination}:${reconnect}`}
      destination={destination}
      reconnect={reconnect}
      issue={readLoginIssue(params)}
    />
  );
}
export default function LoginPage() {
  return (
    <Suspense
      fallback={
        <SiteShell title="登入">
          <div className={loginStyles.flow}>
            <StatusView kind="loading" size="inline" title="正在載入登入表單…" />
          </div>
        </SiteShell>
      }
    >
      <LoginRoute />
    </Suspense>
  );
}
