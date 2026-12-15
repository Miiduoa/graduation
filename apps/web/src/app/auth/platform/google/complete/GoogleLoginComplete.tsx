'use client';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { useNuniSession } from '@/features/nuni/Session';
import { Button } from '@/components/ui/Button';
import { ACCOUNT_LOGIN_LOCK, BrowserCoordinationFailure, readAccountLoginBrowserFlow } from '@/lib/accountLoginCoordination';
import { platformDestination } from '@/lib/accountDestination';
import { rememberSignedInLanding } from '@/lib/signedInLanding';
import { GOOGLE_LOGIN_DELIVERY_PATH, GOOGLE_LOGIN_DELIVERY_STATE, googleLoginRecoveryHref } from '@/lib/googleLoginDeliveryContract';
import type { LoginIssue } from '@/lib/loginIssue';
import styles from '@/app/servicePages.module.css';

type Outcome = { key: string; status: 'waiting' | 'working' | 'success' | 'error'; issue?: LoginIssue; message?: string };
const UNKNOWN = '目前無法確認這次登入結果，請先確認帳號狀態。';
class DeliveryFailure extends Error {
  constructor(message: string, readonly issue: LoginIssue = 'unavailable') { super(message); }
}
async function readReply(response: Response) {
  if (response.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json') throw new DeliveryFailure(UNKNOWN);
  const value: unknown = await response.json();
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new DeliveryFailure(UNKNOWN);
  const reply = value as Record<string, unknown>;
  if (!response.ok) {
    if (reply.error === 'SESSION_CHANGED') throw new DeliveryFailure('目前帳號已改變，請確認後再繼續。', 'session_changed');
    if (reply.error === 'GOOGLE_LOGIN_EXPIRED' || reply.error === 'CAMPUS_LOGIN_EXPIRED')
      throw new DeliveryFailure('這次登入流程已過期，請重新登入。', 'expired');
    throw new DeliveryFailure(UNKNOWN);
  }
  if (typeof reply.returnUrl !== 'string' || platformDestination(reply.returnUrl) !== reply.returnUrl)
    throw new DeliveryFailure(UNKNOWN);
  return reply.returnUrl;
}

export function GoogleLoginComplete({ state, returnUrl }: { state: string; returnUrl: string }) {
  const auth = useNuniSession();
  const destination = platformDestination(returnUrl);
  const validState = GOOGLE_LOGIN_DELIVERY_STATE.test(state);
  const available = validState && !auth.loading && !auth.pendingLogout && !auth.error && !auth.session;
  const [outcome, setOutcome] = useState<Outcome>({ key: state, status: 'waiting' });
  if (outcome.key !== state) setOutcome({ key: state, status: 'waiting' });
  const generation = useRef(0);
  const active = useRef<AbortController | null>(null);
  const started = useRef('');
  function cancel() {
    generation.current += 1;
    active.current?.abort();
    active.current = null;
    setOutcome({ key: state, status: 'error', issue: 'unavailable', message: UNKNOWN });
  }
  useEffect(() => {
    if (!available) return;
    let mounted = true;
    const request = ++generation.current;
    const controller = new AbortController();
    active.current = controller;
    const current = () => mounted && generation.current === request && !controller.signal.aborted && document.visibilityState === 'visible';
    let timer: ReturnType<typeof setTimeout> | undefined;
    const hide = () => {
      generation.current += 1; controller.abort();
      if (mounted) setOutcome({ key: state, status: 'error', issue: 'unavailable', message: UNKNOWN });
    };
    const visibility = () => { if (document.visibilityState !== 'visible') hide(); };
    window.addEventListener('pagehide', hide);
    document.addEventListener('visibilitychange', visibility);
    if (document.visibilityState !== 'visible') hide();
    // Deferring the one attempt lets Strict Mode's provisional effect clean up first.
    void Promise.resolve().then(async () => {
      if (!current() || started.current === state) return;
      started.current = state;
      setOutcome({ key: state, status: 'working' });
      timer = setTimeout(hide, 20_000);
      try {
        if (!navigator.locks || typeof navigator.locks.request !== 'function') throw new BrowserCoordinationFailure();
        await navigator.locks.request(ACCOUNT_LOGIN_LOCK, { mode: 'exclusive', ifAvailable: true }, async lock => {
          if (!current()) return;
          if (!lock) throw new DeliveryFailure('另一個視窗正在處理登入，請等候該操作完成後再試。');
          const browserFlow = readAccountLoginBrowserFlow();
          const response = await fetch(GOOGLE_LOGIN_DELIVERY_PATH, {
            method: 'POST', credentials: 'same-origin', cache: 'no-store', redirect: 'error', signal: controller.signal,
            headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify({ state, browserFlow }),
          });
          const next = await readReply(response);
          if (!current()) return;
          // Keep the origin-wide lock until the actual body settles and navigation starts.
          setOutcome({ key: state, status: 'success' });
          rememberSignedInLanding(next);
          window.location.replace(next);
        });
      } catch (error) {
        if (!current()) return;
        const failure = error instanceof DeliveryFailure ? error : new DeliveryFailure(error instanceof BrowserCoordinationFailure
          ? '目前瀏覽器無法協調登入，請使用其他支援的瀏覽器。' : UNKNOWN);
        setOutcome({ key: state, status: 'error', issue: failure.issue, message: failure.message });
      } finally {
        clearTimeout(timer);
        if (current()) active.current = null;
      }
    });
    return () => {
      mounted = false; generation.current += 1; controller.abort(); clearTimeout(timer);
      window.removeEventListener('pagehide', hide); document.removeEventListener('visibilitychange', visibility);
    };
  }, [available, state]);
  const visible = outcome.key === state ? outcome : { key: state, status: 'waiting' as const };
  const blocked = !!auth.session || auth.pendingLogout || !!auth.error;
  const issue: LoginIssue = !validState ? 'expired' : blocked ? 'session_changed' : visible.issue ?? 'unavailable';
  const failed = !validState || blocked || visible.status === 'error';
  return <section className={styles.stateCard} aria-label="完成 Google 登入">
    <h2>{failed ? '確認登入狀態' : '完成 Google 登入'}</h2>
    {failed ? <>
      <p role="alert" className={styles.errorNotice}>{!validState ? '這次登入連結已失效，請重新登入。'
        : blocked ? '目前已有登入狀態或尚未完成登出，請確認帳號後再繼續。' : visible.message}</p>
      <div className={styles.actions}>
        <Button type="button" onClick={() => void auth.refresh()}>重新確認帳號</Button>
        <Link className="btn primary" href={googleLoginRecoveryHref(destination, issue)}>重新登入</Link>
        <Link className="btn" href={destination}>返回原任務</Link>
      </div>
    </> : <>
      <p role="status">{auth.loading ? '正在確認目前帳號…' : visible.status === 'success' ? '登入已完成，正在返回原本的頁面…' : '正在完成這次 Google 登入…'}</p>
      {visible.status === 'working' && <Button type="button" onClick={cancel}>取消等待</Button>}
    </>}
  </section>;
}
