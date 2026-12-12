'use client';

import Link from 'next/link';
import { useEffect, useRef, useState, type SyntheticEvent } from 'react';
import { useNuniSession } from '@/features/nuni/Session';
import { schoolAdminHref, schoolRoleLabel } from '@/lib/schoolRoles';
import { ACCOUNT_TERMS, PLATFORM_ADMIN_LABEL } from '@campus/shared/src/accountWork';
import { AccountIdentity } from './AccountIdentity';
import { AccountMemberships } from './AccountMemberships';
import styles from './NuniAccountPanel.module.css';

const ACCOUNT = ACCOUNT_TERMS.platformAccount;

type MembershipRecovery = {
  promise: Promise<void>;
  resolve: () => void;
  reject: (failure: unknown) => void;
  targetVersion: number;
  failure?: unknown;
  settled?: boolean;
};

function settleRecovery(
  operation: MembershipRecovery,
  outcome: 'resolve' | 'reject',
  failure?: unknown,
) {
  if (operation.settled) return;
  operation.settled = true;
  if (outcome === 'resolve') operation.resolve();
  else operation.reject(failure ?? operation.failure ?? new Error('Account recovery failed'));
}

/** Account-level information only. Teaching roles belong to individual courses. */
export function NuniAccountPanel() {
  const account = useNuniSession();
  if (account.pendingLogout)
    return (
      <section className={styles.panel} aria-label={ACCOUNT} role="status">
        <h2>{ACCOUNT}正在登出</h2>
        <p>{account.error || '正在結束這次登入，帳號資料已隱藏。'}</p>
        {!account.loading && (
          <button className="btn" onClick={() => void account.logout()}>
            重試登出 {ACCOUNT}
          </button>
        )}
      </section>
    );
  if (account.loading && (!account.session || account.error))
    return (
      <section className={styles.panel} aria-label={ACCOUNT} role="status">
        <h2>正在確認 {ACCOUNT}…</h2>
      </section>
    );
  if (account.error)
    return (
      <section className={styles.panel} aria-label={ACCOUNT} role="alert">
        <h2>暫時無法確認 {ACCOUNT}</h2>
        <p>{account.error}</p>
        <button className="btn" onClick={() => void account.refresh()}>
          重新確認 {ACCOUNT}
        </button>
      </section>
    );
  if (!account.session) return null;
  return (
    <ConfirmedAccountPanel
      key={JSON.stringify([account.session.platformAccountId, account.session.context])}
      session={account.session}
      loading={account.loading}
      refreshAccount={account.refresh}
    />
  );
}

function ConfirmedAccountPanel({
  session,
  loading,
  refreshAccount,
}: {
  session: NonNullable<ReturnType<typeof useNuniSession>['session']>;
  loading: boolean;
  refreshAccount: () => Promise<void>;
}) {
  const [confirmed, setConfirmed] = useState(!loading);
  const [readerVersion, setReaderVersion] = useState(0);
  const [recovery, setRecovery] = useState<'idle' | 'pending' | 'settled' | 'error'>('idle');
  const [readerSuppressed, setReaderSuppressed] = useState(false);
  const mounted = useRef(true);
  const recoveryOperation = useRef<MembershipRecovery | null>(null);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      const operation = recoveryOperation.current;
      recoveryOperation.current = null;
      if (operation) {
        settleRecovery(
          operation,
          'reject',
          new Error('Account scope changed during membership recovery'),
        );
      }
    };
  }, []);
  useEffect(() => {
    const operation = recoveryOperation.current;
    if (!operation) return;
    if (!loading && recovery === 'idle' && readerVersion === operation.targetVersion) {
      recoveryOperation.current = null;
      // Complete after the previous reader's cleanup, so it cannot start another read.
      settleRecovery(operation, 'resolve');
    }
  }, [loading, readerVersion, recovery]);
  useEffect(() => {
    if (!loading) setConfirmed(true);
  }, [loading]);
  useEffect(() => {
    if (loading || recovery !== 'settled') return;
    setRecovery('idle');
    setReaderSuppressed(false);
    setReaderVersion((value) => value + 1);
  }, [loading, recovery]);
  function recoverMemberships() {
    if (recoveryOperation.current) return recoveryOperation.current.promise;
    if (loading || !mounted.current) {
      const unavailable = Promise.reject(new Error('Account verification is not ready'));
      void unavailable.catch(() => {});
      return unavailable;
    }
    let resolve!: () => void;
    let reject!: (failure: unknown) => void;
    const promise = new Promise<void>((yes, no) => {
      resolve = yes;
      reject = no;
    });
    const operation: MembershipRecovery = {
      promise,
      resolve,
      reject,
      targetVersion: readerVersion + 1,
    };
    recoveryOperation.current = operation;
    // The legacy membership button does not await the returned promise.
    void promise.catch(() => {});
    setRecovery('pending');
    void (async () => {
      try {
        await refreshAccount();
        if (mounted.current && recoveryOperation.current === operation) setRecovery('settled');
      } catch (failure) {
        if (mounted.current && recoveryOperation.current === operation) {
          recoveryOperation.current = null;
          operation.failure = failure;
          settleRecovery(operation, 'reject', failure);
          setReaderSuppressed(true);
          setRecovery('error');
        }
      }
    })();
    return promise;
  }
  function blockHiddenAction(event: SyntheticEvent) {
    if (!loading) return;
    event.preventDefault();
    event.stopPropagation();
  }
  return (
    <>
      {loading && (
        <section className={styles.panel} aria-label={ACCOUNT} role="status">
          <h2>正在確認 {ACCOUNT}…</h2>
        </section>
      )}
      {confirmed && (
        <section
          className={styles.panel}
          aria-label={ACCOUNT}
          hidden={loading}
          inert={loading}
          style={loading ? { display: 'none' } : undefined}
          onSubmitCapture={blockHiddenAction}
          onClickCapture={blockHiddenAction}
        >
          {!loading && (
            <>
              <h2>{ACCOUNT}已登入</h2>
              <p>你可以開啟已加入的課程。</p>
              <details className={styles.more}>
                <summary>了解更多</summary>
                <p>
                  老師、協同教師或學生身分依各課程的成員資格決定。學校資格、課程成員與店家權限分別確認。校務課表與正式成績還沒接通。
                </p>
              </details>
              <div className={styles.actions}>
                <Link className="btn primary" href="/classroom" transitionTypes={['nav-forward']}>
                  查看我的課程
                </Link>
                <Link className="btn" href="/classroom/account" transitionTypes={['nav-forward']}>
                  帳號與學校資格
                </Link>
              </div>
            </>
          )}
          {!loading && (
            <AccountIdentity context={session.context} accountId={session.platformAccountId} />
          )}
          {recovery === 'pending' && <p role="status">正在重新確認帳號…</p>}
          {recovery === 'error' && (
            <div>
              <p role="alert">目前無法重新確認帳號，請稍後再試。</p>
              <button className="btn" onClick={() => void recoverMemberships()}>
                重新確認帳號
              </button>
            </div>
          )}
          {!readerSuppressed && (
            <AccountMemberships
              key={readerVersion}
              context={session.context}
              paused={loading}
              refreshAccount={recoverMemberships}
            />
          )}
          {!loading &&
            session.schoolRoles?.map((school) => (
              <div className={styles.permission} key={school.tenantId}>
                <p>
                  此帳號是{school.schoolName}的{schoolRoleLabel(school.role)}。
                </p>
                <Link
                  href={schoolAdminHref(
                    (session.schoolRoles?.length ?? 0) > 1 ? school.tenantId : null,
                  )}
                >
                  前往學校管理 →
                </Link>
              </div>
            ))}
          {!loading && session.isPlatformOperator && (
            <div className={styles.permission}>
              <p>此帳號另有平台管理權限。</p>
              <Link href="/admin">開啟{PLATFORM_ADMIN_LABEL} →</Link>
            </div>
          )}
        </section>
      )}
    </>
  );
}
