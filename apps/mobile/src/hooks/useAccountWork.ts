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

const SIGNED_OUT: AccountWorkOverview = { roles: [], failed: false, pending: false };

/**
 * 「我的工作」：依目前 nuni 帳號的伺服器證據產生，與網頁共用 shared/accountWork。
 * 換帳號、登出或 session 失效時立即清空，晚到的舊回應不會寫入新帳號畫面。
 */
export function useAccountWork(
  auth: NuniAuth | null,
  /** 只需要店家資料的入口（例如抽屜）可以不讀授課課程。 */
  { readTeaching = true }: { readTeaching?: boolean } = {},
): AccountWorkState {
  const session =
    auth && auth.session && !auth.loading && !auth.error && !auth.pendingLogout
      ? auth.session
      : null;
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
    const run = ++generation.current;
    if (!scope || !accountId || !context || !request) return;
    let cancelled = false;
    void loadAccountWorkEvidence((path, input) => request(path, context, input), accountId, {
      readTeaching,
    })
      .then((evidence) => {
        if (cancelled || run !== generation.current) return;
        if (isSessionCurrent && !isSessionCurrent(accountId, context)) return;
        setResult({ scope, attempt, evidence });
      })
      .catch(() => {
        if (cancelled || run !== generation.current) return;
        setResult({
          scope,
          attempt,
          evidence: {
            teaching: { status: 'error' },
            stores: { status: 'error' },
            applications: { status: 'error' },
          },
        });
      });
    return () => {
      cancelled = true;
    };
  }, [scope, accountId, context, request, isSessionCurrent, attempt, readTeaching]);

  const retry = useCallback(() => setAttempt((value) => value + 1), []);
  if (!scope) return { ...SIGNED_OUT, evidence: null, retry };
  const evidence = result?.scope === scope && result.attempt === attempt ? result.evidence : null;
  return { ...resolveAccountWork({ evidence, isPlatformOperator }), evidence, retry };
}
