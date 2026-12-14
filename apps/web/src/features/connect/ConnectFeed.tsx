'use client';

/**
 * 交流 feed (Figma M31): 校園 or 追蹤 posts as cards — author, time, text,
 * then the reply count (opens the replies) and 收藏.
 * Reads the same Firestore sources as the community FeedTab. Never sample data.
 */
import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { StatusView } from '@/components/ui';
import {
  fetchRecentCampusPosts,
  fetchSchoolDirectoryProfiles,
  type CampusPostDoc,
} from '@/lib/community/firestore';
import { listFollowingIds } from '@/lib/community/follows';
import {
  listCampusPostBookmarkIds,
  removeCampusPostBookmark,
  saveCampusPostBookmark,
} from '@/lib/community/bookmarks';
import styles from './Connect.module.css';

export type ConnectFeedMode = 'campus' | 'following';

function toDate(value: unknown): Date | null {
  if (!value) return null;
  const v = value as { toDate?: () => Date; toMillis?: () => number; seconds?: number };
  const d =
    typeof v.toDate === 'function'
      ? v.toDate()
      : typeof v.toMillis === 'function'
        ? new Date(v.toMillis())
        : typeof v.seconds === 'number'
          ? new Date(v.seconds * 1000)
          : value instanceof Date
            ? value
            : null;
  return d && Number.isFinite(d.getTime()) ? d : null;
}

export function formatPostTime(value: unknown, full = false): string {
  const d = toDate(value);
  if (!d) return '';
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  if (!full && d.toDateString() === new Date().toDateString()) return `${hh}:${mm}`;
  return `${d.getMonth() + 1}/${d.getDate()} ${hh}:${mm}`;
}

/** Figma M31 meta: 剛剛 / 20 分鐘前 / 3 小時前, then the date. */
export function formatPostAge(value: unknown, now = Date.now()): string {
  const d = toDate(value);
  if (!d) return '';
  const minutes = Math.floor((now - d.getTime()) / 60_000);
  if (minutes < 0) return formatPostTime(value, true);
  if (minutes < 1) return '剛剛';
  if (minutes < 60) return `${minutes} 分鐘前`;
  if (minutes < 24 * 60) return `${Math.floor(minutes / 60)} 小時前`;
  return formatPostTime(value, true);
}

export function AvatarInitial({ name, size = 40 }: { name: string; size?: 36 | 40 | 48 }) {
  const initial = Array.from(name.trim())[0]?.toUpperCase() ?? '·';
  return (
    <span className={styles.avatar} data-size={size} aria-hidden="true">
      {initial}
    </span>
  );
}

export function ConnectFeed({
  mode,
  uid,
  schoolId,
  composeHref,
  onExploreCampus,
}: {
  mode: ConnectFeedMode;
  uid: string;
  schoolId: string;
  composeHref: string;
  onExploreCampus: () => void;
}) {
  const [posts, setPosts] = useState<CampusPostDoc[]>([]);
  const [following, setFollowing] = useState<ReadonlySet<string>>(new Set());
  const [names, setNames] = useState<Record<string, string>>({});
  const [saved, setSaved] = useState<ReadonlySet<string>>(new Set());
  const [saving, setSaving] = useState<ReadonlySet<string>>(new Set());
  const [saveError, setSaveError] = useState<{ postId: string; text: string } | null>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [attempt, setAttempt] = useState(0);
  const live = useRef(true);

  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);

  useEffect(() => {
    let active = true;
    setState('loading');
    void (async () => {
      try {
        const [rows, followIds] = await Promise.all([
          fetchRecentCampusPosts(schoolId, undefined, mode === 'following' ? 60 : 20),
          mode === 'following' ? listFollowingIds(schoolId, uid, 200) : Promise.resolve<string[]>([]),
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
          const profiles = await fetchSchoolDirectoryProfiles(schoolId, authors).catch(() => []);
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
      if (saving.has(post.id)) return;
      const removing = saved.has(post.id);
      setSaveError(null);
      setSaving((prev) => new Set([...prev, post.id]));
      try {
        if (removing) await removeCampusPostBookmark(uid, schoolId, post.id);
        else await saveCampusPostBookmark(uid, schoolId, post.id);
        if (!live.current) return;
        setSaved((prev) => {
          const next = new Set(prev);
          if (removing) next.delete(post.id);
          else next.add(post.id);
          return next;
        });
      } catch {
        if (live.current) setSaveError({ postId: post.id, text: '收藏未更新，請重試。' });
      } finally {
        if (live.current)
          setSaving((prev) => {
            const next = new Set(prev);
            next.delete(post.id);
            return next;
          });
      }
    },
    [saved, saving, schoolId, uid],
  );

  if (state === 'loading') return <StatusView kind="loading" title="正在讀取校園貼文" size="compact" />;
  if (state === 'error') {
    return (
      <StatusView
        kind="error"
        title="無法讀取校園貼文"
        retryLabel="重新讀取"
        onRetry={() => setAttempt((n) => n + 1)}
        size="compact"
      />
    );
  }

  const visible =
    mode === 'following'
      ? posts.filter((p) => !p.anonymous && p.authorUid && following.has(p.authorUid))
      : posts;

  if (visible.length === 0) {
    return mode === 'following' ? (
      <StatusView
        kind="empty"
        title="追蹤作者的新內容"
        action={{ label: '探索校園貼文', onClick: onExploreCampus }}
        size="compact"
      />
    ) : (
      <StatusView
        kind="empty"
        title="尚無校園貼文"
        action={{ label: '發布貼文', href: composeHref }}
        size="compact"
      />
    );
  }

  return (
    <div className={styles.feed}>
      {visible.map((post) => {
        const author = post.anonymous
          ? post.aliasSnapshot?.trim() || '匿名'
          : (post.authorUid && names[post.authorUid]) || '同校成員';
        const href = `/community/post/${encodeURIComponent(post.id)}?schoolId=${encodeURIComponent(schoolId)}`;
        const title = post.title || '（無標題）';
        const isSaved = saved.has(post.id);
        const age = formatPostAge(post.createdAt);
        const replies = typeof post.commentCount === 'number' ? post.commentCount : 0;
        const replyLabel = replies > 0 ? `${replies} 則回覆` : '回覆';
        return (
          <article key={post.id} className={styles.card} aria-label={title}>
            <div className={styles.author}>
              <AvatarInitial name={author} size={36} />
              <div className={styles.byline}>
                <span className={styles.name}>{author}</span>
                {age ? (
                  <time className={styles.time} dateTime={toDate(post.createdAt)?.toISOString()}>
                    {age}
                  </time>
                ) : null}
              </div>
            </div>
            <Link href={href} className={styles.bodyLink}>
              <h3 className={styles.title}>{title}</h3>
              {post.content ? <p className={styles.excerpt}>{post.content}</p> : null}
            </Link>
            <div className={styles.cardFooter}>
              <Link
                href={`${href}#reply`}
                className={styles.replyLink}
                aria-label={`${replyLabel}：${title}`}
              >
                {replyLabel}
              </Link>
              <button
                type="button"
                className={styles.saveButton}
                aria-pressed={isSaved}
                aria-label={`${isSaved ? '已收藏' : '收藏'}：${title}`}
                aria-busy={saving.has(post.id) || undefined}
                disabled={saving.has(post.id)}
                onClick={() => void toggleSave(post)}
              >
                {isSaved ? '已收藏' : '收藏'}
              </button>
            </div>
            {saveError?.postId === post.id ? (
              <p role="alert" className={styles.error}>
                {saveError.text}
              </p>
            ) : null}
          </article>
        );
      })}
    </div>
  );
}
