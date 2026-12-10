'use client';

import Link from 'next/link';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { flushSync } from 'react-dom';
import { useNuniSession } from '@/features/nuni/Session';
import { platformDestination } from '@/lib/accountDestination';
import styles from '@/app/servicePages.module.css';
import entryStyles from './CampusAccountEntry.module.css';

export type CampusLoginCapability = {
  available: boolean;
  schoolId: 'pu';
  provider: 'tronclass';
};
type Mode = 'sign-in' | 'link-existing';
type Outcome =
  | { status: 'error'; message: string; requiresCheck: boolean }
  | { status: 'unsupported'; message: string }
  | { status: 'success'; returnUrl: string; courseworkConnected: boolean }
  | null;

const COMPLETE_PATH = '/auth/platform/campus/complete';
const LOGIN_LOCK = 'nuni-campus-account-login';
const BROWSER_FLOW_KEY = 'campus-one.nuni.campus-login.browser-flow';
const FLOW_TOKEN = /^[A-Za-z0-9_-]{43}$/;
const BROWSER_REQUIRED = '目前瀏覽器無法安全協調校園登入，請改用支援的瀏覽器，或使用其他登入方式。';
const LOGIN_IN_ANOTHER_WINDOW = '另一個視窗正在處理校園登入，請等候該操作完成後再試。';
const UNKNOWN_OUTCOME = '目前無法確認這次操作結果。請先重新確認帳號狀態，再決定是否繼續。';
const messages: Record<string, string> = {
  SESSION_CHANGED: '目前帳號已改變，請重新確認後再繼續。',
  SIGN_IN_REQUIRED: '目前的登入已失效，請重新確認帳號後再繼續。',
  CAMPUS_IDENTITY_CONFLICT: '這個校園帳號已連結到另一個 nuni 帳號。請使用原本的登入方式。',
  CAMPUS_LOGIN_CONFLICT: '這個校園帳號已連結到另一個 nuni 帳號。請使用原本的登入方式。',
  CAMPUS_LOGIN_DISABLED: '靜宜校園帳號登入尚未開放，請使用其他已開放的登入方式。',
  CAMPUS_LOGIN_UNAVAILABLE: '目前無法使用校園帳號登入，請稍後再試或使用其他登入方式。',
  CAMPUS_LOGIN_ACCOUNT_UNAVAILABLE: '目前帳號無法使用此校園登入方式，請使用原本的登入方式。',
  CAMPUS_LOGIN_EXPIRED: '這次登入流程已過期，請重新確認帳號後再開始。',
  CAMPUS_LOGIN_INPUT_INVALID: '請確認校園帳號與密碼已正確填寫，並重新勾選同意。',
  CAMPUS_LOGIN_CONSENT_REQUIRED: '請確認這是自己的校園帳號，並勾選同意後再繼續。',
  CAMPUS_LOGIN_REAUTH_REQUIRED: '校園帳號需要重新驗證，請重新確認帳號後再試。',
  CAMPUS_IDENTITY_UNVERIFIED: '目前無法確認校園帳號的回應，請稍後再試。',
  CAMPUS_LOGIN_INVALID_RESPONSE: '目前無法確認校園帳號的回應，請稍後再試。',
  CAMPUS_LOGIN_CANCELLED: '已停止等待這次操作，請先重新確認帳號狀態。',
  INVALID_REQUEST: '無法送出這次操作，請確認欄位並重新勾選同意。',
  ORIGIN_REJECTED: '無法確認這次請求來源，請重新開啟登入頁後再試。',
  RATE_LIMITED: '嘗試次數過多，請稍後再試。',
  AUTH_INVALID_CREDENTIALS: '無法確認校園帳號，請檢查帳號和密碼後再試。',
  CAMPUS_LOGIN_INVALID_CREDENTIALS: '無法確認校園帳號，請檢查帳號和密碼後再試。',
};

class CampusEntryFailure extends Error {
  constructor(
    message = UNKNOWN_OUTCOME,
    readonly requiresCheck = true,
  ) {
    super(message);
  }
}

class BrowserCoordinationFailure extends Error {}

/** Called only while holding LOGIN_LOCK. This random coordination value grants no identity or access. */
function readBrowserFlow(): string {
  try {
    const stored = localStorage.getItem(BROWSER_FLOW_KEY);
    if (stored && FLOW_TOKEN.test(stored)) return stored;
    const bytes = crypto.getRandomValues(new Uint8Array(32));
    const flow = btoa(String.fromCharCode(...bytes))
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/, '');
    if (!FLOW_TOKEN.test(flow)) throw new BrowserCoordinationFailure();
    localStorage.setItem(BROWSER_FLOW_KEY, flow);
    if (localStorage.getItem(BROWSER_FLOW_KEY) !== flow) throw new BrowserCoordinationFailure();
    return flow;
  } catch {
    throw new BrowserCoordinationFailure();
  }
}

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new CampusEntryFailure();
  return value as Record<string, unknown>;
}

async function readReply(response: Response): Promise<Record<string, unknown>> {
  if (response.headers.get('content-type')?.split(';')[0].trim() !== 'application/json') {
    throw new CampusEntryFailure();
  }
  const value = record(await response.json());
  if (!response.ok) {
    const code = typeof value.error === 'string' ? value.error : '';
    const known = Object.hasOwn(messages, code);
    throw new CampusEntryFailure(
      known ? messages[code] : UNKNOWN_OUTCOME,
      !known ||
        response.status >= 500 ||
        [
          'SESSION_CHANGED',
          'SIGN_IN_REQUIRED',
          'CAMPUS_LOGIN_EXPIRED',
          'ORIGIN_REJECTED',
          'CAMPUS_LOGIN_REAUTH_REQUIRED',
          'CAMPUS_LOGIN_CANCELLED',
          'CAMPUS_LOGIN_ACCOUNT_UNAVAILABLE',
        ].includes(code),
    );
  }
  return value;
}

function successfulOutcome(
  value: Record<string, unknown>,
): Extract<Outcome, { status: 'success' }> {
  if (
    typeof value.returnUrl !== 'string' ||
    platformDestination(value.returnUrl) !== value.returnUrl
  ) {
    throw new CampusEntryFailure();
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
  returnUrl,
  refresh,
}: {
  mode: Mode;
  context?: string;
  returnUrl: string;
  refresh: () => Promise<void>;
}) {
  const [account, setAccount] = useState('');
  const [hasPassword, setHasPassword] = useState(false);
  const [consent, setConsent] = useState(false);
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
    !busy &&
    !requiresCheck &&
    outcome?.status !== 'unsupported';
  const intent = linking ? '將校園帳號連到目前 nuni 帳號' : '使用校園帳號登入';
  const consentLabel = linking
    ? '我確認這是自己的校園帳號，並同意連結到目前的 nuni 帳號。'
    : '我確認這是自己的校園帳號，並同意用它登入或建立 nuni 帳號。';

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canSubmit || submitting.current || !passwordInput.current?.value) return;
    if (linking && !context) return;
    let submission: {
      schoolId: 'pu';
      account: string;
      password: string;
      consent: true;
      mode: Mode;
      returnUrl: string;
    } | null = {
      schoolId: 'pu',
      account: account.trim(),
      password: passwordInput.current.value,
      consent: true,
      mode,
      returnUrl,
    };
    // Keep credentials only in this short-lived payload and the one request, never state/storage.
    clearPassword();
    setConsent(false);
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
    timeout.current = setTimeout(() => {
      if (!current()) return;
      ++generation.current;
      controller.abort();
      activeRequest.current = null;
      timeout.current = null;
      submitting.current = false;
      setAccount('');
      setBusy(false);
      setOutcome({ status: 'error', message: UNKNOWN_OUTCOME, requiresCheck: true });
    }, 60_000);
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
          const start = await readReply(await request);
          if (!current()) return;
          let success: Extract<Outcome, { status: 'success' }>;
          if (linking) {
            if (start.linked !== true) throw new CampusEntryFailure();
            success = successfulOutcome(start);
          } else {
            if (
              start.next !== COMPLETE_PATH ||
              start.mode !== 'sign-in' ||
              typeof start.state !== 'string' ||
              !FLOW_TOKEN.test(start.state)
            ) {
              throw new CampusEntryFailure();
            }
            const completed = await readReply(
              await fetch(COMPLETE_PATH, {
                ...options,
                body: JSON.stringify({ state: start.state }),
              }),
            );
            if (!current()) return;
            success = successfulOutcome(completed);
          }
          // Keep the origin-wide lock through response-body consumption and the navigation call.
          flushSync(() => setOutcome(success));
          if (current()) {
            const next = mode === 'sign-in'
              ? `/auth/platform/link/google?${new URLSearchParams({ returnUrl: success.returnUrl })}`
              : success.returnUrl;
            window.location.replace(next);
          }
        },
      );
    } catch (error) {
      if (current()) {
        if (error instanceof BrowserCoordinationFailure || !lockCallbackStarted) {
          setOutcome({ status: 'unsupported', message: BROWSER_REQUIRED });
        } else {
          const failure = error instanceof CampusEntryFailure ? error : new CampusEntryFailure();
          setOutcome({
            status: 'error',
            message: failure.message,
            requiresCheck: failure.requiresCheck,
          });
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
      <h2>{intent}</h2>
      <p>
        {linking
          ? '這次會新增目前帳號的登入方式；帳號與既有資料不會自動合併或切換。'
          : '使用靜宜大學校園帳號，登入你在 nuni 的個人空間。'}
      </p>
      <p className={entryStyles.scope}>
        nuni 會將這次帳密送至靜宜玩課雲驗證，不保存密碼；成功後保存你的課務連線，
        並自動顯示課表、作業、公告與教材。你可以在 TronClass 工作區解除連線。
      </p>
      {outcome?.status === 'success' ? (
        <p role="status" className={entryStyles.result}>
          {linking ? '已連結到目前的 nuni 帳號。' : '已使用校園帳號登入 nuni。'}
          {outcome.courseworkConnected ? '課務資料已連線。' : '課務資料仍需另外連線 TronClass。'}
          正在返回原本的頁面…
        </p>
      ) : (
        <>
          {(outcome?.status === 'error' || outcome?.status === 'unsupported') && (
            <p role="alert" className={styles.errorNotice}>
              {outcome.message}
            </p>
          )}
          {outcome?.status === 'unsupported' ? null : requiresCheck ? (
            <button type="button" className="btn" onClick={() => void refresh()}>
              重新確認帳號
            </button>
          ) : (
            <form
              className={entryStyles.form}
              onSubmit={submit}
              aria-label={intent}
              aria-busy={busy}
            >
              <fieldset disabled={busy} className={entryStyles.fields}>
                <legend className={entryStyles.legend}>靜宜大學</legend>
                <label className={entryStyles.field}>
                  <span>校園帳號</span>
                  <input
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
                    }}
                  />
                </label>
                <label className={entryStyles.field}>
                  <span>密碼</span>
                  <input
                    ref={passwordInput}
                    name="password"
                    type="password"
                    autoComplete="current-password"
                    maxLength={1024}
                    required
                    onChange={(event) => setHasPassword(event.target.value.length > 0)}
                  />
                </label>
                <label className={entryStyles.consent}>
                  <input
                    type="checkbox"
                    checked={consent}
                    required
                    onChange={(event) => setConsent(event.target.checked)}
                  />
                  <span>{consentLabel}</span>
                </label>
              </fieldset>
              <div className={entryStyles.actions}>
                <button type="submit" className="btn primary" disabled={!canSubmit}>
                  {busy ? '正在確認校園帳號…' : intent}
                </button>
                {busy && (
                  <button type="button" className="btn" onClick={cancel}>
                    取消等待
                  </button>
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

export function CampusAccountEntry({
  capability,
  returnUrl,
}: {
  capability: CampusLoginCapability;
  returnUrl: string;
}) {
  const { session, loading, pendingLogout, error, refresh } = useNuniSession();
  const destination = platformDestination(returnUrl);
  const available =
    capability.available === true &&
    capability.schoolId === 'pu' &&
    capability.provider === 'tronclass';
  const otherLogin = `/auth/account?${new URLSearchParams({ returnUrl: destination })}`;
  return (
    <section className={`${styles.stateCard} ${entryStyles.card}`} aria-label="靜宜校園帳號">
      {!available ? (
        <p role="status">靜宜校園帳號登入尚未開放，請使用其他已開放的登入方式。</p>
      ) : loading ? (
        <p role="status">正在確認目前帳號…</p>
      ) : pendingLogout || error ? (
        <>
          <p role="alert">目前無法確認帳號狀態，請重新確認後再繼續。</p>
          <button type="button" className="btn" onClick={() => void refresh()}>
            重新確認帳號
          </button>
        </>
      ) : (
        <CampusAccountForm
          key={JSON.stringify([session?.platformAccountId, session?.context, destination])}
          mode={session ? 'link-existing' : 'sign-in'}
          context={session?.context}
          returnUrl={destination}
          refresh={refresh}
        />
      )}
      <p className={entryStyles.scope}>
        校園帳號可用來登入 nuni。課程身分與課務資料依 TronClass
        的課程資訊確認，學生證資格由校方服務另行確認。
      </p>
      <div className={entryStyles.actions}>
        <Link href={session ? '/classroom/account' : otherLogin} className="btn">
          {session ? '返回帳號設定' : '其他登入方式'}
        </Link>
      </div>
    </section>
  );
}
