'use client';

import Link from 'next/link';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { flushSync } from 'react-dom';
import { AccountConsent } from '@/components/legal/AccountConsent';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { useNuniSession } from '@/features/nuni/Session';
import { campusLoginDestination, platformDestination } from '@/lib/accountDestination';
import { rememberSignedInLanding } from '@/lib/signedInLanding';
import { publicCampusLoginCode } from '@/lib/nuni/campusLoginCodes';
import { POLICY_VERSION } from '@/lib/legal';
import { loginHref } from '@/lib/navigation';
import { stashPuTimetableLogin } from '@/lib/ecampusCourseTimes';
import { ACCOUNT_LOGIN_LOCK as LOGIN_LOCK, ACCOUNT_LOGIN_FLOW_TOKEN as FLOW_TOKEN,
  BrowserCoordinationFailure, readAccountLoginBrowserFlow as readBrowserFlow } from '@/lib/accountLoginCoordination';
import styles from '@/app/servicePages.module.css';
import entryStyles from './CampusAccountEntry.module.css';

/** 開放 TronClass 登入的一間學校；returnUrl 是用這間學校登入後要回到的頁面。 */
export type CampusLoginSchool = { schoolId: string; name: string; returnUrl?: string };
export type CampusLoginCapability = {
  available: boolean;
  schools: readonly CampusLoginSchool[];
  provider: 'tronclass';
};
type Mode = 'sign-in' | 'link-existing';
type Phase = 'start' | 'complete';
type Outcome =
  | { status: 'error'; message: string; requiresCheck: boolean; reference?: string }
  | { status: 'conflict'; message: string }
  | { status: 'reauthenticate'; message: string }
  | { status: 'unsupported'; message: string }
  | { status: 'success'; returnUrl: string; courseworkConnected: boolean }
  | null;

const COMPLETE_PATH = '/auth/platform/campus/complete';
// Each wait covers its server deadline: start allows 55 s for the school and platform
// flow after admission checks; complete allows 15 s. A shorter browser wait reports an
// unknown result while the server can still finish.
const PHASE_WAIT_MS: Record<Phase, number> = { start: 75_000, complete: 25_000 };
const BROWSER_REQUIRED = '目前瀏覽器無法安全處理 TronClass 登入，請改用支援的瀏覽器，或使用其他登入方式。';
const LOGIN_IN_ANOTHER_WINDOW = '另一個視窗正在處理 TronClass 登入，請等候該操作完成後再試。';
const UNKNOWN_OUTCOME = '目前無法確認這次操作結果。請先重新確認帳號狀態，再決定是否繼續。';
const SCHOOL_UNAVAILABLE = '目前無法使用 TronClass 帳號登入，請稍後再試或使用其他登入方式。';
const SCHOOL_UNVERIFIED = '目前無法確認 TronClass 的回應，請稍後再試。';
const messages: Record<string, string> = {
  SESSION_CHANGED: '目前帳號已改變，請重新確認後再繼續。',
  SIGN_IN_REQUIRED: '目前的登入已失效，請重新確認帳號後再繼續。',
  CAMPUS_IDENTITY_CONFLICT: '這個 TronClass 帳號已連結到另一個 nuni 帳號。請使用原本的登入方式。',
  CAMPUS_LOGIN_CONFLICT: '這個 TronClass 帳號已連結到另一個 nuni 帳號。請使用原本的登入方式。',
  CAMPUS_LOGIN_DISABLED: '這間學校的 TronClass 登入尚未開放，請使用其他已開放的登入方式。',
  CAMPUS_LOGIN_UNAVAILABLE: SCHOOL_UNAVAILABLE,
  CAMPUS_SCHOOL_UNAVAILABLE: SCHOOL_UNAVAILABLE,
  SERVICE_UNAVAILABLE: SCHOOL_UNAVAILABLE,
  CAMPUS_LOGIN_ACCOUNT_UNAVAILABLE: '目前帳號無法使用 TronClass 登入，請使用原本的登入方式。',
  ACCOUNT_UNAVAILABLE: '目前帳號無法使用 TronClass 登入，請使用原本的登入方式。',
  CAMPUS_LOGIN_EXPIRED: '這次登入流程已過期，請重新確認帳號後再開始。',
  CAMPUS_LOGIN_INPUT_INVALID: '請確認 TronClass 帳號與密碼已正確填寫，並重新勾選同意。',
  CAMPUS_LOGIN_CONSENT_REQUIRED: '請確認這是自己的 TronClass 帳號，並勾選同意後再繼續。',
  ACCOUNT_CONSENT_REQUIRED: '請閱讀目前的隱私權政策與服務條款，並完成登入前確認。',
  CAMPUS_LOGIN_REAUTH_REQUIRED: 'TronClass 帳號需要重新驗證，請重新確認帳號後再試。',
  CAMPUS_IDENTITY_UNVERIFIED: SCHOOL_UNVERIFIED,
  CAMPUS_SCHOOL_IDENTITY_UNVERIFIED: SCHOOL_UNVERIFIED,
  CAMPUS_LOGIN_INVALID_RESPONSE: SCHOOL_UNVERIFIED,
  INVALID_RESPONSE: SCHOOL_UNVERIFIED,
  CAMPUS_LOGIN_CANCELLED: '已停止等待這次操作，請先重新確認帳號狀態。',
  INVALID_REQUEST: '無法送出這次操作，請確認欄位並重新勾選同意。',
  METHOD_NOT_ALLOWED: '無法送出這次操作，請確認欄位並重新勾選同意。',
  ORIGIN_REJECTED: '無法確認這次請求來源，請重新開啟登入頁後再試。',
  RATE_LIMITED: '嘗試次數過多，請稍後再試。',
  AUTH_INVALID_CREDENTIALS: '無法確認 TronClass 帳號，請檢查帳號和密碼後再試。',
  CAMPUS_LOGIN_INVALID_CREDENTIALS: '無法確認 TronClass 帳號，請檢查帳號和密碼後再試。',
  CONFIGURATION_REQUIRED: SCHOOL_UNAVAILABLE,
  REQUEST_FAILED: SCHOOL_UNAVAILABLE,
  READ_TIMEOUT: SCHOOL_UNAVAILABLE,
  BODY_TOO_LARGE: '無法送出這次操作，請確認欄位並重新勾選同意。',
  COOKIE_TOO_LARGE: SCHOOL_UNAVAILABLE,
};

class CampusEntryFailure extends Error {
  constructor(
    message = UNKNOWN_OUTCOME,
    readonly requiresCheck = true,
    readonly code = '',
    readonly reference = '',
    readonly status = 0,
  ) {
    super(message);
  }
}

// A short, non-secret reference for results the page cannot explain, so a screenshot
// tells which step failed: S/C is start/complete, then the server code or what the
// browser saw. Never includes the account, a state token or response text.
function unknownReference(phase: Phase, detail: string): string {
  return `${phase === 'start' ? 'S' : 'C'}-${detail}`;
}

function unknownFailure(phase: Phase, detail: string): CampusEntryFailure {
  return new CampusEntryFailure(UNKNOWN_OUTCOME, true, '', unknownReference(phase, detail));
}

function record(value: unknown, phase: Phase, status: number): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw unknownFailure(phase, `HTTP${status}`);
  return value as Record<string, unknown>;
}

function retryableSchoolLogin(phase: Phase, code: string): boolean {
  switch (phase) {
    case 'complete':
      // complete already consumed the one-time handoff; a 5xx or generic
      // unavailable code cannot prove the session was unused.
      return false;
    case 'start':
      // Only school-verify failures that happen before platform complete.
      return code === 'CAMPUS_SCHOOL_UNAVAILABLE' || code === 'CAMPUS_SCHOOL_IDENTITY_UNVERIFIED';
    default: {
      const exhausted: never = phase;
      return exhausted;
    }
  }
}

function replyErrorCode(value: Record<string, unknown>): string {
  if (typeof value.error === 'string' && /^[A-Z0-9_]{1,100}$/.test(value.error)) return value.error;
  if (value.error && typeof value.error === 'object' && !Array.isArray(value.error)) {
    const code = (value.error as Record<string, unknown>).code;
    if (typeof code === 'string' && /^[A-Z0-9_]{1,100}$/.test(code)) return code;
  }
  return '';
}

async function readReply(
  response: Response,
  phase: Phase,
): Promise<Record<string, unknown>> {
  const contentType = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
  let parsed: unknown;
  try {
    parsed = await response.json();
  } catch {
    throw unknownFailure(phase, `HTTP${response.status}`);
  }
  const value = record(parsed, phase, response.status);
  if (!response.ok) {
    const code = replyErrorCode(value);
    const known = Object.hasOwn(messages, code);
    throw new CampusEntryFailure(
      known ? messages[code] : UNKNOWN_OUTCOME,
      !retryableSchoolLogin(phase, code) &&
        (!known ||
          response.status >= 500 ||
          [
            'SESSION_CHANGED',
            'SIGN_IN_REQUIRED',
            'CAMPUS_LOGIN_EXPIRED',
            'ORIGIN_REJECTED',
            'CAMPUS_LOGIN_REAUTH_REQUIRED',
            'CAMPUS_LOGIN_CANCELLED',
            'CAMPUS_LOGIN_ACCOUNT_UNAVAILABLE',
            'ACCOUNT_UNAVAILABLE',
          ].includes(code)),
      code,
      known ? '' : unknownReference(phase, publicCampusLoginCode(code) ?? `HTTP${response.status}`),
      response.status,
    );
  }
  if (contentType !== 'application/json') throw unknownFailure(phase, `HTTP${response.status}`);
  return value;
}

function successfulOutcome(
  value: Record<string, unknown>,
  phase: Phase,
): Extract<Outcome, { status: 'success' }> {
  if (
    typeof value.returnUrl !== 'string' ||
    campusLoginDestination(value.returnUrl) !== value.returnUrl
  ) {
    throw unknownFailure(phase, 'REPLY');
  }
  const lms =
    value.lms && typeof value.lms === 'object' && !Array.isArray(value.lms)
      ? (value.lms as Record<string, unknown>)
      : null;
  return {
    status: 'success',
    returnUrl: value.returnUrl,
    courseworkConnected: lms?.status === 'connected',
  };
}

function CampusAccountForm({
  mode,
  context,
  returnUrl: fallbackReturnUrl,
  refresh,
  reauthenticate,
  schools,
  initialSchoolId,
}: {
  mode: Mode;
  context?: string;
  returnUrl: string;
  refresh: () => Promise<void>;
  reauthenticate: (returnUrl: string) => void;
  schools: readonly CampusLoginSchool[];
  initialSchoolId?: string;
}) {
  const [schoolId, setSchoolId] = useState(
    schools.some(school => school.schoolId === initialSchoolId) ? initialSchoolId! : schools[0]?.schoolId ?? 'pu',
  );
  const school = schools.find(item => item.schoolId === schoolId) ?? schools[0];
  const returnUrl = school?.returnUrl ? campusLoginDestination(school.returnUrl) : fallbackReturnUrl;
  const [account, setAccount] = useState('');
  const [hasPassword, setHasPassword] = useState(false);
  const [consent, setConsent] = useState(false);
  const [policyConsented, setPolicyConsented] = useState(false);
  const [consentRevision, setConsentRevision] = useState(0);
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<Outcome>(null);
  const passwordInput = useRef<HTMLInputElement>(null);
  const generation = useRef(0);
  const submitting = useRef(false);
  const activeRequest = useRef<AbortController | null>(null);
  const timeout = useRef<ReturnType<typeof setTimeout> | null>(null);

  function clearPassword() {
    if (passwordInput.current) passwordInput.current.value = '';
    setHasPassword(false);
  }

  function cancel() {
    const wasSubmitting = submitting.current;
    ++generation.current;
    activeRequest.current?.abort();
    activeRequest.current = null;
    if (timeout.current) clearTimeout(timeout.current);
    timeout.current = null;
    submitting.current = false;
    clearPassword();
    setAccount('');
    setConsent(false);
    setPolicyConsented(false);
    setConsentRevision((value) => value + 1);
    setBusy(false);
    if (wasSubmitting) {
      setOutcome({
        status: 'error',
        message: '已停止等待並清除輸入。伺服器可能已收到請求，請先重新確認帳號狀態。',
        requiresCheck: true,
      });
    }
  }

  useEffect(() => {
    const password = passwordInput.current;
    // Restored or hidden pages must not retain a password, consent, or active write.
    const clearOnHide = () => {
      const wasSubmitting = submitting.current;
      ++generation.current;
      activeRequest.current?.abort();
      activeRequest.current = null;
      if (timeout.current) clearTimeout(timeout.current);
      timeout.current = null;
      submitting.current = false;
      if (password) password.value = '';
      setAccount('');
      setHasPassword(false);
      setConsent(false);
      setPolicyConsented(false);
      setConsentRevision((value) => value + 1);
      setBusy(false);
      if (wasSubmitting)
        setOutcome({ status: 'error', message: UNKNOWN_OUTCOME, requiresCheck: true });
    };
    const visibilityChanged = () => {
      if (document.visibilityState !== 'visible') clearOnHide();
    };
    window.addEventListener('pagehide', clearOnHide);
    document.addEventListener('visibilitychange', visibilityChanged);
    return () => {
      // current() also checks this signal, even if the transport resolves after abort.
      activeRequest.current?.abort();
      if (timeout.current) clearTimeout(timeout.current);
      if (password) password.value = '';
      window.removeEventListener('pagehide', clearOnHide);
      document.removeEventListener('visibilitychange', visibilityChanged);
    };
  }, []);

  const linking = mode === 'link-existing';
  const requiresCheck = outcome?.status === 'error' && outcome.requiresCheck;
  const canSubmit =
    account.trim().length > 0 &&
    hasPassword &&
    consent &&
    policyConsented &&
    !busy &&
    !requiresCheck &&
    outcome?.status !== 'conflict' &&
    outcome?.status !== 'unsupported';
  const intent = linking ? '將 TronClass 帳號連到目前 nuni 帳號' : '使用 TronClass 帳號登入';
  const consentLabel = linking
    ? '我確認這是自己的 TronClass 帳號，並同意將 TronClass 登入方式與課務資料連結到目前的 nuni 帳號。'
    : '我確認這是自己的 TronClass 帳號，並同意用它登入或建立 nuni 帳號，連接我的 TronClass 課務資料。';

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canSubmit || submitting.current || !passwordInput.current?.value) return;
    if (linking && !context) return;
    let submission: {
      schoolId: string;
      account: string;
      password: string;
      consent: true;
      accountConsent: Record<string, string>;
      mode: Mode;
      returnUrl: string;
    } | null = {
      schoolId: school?.schoolId ?? schoolId,
      account: account.trim(),
      password: passwordInput.current.value,
      consent: true,
      accountConsent: { policyVersion: POLICY_VERSION, termsAccepted: 'yes', adultConfirmed: 'yes' },
      mode,
      returnUrl,
    };
    // Keep credentials only in this short-lived payload and the one request, never state/storage.
    clearPassword();
    setConsent(false);
    setPolicyConsented(false);
    setConsentRevision((value) => value + 1);
    setOutcome(null);
    setBusy(true);
    submitting.current = true;
    const run = ++generation.current;
    const controller = new AbortController();
    activeRequest.current = controller;
    const clearSubmission = () => {
      submission = null;
    };
    controller.signal.addEventListener('abort', clearSubmission, { once: true });
    const current = () => generation.current === run && !controller.signal.aborted;
    let phase: Phase = 'start';
    const wait = (next: Phase) => {
      phase = next;
      if (timeout.current) clearTimeout(timeout.current);
      timeout.current = setTimeout(() => {
        if (!current()) return;
        ++generation.current;
        controller.abort();
        activeRequest.current = null;
        timeout.current = null;
        submitting.current = false;
        setAccount('');
        setBusy(false);
        setOutcome({
          status: 'error',
          message: UNKNOWN_OUTCOME,
          requiresCheck: true,
          reference: unknownReference(next, 'TIMEOUT'),
        });
      }, PHASE_WAIT_MS[next]);
    };
    wait('start');
    const options = {
      method: 'POST',
      credentials: 'same-origin',
      cache: 'no-store',
      redirect: 'error',
      signal: controller.signal,
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        ...(linking ? { 'X-Campus-Session': context! } : {}),
      },
    } as const;
    let lockCallbackStarted = false;
    try {
      if (!navigator.locks || typeof navigator.locks.request !== 'function')
        throw new BrowserCoordinationFailure();
      // Web Locks forbids combining ifAvailable with signal. A delayed grant checks current()
      // before touching storage or sending credentials. Never queue or steal another tab's lock.
      await navigator.locks.request(
        LOGIN_LOCK,
        { mode: 'exclusive', ifAvailable: true },
        async (lock) => {
          lockCallbackStarted = true;
          if (!current() || !submission) return;
          if (!lock) throw new CampusEntryFailure(LOGIN_IN_ANOTHER_WINDOW, false);
          const browserFlow = readBrowserFlow();
          let body = JSON.stringify({ ...submission, browserFlow });
          clearSubmission();
          let request: Promise<Response>;
          try {
            request = fetch('/auth/platform/campus/start', { ...options, body });
          } finally {
            body = '';
          }
          const start = await readReply(await request, 'start');
          if (!current()) return;
          let success: Extract<Outcome, { status: 'success' }>;
          if (linking) {
            if (start.linked !== true) throw unknownFailure('start', 'REPLY');
            success = successfulOutcome(start, 'start');
          } else {
            if (
              start.next !== COMPLETE_PATH ||
              start.mode !== 'sign-in' ||
              typeof start.state !== 'string' ||
              !FLOW_TOKEN.test(start.state)
            ) {
              throw unknownFailure('start', 'REPLY');
            }
            wait('complete');
            const completed = await readReply(
              await fetch(COMPLETE_PATH, {
                ...options,
                body: JSON.stringify({ state: start.state }),
              }),
              'complete',
            );
            if (!current()) return;
            success = successfulOutcome(completed, 'complete');
          }
          // The matching platform login and authenticated school bridge claim the saved result.
          stashPuTimetableLogin(start.timetableLogin);
          // Keep the origin-wide lock through response-body consumption and the navigation call.
          flushSync(() => setOutcome(success));
          if (current()) {
            rememberSignedInLanding(success.returnUrl);
            window.location.replace(success.returnUrl);
          }
        },
      );
    } catch (error) {
      if (current()) {
        if (error instanceof BrowserCoordinationFailure || !lockCallbackStarted) {
          setOutcome({ status: 'unsupported', message: BROWSER_REQUIRED });
        } else {
          // fetch rejects without a response for network loss or a redirect.
          const failure = error instanceof CampusEntryFailure ? error : unknownFailure(phase, 'NETWORK');
          if (['CAMPUS_IDENTITY_CONFLICT', 'CAMPUS_LOGIN_CONFLICT'].includes(failure.code)) {
            setOutcome({ status: 'conflict', message: failure.message });
          } else if (failure.code === 'CAMPUS_LOGIN_REAUTH_REQUIRED' && failure.status === 403) {
            setOutcome({
              status: 'unsupported',
              message: '平台管理帳號無法使用 TronClass 登入或連結，請使用原本的 nuni 登入方式。',
            });
          } else if (linking && failure.code === 'CAMPUS_LOGIN_REAUTH_REQUIRED' && failure.status === 401) {
            setOutcome({
              status: 'reauthenticate',
              message: '請先重新登入原本的 nuni 帳號，再連結 TronClass。',
            });
          } else {
            setOutcome({
              status: 'error',
              message: failure.message,
              requiresCheck: failure.requiresCheck,
              ...(failure.reference ? { reference: failure.reference } : {}),
            });
          }
        }
      }
    } finally {
      clearSubmission();
      controller.signal.removeEventListener('abort', clearSubmission);
      if (current()) {
        if (timeout.current) clearTimeout(timeout.current);
        timeout.current = null;
        activeRequest.current = null;
        submitting.current = false;
        setBusy(false);
      }
    }
  }

  return (
    <>
      <h2>{outcome?.status === 'conflict' ? '確認帳號歸屬' : outcome?.status === 'reauthenticate' ? '重新登入原帳號' : requiresCheck ? '暫時無法確認帳號' : intent}</h2>
      {outcome?.status === 'success' ? (
        <p role="status" className={entryStyles.result}>
          {linking ? '已連結到目前的 nuni 帳號。' : '已使用 TronClass 帳號登入 nuni。'}
          {outcome.courseworkConnected ? '課務資料已連線。' : '課務資料仍需另外連線 TronClass。'}
          正在返回原本的頁面…
        </p>
      ) : (
        <>
          {(outcome?.status === 'error' || outcome?.status === 'unsupported' || outcome?.status === 'conflict' || outcome?.status === 'reauthenticate') && (
            <p role="alert" className={styles.errorNotice}>
              {outcome.message}
              {outcome.status === 'error' && outcome.reference && (
                <span className={entryStyles.reference}>參考代碼：{outcome.reference}</span>
              )}
            </p>
          )}
          {outcome?.status === 'conflict' ? (
            <div className={entryStyles.actions}>
              <Link href={loginHref(returnUrl)} className="btn primary">
                返回登入
              </Link>
              <Link href="/support" className="btn">聯絡支援</Link>
            </div>
          ) : outcome?.status === 'reauthenticate' ? (
            <div className={entryStyles.actions}>
              <Button type="button" variant="primary" onClick={() => reauthenticate(returnUrl)}>
                重新登入原帳號
              </Button>
              <Link href={returnUrl} className="btn">返回原任務</Link>
            </div>
          ) : outcome?.status === 'unsupported' ? null : requiresCheck ? (
            <div className={entryStyles.actions}>
              <Button type="button" variant="primary" onClick={() => void refresh()}>
                重新確認帳號
              </Button>
              <Link href={returnUrl} className="btn">返回原任務</Link>
            </div>
          ) : (
            <form
              className={entryStyles.form}
              onSubmit={submit}
              aria-label={intent}
              aria-busy={busy}
            >
              <fieldset disabled={busy} className={entryStyles.fields}>
                {schools.length > 1 ? (
                  <label className={entryStyles.school}>
                    <span>學校</span>
                    <select
                      name="schoolId"
                      value={school?.schoolId ?? schoolId}
                      onChange={(event) => {
                        setSchoolId(event.target.value);
                        setConsent(false);
                        setPolicyConsented(false);
                        setConsentRevision((value) => value + 1);
                      }}
                    >
                      {schools.map(item => (
                        <option key={item.schoolId} value={item.schoolId}>{item.name}</option>
                      ))}
                    </select>
                  </label>
                ) : (
                  <legend className={entryStyles.legend}>{school?.name ?? 'TronClass'}</legend>
                )}
                  <Input
                    label="TronClass 帳號"
                    className={entryStyles.input}
                    name="account"
                    type="text"
                    autoComplete="username"
                    autoCapitalize="none"
                    spellCheck={false}
                    maxLength={100}
                    required
                    value={account}
                    onChange={(event) => {
                      setAccount(event.target.value);
                      setConsent(false);
                      setPolicyConsented(false);
                      setConsentRevision((value) => value + 1);
                    }}
                  />
                  <Input
                    label="密碼"
                    className={entryStyles.input}
                    ref={passwordInput}
                    name="password"
                    type="password"
                    autoComplete="current-password"
                    maxLength={1024}
                    required
                    onChange={(event) => setHasPassword(event.target.value.length > 0)}
                  />
                <AccountConsent
                  key={consentRevision}
                  disabled={busy}
                  onChange={setPolicyConsented}
                />
                <label className={entryStyles.consent}>
                  <input
                    type="checkbox"
                    checked={consent}
                    required
                    onChange={(event) => setConsent(event.target.checked)}
                  />
                  <span>{consentLabel}</span>
                </label>
                <details className={entryStyles.disclosure}>
                  <summary>TronClass 連線的使用方式</summary>
                  <p>
                    nuni 會將這次帳密送至{school?.name ?? '你學校'}的 TronClass 驗證，不保存密碼；成功後保存你的課務連線。
                    你可以在 TronClass 工作區解除連線。
                  </p>
                </details>
              </fieldset>
              <div className={entryStyles.actions}>
                <Button type="submit" variant="primary" disabled={!canSubmit}>
                  {busy ? '正在確認 TronClass 帳號…' : intent}
                </Button>
                {busy && (
                  <Button type="button" onClick={cancel}>
                    取消等待
                  </Button>
                )}
              </div>
              {busy && <p role="status">正在處理這次操作，請稍候。</p>}
            </form>
          )}
        </>
      )}
    </>
  );
}

type Reauthentication = {
  attempt: number;
  identity: string;
  entryDestination: string;
  returnUrl: string;
  pending: boolean;
  failed: boolean;
};

export function CampusAccountEntry({
  capability,
  returnUrl,
  linkExistingOnly = false,
  initialSchoolId,
}: {
  capability: CampusLoginCapability;
  returnUrl: string;
  linkExistingOnly?: boolean;
  initialSchoolId?: string;
}) {
  const { session, loading, pendingLogout, error, refresh, logout } = useNuniSession();
  const [reauthentication, setReauthentication] = useState<Reauthentication | null>(null);
  const reauthenticationAttempt = useRef(0);
  const logoutInFlight = useRef(false);
  const destination = campusLoginDestination(returnUrl);
  const available =
    capability.available === true &&
    capability.schools.length > 0 &&
    capability.provider === 'tronclass';
  const otherLogin = loginHref(destination);
  const identity = session ? JSON.stringify([session.platformAccountId, session.context]) : null;
  const recovery = reauthentication && available && reauthentication.entryDestination === destination &&
    (!identity || identity === reauthentication.identity) ? reauthentication : null;

  useEffect(() => () => {
    ++reauthenticationAttempt.current;
    logoutInFlight.current = false;
  }, []);

  useEffect(() => {
    if (!reauthentication) return;
    if (!recovery) {
      ++reauthenticationAttempt.current;
      logoutInFlight.current = false;
      setReauthentication(null);
      return;
    }
    if (recovery.attempt !== reauthenticationAttempt.current) return;
    // logout() reports failures through session state rather than rejecting. Keep
    // that failure latched even if a later session refresh clears the error.
    if (!loading && (pendingLogout || error) && !recovery.failed) {
      setReauthentication({ ...recovery, failed: true });
      return;
    }
    if (!recovery.pending && !recovery.failed && !session && !loading && !pendingLogout && !error) {
      ++reauthenticationAttempt.current;
      window.location.replace(`/classroom/login?${new URLSearchParams({
        issue: 'expired',
        returnUrl: recovery.returnUrl,
      })}`);
    }
  }, [reauthentication, recovery, session, loading, pendingLogout, error]);

  async function reauthenticate(taskReturnUrl: string) {
    if (logoutInFlight.current || loading || (!recovery && (pendingLogout || error))) return;
    const originalIdentity = identity ?? recovery?.identity;
    if (!originalIdentity) return;
    const attempt = ++reauthenticationAttempt.current;
    logoutInFlight.current = true;
    setReauthentication({
      attempt,
      identity: originalIdentity,
      entryDestination: destination,
      returnUrl: platformDestination(taskReturnUrl),
      pending: true,
      failed: false,
    });
    try {
      await logout();
      if (attempt === reauthenticationAttempt.current) {
        setReauthentication(current => current?.attempt === attempt ? { ...current, pending: false } : current);
      }
    } catch {
      if (attempt === reauthenticationAttempt.current) {
        setReauthentication(current => current?.attempt === attempt
          ? { ...current, pending: false, failed: true } : current);
      }
    } finally {
      if (attempt === reauthenticationAttempt.current) logoutInFlight.current = false;
    }
  }

  return (
    <section className={`${styles.stateCard} ${entryStyles.card}`} aria-label="TronClass 登入">
      {!available ? (
        <p role="status">TronClass 登入尚未開放，請使用其他已開放的登入方式。</p>
      ) : recovery ? (
        <>
          <h2>重新登入原帳號</h2>
          {recovery.failed ? (
            <>
              <p role="alert">目前無法確認登出結果，請重試後再登入原帳號。</p>
              <Button
                type="button"
                variant="primary"
                disabled={recovery.pending || loading}
                onClick={() => void (error && !pendingLogout ? refresh() : reauthenticate(recovery.returnUrl))}
              >
                {error && !pendingLogout ? '重新確認帳號' : pendingLogout ? '重試登出' : '重新登入原帳號'}
              </Button>
            </>
          ) : (
            <p role="status">{recovery.pending ? '正在登出目前帳號…' : '正在確認登出結果…'}</p>
          )}
          <Link href={recovery.returnUrl} className="btn">返回原任務</Link>
        </>
      ) : loading ? (
        <p role="status">正在確認目前帳號…</p>
      ) : pendingLogout || error ? (
        <>
          <p role="alert">目前無法確認帳號狀態，請重新確認後再繼續。</p>
          <Button type="button" onClick={() => void refresh()}>
            重新確認帳號
          </Button>
          <Link href={destination} className="btn">返回原任務</Link>
        </>
      ) : linkExistingOnly && !session ? (
        <p role="status">請先登入原本的 nuni 帳號，再從帳號設定連結 TronClass。</p>
      ) : (
        <CampusAccountForm
          key={JSON.stringify([session?.platformAccountId, session?.context, destination])}
          mode={session ? 'link-existing' : 'sign-in'}
          context={session?.context}
          returnUrl={destination}
          refresh={refresh}
          reauthenticate={returnUrl => void reauthenticate(returnUrl)}
          schools={capability.schools}
          {...(initialSchoolId ? { initialSchoolId } : {})}
        />
      )}
      {!recovery && (
        <div className={entryStyles.actions}>
          <Link href={session ? '/classroom/account' : otherLogin} className="btn">
            {session ? '返回帳號設定' : '其他登入方式'}
          </Link>
        </div>
      )}
    </section>
  );
}
