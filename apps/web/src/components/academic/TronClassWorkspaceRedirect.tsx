'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect } from 'react';
import styles from './academic.module.css';

export const TRONCLASS_WORKSPACE_HREF = '/tronclass';

/**
 * Providence's older read-only course pages need a student-ID school session
 * that students can no longer create, so they kept asking for a reconnect the
 * nuni connection could not satisfy. With the integration enabled, one
 * workspace and one connection hold every course, assignment and notice.
 */
export function TronClassWorkspaceRedirect() {
  const router = useRouter();
  useEffect(() => {
    router.replace(TRONCLASS_WORKSPACE_HREF);
  }, [router]);
  return (
    <section className={styles.status} role="status" aria-label="前往玩課雲課務">
      <h2>玩課雲課務已整合到同一個頁面</h2>
      <p>課程、作業、公告與教材都使用同一個玩課雲連接查看，不必另外登入或重新綁定。</p>
      <div className={styles.actions}>
        <Link className="btn primary" href={TRONCLASS_WORKSPACE_HREF}>前往玩課雲課務</Link>
      </div>
    </section>
  );
}
