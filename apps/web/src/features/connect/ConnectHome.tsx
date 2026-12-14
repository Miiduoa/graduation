'use client';

/**
 * 交流 (Figma M38 / desktop twin): title, 發表 | 訊息, 校園 / 跨校 / 追蹤 tabs
 * (`?tab=campus|public|following`), the feed, then 我的社團 and 朋友.
 * The page title comes from SiteShell.
 * Without a school (LA578D) it shows public entries and the school selector.
 */
import Link from 'next/link';
import type { ReactNode } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useAuth } from '@/components/AuthGuard';
import { CampusIcon } from '@/components/CampusIcon';
import { SchoolScopePlaceholder } from '@/components/SchoolScopePlaceholder';
import {
  EntryGroup,
  EntryRow,
  SegmentedTabs,
  StatusView,
  buttonClassName,
  tabPanelId,
} from '@/components/ui';
import { campusServiceHref, useCampusNavigationSearch } from '@/lib/campusNavigation';
import { useBrowsingSchoolPageContext } from '@/lib/useBrowsingSchoolPageContext';
import { ConnectFeed } from './ConnectFeed';
import styles from './Connect.module.css';

export type ConnectTab = 'campus' | 'public' | 'following';

const TABS: { id: ConnectTab; label: string }[] = [
  { id: 'campus', label: '校園' },
  { id: 'public', label: '跨校' },
  { id: 'following', label: '追蹤' },
];

export function connectTabFor(value: string | null | undefined): ConnectTab {
  return TABS.find((tab) => tab.id === value)?.id ?? 'campus';
}

const ID_PREFIX = 'connect';

export function ConnectHome() {
  const router = useRouter();
  const params = useSearchParams();
  const search = useCampusNavigationSearch(params);
  const { schoolId, ready } = useBrowsingSchoolPageContext();
  const { user, loading } = useAuth();
  const tab = connectTabFor(params?.get('tab'));
  const href = (path: string) => campusServiceHref(path, search);

  if (!ready) {
    return (
      <div className={styles.column}>
        <EntryGroup label="公開內容">
          <EntryRow name="校園活動" icon={<CampusIcon name="calendar" />} href={href('/events')} />
          <EntryRow name="公告" icon={<CampusIcon name="announcements" />} href={href('/announcements')} />
        </EntryGroup>
        <div className={styles.actions}>
          <Link
            href={`/login?returnUrl=${encodeURIComponent('/dms')}`}
            className={buttonClassName({ variant: 'primary', size: 'action', fullWidth: true })}
          >
            登入後開啟訊息
          </Link>
          <a href="#connect-school" className={buttonClassName({ variant: 'secondary', size: 'action', fullWidth: true })}>
            選擇學校
          </a>
        </div>
        <div id="connect-school">
          <SchoolScopePlaceholder />
        </div>
      </div>
    );
  }

  // Keep the browsing campus with the composer, as the previous 交流 page did.
  const composeHref = href(`/community/post/new?schoolId=${encodeURIComponent(schoolId)}`);

  function select(next: ConnectTab) {
    const query = new URLSearchParams(params?.toString() ?? '');
    query.set('tab', next);
    router.replace(`/connect?${query.toString()}`, { scroll: false });
  }

  let panel: ReactNode;
  if (tab === 'public') {
    panel = (
      <EntryGroup label="跨校">
        <EntryRow
          name="跨校公開交流"
          icon={<CampusIcon name="social" />}
          href={href('/social')}
          srHint="使用 nuni 帳號閱讀與參與公開看板"
        />
      </EntryGroup>
    );
  } else if (loading) {
    panel = <StatusView kind="loading" title="正在確認 TronClass 帳號" size="compact" />;
  } else if (!user) {
    panel = (
      <StatusView
        kind="unavailable"
        title="登入學校以查看校園貼文"
        action={{
          label: '登入 TronClass',
          href: `/login?returnUrl=${encodeURIComponent(`/connect?tab=${tab}`)}`,
        }}
        size="compact"
      />
    );
  } else {
    panel = (
      <ConnectFeed
        key={`${tab}:${user.uid}:${schoolId}`}
        mode={tab === 'following' ? 'following' : 'campus'}
        uid={user.uid}
        schoolId={schoolId}
        composeHref={composeHref}
        onExploreCampus={() => select('campus')}
      />
    );
  }

  return (
    <div className={styles.column}>
      <div className={styles.actions}>
        <Link
          href={composeHref}
          className={buttonClassName({ variant: 'primary', size: 'action', fullWidth: true })}
        >
          發表
        </Link>
        <Link
          href={href('/dms')}
          className={buttonClassName({ variant: 'secondary', size: 'action', fullWidth: true })}
        >
          訊息
        </Link>
      </div>
      <SegmentedTabs
        tabs={TABS}
        selected={tab}
        onSelect={select}
        label="交流分類"
        idPrefix={ID_PREFIX}
      />
      <div
        id={tabPanelId(ID_PREFIX, tab)}
        role="tabpanel"
        aria-labelledby={`${ID_PREFIX}-tab-${tab}`}
      >
        {panel}
      </div>
      <EntryGroup label="交流入口">
        <EntryRow name="我的課程" icon={<CampusIcon name="course" />} href={href('/school-courses')} />
        <EntryRow name="課程公告" icon={<CampusIcon name="announcements" />} href={href('/announcements')} />
        <EntryRow name="我的社團" icon={<CampusIcon name="people" />} href={href('/clubs')} />
        <EntryRow name="朋友" icon={<CampusIcon name="friends" />} href={href('/friends')} />
      </EntryGroup>
    </div>
  );
}
