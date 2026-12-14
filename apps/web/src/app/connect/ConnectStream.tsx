'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useState } from 'react';
import { useAuth } from '@/components/AuthGuard';
import { CampusIcon } from '@/components/CampusIcon';
import { SignInPrompt } from '@/components/TronClassSignedIn';
import { campusServiceHref, useCampusNavigationSearch } from '@/lib/campusNavigation';
import { schoolLoginHref } from '@/lib/navigation';
import { useCampusBrowseContext } from '@/lib/useCampusBrowseContext';
import { useClientHydrated } from '@/lib/useClientHydrated';
import { FeedTab } from '../community/_components/FeedTab';
import styles from './stream.module.css';

export function ConnectStream() {
  const campus = useCampusBrowseContext();
  const scope = useCampusNavigationSearch(useSearchParams());
  const auth = useAuth();
  const hydrated = useClientHydrated();
  const uid = hydrated && !auth.loading && !auth.error ? auth.user?.uid : undefined;
  return (
    <Stream
      key={JSON.stringify([campus.schoolId, uid])}
      schoolId={campus.schoolId}
      scope={scope}
      pending={!hydrated || auth.loading || campus.status === 'loading'}
      signedIn={Boolean(uid)}
    />
  );
}

function Stream({
  schoolId,
  scope,
  pending,
  signedIn,
}: {
  schoolId: string | null;
  scope: string;
  pending: boolean;
  signedIn: boolean;
}) {
  const [view, setView] = useState<'all' | 'following'>('all');
  const href = (path: string) => campusServiceHref(path, scope);
  return (
    <section className={styles.stream} aria-label="交流動態">
      <div className={styles.actions}>
        <Link className="btn primary" href={href('/community/post/new')}>
          發表
        </Link>
        <Link className="btn" href={href('/dms')}>
          <CampusIcon name="community" size={20} />
          訊息
        </Link>
      </div>
      <nav className={styles.views} aria-label="動態範圍">
        <button type="button" aria-pressed={view === 'all'} onClick={() => setView('all')}>
          校園
        </button>
        <Link href={href('/social')}>跨校</Link>
        <button
          type="button"
          aria-pressed={view === 'following'}
          onClick={() => setView('following')}
        >
          追蹤
        </button>
      </nav>
      {pending ? (
        <p role="status">正在確認校園與帳號…</p>
      ) : !schoolId ? (
        <p>請先選擇校園，即可查看校內動態。</p>
      ) : !signedIn ? (
        <SignInPrompt compact>
          <Link className="btn" href={schoolLoginHref(href('/connect'))}>
            登入查看{view === 'following' ? '追蹤' : '校園'}動態
          </Link>
        </SignInPrompt>
      ) : (
        <FeedTab
          schoolId={schoolId}
          schoolSearch={scope ? '?' + scope : ''}
          preview={{ view, showAll: () => setView('all') }}
        />
      )}
    </section>
  );
}
