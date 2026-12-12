import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ScrollView, View } from 'react-native';
import { createNuniClasses } from '@campus/shared/src/nuni';
import {
  createMaterialBookmarkBatchResolver,
  materialBookmarkId,
  type MaterialBookmark,
} from '@campus/shared/src/materialBookmarks';
import { useAuth } from '../state/auth';
import { useSchool } from '../state/school';
import { useOptionalNuniSession } from '../state/nuniSession';
import { useMaterialBookmarks } from '../state/materialBookmarks';
import { loadCampusPostBookmarks } from '../services/campusPostBookmarks';
import type { CampusPostDoc } from '../services/feed';
import { assignmentRequest } from './nuni/assignmentFileSubmit';
import { theme } from '../ui/theme';
import { useThemeVersion } from '../ui/useThemeStyleSheet';
import { useTabBarContentBottomPadding } from '../ui/navigationTheme';
import {
  EntryGroup,
  EntryRow,
  PageTitle,
  SectionHeading,
  SegmentedTabs,
  StatePanel,
} from '../ui/kit';
import { safeNavigate } from '../utils/safeNavigate';

type SavedTab = 'all' | 'materials' | 'places' | 'posts';

const TABS = [
  { id: 'all', label: '全部' },
  { id: 'materials', label: '教材' },
  { id: 'places', label: '地點' },
  { id: 'posts', label: '貼文' },
] as const;

type Props = {
  navigation?: Parameters<typeof safeNavigate>[0];
  route?: { params?: { tab?: unknown } };
};

type MaterialRow = { bookmark: MaterialBookmark; title: string | null; failed: boolean };

/** Saved teaching materials: device bookmarks of the nuni account, titles read from the course. */
function useSavedMaterials() {
  const session = useOptionalNuniSession();
  const accountId = session?.session?.platformAccountId ?? '';
  const context = session?.session?.context;
  const store = useMaterialBookmarks(accountId);
  const [titles, setTitles] = useState<Record<string, { title: string | null; failed: boolean }>>({});
  const classes = useMemo(() => {
    if (!session?.session || !context) return null;
    const { request, bffRequest } = session;
    return createNuniClasses(
      (path, input, query) => {
        const send = assignmentRequest(path, input, request, bffRequest);
        return query ? send(path, context, input, undefined, query) : send(path, context, input);
      },
      accountId,
    );
  }, [session, context, accountId]);
  const itemsKey = store.items.map(materialBookmarkId).join('|');
  useEffect(() => {
    if (!classes || !store.items.length) return;
    let live = true;
    const resolve = createMaterialBookmarkBatchResolver(classes);
    for (const bookmark of store.items) {
      const id = materialBookmarkId(bookmark);
      void resolve(bookmark, () => !live).then((result) => {
        if (!live || result.status === 'cancelled') return;
        setTitles((previous) => ({
          ...previous,
          [id]: result.status === 'available'
            ? { title: result.material.title, failed: false }
            : { title: null, failed: true },
        }));
      });
    }
    return () => {
      live = false;
    };
    // itemsKey stands for the bookmark list.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [classes, itemsKey]);
  const rows: MaterialRow[] = store.items.map((bookmark) => {
    const resolved = titles[materialBookmarkId(bookmark)];
    return { bookmark, title: resolved?.title ?? null, failed: resolved?.failed ?? false };
  });
  return {
    signedIn: Boolean(session?.session),
    accountId,
    loading: store.loading || (!store.ready && !store.error && Boolean(accountId)),
    error: store.error,
    reload: store.reload,
    rows,
  };
}

type PostState =
  | { status: 'idle' | 'loading' }
  | { status: 'ready'; posts: CampusPostDoc[] }
  | { status: 'error' };

/** Saved posts: the same private bookmarks as the 交流 「收藏」 view. */
function useSavedPosts() {
  const { user } = useAuth();
  const { school } = useSchool();
  const uid = user?.uid;
  const schoolId = school?.id;
  const [state, setState] = useState<PostState>({ status: 'idle' });
  const generation = useRef(0);
  const load = useCallback(async () => {
    const request = ++generation.current;
    if (!uid || !schoolId) {
      setState({ status: 'ready', posts: [] });
      return;
    }
    setState({ status: 'loading' });
    try {
      const saved = await loadCampusPostBookmarks(uid, schoolId);
      if (generation.current === request) setState({ status: 'ready', posts: saved.posts });
    } catch {
      if (generation.current === request) setState({ status: 'error' });
    }
  }, [uid, schoolId]);
  useEffect(() => {
    void load();
    return () => {
      generation.current += 1;
    };
  }, [load]);
  return { state, reload: load };
}

/** 收藏 (M70): saved materials, places and posts, each loaded on its own. */
export default function SavedScreen({ navigation, route }: Props) {
  useThemeVersion();
  const bottomPadding = useTabBarContentBottomPadding();
  const initial = TABS.find((tab) => tab.id === route?.params?.tab)?.id ?? 'all';
  const [tab, setTab] = useState<SavedTab>(initial);
  const materials = useSavedMaterials();
  const posts = useSavedPosts();

  const materialsSection = (standalone: boolean) => {
    if (!materials.signedIn)
      return standalone ? (
        <StatePanel
          kind="unavailable"
          title="登入後查看收藏的教材"
          primaryAction={{
            label: '登入',
            onPress: () => safeNavigate(navigation, 'NuniWorkspace', { tab: 'courses' }),
          }}
        />
      ) : null;
    if (materials.loading) return <StatePanel kind="loading" title="正在讀取收藏的教材" variant="plain" />;
    if (materials.error)
      return (
        <StatePanel
          kind="error"
          title="收藏的教材暫時無法讀取"
          primaryAction={{ label: '重新讀取', onPress: () => void materials.reload() }}
        />
      );
    if (!materials.rows.length)
      return standalone ? (
        <StatePanel
          kind="empty"
          title="還沒有收藏的教材"
          secondaryAction={{
            label: '前往我的課程',
            onPress: () => safeNavigate(navigation, 'LearnHome'),
          }}
        />
      ) : null;
    return (
      <EntryGroup>
        {materials.rows.map((row) => (
          <EntryRow
            key={materialBookmarkId(row.bookmark)}
            icon="document-text-outline"
            name={row.title ?? (row.failed ? '無法讀取這份教材' : '正在讀取教材名稱…')}
            accessibilityHint={row.failed ? '可回課程找更新後的版本' : undefined}
            onPress={() =>
              safeNavigate(navigation, 'NuniWorkspace', {
                tab: 'courses',
                workspaceId: row.bookmark.courseId,
                materialId: row.bookmark.materialId,
                assistantAccountId: materials.accountId,
              })
            }
          />
        ))}
      </EntryGroup>
    );
  };

  const placesSection = (standalone: boolean) =>
    // The map has no favourite action yet, so there is nothing saved to list.
    standalone ? (
      <StatePanel
        kind="unavailable"
        title="地點收藏尚未開放"
        secondaryAction={{ label: '前往地圖', onPress: () => safeNavigate(navigation, 'Explore') }}
      />
    ) : null;

  const postsSection = (standalone: boolean) => {
    const state = posts.state;
    if (state.status !== 'ready' && state.status !== 'error')
      return <StatePanel kind="loading" title="正在讀取收藏的貼文" variant="plain" />;
    if (state.status !== 'ready')
      return (
        <StatePanel
          kind="error"
          title="收藏的貼文暫時無法讀取"
          primaryAction={{ label: '重新讀取', onPress: () => void posts.reload() }}
        />
      );
    if (!state.posts.length)
      return standalone ? (
        <StatePanel
          kind="empty"
          title="還沒有收藏的貼文"
          secondaryAction={{ label: '前往交流', onPress: () => safeNavigate(navigation, 'Inbox') }}
        />
      ) : null;
    return (
      <EntryGroup>
        {state.posts.map((post) => (
          <EntryRow
            key={post.id}
            icon="chatbubble-ellipses-outline"
            name={post.title || post.content.slice(0, 40) || '貼文'}
            onPress={() => safeNavigate(navigation, 'PostDetail', { postId: post.id })}
          />
        ))}
      </EntryGroup>
    );
  };

  const postsReady = posts.state.status === 'ready';
  const nothingSaved =
    !materials.loading &&
    !materials.error &&
    materials.rows.length === 0 &&
    postsReady &&
    (posts.state as { posts: CampusPostDoc[] }).posts.length === 0;

  return (
    <ScrollView
      testID="saved-screen"
      style={{ flex: 1, backgroundColor: theme.colors.bg }}
      contentContainerStyle={{
        paddingHorizontal: theme.layout.screenHorizontalPadding,
        paddingTop: 12,
        paddingBottom: bottomPadding,
        gap: 16,
      }}
    >
      <PageTitle title="收藏" />
      <SegmentedTabs tabs={TABS} selected={tab} onSelect={(id) => setTab(id as SavedTab)} accessibilityLabel="收藏分類" testID="saved-tabs" />
      {tab === 'all' ? (
        nothingSaved ? (
          <StatePanel kind="empty" title="還沒有收藏" />
        ) : (
          <View style={{ gap: 24 }}>
            {materials.signedIn && (materials.loading || materials.error || materials.rows.length) ? (
              <View style={{ gap: 12 }}>
                <SectionHeading title="教材" />
                {materialsSection(false)}
              </View>
            ) : null}
            {!postsReady || (posts.state.status === 'ready' && posts.state.posts.length) ? (
              <View style={{ gap: 12 }}>
                <SectionHeading title="貼文" />
                {postsSection(false)}
              </View>
            ) : null}
          </View>
        )
      ) : tab === 'materials' ? (
        materialsSection(true)
      ) : tab === 'places' ? (
        placesSection(true)
      ) : (
        postsSection(true)
      )}
    </ScrollView>
  );
}
