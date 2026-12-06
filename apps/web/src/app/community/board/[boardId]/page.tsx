'use client';

/**
 * 校園社群 — 看板詳情（Web）
 *
 * 對應 mobile/BoardDetailScreen：板規 / 訂閱 toggle / 發文按鈕 / 該板貼文列表
 */

import { useCallback, useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import Link from 'next/link';
import { CommunityAccess } from '../../_components/CommunityAccess';
import { Glyph } from '../../_components/Glyph';
import styles from '../../community.module.css';
import { SiteShell } from '@/components/SiteShell';
import { SchoolScopePlaceholder } from '@/components/SchoolScopePlaceholder';
import { useAuth } from '@/components/AuthGuard';
import { useNotice } from '@/components/ui/Toast';
import { useBrowsingSchoolPageContext } from '@/lib/useBrowsingSchoolPageContext';
import {
  CAMPUS_BOARD_TYPE_LABEL,
  fetchRecentCampusPosts,
  getBoardById,
  listSubscribedBoardIds,
  rankFeedPosts,
  subscribeToBoard,
  unsubscribeFromBoard,
  type CampusBoard,
  type CampusBoardType,
  type CampusPostDoc,
} from '@/lib/community/firestore';

async function checkIsSubscribed(uid: string, schoolId: string, boardId: string) {
  const arr = await listSubscribedBoardIds(uid, schoolId);
  return arr.includes(boardId);
}

export default function BoardDetailPage() {
  const { schoolId, schoolName, ready } = useBrowsingSchoolPageContext();
  return (
    <SiteShell title="看板" schoolName={ready ? schoolName : undefined}>
      {ready ? (
        <CommunityAccess>
          <BoardDetailInner key={schoolId} schoolId={schoolId} />
        </CommunityAccess>
      ) : (
        <SchoolScopePlaceholder />
      )}
    </SiteShell>
  );
}

function BoardDetailInner({ schoolId }: { schoolId: string }) {
  const params = useParams<{ boardId: string }>();
  const boardId = params?.boardId;
  const { user } = useAuth();
  const notice = useNotice();

  const [board, setBoard] = useState<CampusBoard | null>(null);
  const [posts, setPosts] = useState<CampusPostDoc[]>([]);
  const [subscribed, setSubscribed] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const reload = useCallback(async () => {
    if (!boardId || !schoolId) return;
    const [b, list, isSub] = await Promise.all([
      getBoardById(schoolId, boardId),
      fetchRecentCampusPosts(schoolId, boardId, 45),
      user?.uid ? checkIsSubscribed(user.uid, schoolId, boardId) : Promise.resolve(false),
    ]);
    setBoard(b);
    setPosts(rankFeedPosts(list, 50));
    setSubscribed(isSub);
  }, [boardId, schoolId, user]);

  useEffect(() => {
    (async () => {
      setLoading(true);
      try {
        await reload();
      } catch {
        setError('無法讀取看板，請確認連線與學校資格後重試。');
      } finally {
        setLoading(false);
      }
    })();
  }, [reload]);

  const toggleSub = async () => {
    if (!user?.uid || !schoolId || !boardId) {
      notice('請先登入');
      return;
    }
    try {
      if (subscribed) await unsubscribeFromBoard(user.uid, schoolId, boardId);
      else await subscribeToBoard(user.uid, schoolId, boardId);
      setSubscribed(!subscribed);
    } catch {
      notice('這次未能訂閱，請稍後再試。', 'error');
    }
  };

  if (!boardId) {
    return <div className={styles.plainState}>找不到這個看板</div>;
  }

  if (error)
    return (
      <div role="alert" className={styles.plainState}>
        <p>{error}</p>
        <button
          type="button"
          className="btn"
          onClick={() => {
            setError('');
            setLoading(true);
            void reload()
              .catch(() => setError('無法讀取看板，請稍後重試。'))
              .finally(() => setLoading(false));
          }}
        >
          重試
        </button>
      </div>
    );

  if (loading) {
    return <div className={styles.plainState}>載入中…</div>;
  }

  return (
    <div className={styles.column}>
      <div className={styles.viewHeader}>
        {board?.coverImage && (
          <img
            src={board.coverImage}
            alt=""
            width={48}
            height={48}
            style={{ borderRadius: 'var(--radius-sm)', objectFit: 'cover', flex: 'none' }}
          />
        )}
        <div className={styles.viewTitle}>
          <h2>{board?.name ?? boardId}</h2>
          <p>
            {CAMPUS_BOARD_TYPE_LABEL[(board?.type ?? 'topic') as CampusBoardType]}板
            {board?.defaultAnonymous ? ' · 預設匿名' : ''}
          </p>
        </div>
        <div className={styles.viewActions}>
          <button
            type="button"
            onClick={toggleSub}
            aria-pressed={subscribed}
            className={styles.textButton}
          >
            {subscribed ? '已訂閱' : '訂閱'}
          </button>
          <Link
            href={`/community/post/new?boardId=${encodeURIComponent(boardId)}&schoolId=${encodeURIComponent(schoolId)}`}
            className="btn primary"
          >
            發文
          </Link>
        </div>
      </div>
      {board?.rules && <p className={styles.viewNote}>{board.rules}</p>}

      {posts.length === 0 ? (
        <div className={styles.emptyState}>
          <strong>此看板尚未有貼文</strong>
          <p>成為第一篇吧。</p>
        </div>
      ) : (
        <>
          <h3 className={styles.groupHeading}>貼文</h3>
          <ul className={styles.rows}>
            {posts.map((p) => {
              const likes =
                typeof p.likes === 'number'
                  ? p.likes
                  : Array.isArray(p.likedBy)
                    ? p.likedBy.length
                    : 0;
              const cc = typeof p.commentCount === 'number' ? p.commentCount : 0;
              return (
                <li key={p.id}>
                  <Link
                    href={`/community/post/${p.id}?schoolId=${encodeURIComponent(schoolId)}`}
                    className={styles.rowBlockLink}
                  >
                    {p.anonymous && (
                      <span className={styles.rowMeta}>{p.aliasSnapshot ?? '匿名'}</span>
                    )}
                    {p.title && <span className={styles.rowTitle}>{p.title}</span>}
                    {p.content && <span className={styles.rowExcerpt}>{p.content}</span>}
                    <span className={styles.rowCounts}>
                      <span>
                        <Glyph name="heart" />
                        <span className={styles.srOnly}>讚</span>
                        {likes}
                      </span>
                      <span>
                        <Glyph name="comment" />
                        <span className={styles.srOnly}>留言</span>
                        {cc}
                      </span>
                    </span>
                  </Link>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </div>
  );
}
