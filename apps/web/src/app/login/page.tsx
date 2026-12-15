'use client';

import { AccountConsent } from '@/components/legal/AccountConsent';
import { readLoginIssue, type LoginIssue } from '@/lib/loginIssue';

import { Suspense, useEffect, useRef, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useWebLanguage } from '@/lib/useWebLanguage';
import { AccountRoleLinks } from '@/components/AccountRoleLinks';
import { SiteShell } from '@/components/SiteShell';
import { Input, Select } from '@/components/ui/Input';
import { Button, buttonClassName } from '@/components/ui/Button';
import { SummaryCard } from '@/components/ui/Summary';
import { StatusView } from '@/components/ui/StatusView';
import { useSearchParams } from 'next/navigation';
import {
  getSchoolLearningEntry,
  getSchoolTronClassEntry,
  TRONCLASS_LOGIN_DIRECTORY,
} from '@campus/shared/src/schoolLearningPlatforms';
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
import loginStyles from './login.module.css';
import { NuniSignIn } from '@/components/NuniSignIn';
import { useNuniSession } from '@/features/nuni/Session';
import { campusLoginDestination, isStudentLoginDestination, platformDestination } from '@/lib/accountDestination';
import { isPublicCampusPath } from '@/lib/publicCampusServices';
import { useOptionalSelectedSchool } from '@/components/SelectedSchoolProvider';
import { SchoolLoginHttpError, schoolLoginFailureCopy } from '@/lib/schoolLoginErrorCopy';
import { STUDENT_ID_PREPARING_COPY, useSignInOptions } from '@/lib/signInOptions';
import {
  buildCampusNavigationSearch,
  campusServiceHref,
  useCampusNavigationSearch,
} from '@/lib/campusNavigation';
import { isLoginTronClassWorkspaceAvailable } from '@/lib/tronClassConnectEntry';
import { ExternalMark } from '@/components/ExternalMark';
import { TronClassSignedInNotice, useTronClassSignIn } from '@/components/TronClassSignedIn';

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

// The shared copy leads with the fact; only that fact is shown as the state's title.
const notOpenBreak = STUDENT_ID_PREPARING_COPY.indexOf('。');
const notOpenTitle =
  notOpenBreak > 0 ? STUDENT_ID_PREPARING_COPY.slice(0, notOpenBreak) : STUDENT_ID_PREPARING_COPY;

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
  const t = useWebLanguage();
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
  const [confirmed, setConfirmed] = useState(false);
  const [teacherForm, setTeacherForm] = useState(false);
  const previousSchoolId = useRef(selectedSchoolId);
  const schoolTask = reconnect || platformDestination(destination) !== destination;
  const schoolAvailable = options.studentId;
  const localEmulator = process.env.NODE_ENV === 'development' && isEmulatorTestEnv();
  const puStudentPaused = schoolAvailable && (!selectedSchoolId || selectedSchoolId === 'pu') &&
    !isPuEcampusDataFetchEnabled();
  const acceptsAccount = !puStudentPaused || isPuTeacherAccount(studentId.trim());
  // TronClass 登入就是登入：校園身分由 TronClass 回傳的身分換來，不看網站帳號長什麼樣子。
  const tronClass = useTronClassSignIn();
  const tronClassReady = Boolean(user && !user.isAnonymous && tronClass.linked && tronClass.status === 'ready');
  const hasSchoolIdentity = tronClassReady || Boolean(
    user?.uid.startsWith('pu-') && (!selectedSchoolId || selectedSchoolId === 'pu'),
  );
  // Someone sent here by a page's sign-in prompt goes straight back once the
  // TronClass sign-in has its campus identity; opening /login itself still
  // shows the account so it can be switched.
  const tronClassReturn = tronClassReady && destination !== '/';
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
  // TronClass 登入就是學校身分：登入 nuni、連接課程，登入後依 TronClass 回傳的身分還原。
  // 伺服器只對開放 TronClass 登入的學校回報 campusAccountLogin。
  const campusSchool = Boolean(confirmedSchool) && options.campusAccountLogin &&
    !options.loading && !options.error && isStudentLoginDestination(taskPath);
  const campusTask = schoolTask && campusSchool;
  const schoolRequired = schoolTask && (schoolAvailable || campusTask);
  const schoolUnavailable = schoolTask && !options.loading && !options.error && !schoolAvailable && !campusTask;
  const campusSignIn = Boolean(confirmedSchool) && options.campusAccountLogin &&
    !options.loading && !options.error && !platformAuth.loading && !platformAuth.error && !platformAuth.pendingLogout &&
    !platformAuth.session && platformDestination(destination) === destination &&
    isStudentLoginDestination(taskPath);
  const generalEntry = !schoolTask && taskPath === '/';
  const guestEntry = generalEntry && !platformAuth.session && !platformAuth.loading &&
    !platformAuth.error && !platformAuth.pendingLogout;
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
  const continueSchoolSession = schoolRequired || (
    taskPath === '/tronclass' && !platformAuth.session && !platformAuth.loading &&
    !platformAuth.pendingLogout && !platformAuth.error
  );
  const publicDestination = isPublicCampusPath(taskPath);
  const merchantTask =
    !reconnect && ['/merchant', '/merchant/apply', '/merchant/start', '/merchant/workspace'].includes(taskPath);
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
      ((continueSchoolSession && !reconnect) || tronClassReturn)
    ) {
      returning.current = true;
      goAfterLogin(destination);
    }
  }, [hasSchoolIdentity, schoolLoading, destination, reconnect, continueSchoolSession, tronClassReturn]);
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
      setConfirmed(true);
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
  if (tronClassReturn) {
    return (
      <SiteShell title="TronClass 已登入">
        <div className={loginStyles.flow}>
          <StatusView kind="loading" size="inline" title="正在回到原頁面…" />
        </div>
      </SiteShell>
    );
  }
  if (tronClass.linked && !user) {
    // Already signed in with TronClass; only the campus identity is missing.
    // Never offer to sign in or connect TronClass again here.
    return (
      <SiteShell title="TronClass 已登入">
        <div className={loginStyles.flow}>
          <TronClassSignedInNotice title={false} />
          <Link
            href={guestDestination}
            className={buttonClassName({ variant: 'ghost', size: 'action', fullWidth: true })}
          >
            {t('先逛逛', 'Browse first')}
          </Link>
          <nav className={loginStyles.footerLinks} aria-label="離開登入">
            <button
              type="button"
              className="btn"
              disabled={platformAuth.loading}
              onClick={() => void platformAuth.logout()}
            >
              登出並切換帳號
            </button>
            <Link href={href('/')} transitionTypes={['nav-back']}>
              <span aria-hidden="true">←</span> 返回首頁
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
      campusLoginAvailable={campusSchool ? false : selectedSchoolId ? Boolean(campusSignIn) : undefined}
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
      label="學校"
      inputSize="xl"
      value={selectedSchoolId ?? ''}
      onChange={(event) => selection?.selectSchool(event.target.value || null)}
      disabled={locked || !schoolDirectoryReady}
      options={[
        { value: '', label: '選擇學校' },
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
      {label}<ExternalMark />
    </a>
  );
  const directoryEntry = !schoolTask && !officialLms && otherSchoolEntry?.kind !== 'platform';
  const nuniWorkspaceLink = workspaceAvailable && !campusSchool ? (
    <Link className="btn primary" href="/tronclass" transitionTypes={['nav-forward']}>
      {campusSignIn ? '查看 TronClass 課程' : '在 nuni 連接 TronClass'}
    </Link>
  ) : null;
  const schoolPortals = officialLms ? (
    <div className={loginStyles.actions}>
      {nuniWorkspaceLink}
      {externalLink(officialLms.url, `前往 ${officialLms.label}`)}
    </div>
  ) : otherSchoolEntry || directoryEntry ? (
    <div className={loginStyles.actions}>
      {otherSchoolEntry?.links.map((link) => externalLink(link.url, `前往 ${link.label}`))}
      {directoryEntry &&
        externalLink(TRONCLASS_LOGIN_DIRECTORY.url, TRONCLASS_LOGIN_DIRECTORY.label)}
    </div>
  ) : null;
  const courseEntry =
    !schoolTask && !campusSchool && (nuniWorkspaceLink || schoolPortals) ? (
      <section className={loginStyles.courseEntry} aria-labelledby="school-course-title">
        <h2 id="school-course-title" className={loginStyles.sectionTitle}>
          我的學校課程
        </h2>
        {schoolPortals}
      </section>
    ) : null;
  // Paused or not-enabled school login: the one way forward is a self import.
  const importAction = (
    <Link
      href={importHref}
      className={buttonClassName({ variant: 'default', size: 'action', fullWidth: true })}
      transitionTypes={['nav-forward']}
    >
      匯入課表或成績
    </Link>
  );
  const studentIdForm = schoolAvailable ? (
    <form className={loginStyles.form} onSubmit={login} aria-busy={busy}>
      {puStudentPaused && !campusSchool && (
        <p role="status" className={loginStyles.statusRow}>
          靜宜學生 E 校園登入暫停
        </p>
      )}
      <Input
        id="student-id"
        name="studentId"
        label={puStudentPaused ? '教師帳號' : '帳號'}
        placeholder="輸入學號或教職員帳號"
        inputSize="xl"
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
        placeholder="輸入密碼"
        inputSize="xl"
        value={password}
        onChange={(e) => {
          setPassword(e.target.value);
          setError('');
        }}
        required
        autoComplete="current-password"
        disabled={locked || !acceptsAccount}
        error={error && !localEmulator ? error : undefined}
      />
      <AccountConsent disabled={locked} onChange={setConsented} />
      {busy && (
        <div role="status" className={loginStyles.progress}>
          <strong>正在確認身分</strong>
          <span>{puStudentPaused ? '正在確認教師帳號…' : '正在確認 TronClass 帳號…'}</span>
        </div>
      )}
      <Button
        variant="primary"
        size="action"
        type="submit"
        fullWidth
        loading={busy}
        disabled={locked || !acceptsAccount || !studentId.trim() || !password || !consented}
      >
        {schoolLoading
          ? '正在確認 TronClass 帳號…'
          : busy
            ? '登入中…'
            : puStudentPaused
              ? '使用教師帳號登入'
              : reconnect
                ? '登入並回到原頁面'
                : '登入'}
      </Button>
      {puStudentPaused && importAction}
    </form>
  ) : null;
  const campusReturn = `/auth/platform/campus?${new URLSearchParams({
    returnUrl: campusLoginDestination(destination),
    ...(confirmedSchool ? { school: confirmedSchool.id } : {}),
  })}`;
  const campusEntry = platformAuth.loading || schoolLoading ? (
    <StatusView kind="loading" size="inline" title="正在確認 TronClass 帳號…" />
  ) : !platformAuth.session ? (
    <Link
      className={buttonClassName({ variant: 'primary', size: 'action', fullWidth: true })}
      href={campusReturn}
    >
      使用 TronClass 登入
    </Link>
  ) : (
    <div className={loginStyles.actions}>
      {schoolTask && hasSchoolIdentity && (
        <Link className="btn primary" href={destination}>
          返回原頁面
        </Link>
      )}
      <Link
        className={hasSchoolIdentity ? 'btn' : 'btn primary'}
        href={`/tronclass?${new URLSearchParams({ campus: confirmedSchool?.id ?? 'pu' })}`}
      >
        {hasSchoolIdentity ? '重新連接 TronClass' : '連接 TronClass'}
      </Link>
    </div>
  );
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
        details={[{ label: '狀態', value: '校園目錄讀取失敗' }]}
        retryLabel="重新確認登入方式"
        onRetry={options.retry}
      />
    );
  } else if (campusSchool) {
    schoolState = (
      <>
        {campusEntry}
        {studentIdForm && (teacherForm ? studentIdForm : (
          <Button type="button" size="action" fullWidth disabled={locked} onClick={() => setTeacherForm(true)}>
            {puStudentPaused ? '使用教師帳號登入' : '使用學號登入'}
          </Button>
        ))}
      </>
    );
  } else if (schoolAvailable) {
    schoolState = studentIdForm;
  } else if (schoolUnavailable) {
    schoolState = (
      <div role="status">
        <StatusView
          kind="unavailable"
          size="inline"
          headingLevel={3}
          title="TronClass 登入目前未開放"
          action={undefined}
        />
        {importAction}
      </div>
    );
  } else {
    schoolState = (
      <div role="status">
        <StatusView kind="unavailable" size="inline" headingLevel={3} title={notOpenTitle} />
        {importAction}
      </div>
    );
  }
  const schoolSignIn = (
    <section className={loginStyles.school} aria-label="TronClass 登入">
      <h2 className={loginStyles.sectionTitle}>TronClass 帳號</h2>
      {schoolPicker}
      <div className={loginStyles.schoolState}>{schoolState}</div>
    </section>
  );
  if (confirmed) {
    // M03 校園身分已確認: shown while the page leaves; rows only state what the server confirmed.
    return (
      <SiteShell title="校園身分已確認">
        <div className={loginStyles.flow}>
          <SummaryCard
            title={confirmedSchool?.name ?? 'TronClass 帳號'}
            items={[{ label: 'TronClass 帳號', value: '已登入' }]}
          />
          <Button
            variant="primary"
            size="action"
            fullWidth
            onClick={() => goAfterLogin(destination)}
          >
            {destination !== '/' ? '回到原任務' : '開始使用'}
          </Button>
          {!platformAuth.session && !platformAuth.loading && (
            <Link
              href="/auth/platform/link/google"
              className={buttonClassName({ variant: 'secondary', size: 'action', fullWidth: true })}
            >
              綁定 Google
            </Link>
          )}
        </div>
      </SiteShell>
    );
  }
  return (
    <SiteShell
      title={
        reconnect && user && schoolAvailable
          ? '重新登入'
          : t('登入 nuni', 'Sign in to nuni')
      }
    >
      <div className={loginStyles.flow}>
        {localEmulator && (
          <section className={loginStyles.emulator} aria-label="本機測試登入">
            <h2>本機測試環境</h2>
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
        {reconnect && user && schoolAvailable && (
          <StatusView kind="unavailable" size="inline" headingLevel={2} title="學校連線已過期" />
        )}
        <div className={loginStyles.methods}>
          {schoolSignIn}
          {platformSignIn}
        </div>
        {courseEntry}
        <Link
          href={guestDestination}
          className={buttonClassName({ variant: 'ghost', size: 'action', fullWidth: true })}
        >
          {t('先逛逛', 'Browse first')}
        </Link>
        <div className={loginStyles.more}>{!schoolTask && <AccountRoleLinks showSchool />}</div>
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
