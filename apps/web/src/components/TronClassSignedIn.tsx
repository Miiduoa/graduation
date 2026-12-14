'use client';

import { useContext, type ReactNode } from 'react';
import { useSchoolSessionBridgeState } from './SchoolSessionNotice';
import { SchoolSessionSignInContext } from './SchoolSessionSettling';
import styles from './TronClassSignedIn.module.css';

/**
 * TronClass 已登入，但校園身分（Firebase）還沒換好或換失敗時的狀態。
 * 這時頁面不能再叫人登入：TronClass 登入本身就是登入。
 */
export function useTronClassSignIn() {
  const linked = useContext(SchoolSessionSignInContext).tronClass;
  const bridge = useSchoolSessionBridgeState();
  const status = linked ? bridge?.status ?? null : null;
  // No published state yet, or the school user is about to appear: still checking.
  const checking = linked &&
    (Boolean(bridge?.busy) || status === 'syncing' || status === 'ready' || status === null);
  return {
    linked,
    status,
    checking,
    failed: linked && !checking,
    message: linked ? bridge?.message ?? '' : '',
    retry: linked ? bridge?.retry ?? null : null,
  };
}

/**
 * Shown instead of a sign-in prompt to someone who already signed in with
 * TronClass: says the campus identity is being checked, or why it failed with
 * a way to check again. It never links to the login page.
 */
export function TronClassSignedInNotice({
  headingLevel = 2,
  compact = false,
  title = true,
}: {
  headingLevel?: 2 | 3;
  /** One line for headers, menus and small cards. */
  compact?: boolean;
  /** false when the page title already says TronClass is signed in. */
  title?: boolean;
}) {
  const signIn = useTronClassSignIn();
  const Heading = headingLevel === 3 ? 'h3' : 'h2';
  const message = signIn.checking
    ? '正在確認校園身分…'
    : signIn.message || '還沒取得校園身分，請重新確認。';
  const retry = !signIn.checking && signIn.retry ? (
    <button type="button" className={compact ? 'btn' : 'btn primary'} onClick={signIn.retry}>
      重新確認校園身分
    </button>
  ) : null;
  if (compact) {
    return (
      <span className={styles.compact} data-tronclass-signed-in="">
        <span role="status">{message}</span>
        {retry}
      </span>
    );
  }
  return (
    <section className={styles.panel} aria-label="校園身分同步" data-tronclass-signed-in="">
      {title && <Heading className={styles.title}>TronClass 已登入</Heading>}
      <p className={styles.state} role="status">{message}</p>
      {retry}
    </section>
  );
}

/**
 * Wraps a page's sign-in prompt. Someone signed in with TronClass sees the
 * campus identity state instead; everyone else sees the prompt unchanged.
 * Access rules stay the same: the page content still needs the school session.
 */
export function SignInPrompt({
  children,
  headingLevel,
  compact,
  title,
}: {
  children: ReactNode;
  headingLevel?: 2 | 3;
  compact?: boolean;
  /** false when the page title already says TronClass is signed in. */
  title?: boolean;
}) {
  const signIn = useTronClassSignIn();
  if (!signIn.linked) return <>{children}</>;
  return <TronClassSignedInNotice headingLevel={headingLevel} compact={compact} title={title} />;
}
