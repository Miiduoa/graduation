'use client';

/**
 * 交流 (Figma M31 社群): 校園 / 社團 / 訊息 sections, the campus post feed,
 * then 發布貼文 and 限時動態與社群服務 (`/connect/services`).
 * 社團 and 訊息 open their own pages, as the Figma prototype does.
 * Older links keep working: `?tab=following` shows the followed authors' posts
 * and `?tab=public` the cross-campus entry, each with a way back to 校園.
 * The page title comes from SiteShell.
 * Without a school (LA578D) it shows public entries and the school selector.
 */
import Link from 'next/link';
import type { ReactNode } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useAuth } from '@/components/AuthGuard';
import { CampusIcon } from '@/components/CampusIcon';
import { SchoolScopePlaceholder } from '@/components/SchoolScopePlaceholder';
import { SignInPrompt } from '@/components/TronClassSignedIn';
import {
  EntryGroup,
  EntryRow,
  SectionHeading,
  StatusView,
  buttonClassName,
} from '@/components/ui';
import { campusServiceHref, useCampusNavigationSearch } from '@/lib/campusNavigation';
import { useBrowsingSchoolPageContext } from '@/lib/useBrowsingSchoolPageContext';
import { ConnectFeed } from './ConnectFeed';
import styles from './Connect.module.css';

export type ConnectTab = 'campus' | 'public' | 'following';

const TABS: ConnectTab[] = ['campus', 'public', 'following'];

export function connectTabFor(value: string | null | undefined): ConnectTab {
  return TABS.find((tab) => tab === value) ?? 'campus';
}

const SECTION_TITLES: Record<Exclude<ConnectTab, 'campus'>, string> = {
  following: '追蹤的動態',
  public: '跨校交流',
};

/** Figma M31 segmented control: 校園 is this page; 社團 and 訊息 open their pages. */
export function ConnectSections({ current }: { current: 'campus' | 'clubs' | 'messages' }) {
  const params = useSearchParams();
  const search = useCampusNavigationSearch(params);
  const sections: ['campus' | 'clubs' | 'messages', string, string][] = [
    ['campus', '校園', '/connect'],
    ['clubs', '社團', '/clubs'],
    ['messages', '訊息', '/dms'],
  ];
  return (
    <nav className={styles.sections} aria-label="社群分類">
      {sections.map(([id, label, path]) => (
        <Link
          key={id}
          href={campusServiceHref(path, search)}
          aria-current={current === id ? 'page' : undefined}
        >
          {label}
        </Link>
      ))}
    </nav>
  );
}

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
    if (next === 'campus') query.delete('tab');
    else query.set('tab', next);
    const rest = query.toString();
    router.replace(rest ? `/connect?${rest}` : '/connect', { scroll: false });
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
      <SignInPrompt headingLevel={tab === 'campus' ? 2 : 3}>
        <StatusView
          kind="unavailable"
          title="登入 TronClass 查看校園貼文"
          action={{
            label: '登入 TronClass',
            href: `/login?returnUrl=${encodeURIComponent(tab === 'campus' ? '/connect' : `/connect?tab=${tab}`)}`,
          }}
          size="compact"
        />
      </SignInPrompt>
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
      <ConnectSections current="campus" />
      {tab === 'campus' ? (
        panel
      ) : (
        <section className={styles.subsection} aria-labelledby="connect-subsection">
          <SectionHeading
            id="connect-subsection"
            title={SECTION_TITLES[tab]}
            action={{ label: '校園貼文', onClick: () => select('campus') }}
          />
          {panel}
        </section>
      )}
      <div className={styles.footerActions}>
        <Link
          href={composeHref}
          className={buttonClassName({ variant: 'default', size: 'action', fullWidth: true })}
        >
          發布貼文
        </Link>
        <Link
          href={href('/connect/services')}
          className={buttonClassName({ variant: 'default', size: 'action', fullWidth: true })}
        >
          限時動態與社群服務
        </Link>
      </div>
    </div>
  );
}
