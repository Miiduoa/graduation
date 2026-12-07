'use client';

import { StatusView } from '@/components/ui/StatusView';
import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';
import type { ReactNode } from 'react';
import { useAuth } from '@/components/AuthGuard';
import { useOptionalNuniSession } from '@/features/nuni/Session';
import { campusServiceHref, useCampusNavigationSearch } from '@/lib/campusNavigation';
import { schoolLoginHref } from '@/lib/navigation';
import { ACCOUNT_TERMS } from '@campus/shared/src/accountWork';
import styles from '../community.module.css';

export function CommunityAccess({ children }: { children: ReactNode }) {
  const { user, loading, error, retryAuth } = useAuth();
  const platform = useOptionalNuniSession();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const campusSearch = useCampusNavigationSearch(searchParams);
  const publicHref = campusServiceHref('/social', campusSearch);
  const platformReady = Boolean(
    platform?.session && !platform.loading && !platform.error && !platform.pendingLogout,
  );
  const returnUrl = `${pathname}${searchParams?.size ? `?${searchParams}` : ''}`;
  if (loading)
    return (
      <section className={styles.status}>
        <p role="status">正在確認學校帳號…</p>
        <Link className="btn" href={publicHref}>前往公開交流</Link>
      </section>
    );
  if (error)
    // 再試一次 checks the account again in place; a reload would drop a post draft.
    return (
      <StatusView
        kind="error"
        title="暫時無法確認學校帳號"
        description={`可以先用 ${ACCOUNT_TERMS.platformAccount}參與跨校公開交流。`}
        onRetry={retryAuth}
        secondaryAction={{ label: '前往公開交流', href: publicHref }}
      />
    );
  if (!user)
    return (
      <StatusView
        kind="signin"
        title="校內交流需要學校帳號"
        description={
          platformReady
            ? `${ACCOUNT_TERMS.platformAccount}已登入，可以先到公開交流閱讀與發表；校內看板與讀書會需要另外連線學校帳號。`
            : `可以先用 ${ACCOUNT_TERMS.platformAccount}參與跨校公開交流；校內看板與讀書會需要連線學校帳號。`
        }
        action={{ label: '前往公開交流', href: publicHref }}
        secondaryAction={{ label: '連線學校帳號', href: schoolLoginHref(returnUrl) }}
      />
    );
  return (
    <div className={styles.content} key={`${user.uid}:${pathname}`}>
      {children}
    </div>
  );
}
