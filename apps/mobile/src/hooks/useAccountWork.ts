import { useCallback, useEffect, useRef, useState } from 'react';
import {
  loadAccountWorkEvidence,
  resolveAccountWork,
  type AccountWorkEvidence,
  type AccountWorkOverview,
} from '@campus/shared/src/accountWork';
import type { useNuniSession } from '../state/nuniSession';

type NuniAuth = Pick<
  ReturnType<typeof useNuniSession>,
  'session' | 'loading' | 'error' | 'pendingLogout' | 'request' | 'isSessionCurrent'
>;

export type AccountWorkState = AccountWorkOverview & {
  /** Evidence for the current account only; never a previous account's result. */
  evidence: AccountWorkEvidence | null;
  retry: () => void;
};

/**
 * 是否沿用最近一次的完整查詢結果（同一個 nuni session、同一個連線）：
 * - `none`：每次掛載都重新查詢（預設；首頁「我的工作」）。
 * - `recent`：有幾分鐘內的結果就沿用，沒有才查詢。
 * - `only`：只沿用，不自己查詢；沒有結果時維持「查詢中」，不當成沒有工作。
 */
export type AccountWorkReuse = 'none' | 'recent' | 'only';

const SIGNED_OUT: AccountWorkOverview = { roles: [], failed: false, pending: false };
const FAILED: AccountWorkEvidence = {
  teaching: { status: 'error' },
  stores: { status: 'error' },
  applications: { status: 'error' },
};
const REUSE_MS = 5 * 60_000;

type SharedRead = { scope: string; at: number; promise: Promise<AccountWorkEvidence> };
/** 依連線（request）分開存放；只保留每條連線最近一次、包含授課課程的完整查詢。 */
const sharedReads = new WeakMap<object, SharedRead>();

function recentRead(request: object, scope: string, now: number) {
  const shared = sharedReads.get(request);
  return shared && shared.scope === scope && now - shared.at < REUSE_MS ? shared.promise : null;
}

function failedEvidence(evidence: AccountWorkEvidence) {
  return [evidence.teaching, evidence.stores, evidence.applications].some(
    (part) => part.status === 'error',
  );
}

/**
 * 「我的工作」：依目前 nuni 帳號的伺服器證據產生，與網頁共用 shared/accountWork。
 * 換帳號、登出或 session 失效時立即清空，晚到的舊回應不會寫入新帳號畫面。
 */
export function useAccountWork(
  auth: NuniAuth | null,
  {
    readTeaching = true,
    reuse = 'none',
  }: {
    /** 只需要店家資料的入口（例如抽屜）可以不讀授課課程。 */
    readTeaching?: boolean;
    /** 助理等次要入口沿用首頁剛查過的結果，不再多查一次。 */
    reuse?: AccountWorkReuse;
  } = {},
): AccountWorkState {
  const session =
    auth && auth.session && !auth.loading && !auth.error && !auth.pendingLogout
      ? auth.session
      : null;
  const signedOut = Boolean(
    auth && !auth.session && !auth.loading && !auth.error && !auth.pendingLogout,
  );
  const accountId = session?.platformAccountId ?? null;
  const context = session?.context ?? null;
  const isPlatformOperator = session?.isPlatformOperator === true;
  const request = auth?.request;
  const isSessionCurrent = auth?.isSessionCurrent;
  const scope = accountId && context ? `${accountId}:${context}` : null;
  const [result, setResult] = useState<{
    scope: string;
    attempt: number;
    evidence: AccountWorkEvidence;
  } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const generation = useRef(0);

  useEffect(() => {
    // 登出後不再保留上一個帳號的結果。
    if (signedOut && request) sharedReads.delete(request);
  }, [signedOut, request]);

  useEffect(() => {
    const run = ++generation.current;
    if (!scope || !accountId || !context || !request) return;
    // 重試一定重新查詢；只查店家的入口沒有授課資料，不能拿來沿用或提供給別人沿用。
    const shareable = readTeaching && attempt === 0;
    const reused = shareable && reuse !== 'none' ? recentRead(request, scope, Date.now()) : null;
    if (!reused && reuse === 'only') return;
    let cancelled = false;
    const promise =
      reused ??
      loadAccountWorkEvidence((path, input) => request(path, context, input), accountId, {
        readTeaching,
      }).catch(() => FAILED);
    if (!reused && readTeaching) {
      const shared = { scope, at: Date.now(), promise };
      sharedReads.set(request, shared);
      // 失敗的結果不給別人沿用，下一個入口會自己重查。
      void promise.then((evidence) => {
        if (failedEvidence(evidence) && sharedReads.get(request) === shared)
          sharedReads.delete(request);
      });
    }
    void promise.then((evidence) => {
      if (cancelled || run !== generation.current) return;
      if (isSessionCurrent && !isSessionCurrent(accountId, context)) return;
      setResult({ scope, attempt, evidence });
    });
    return () => {
      cancelled = true;
    };
  }, [scope, accountId, context, request, isSessionCurrent, attempt, readTeaching, reuse]);

  const retry = useCallback(() => setAttempt((value) => value + 1), []);
  if (!scope) return { ...SIGNED_OUT, evidence: null, retry };
  const evidence = result?.scope === scope && result.attempt === attempt ? result.evidence : null;
  return { ...resolveAccountWork({ evidence, isPlatformOperator }), evidence, retry };
}
