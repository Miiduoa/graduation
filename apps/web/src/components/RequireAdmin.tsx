'use client';

import { Suspense, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { campusServiceHref, useCampusNavigationSearch } from '@/lib/campusNavigation';
import { schoolLoginHref } from '@/lib/navigation';
import { getSupabaseClient } from '@/lib/supabaseClient';
import { PageSkeleton } from '@/components/ui/PageSkeleton';
import { StatusView } from '@/components/ui/StatusView';
import { useAuth } from './AuthGuard';
import styles from './RequireAdmin.module.css';

function DestinationRow({ href, title, detail }: { href: string; title: string; detail: string }) {
  const id = useId();
  // The row is named by its title alone; the one-line detail is its description.
  return (
    <li>
      <Link
        href={href}
        className={styles.row}
        aria-labelledby={`${id}-title`}
        aria-describedby={`${id}-detail`}
      >
        <span className={styles.rowText}>
          <span id={`${id}-title`} className={styles.rowTitle}>
            {title}
          </span>
          <span id={`${id}-detail`} className={styles.rowDetail}>
            {detail}
          </span>
        </span>
        <span className={styles.chevron} aria-hidden="true">
          →
        </span>
      </Link>
    </li>
  );
}

function TeachingDestinations({ signedIn }: { signedIn: boolean }) {
  const params = useSearchParams();
  const campus = useCampusNavigationSearch(params);
  const classroomHref = campusServiceHref('/classroom', campus);
  const appealsHref = campusServiceHref('/teacher', campus);
  return (
    <nav aria-label="教學工作入口" className={styles.destinations}>
      <ul>
        <DestinationRow
          href={classroomHref}
          title="前往授課課程"
          detail="教材、作業與點名依各門課的成員資格開放。"
        />
        <DestinationRow
          href={signedIn ? appealsHref : schoolLoginHref(appealsHref)}
          title={signedIn ? '前往課務申訴審核' : '登入學校帳號後查看課務申訴'}
          detail="需要學校帳號與該課程的審核權限。"
        />
      </ul>
    </nav>
  );
}

function TeachingRecoveryLinks({ signedIn }: { signedIn: boolean }) {
  return (
    <Suspense fallback={<PageSkeleton label="正在確認工作入口…" rows={2} toolbar={false} />}>
      <TeachingDestinations signedIn={signedIn} />
    </Suspense>
  );
}

function TeachingAccess() {
  const client = getSupabaseClient();
  const [ending, setEnding] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  async function clearSession() {
    if (!client || ending) return;
    setEnding(true);
    setNotice('');
    setError('');
    try {
      const result = await client.auth.signOut({ scope: 'local' });
      if (result.error) throw result.error;
      if (mounted.current) setNotice('已清除這個瀏覽器的教學服務登入。');
    } catch {
      if (mounted.current) setError('先前的教學服務登入尚未清除，請重試。');
    } finally {
      if (mounted.current) setEnding(false);
    }
  }

  if (!client)
    return (
      <section className={styles.state}>
        <StatusView
          kind="unavailable"
          size="inline"
          title="教學管理尚未開放"
          description="學校完成服務連結後，具備權限的教職員即可使用。"
        />
        <TeachingRecoveryLinks signedIn />
      </section>
    );
  return (
    <section className={styles.state}>
      <StatusView
        kind="unavailable"
        size="inline"
        title="教學管理尚未完成帳號連結"
        description="教材、作業與點名請從授課課程開啟；校方申訴另依授權處理。"
      />
      <TeachingRecoveryLinks signedIn />
      <div className={styles.session}>
        <button
          className="btn"
          type="button"
          disabled={ending}
          aria-busy={ending || undefined}
          onClick={() => void clearSession()}
        >
          {ending ? '正在清除…' : '清除先前的教學服務登入'}
        </button>
        {notice && <p role="status">{notice}</p>}
        {error && <p role="alert">{error}</p>}
      </div>
    </section>
  );
}

export function RequireAdmin({ children }: { children: ReactNode }) {
  void children;
  const { user, loading } = useAuth();
  if (loading) return <PageSkeleton label="確認學校帳號…" shape="panel" toolbar={false} />;
  if (!user)
    return (
      <section className={styles.state}>
        <StatusView
          kind="unavailable"
          size="inline"
          title="教學管理尚未開放"
          description="授課課程與課務申訴各自確認帳號與權限，請從下方前往。"
        />
        <TeachingRecoveryLinks signedIn={false} />
      </section>
    );
  // No verified identity binding exists. Do not read another identity store or mount its readers.
  return <TeachingAccess key={user.uid} />;
}

export default RequireAdmin;
