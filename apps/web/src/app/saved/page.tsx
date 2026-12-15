'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { SiteShell } from '@/components/SiteShell';
import { CampusIcon } from '@/components/CampusIcon';
import { useAuth } from '@/components/AuthGuard';
import { SignInPrompt } from '@/components/TronClassSignedIn';
import { EntryGroup, EntryRow } from '@/components/ui/EntryRow';
import { SectionHeading } from '@/components/ui/Headings';
import { SegmentedTabs, tabId, tabPanelId } from '@/components/ui/SegmentedTabs';
import { StatusView } from '@/components/ui/StatusView';
import { loadCampusPostBookmarks } from '@/lib/community/bookmarks';
import { useBrowsingSchoolPageContext } from '@/lib/useBrowsingSchoolPageContext';
import { campusServiceHref, useCampusNavigationSearch } from '@/lib/campusNavigation';
import { loginHref } from '@/lib/navigation';
import { SavedPlaces } from './SavedPlaces';
import styles from './saved.module.css';

type SavedTab = 'all' | 'materials' | 'places' | 'posts';

const TABS: ReadonlyArray<{ id: SavedTab; label: string }> = [
  { id: 'all', label: '全部' },
  { id: 'materials', label: '教材' },
  { id: 'places', label: '地點' },
  { id: 'posts', label: '貼文' },
];
const PREFIX = 'saved';

type SavedPost = { id: string; title: string; content: string };
type PostsState =
  | { status: 'loading' }
  | { status: 'signed-out' }
  | { status: 'error' }
  | { status: 'ready'; posts: SavedPost[] };

function tabFrom(value: string | null): SavedTab {
  return TABS.some((tab) => tab.id === value) ? (value as SavedTab) : 'all';
}

/** Saved posts: the same private bookmarks as the community 「收藏」 view. */
function useSavedPosts(schoolId: string, ready: boolean): { state: PostsState; reload: () => void } {
  const { user, loading } = useAuth();
  const uid = user?.uid ?? '';
  const [state, setState] = useState<PostsState>({ status: 'loading' });
  const generation = useRef(0);
  const load = useCallback(() => {
    const request = ++generation.current;
    if (loading || !ready) {
      setState({ status: 'loading' });
      return;
    }
    if (!uid || !schoolId) {
      setState({ status: 'signed-out' });
      return;
    }
    setState({ status: 'loading' });
    loadCampusPostBookmarks(uid, schoolId)
      .then((saved) => {
        if (generation.current === request) setState({ status: 'ready', posts: saved.posts });
      })
      .catch(() => {
        if (generation.current === request) setState({ status: 'error' });
      });
  }, [uid, schoolId, loading, ready]);
  useEffect(() => {
    load();
    return () => {
      generation.current += 1;
    };
  }, [load]);
  return { state, reload: load };
}

/** 收藏 (M70): saved materials, places and posts. Each source loads and fails on its own. */
export default function SavedPage() {
  const router = useRouter();
  const params = useSearchParams();
  const campusSearch = useCampusNavigationSearch(params);
  const school = useBrowsingSchoolPageContext();
  const tab = tabFrom(params.get('tab'));
  const posts = useSavedPosts(school.schoolId, school.ready);
  const href = (path: string) => campusServiceHref(path, campusSearch);
  const select = (next: SavedTab) => {
    const query = new URLSearchParams(params.toString());
    query.set('tab', next);
    router.replace(`/saved?${query.toString()}`, { scroll: false });
  };

  const materials = (
    <EntryGroup label="教材">
      <EntryRow
        name="收藏的教材"
        icon={<CampusIcon name="course" />}
        href={href('/classroom/material-bookmarks')}
        srHint="需要登入 nuni 課程帳號"
      />
    </EntryGroup>
  );

  const places = school.ready ? (
    <SavedPlaces schoolId={school.schoolId} search={campusSearch} />
  ) : school.scopeStatus === 'loading' ? (
    <StatusView kind="loading" size="compact" title="正在讀取校園目錄" />
  ) : (
    <StatusView kind="unavailable" size="compact" title="請先選擇校園" />
  );

  const postList = (standalone: boolean) => {
    const state = posts.state;
    if (state.status === 'loading') return <StatusView kind="loading" size="compact" title="正在讀取收藏的貼文" />;
    if (state.status === 'signed-out')
      return standalone ? (
        <SignInPrompt>
          <StatusView
            kind="unavailable"
            size="compact"
            title="登入後查看收藏的貼文"
            action={{ label: '登入', href: loginHref(href('/saved?tab=posts')) }}
          />
        </SignInPrompt>
      ) : null;
    if (state.status === 'error')
      return (
        <StatusView
          kind="error"
          size="compact"
          title="收藏的貼文暫時無法讀取"
          retryLabel="重新讀取"
          onRetry={posts.reload}
        />
      );
    if (!state.posts.length)
      return standalone ? (
        <StatusView
          kind="empty"
          size="compact"
          title="還沒有收藏的貼文"
          action={{ label: '前往交流', href: href('/connect?tab=campus') }}
        />
      ) : null;
    return (
      <EntryGroup label="貼文">
        {state.posts.map((post) => (
          <EntryRow
            key={post.id}
            name={post.title || post.content.slice(0, 40) || '貼文'}
            icon={<CampusIcon name="community" />}
            href={`/community/post/${encodeURIComponent(post.id)}?schoolId=${encodeURIComponent(school.schoolId)}`}
          />
        ))}
      </EntryGroup>
    );
  };

  const allPosts = postList(false);

  return (
    <SiteShell title="收藏" compactHeading>
      <div className={styles.page}>
        <SegmentedTabs tabs={TABS} selected={tab} onSelect={select} label="收藏分類" idPrefix={PREFIX} />
        <section
          id={tabPanelId(PREFIX, tab)}
          role="tabpanel"
          aria-labelledby={tabId(PREFIX, tab)}
          className={styles.panel}
        >
          {tab === 'all' ? (
            <>
              <div className={styles.section}>
                <SectionHeading title="教材" />
                {materials}
              </div>
              <div className={styles.section}>
                <SectionHeading title="地點" />
                {places}
              </div>
              {allPosts ? (
                <div className={styles.section}>
                  <SectionHeading title="貼文" />
                  {allPosts}
                </div>
              ) : null}
            </>
          ) : tab === 'materials' ? (
            materials
          ) : tab === 'places' ? (
            places
          ) : (
            postList(true)
          )}
        </section>
      </div>
    </SiteShell>
  );
}
