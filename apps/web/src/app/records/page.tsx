'use client';

/**
 * 任務與申請紀錄: one place to reach each real record source. There is no aggregate feed;
 * every entry opens that source's own list, and a source is listed only when it applies.
 */
import { useSearchParams } from 'next/navigation';
import { SiteShell } from '@/components/SiteShell';
import { CampusIcon } from '@/components/CampusIcon';
import { useAuth } from '@/components/AuthGuard';
import { useNuniSession } from '@/features/nuni/Session';
import { StatusView } from '@/components/ui/StatusView';
import { EntryGroup, EntryRow } from '@/components/ui/EntryRow';
import { campusServiceHref, useCampusNavigationSearch } from '@/lib/campusNavigation';
import styles from '../me/workspaces/workspaces.module.css';

export default function RecordsPage() {
  const { user, loading } = useAuth();
  const nuni = useNuniSession();
  const params = useSearchParams();
  const campusSearch = useCampusNavigationSearch(params);
  const href = (path: string) => campusServiceHref(path, campusSearch);
  const platformReady = !nuni.loading && !nuni.pendingLogout && !nuni.error && !!nuni.session;
  const signedIn = !!user || platformReady;

  return (
    <SiteShell title="任務與申請紀錄">
      <div className={styles.page}>
        {loading || nuni.loading ? (
          <StatusView kind="loading" size="inline" title="正在確認帳號" />
        ) : signedIn ? (
          <EntryGroup label="紀錄">
            <EntryRow href={href('/orders')} name="訂單" icon={<CampusIcon name="orders" />} />
            {user ? (
              <EntryRow
                href={href('/requests')}
                name="請假與申請進度"
                icon={<CampusIcon name="calendar" />}
              />
            ) : null}
            <EntryRow
              href={href('/privacy/requests')}
              name="個人資料申請"
              icon={<CampusIcon name="profile" />}
            />
            <EntryRow
              href={href('/account-deletion/status')}
              name="資料刪除進度"
              icon={<CampusIcon name="search" />}
            />
          </EntryGroup>
        ) : (
          <StatusView
            kind="unavailable"
            size="inline"
            title="登入後查看紀錄"
            action={{ label: '登入', href: href('/login?returnUrl=%2Frecords') }}
          />
        )}
      </div>
    </SiteShell>
  );
}
