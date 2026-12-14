'use client';

import Link from 'next/link';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { User } from 'firebase/auth';
import { doc, getDocFromServer } from 'firebase/firestore';
import QRCode from 'qrcode';
import { useAuth } from '@/components/AuthGuard';
import { SignInPrompt } from '@/components/TronClassSignedIn';
import { useSelectedSchool } from '@/components/SelectedSchoolProvider';
import { useTronClassIntegrationEnabled } from '@/components/SchoolLmsReadonlyProvider';
import { SiteShell } from '@/components/SiteShell';
import { useOptionalNuniSession } from '@/features/nuni/Session';
import { AccountDemoStudentCard } from './AccountDemoStudentCard';
import { getAuth, getDb } from '@/lib/firebase';
import { buildCampusNavigationSearch, campusServiceHref } from '@/lib/campusNavigationLinks';
import { schoolLoginHref } from '@/lib/navigation';
import { useSignInOptions } from '@/lib/signInOptions';
import {
  readServerVerifiedTronClassSchoolAccount,
  readVerifiedTronClassSchoolAccount,
  subscribeVerifiedTronClassSchoolAccount,
} from '@campus/shared/src/tronClassSchoolSession';
import { isProvidenceSchoolId, toPublicSchoolId } from '@campus/shared/src/schoolIds';
import { isPuEcampusDataFetchEnabled } from '@campus/shared/src/puEcampusDataPolicy';
import {
  getStudentCardService,
  isStudentCardToken,
  maskStudentId,
  STUDENT_CARD_TTL_MS,
} from '@campus/shared/src/studentCard';
import styles from './studentCard.module.css';
import { ExternalMark } from '@/components/ExternalMark';

type Profile = {
  displayName: string;
  studentId: string;
  department: string;
  schoolId: string;
  role: string;
  unavailable: boolean;
  primarySchoolId: string;
};
type CardCode = { image: string; studentId: string; expiresAt: number };
type CardFailure = {
  message: string;
  recovery?: 'session' | 'identity' | 'account';
};
type CardState =
  | { status: 'loading' }
  | { status: 'error' }
  | { status: 'ready'; profile: Profile | null };

function readProfile(data: Record<string, unknown>): Profile {
  const text = (value: unknown) => (typeof value === 'string' ? value.trim().slice(0, 120) : '');
  return {
    displayName: text(data.displayName),
    studentId: text(data.studentId),
    department: text(data.department),
    schoolId: text(data.schoolId || data.primarySchoolId),
    role: text(data.role),
    primarySchoolId: text(data.primarySchoolId),
    unavailable: data.accountDeletionInProgress === true ||
      ['deleted', 'disabled', 'suspended', 'inactive'].includes(text(data.status)),
  };
}

function SchoolIdentityActions({
  schoolId,
  reason = 'initial',
  settingsHref,
}: {
  schoolId: string;
  reason?: 'initial' | NonNullable<CardFailure['recovery']>;
  settingsHref?: string;
}) {
  const options = useSignInOptions(schoolId, reason !== 'account', 'school');
  // The shared sign-in option also covers teachers. A paused student adapter
  // must not send a cardholder into the teacher-only form.
  const studentPaused = isProvidenceSchoolId(schoolId) && !isPuEcampusDataFetchEnabled();
  // The PU campus-account login (school session) stays available while the
  // student-id adapter is paused.
  const official = getStudentCardService(schoolId);
  return (
    <div className={styles.recovery}>
      {reason === 'account' ? null : options.loading ? (
        <>
          {/* ui-gate: allow-helper-copy 驗證方式載入是當下狀態 */}
          <p className={styles.note} role="status">正在確認學校驗證方式…</p>
        </>
      ) : options.error ? (
        <>
          {/* ui-gate: allow-helper-copy 驗證方式查詢失敗 */}
          <p className={styles.note}>暫時無法確認學生帳號驗證是否開放。</p>
          <button className={styles.secondary} type="button" onClick={options.retry}>
            重新確認驗證方式
          </button>
        </>
      ) : !options.campusAccountLogin && (!options.studentId || studentPaused) ? (
        <>
          {/* ui-gate: allow-helper-copy 學生帳號驗證未開放 */}
          <p className={styles.note}>目前未開放這間學校的學生帳號驗證，請使用校方學生證服務。</p>
        </>
      ) : (
        <Link className={styles.button} href={schoolLoginHref('/student-card?campus=' + schoolId)}>
          {reason === 'initial' ? '登入 TronClass' : reason === 'session' ? '重新登入 TronClass' : '重新驗證 TronClass 帳號'}
        </Link>
      )}
      {settingsHref && <Link className={styles.link} href={settingsHref}>查看帳號設定</Link>}
      {official && (
        <a className={styles.link} href={official.url} target="_blank" rel="noopener noreferrer">
          開啟校方學生證服務<ExternalMark glyph={false} />
        </a>
      )}
    </div>
  );
}

function OfficialService({ schoolId }: { schoolId: string | null }) {
  const service = getStudentCardService(schoolId);
  if (!service)
    return (
      <section className={styles.service}>
        <p className={styles.eyebrow}>校方服務</p>
        <h2>使用校方核發的證件</h2>
        <p>門禁、借書與在學證明，請依學校提供的證件與使用規定辦理。</p>
      </section>
    );
  const ios = getStudentCardService(schoolId, 'ios');
  const android = getStudentCardService(schoolId, 'android');
  return (
    <section className={styles.service}>
      <p className={styles.eyebrow}>校方服務</p>
      <h2>{service.name}</h2>
      <p>{service.detail}</p>
      <div className={styles.links}>
        <a className={styles.link} href={service.url} target="_blank" rel="noopener noreferrer">
          開啟校方服務
          <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none">
            <path d="M6 18 18 6M6 6h12v12" stroke="currentColor" strokeWidth="1.5" />
          </svg><ExternalMark glyph={false} />
        </a>
        {ios?.url !== service.url && (
          <a href={ios?.url} target="_blank" rel="noopener noreferrer">
            iPhone 下載<ExternalMark glyph={false} />
          </a>
        )}
        {android?.url !== service.url && (
          <a href={android?.url} target="_blank" rel="noopener noreferrer">
            Android 下載<ExternalMark glyph={false} />
          </a>
        )}
      </div>
    </section>
  );
}

export function StudentCardPage() {
  const { user, loading, error: authError } = useAuth();
  const platform = useOptionalNuniSession();
  const school = useSelectedSchool();
  const schoolId = toPublicSchoolId(school.selectedSchoolId);
  const ready = !loading && !platform?.loading && !school.loading && school.catalogStatus === 'ready';
  const unavailable = school.catalogStatus === 'error' || Boolean(authError);
  const platformSession = platform && !platform.pendingLogout && !platform.error ? platform.session : null;
  const verified = useSyncExternalStore(subscribeVerifiedTronClassSchoolAccount,
    readVerifiedTronClassSchoolAccount, readServerVerifiedTronClassSchoolAccount);
  const awaitingStudentRole = !!platformSession && !!verified && verified.schoolId === schoolId &&
    verified.scopeKey === JSON.stringify([platformSession.platformAccountId, platformSession.context]);
  const tronClassEnabled = useTronClassIntegrationEnabled();
  const canConnectTronClass = tronClassEnabled && schoolId === 'pu' && !!platformSession;
  const settingsHref = campusServiceHref(
    '/settings?section=account',
    buildCampusNavigationSearch(null, school.selectedSchool, ready),
  );
  const card = !user || user.isAnonymous ? (
    <section className={styles.message}>
      {awaitingStudentRole ? <h2>TronClass 帳號已驗證，校方尚未確認學生身分。</h2> : (
        <SignInPrompt>
          <h2>登入查看數位學生證</h2>
          <p>使用 TronClass 登入後，可查看個人資料並取得學號驗證碼。</p>
          {canConnectTronClass ? (
            <Link className={styles.button} href="/tronclass?campus=pu&from=student-card">
              連接 TronClass
            </Link>
          ) : schoolId && <SchoolIdentityActions key={schoolId} schoolId={schoolId} />}
        </SignInPrompt>
      )}
    </section>
  ) : schoolId ? (
    <AccountCard
      key={user.uid + ':' + schoolId}
      user={user}
      schoolId={schoolId}
      schoolName={school.selectedSchool?.name || '我的學校'}
      settingsHref={settingsHref}
    />
  ) : null;
  return (
    <SiteShell title="數位學生證" compactHeading>
      <div className={styles.page}>
        {unavailable ? (
          <section className={styles.message} role="alert">
            <h2>{authError ? '學生證無法顯示' : '目前無法確認學校'}</h2>
            <button type="button" className={styles.button} onClick={() => window.location.reload()}>
              重新讀取
            </button>
          </section>
        ) : !ready ? (
          <p role="status">正在確認帳號與學校…</p>
        ) : !schoolId || school.requestedUnavailable ? (
          <section className={styles.message}>
            <h2>先選擇你的學校</h2>
            <p>從頁面上方選擇學校，查看你的卡片與校方服務。</p>
          </section>
        ) : platformSession ? (
          <AccountDemoStudentCard
            key={JSON.stringify([platformSession.platformAccountId, platformSession.context, schoolId])}
            accountId={platformSession.platformAccountId}
            context={platformSession.context}
            schoolId={schoolId}
            fallback={card}
          />
        ) : card}
        {ready && <OfficialService schoolId={schoolId} />}
      </div>
    </SiteShell>
  );
}

function AccountCard({
  user,
  schoolId,
  schoolName,
  settingsHref,
}: {
  user: User;
  schoolId: string;
  schoolName: string;
  settingsHref: string;
}) {
  const [state, setState] = useState<CardState>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    function refresh() {
      if (document.hidden) return;
      setState({ status: 'loading' });
      setAttempt(value => value + 1);
    }
    function restore(event: PageTransitionEvent) {
      if (event.persisted) refresh();
    }
    window.addEventListener('pageshow', restore);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      window.removeEventListener('pageshow', restore);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, []);
  useEffect(() => {
    let active = true;
    async function load() {
      try {
        const db = getDb();
        if (!db) throw new Error('Profile unavailable');
        const result = await getDocFromServer(doc(db, 'users', user.uid));
        if (result.metadata?.fromCache || result.metadata?.hasPendingWrites) throw new Error('Unconfirmed profile');
        if (active && getAuth()?.currentUser?.uid === user.uid)
          setState({
            status: 'ready',
            profile: result.exists() ? readProfile(result.data()) : null,
          });
      } catch {
        if (active) setState({ status: 'error' });
      }
    }
    void load();
    return () => {
      active = false;
    };
  }, [user.uid, attempt]);

  if (state.status === 'loading')
    return (
      <section className={styles.message} role="status">
        正在讀取學生證資料…
      </section>
    );
  if (state.status === 'error')
    return (
      <section className={styles.message} role="alert">
        <h2>暫時無法讀取卡片</h2>
        <p>請確認網路連線後再試一次。</p>
        <button
          className={styles.button}
          onClick={() => {
            setState({ status: 'loading' });
            setAttempt((value) => value + 1);
          }}
        >
          重新讀取
        </button>
      </section>
    );
  const profile = state.profile;
  if (!profile)
    return (
      <section className={styles.message}>
        <h2>補上你的學生資料</h2>
        <p>目前尚未取得個人檔案，可先到帳號設定確認。</p>
        <Link className={styles.link} href={settingsHref}>
          開啟帳號設定
        </Link>
      </section>
    );
  if (profile.unavailable)
    return (
      <section className={styles.message} role="alert">
        <h2>此帳號暫停學號核對</h2>
        <p>帳號目前停用或正在刪除。請到帳號設定確認使用狀態。</p>
        <SchoolIdentityActions schoolId={schoolId} reason="account" settingsHref={settingsHref} />
      </section>
    );
  if (toPublicSchoolId(profile.schoolId) !== schoolId ||
      (profile.primarySchoolId && toPublicSchoolId(profile.primarySchoolId) !== schoolId))
    return (
      <section className={styles.message}>
        <h2>請切回帳號所屬學校</h2>
        <p>這張卡片的學校與目前瀏覽的學校不同。從上方切換學校後即可查看。</p>
      </section>
    );
  if (profile.role !== 'student')
    return (
      <section className={styles.message}>
        <h2>學生帳號專用</h2>
        <p>數位學生證提供學生帳號使用。其他校園身分可開啟下方校方服務。</p>
      </section>
    );
  return (
    <Wallet
      key={profile.studentId}
      user={user}
      profile={profile}
      schoolId={schoolId}
      schoolName={schoolName}
      settingsHref={settingsHref}
    />
  );
}

function Wallet({
  user,
  profile,
  schoolId,
  schoolName,
  settingsHref,
}: {
  user: User;
  profile: Profile;
  schoolId: string;
  schoolName: string;
  settingsHref: string;
}) {
  const [presentation, setPresentation] = useState<'number' | 'code' | null>(null);
  const [expired, setExpired] = useState(false);
  const [issue, setIssue] = useState(0);
  const studentId = profile.studentId;
  function present(mode: 'number' | 'code') {
    if (document.hidden || getAuth()?.currentUser?.uid !== user.uid) return;
    setExpired(false);
    setIssue(value => value + 1);
    setPresentation(mode);
  }
  const hideNumber = (value: string) =>
    studentId ? value.replace(new RegExp(studentId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'),
      () => maskStudentId(studentId)) : value;
  const demo = /^(demo|test)-/.test(user.uid) || user.email?.endsWith('@test.campus-one.local');
  return (
    <>
      <div className={styles.wallet}>
        <article className={styles.card} aria-label="學生證個人資料">
          <div className={styles.cardHeader}>
            <strong>nuni</strong>
            <span>{demo ? '示範資料' : '校園身分'}</span>
          </div>
          <div className={styles.identity}>
            <div className={styles.monogram} aria-hidden="true">
              {Array.from(hideNumber(profile.displayName) || '學')[0]}
            </div>
            <div>
              <h2 className={styles.name}>{hideNumber(profile.displayName) || '我的學生證'}</h2>
              <p className={styles.school}>{schoolName}</p>
              <p className={styles.department}>
                {hideNumber(profile.department) || '系所尚未填寫'}
              </p>
            </div>
          </div>
          <div className={styles.cardBottom}>
            <div>
              <span>學號</span>
              <p>{maskStudentId(studentId) || '尚未填寫'}</p>
            </div>
            <span className={styles.source}>個人檔案</span>
          </div>
        </article>
        {expired && <p role="status" className={styles.expired}>出示時間已結束，學生證已收起。</p>}
        <div className={styles.actions}>
          <button className={styles.button} disabled={demo} onClick={() => present('code')}>
            取得驗證碼
          </button>
          <button
            className={styles.secondary}
            disabled={!studentId}
            onClick={() => present('number')}
          >
            出示學號
          </button>
        </div>
        {!demo && (
          <div className={styles.conditions}>
            <dl>
              <div><dt>身分碼效期</dt><dd>{STUDENT_CARD_TTL_MS / 1000} 秒</dd></div>
              <div><dt>完整學號</dt><dd>{studentId ? '出示時才顯示' : '尚未填寫'}</dd></div>
            </dl>
            <details>
              <summary>NFC <span>尚未確認裝置支援</span></summary>
              <p>感應尚未開啟，請改用 QR 驗證碼或校方證件。</p>
            </details>
          </div>
        )}
        <p className={styles.edit}>
          <Link href={settingsHref}>更新個人資料</Link>
        </p>
      </div>
      <details className={styles.guide}>
        <summary>如何出示學號</summary>
        <ol>
          <li>
            <strong>取得一組限時驗證碼</strong>
            <span>由校園登入資料提供學號，有效時間為 60 秒。</span>
          </li>
          <li>
            <strong>讓對方掃碼核對</strong>
            <span>對方只會看到學校與學號末四碼，每組限用一次。</span>
          </li>
          <li>
            <strong>完成後收起卡片</strong>
            <span>切換視窗或離開頁面時，顯示的學號會自動收起。</span>
          </li>
        </ol>
      </details>
      {presentation && (
        <Presentation
          key={issue}
          user={user}
          schoolId={schoolId}
          schoolName={schoolName}
          studentId={studentId}
          settingsHref={settingsHref}
          mode={presentation}
          onRetry={() => present('code')}
          onClose={timedOut => {
            setPresentation(null);
            setExpired(timedOut === true);
          }}
        />
      )}
    </>
  );
}

class PresentationError extends Error {}

function Presentation({
  user,
  schoolId,
  schoolName,
  studentId,
  settingsHref,
  mode,
  onClose,
  onRetry,
}: {
  user: User;
  schoolId: string;
  schoolName: string;
  studentId: string;
  settingsHref: string;
  mode: 'number' | 'code';
  onClose: (expired?: boolean) => void;
  onRetry: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const close = useRef(onClose);
  const [code, setCode] = useState<CardCode | null>(null);
  const [error, setError] = useState<CardFailure | null>(null);
  const [started] = useState(Date.now);
  const [now, setNow] = useState(started);
  const expiresAt = code?.expiresAt ?? started + STUDENT_CARD_TTL_MS;
  const remaining = Math.max(0, Math.ceil((expiresAt - now) / 1000));

  useEffect(() => {
    close.current = onClose;
  }, [onClose]);

  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    function dismiss() {
      close.current();
    }
    function visibility() {
      if (document.hidden) dismiss();
    }
    window.addEventListener('blur', dismiss);
    window.addEventListener('pagehide', dismiss);
    document.addEventListener('visibilitychange', visibility);
    const timer = window.setInterval(() => {
      if (getAuth()?.currentUser?.uid !== user.uid || document.hidden) dismiss();
      else setNow(previous => Math.max(previous, Date.now()));
    }, 250);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('blur', dismiss);
      window.removeEventListener('pagehide', dismiss);
      document.removeEventListener('visibilitychange', visibility);
      element.close();
    };
  }, [user.uid]);
  useEffect(() => {
    if (remaining === 0 && !error && (mode === 'number' || code)) close.current(true);
  }, [remaining, error, mode, code]);

  useEffect(() => {
    if (mode !== 'code') return;
    const controller = new AbortController();
    const timeout = window.setTimeout(() => {
      controller.abort();
      setError({ message: '連線逾時，請收起後再試一次。' });
    }, 15000);
    async function issue() {
      try {
        const bearer = await user.getIdToken();
        if (controller.signal.aborted || getAuth()?.currentUser?.uid !== user.uid) return;
        const response = await fetch('/api/student-card/present', {
          method: 'POST',
          cache: 'no-store',
          redirect: 'error',
          signal: controller.signal,
          headers: { Authorization: 'Bearer ' + bearer, 'Content-Type': 'application/json' },
          body: JSON.stringify({ schoolId }),
        });
        if (controller.signal.aborted || getAuth()?.currentUser?.uid !== user.uid) return;
        if (!response.ok) {
          if (response.status === 401) {
            setError({ message: '登入已失效，請重新登入 TronClass 後再核對。', recovery: 'session' });
          } else if (response.status === 403) {
            // This response intentionally covers both missing/stale evidence and
            // inactive membership. Reauthentication never restores membership.
            setError({
              message: '目前未通過學校登入資料或成員資格核對。重新驗證時會再次確認使用資格。',
              recovery: 'identity',
            });
          } else if (response.status === 409 || response.status === 410) {
            setError({ message: '這組驗證碼已失效，請重新取得。' });
          } else {
            setError({ message: response.status === 429
              ? '申請次數過於頻繁，請稍候再試。'
              : '暫時無法取得驗證碼，請收起後再試。' });
          }
          return;
        }
        const result = await response.json();
        if (controller.signal.aborted || getAuth()?.currentUser?.uid !== user.uid) return;
        if (
          !result || !isStudentCardToken(result.token) ||
          typeof result.studentId !== 'string' ||
          !/^[A-Za-z0-9][A-Za-z0-9._-]{4,31}$/.test(result.studentId) ||
          !Number.isSafeInteger(result.expiresAt) ||
          result.expiresAt <= Date.now() ||
          result.expiresAt > Date.now() + STUDENT_CARD_TTL_MS + 5000
        )
          throw new PresentationError('驗證碼無法使用，請重新取得。');
        const deadline = Math.min(result.expiresAt, Date.now() + STUDENT_CARD_TTL_MS);
        const image = await QRCode.toDataURL(
          window.location.origin + '/student-card/verify#' + result.token,
          {
            width: 512,
            margin: 4,
            errorCorrectionLevel: 'M',
            color: { dark: '#102D24', light: '#FFFFFF' },
          },
        );
        if (!controller.signal.aborted && getAuth()?.currentUser?.uid === user.uid && !document.hidden) {
          const issued = Date.now();
          if (issued >= deadline) throw new PresentationError('這組驗證碼已失效，請重新取得。');
          setNow(issued);
          setCode({ image, studentId: result.studentId, expiresAt: deadline });
        }
      } catch (reason) {
        if (!controller.signal.aborted) {
          const authCode = reason && typeof reason === 'object' && 'code' in reason ? reason.code : null;
          if (authCode === 'auth/user-disabled') {
            setError({ message: '這個帳號已停用，請到帳號設定確認使用狀態。', recovery: 'account' });
          } else if (typeof authCode === 'string' &&
            ['auth/user-token-expired', 'auth/invalid-user-token', 'auth/requires-recent-login'].includes(authCode)) {
            setError({ message: '登入已失效，請重新登入 TronClass 後再核對。', recovery: 'session' });
          } else if (reason instanceof PresentationError) {
            setError({ message: reason.message });
          } else {
            setError({ message: '暫時無法取得有效的驗證碼，請收起後再試。' });
          }
        }
      } finally {
        window.clearTimeout(timeout);
      }
    }
    void issue();
    return () => {
      controller.abort();
      window.clearTimeout(timeout);
    };
  }, [mode, user, schoolId]);

  return (
    <dialog
      ref={dialog}
      className={styles.presentation}
      aria-labelledby="presentation-title"
      onCancel={(event) => {
        event.preventDefault();
        close.current();
      }}
    >
      <div className={styles.sheet}>
        <span className={styles.sheetBrand}>nuni</span>
        <p className={styles.sheetSchool}>{schoolName}</p>
        <h2 id="presentation-title">{mode === 'code' ? 'nuni 學號核對' : '出示學號'}</h2>
        {error ? (
          <>
            <p className={styles.issueError} role="alert">{error.message}</p>
            {error.recovery ? (
              <SchoolIdentityActions schoolId={schoolId} reason={error.recovery} settingsHref={settingsHref} />
            ) : (
              <button type="button" className={styles.secondary} onClick={onRetry}>重新取得驗證碼</button>
            )}
          </>
        ) : remaining === 0 ? null : mode === 'code' && !code ? (
          <p className={styles.sheetNote} role="status">
            正在取得驗證碼…
          </p>
        ) : (
          <>
            {code && (
              <img
                className={styles.qr}
                src={code.image}
                alt="供現場核對學號的限時 QR Code"
                width={256}
                height={256}
              />
            )}
            <p className={styles.number}>{code?.studentId || studentId}</p>
            <p className={styles.sheetNote}>
              {code ? '掃碼核對學校與學號末四碼，每組限用一次。' : '資料來自個人檔案'}
            </p>
            <progress className={styles.progress} aria-label="出示剩餘時間"
              value={remaining} max={STUDENT_CARD_TTL_MS / 1000} />
            <p className={styles.timer} aria-label={'剩餘 ' + remaining + ' 秒'}>
              {remaining} 秒後自動收起
            </p>
          </>
        )}
        <button className={styles.close} onClick={() => close.current()} autoFocus>
          收起學生證
        </button>
      </div>
    </dialog>
  );
}
