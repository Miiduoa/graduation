'use client';

import { createContext, useCallback, useContext, useState, type ReactNode } from 'react';
import { Button } from './ui/Button';
import {
  NO_SCHOOL_SESSION_SIGN_IN,
  SchoolSessionSignInContext,
  SchoolSessionSignInPublisherContext,
  type SchoolSessionSignIn,
} from './SchoolSessionSettling';
import styles from './SystemNotice.module.css';

export type SchoolSessionBridgeStatus = 'idle' | 'syncing' | 'ready' | 'error' | 'unverified';
type Notice = {
  message: string;
  retry: () => void;
  busy?: boolean;
  status?: SchoolSessionBridgeStatus;
  scopeKey?: string | null;
  visible?: boolean;
} | null;
type Publish = (notice: Notice) => () => void;
const NoticeContext = createContext<Notice>(null);
const PublishContext = createContext<Publish>(() => () => undefined);

/** The controller stays global while each page presents the current notice. */
export function SchoolSessionNoticeProvider({ children }: { children: ReactNode }) {
  const [publication, setPublication] = useState<{ key: symbol; notice: Notice } | null>(null);
  const [signIn, setSignIn] = useState<SchoolSessionSignIn>(NO_SCHOOL_SESSION_SIGN_IN);
  const publishSignIn = useCallback((next: SchoolSessionSignIn) => {
    setSignIn((current) =>
      current.settling === next.settling && current.tronClass === next.tronClass ? current : next);
  }, []);
  const publish = useCallback<Publish>((notice) => {
    const key = Symbol();
    setPublication({ key, notice });
    return () => setPublication((current) => current?.key === key ? null : current);
  }, []);
  return (
    <PublishContext.Provider value={publish}>
      <SchoolSessionSignInPublisherContext.Provider value={publishSignIn}>
        <SchoolSessionSignInContext.Provider value={signIn}>
          <NoticeContext.Provider value={publication?.notice ?? null}>{children}</NoticeContext.Provider>
        </SchoolSessionSignInContext.Provider>
      </SchoolSessionSignInPublisherContext.Provider>
    </PublishContext.Provider>
  );
}

export const useSchoolSessionNoticePublisher = () => useContext(PublishContext);

/** Latest bridge state for the current platform session, or null when unknown. */
export function useSchoolSessionBridgeState() {
  return useContext(NoticeContext);
}

type LinkedSession = {
  platformAccountId: string;
  context: string;
  courseworkRevision?: string;
} | null | undefined;

/**
 * Whether TronClass is already linked for this platform session, even when the
 * derived school (Firebase) session has not been admitted yet. Pages must use
 * this instead of treating a missing school user as "not signed in".
 */
export function useTronClassLinked(session: LinkedSession) {
  const bridge = useContext(NoticeContext);
  const scopeKey = session ? JSON.stringify([session.platformAccountId, session.context]) : null;
  const current = bridge && scopeKey && bridge.scopeKey === scopeKey ? bridge : null;
  const linked = Boolean(session?.courseworkRevision) ||
    current?.status === 'error' || current?.status === 'unverified' || current?.status === 'ready';
  return {
    linked,
    status: current?.status ?? null,
    message: current?.message ?? '',
    retry: current?.retry ?? null,
    busy: Boolean(current?.busy),
  };
}

export function SchoolSessionNotice() {
  const notice = useContext(NoticeContext);
  if (!notice || notice.visible === false) return null;
  return (
    <section className={`${styles.notice} ${styles.schoolSessionNotice}`} role="alert" aria-label="校園身分同步">
      <p>{notice.message}</p>
      <Button type="button" aria-label="重新確認校園身分" loading={notice.busy} onClick={notice.retry}>
        {notice.busy ? '同步中' : '重新確認'}
      </Button>
    </section>
  );
}
