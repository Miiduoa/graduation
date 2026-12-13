'use client';

import { createContext, useCallback, useContext, useState, type ReactNode } from 'react';
import { Button } from './ui/Button';
import styles from './SystemNotice.module.css';

type Notice = { message: string; retry: () => void; busy?: boolean } | null;
type Publish = (notice: Notice) => () => void;
const NoticeContext = createContext<Notice>(null);
const PublishContext = createContext<Publish>(() => () => undefined);

/** The controller stays global while each page presents the current notice. */
export function SchoolSessionNoticeProvider({ children }: { children: ReactNode }) {
  const [publication, setPublication] = useState<{ key: symbol; notice: Notice } | null>(null);
  const publish = useCallback<Publish>((notice) => {
    const key = Symbol();
    setPublication({ key, notice });
    return () => setPublication((current) => current?.key === key ? null : current);
  }, []);
  return (
    <PublishContext.Provider value={publish}>
      <NoticeContext.Provider value={publication?.notice ?? null}>{children}</NoticeContext.Provider>
    </PublishContext.Provider>
  );
}

export const useSchoolSessionNoticePublisher = () => useContext(PublishContext);

export function SchoolSessionNotice() {
  const notice = useContext(NoticeContext);
  if (!notice) return null;
  return (
    <section className={`${styles.notice} ${styles.schoolSessionNotice}`} role="alert" aria-label="校園身分同步">
      <p>{notice.message}</p>
      <Button type="button" aria-label="重新確認校園身分" loading={notice.busy} onClick={notice.retry}>
        {notice.busy ? '同步中' : '重新確認'}
      </Button>
    </section>
  );
}
