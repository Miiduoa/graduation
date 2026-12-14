/**
 * 交流 (M38) feed body: 校園 / 追蹤 posts as PostCards, rendered inline in the
 * landing scroll view. Reads the same Firestore sources as HomeFeedScreen
 * (campusPosts, follows, bookmarks, school directory); never sample data.
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { View } from 'react-native';
import { getDb, isFirebaseMockMode } from '../../firebase';
import { fetchRecentCampusPosts, type CampusPostDoc } from '../../services/feed';
import { listFollowingIds } from '../../services/follows';
import {
  listCampusPostBookmarkIds,
  removeCampusPostBookmark,
  saveCampusPostBookmark,
} from '../../services/campusPostBookmarks';
import { fetchSchoolDirectoryProfiles } from '../../services/memberDirectory';
import { isDemoUid } from '../../services/demoSession';
import { StatePanel } from '../../ui/kit';
import { PostCard, formatPostAge } from '../../ui/social';

export type CampusFeedMode = 'campus' | 'following';

const PAGE = 20;

type Nav = { navigate?: (route: string, params?: Record<string, unknown>) => void };

export function CampusFeedSection({
  mode,
  uid,
  schoolId,
  navigation,
  onExploreCampus,
  onCompose,
}: {
  mode: CampusFeedMode;
  uid: string | null | undefined;
  schoolId: string | null | undefined;
  navigation: Nav | undefined;
  onExploreCampus: () => void;
  onCompose: () => void;
}) {
  const [posts, setPosts] = useState<CampusPostDoc[]>([]);
  const [following, setFollowing] = useState<ReadonlySet<string>>(new Set());
  const [names, setNames] = useState<Record<string, string>>({});
  const [saved, setSaved] = useState<ReadonlySet<string>>(new Set());
  const [saving, setSaving] = useState<ReadonlySet<string>>(new Set());
  const [saveError, setSaveError] = useState('');
  const [state, setState] = useState<'loading' | 'ready' | 'error' | 'signedOut' | 'noSchool' | 'unavailable'>(
    'loading',
  );
  const [attempt, setAttempt] = useState(0);
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);

  const writable = !!uid && !!schoolId && !isFirebaseMockMode() && !isDemoUid(uid);

  useEffect(() => {
    let active = true;
    if (!uid || !schoolId || isFirebaseMockMode()) {
      setPosts([]);
      // Never show 「尚無校園貼文」 when the feed simply could not be read.
      setState(!uid ? 'signedOut' : !schoolId ? 'noSchool' : 'unavailable');
      return;
    }
    setState('loading');
    void (async () => {
      try {
        const [rows, followIds] = await Promise.all([
          fetchRecentCampusPosts(schoolId, undefined, mode === 'following' ? 60 : PAGE),
          mode === 'following'
            ? listFollowingIds(schoolId, uid, 200, { throwOnError: true })
            : Promise.resolve<string[]>([]),
        ]);
        if (!active) return;
        setPosts(rows);
        setFollowing(new Set(followIds));
        setState('ready');
        const ids = await listCampusPostBookmarkIds(uid, schoolId).catch(() => [] as string[]);
        if (active) setSaved(new Set(ids));
        const authors = [
          ...new Set(rows.filter((p) => !p.anonymous && p.authorUid).map((p) => p.authorUid!)),
        ];
        if (authors.length) {
          const profiles = await fetchSchoolDirectoryProfiles(schoolId, authors, getDb());
          if (!active) return;
          const map: Record<string, string> = {};
          profiles.forEach((p) => {
            map[p.uid] = (p.displayName ?? '').trim() || '同校成員';
          });
          setNames(map);
        }
      } catch {
        if (active) setState('error');
      }
    })();
    return () => {
      active = false;
    };
  }, [uid, schoolId, mode, attempt]);

  const toggleSave = useCallback(
    async (post: CampusPostDoc) => {
      if (!writable || saving.has(post.id)) return;
      const removing = saved.has(post.id);
      setSaveError('');
      setSaving((prev) => new Set([...prev, post.id]));
      try {
        if (removing) await removeCampusPostBookmark(uid!, schoolId!, post.id);
        else await saveCampusPostBookmark(uid!, schoolId!, post.id);
        if (!live.current) return;
        setSaved((prev) => {
          const next = new Set(prev);
          if (removing) next.delete(post.id);
          else next.add(post.id);
          return next;
        });
      } catch {
        if (live.current) setSaveError('收藏未更新，請重試。');
      } finally {
        if (live.current)
          setSaving((prev) => {
            const next = new Set(prev);
            next.delete(post.id);
            return next;
          });
      }
    },
    [saved, saving, schoolId, uid, writable],
  );

  if (state === 'loading') {
    return <StatePanel kind="loading" title="正在讀取校園貼文" testID="feed-loading" />;
  }
  if (state === 'signedOut') {
    return <StatePanel kind="unavailable" title="登入後查看校園貼文" testID="feed-signed-out" />;
  }
  if (state === 'noSchool') {
    return <StatePanel kind="unavailable" title="確認學校後查看校園貼文" testID="feed-no-school" />;
  }
  if (state === 'unavailable') {
    return <StatePanel kind="unavailable" title="校園貼文暫時無法使用" testID="feed-unavailable" />;
  }
  if (state === 'error') {
    return (
      <StatePanel
        kind="error"
        title="無法讀取校園貼文"
        secondaryAction={{ label: '重新讀取', onPress: () => setAttempt((n) => n + 1) }}
        testID="feed-error"
      />
    );
  }

  const visible =
    mode === 'following'
      ? posts.filter((p) => !p.anonymous && p.authorUid && following.has(p.authorUid))
      : posts;

  if (visible.length === 0) {
    return mode === 'following' ? (
      <StatePanel
        kind="empty"
        title="追蹤作者的新內容"
        secondaryAction={{ label: '探索校園貼文', onPress: onExploreCampus }}
        testID="feed-following-empty"
      />
    ) : (
      <StatePanel
        kind="empty"
        title="尚無校園貼文"
        primaryAction={{ label: '發布貼文', onPress: onCompose }}
        testID="feed-empty"
      />
    );
  }

  return (
    <View style={{ gap: 16 }} testID={`feed-${mode}`}>
      {saveError ? <StatePanel kind="error" title={saveError} variant="plain" /> : null}
      {visible.map((post) => {
        const author = post.anonymous
          ? (post.aliasSnapshot?.trim() || '匿名')
          : (post.authorUid && names[post.authorUid]) || '同校成員';
        const open = (focusReply = false) =>
          navigation?.navigate?.('PostDetail', {
            postId: post.id,
            schoolId,
            ...(focusReply ? { focusReply: true } : {}),
          });
        return (
          <PostCard
            key={post.id}
            testID={`post-card-${post.id}`}
            author={author}
            time={formatPostAge(post.createdAt)}
            title={post.title || '（無標題）'}
            body={post.content}
            replies={typeof post.commentCount === 'number' ? post.commentCount : 0}
            onOpen={() => open()}
            onReply={() => open(true)}
            canSave={writable}
            saved={saved.has(post.id)}
            saveBusy={saving.has(post.id)}
            onToggleSave={() => void toggleSave(post)}
          />
        );
      })}
    </View>
  );
}
