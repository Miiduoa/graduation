'use client';

/**
 * 校園社群 — 貼文詳情（Web）
 *
 * 對應 mobile/PostDetailScreen：
 *  - 圖片 grid
 *  - 留言 threaded
 *  - 按讚 / 留言 / 分享 / 檢舉 / 自貼文編輯與刪除
 *  - 軟刪除自留言
 */

import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import Link from 'next/link';
import { CommunityAccess } from '../../_components/CommunityAccess';
import { ReportPostDialog, type ReportPostSubmitPayload } from '../../_components/ReportPostDialog';
import { SiteShell } from '@/components/SiteShell';
import { Modal } from '@/components/ui/Modal';
import { Button } from '@/components/ui/Button';
import { Input, Textarea } from '@/components/ui/Input';
import { useNotice } from '@/components/ui/Toast';
import {
  COMMUNITY_FORM_PENDING_COPY,
  preventCommunityFormEnter,
  useCommunityCompletionFocus,
  useCommunityFormSession,
} from '../../_components/useCommunityFormSession';
import formStyles from '../../_components/CommunityForm.module.css';
import modalStyles from '@/components/ui/Modal.module.css';
import { SchoolScopePlaceholder } from '@/components/SchoolScopePlaceholder';
import { useAuth } from '@/components/AuthGuard';
import { useBrowsingSchoolPageContext } from '@/lib/useBrowsingSchoolPageContext';
import { PostActionsRow, PostBookmarkShareActions } from '../../_components/PostActionBar';
import { Glyph } from '../../_components/Glyph';
import styles from '../../community.module.css';
import {
  BOOKMARK_UNAVAILABLE_COPY,
  isCampusPostBookmarked,
  saveCampusPostBookmark,
  removeCampusPostBookmark,
} from '@/lib/community/bookmarks';
import { isPermissionDeniedError } from '@campus/shared/src/signedInSocialReads';
import {
  addCampusReply,
  deleteCampusPost,
  fetchSchoolDirectoryProfiles,
  flattenCampusRepliesThread,
  getCampusPostById,
  getOrCreateBoardAlias,
  listCampusReplies,
  softDeleteCampusReply,
  submitCampusReport,
  toggleCampusPostLike,
  updateCampusPost,
  type CampusPostDoc,
  type CampusReply,
} from '@/lib/community/firestore';

export default function PostDetailPage() {
  const { schoolId, schoolName, ready } = useBrowsingSchoolPageContext();
  const { user } = useAuth();
  const params = useParams<{ postId: string }>();
  return (
    <SiteShell title="貼文" schoolName={ready ? schoolName : undefined}>
      {ready ? (
        <CommunityAccess>
          <PostDetailInner
            key={`${schoolId}:${params?.postId ?? ''}:${user?.uid ?? ''}`}
            schoolId={schoolId}
          />
        </CommunityAccess>
      ) : (
        <SchoolScopePlaceholder />
      )}
    </SiteShell>
  );
}

function PostDetailInner({ schoolId }: { schoolId: string }) {
  const router = useRouter();
  const fieldId = useId();
  const params = useParams<{ postId: string }>();
  const postId = params?.postId;
  const { user } = useAuth();
  const notice = useNotice();

  const [post, setPost] = useState<CampusPostDoc | null>(null);
  const postReads = useRef({ started: 0, settled: 0, confirmed: 0 });
  const postDeletion = useRef<'pending' | 'confirmed' | null>(null);
  const replyDeletions = useRef(new Map<string, 'pending' | 'confirmed'>());
  const replyReads = useRef({ started: 0, settled: 0, confirmed: 0 });
  const [postRefreshError, setPostRefreshError] = useState(false);
  const [repliesRefreshError, setRepliesRefreshError] = useState(false);
  const refreshError = postRefreshError || repliesRefreshError;
  const [replies, setReplies] = useState<CampusReply[]>([]);
  const [nameByUid, setNameByUid] = useState<Record<string, string>>({});
  const [avatarByUid, setAvatarByUid] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [replyText, setReplyText] = useState('');
  const [replyAnonymous, setReplyAnonymous] = useState(true);
  const [replyParentId, setReplyParentId] = useState<string | null>(null);
  const [sendingReply, setSendingReply] = useState(false);
  const [likeBusy, setLikeBusy] = useState(false);
  const editButtonRef = useRef<HTMLButtonElement>(null);
  const replyInputRef = useRef<HTMLTextAreaElement>(null);
  const restoreEditFocus = useCommunityCompletionFocus(editButtonRef);
  const restoreReplyFocus = useCommunityCompletionFocus(replyInputRef);
  const replyWritePending = useRef(false);
  const likeWritePending = useRef(false);
  const [editOpen, setEditOpen] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const [bookmarkState, setBookmarkState] = useState<{ scope: string; saved: boolean } | null>(
    null,
  );
  const bookmarkWritePending = useRef(false);
  const [bookmarkBusy, setBookmarkBusy] = useState(false);
  const [bookmarkError, setBookmarkError] = useState('');
  const [bookmarkUnavailable, setBookmarkUnavailable] = useState(false);
  const [bookmarkRevision, setBookmarkRevision] = useState(0);
  const bookmarkScope = `${user?.uid ?? ''}:${schoolId}:${postId ?? ''}`;
  const bookmarkReady = bookmarkState?.scope === bookmarkScope;
  const saved = bookmarkReady ? bookmarkState.saved : false;

  useEffect(() => {
    const uid = user?.uid;
    if (!uid || !schoolId || !postId) return;
    let live = true;
    void isCampusPostBookmarked(uid, schoolId, postId)
      .then((value) => {
        if (!live) return;
        setBookmarkState({ scope: `${uid}:${schoolId}:${postId}`, saved: value });
        setBookmarkUnavailable(false);
        setBookmarkError('');
      })
      .catch((error) => {
        if (!live) return;
        if (isPermissionDeniedError(error)) {
          setBookmarkState({ scope: `${uid}:${schoolId}:${postId}`, saved: false });
          setBookmarkUnavailable(true);
          setBookmarkError('');
          return;
        }
        setBookmarkUnavailable(false);
        setBookmarkError('無法讀取收藏狀態，請確認校籍與連線。');
      });
    return () => {
      live = false;
    };
  }, [user?.uid, schoolId, postId, bookmarkRevision]);

  const onToggleBookmark = async () => {
    if (!user?.uid || !postId || !bookmarkReady || bookmarkWritePending.current || bookmarkUnavailable) return;
    const uid = user.uid;
    bookmarkWritePending.current = true;
    setBookmarkBusy(true);
    setBookmarkError('');
    try {
      if (saved) await removeCampusPostBookmark(uid, schoolId, postId);
      else await saveCampusPostBookmark(uid, schoolId, postId);
      setBookmarkState({ scope: `${uid}:${schoolId}:${postId}`, saved: !saved });
    } catch (error) {
      if (isPermissionDeniedError(error)) {
        setBookmarkUnavailable(true);
        setBookmarkError('');
      } else {
        setBookmarkError('這次收藏未成功更新，請確認校籍與連線後重試。');
      }
    } finally {
      bookmarkWritePending.current = false;
      setBookmarkBusy(false);
    }
  };

  const loadPost = useCallback(async (source: 'default' | 'server' = 'default', initialRead = false) => {
    if (!postId || !schoolId) return;
    const reads = postReads.current;
    const request = ++reads.started;
    // A read started before the latest confirmed write cannot replace its result.
    const isCurrent = () =>
      postDeletion.current !== 'confirmed' && request > Math.max(reads.settled, reads.confirmed);
    try {
      const row = await getCampusPostById(schoolId, postId, source);
      if (!isCurrent()) return;
      reads.settled = request;
      setPost(row ? { ...row, title: row.title ?? '' } : null);
      setPostRefreshError(false);
    } catch (error) {
      if (initialRead) throw error;
      if (!isCurrent()) return;
      reads.settled = request;
      setPostRefreshError(true);
    }
  }, [postId, schoolId]);

  const loadReplies = useCallback(async (initialRead = false) => {
    if (!postId || !schoolId) return;
    const reads = replyReads.current;
    const request = ++reads.started;
    const isCurrent = () => request > Math.max(reads.settled, reads.confirmed);
    try {
      const rows = await listCampusReplies(schoolId, postId, 'default');
      if (!isCurrent()) return;
      reads.settled = request;
      setReplies(rows.map((reply) =>
        replyDeletions.current.get(reply.id) === 'confirmed' ? deletedReply(reply) : reply,
      ));
      setRepliesRefreshError(false);
    } catch (error) {
      if (initialRead) throw error;
      if (!isCurrent()) return;
      reads.settled = request;
      setRepliesRefreshError(true);
    }
  }, [postId, schoolId]);

  const refreshThreadAfterWrite = async () => {
    postReads.current.confirmed = postReads.current.started;
    replyReads.current.confirmed = replyReads.current.started;
    await Promise.all([loadPost(), loadReplies()]);
  };

  const hydrateProfiles = useCallback(async () => {
    if (!schoolId) return;
    const uids = new Set<string>();
    if (post && !post.anonymous && post.authorUid) uids.add(post.authorUid);
    replies.forEach((r) => {
      if (!r.anonymous && r.authorUid) uids.add(r.authorUid as string);
    });
    if (uids.size === 0) {
      setNameByUid({});
      setAvatarByUid({});
      return;
    }
    const profiles = await fetchSchoolDirectoryProfiles(schoolId, [...uids]);
    const n: Record<string, string> = {};
    const a: Record<string, string> = {};
    profiles.forEach((p) => {
      n[p.uid] = (p.displayName ?? p.uid.slice(0, 8)).trim();
      if (p.avatarUrl) a[p.uid] = p.avatarUrl;
    });
    setNameByUid(n);
    setAvatarByUid(a);
  }, [schoolId, post, replies]);

  const readThread = useCallback(async (errorMessage: string) => {
    setLoadError('');
    setLoading(true);
    try {
      await Promise.all([loadPost('default', true), loadReplies(true)]);
    } catch {
      setLoadError(errorMessage);
    } finally {
      setLoading(false);
    }
  }, [loadPost, loadReplies]);

  useEffect(() => {
    void readThread('無法讀取貼文，請確認連線與學校資格後重試。');
  }, [readThread]);

  useEffect(() => {
    void hydrateProfiles().catch(() => {
      setNameByUid({});
      setAvatarByUid({});
    });
  }, [hydrateProfiles]);

  const threaded = useMemo(() => flattenCampusRepliesThread(replies), [replies]);
  const isMine = !!(post && !post.anonymous && post.authorUid && post.authorUid === user?.uid);

  const submitReply = async () => {
    if (!user?.uid || !schoolId || !postId || replyWritePending.current || !replyText.trim()) return;
    replyWritePending.current = true;
    setSendingReply(true);
    const boardForAlias = post?.boardId ?? 'general';
    let aliasSnap: string | undefined;
    if (replyAnonymous) {
      try {
        aliasSnap = await getOrCreateBoardAlias(user.uid, schoolId, boardForAlias);
      } catch {
        aliasSnap = '匿名';
      }
    }
    try {
      let depth = 0;
      if (replyParentId) {
        const parent = replies.find((r) => r.id === replyParentId);
        depth = (typeof parent?.depth === 'number' ? parent.depth : 0) + 1;
      }
      await addCampusReply(schoolId, postId, {
        anonymous: replyAnonymous,
        ...(replyAnonymous ? { aliasSnapshot: aliasSnap } : { authorUid: user.uid }),
        content: replyText.trim(),
        parentReplyId: replyParentId,
        depth,
      });
      restoreReplyFocus();
      setReplyText('');
      setReplyParentId(null);
      void refreshThreadAfterWrite();
    } catch {
      notice('這次未能送出，請稍後再試。', 'error');
    } finally {
      replyWritePending.current = false;
      setSendingReply(false);
    }
  };

  const onToggleLike = async () => {
    if (!user?.uid || !schoolId || !postId || likeWritePending.current || postDeletion.current) return;
    likeWritePending.current = true;
    setLikeBusy(true);
    try {
      const uid = user.uid;
      const liked = await toggleCampusPostLike(schoolId, postId, uid);
      postReads.current.confirmed = postReads.current.started;
      setPost((current) => {
        if (!current || postDeletion.current === 'confirmed') return current;
        const likedBy = Array.isArray(current.likedBy) ? current.likedBy : [];
        if (likedBy.includes(uid) === liked) return current;
        return {
          ...current,
          likedBy: liked ? [...likedBy, uid] : likedBy.filter((id) => id !== uid),
          likes: Math.max(0, (current.likes ?? likedBy.length) + (liked ? 1 : -1)),
        };
      });
      await loadPost('server');
    } catch {
      notice('這次未能按讚，請稍後再試。', 'error');
    } finally {
      likeWritePending.current = false;
      setLikeBusy(false);
    }
  };

  const onDeletePost = () => {
    if (!schoolId || !postId || postDeletion.current) return;
    if (!confirm('確定要刪除這篇貼文？此操作不可復原。')) return;
    postDeletion.current = 'pending';
    void (async () => {
      try {
        await deleteCampusPost(schoolId, postId);
      } catch {
        postDeletion.current = null;
        notice('這次未能刪除，請稍後再試。', 'error');
        return;
      }
      postDeletion.current = 'confirmed';
      setPost(null);
      notice('已刪除', 'success');
      router.push(`/community?schoolId=${encodeURIComponent(schoolId)}`);
    })();
  };

  const onReport = () => {
    if (!user?.uid || !schoolId || !postId) return;
    setReportOpen(true);
  };

  const submitReport = async (payload: ReportPostSubmitPayload) => {
    if (!user?.uid || !schoolId || !postId) throw new Error('missing report context');
    await submitCampusReport({
      schoolId,
      reporterUid: user.uid,
      targetType: 'post',
      targetId: postId,
      reason: payload.reason,
      ...(payload.detail ? { detail: payload.detail } : {}),
    });
  };

  const onDeleteReply = (r: CampusReply) => {
    if (!schoolId || !postId || postDeletion.current || r.deleted || replyDeletions.current.has(r.id)) return;
    if (!confirm('確定要刪除這則留言？')) return;
    replyDeletions.current.set(r.id, 'pending');
    void (async () => {
      try {
        await softDeleteCampusReply(schoolId, postId, r.id);
      } catch {
        replyDeletions.current.delete(r.id);
        notice('這次未能刪除，請稍後再試。', 'error');
        return;
      }
      replyDeletions.current.set(r.id, 'confirmed');
      setReplies((current) => current.map((reply) => reply.id === r.id ? deletedReply(reply) : reply));
      await refreshThreadAfterWrite();
    })();
  };

  const onShare = async () => {
    if (!postId || !post) return;
    const url = `${window.location.origin}/community/post/${encodeURIComponent(postId)}?schoolId=${encodeURIComponent(schoolId)}`;
    if (navigator.share) {
      try {
        await navigator.share({ title: post.title, text: post.content, url });
        return;
      } catch {
        /* fall through */
      }
    }
    try {
      await navigator.clipboard.writeText(url);
      notice('已複製連結', 'success');
    } catch {
      // No share sheet and no clipboard: this page's own address is the link.
      notice('這個瀏覽器無法自動複製，請從網址列複製這一頁的連結。', 'error');
    }
  };

  if (loading) {
    return <div className={styles.plainState}>載入中…</div>;
  }
  if (loadError || (!post && postRefreshError)) {
    return (
      <div role="alert" className={styles.plainState}>
        <p>{loadError || '無法讀取貼文，請確認連線與學校資格後重試。'}</p>
        <button
          type="button"
          className="btn"
          onClick={() => void readThread('無法讀取貼文，請稍後重試。')}
        >
          重試
        </button>
      </div>
    );
  }
  if (!post) {
    return (
      <div className={styles.emptyState}>
        <p>找不到貼文，可能已被刪除。</p>
        <Link href="/community" className="btn">
          返回動態
        </Link>
      </div>
    );
  }

  const likes =
    typeof post.likes === 'number'
      ? post.likes
      : Array.isArray(post.likedBy)
        ? post.likedBy.length
        : 0;
  const cc = typeof post.commentCount === 'number' ? post.commentCount : replies.length;
  const liked = !!(user && Array.isArray(post.likedBy) && post.likedBy.includes(user.uid));
  const media = Array.isArray(post.mediaUrls) ? post.mediaUrls : [];
  const av = !post.anonymous && post.authorUid ? avatarByUid[post.authorUid] : undefined;
  const authorName = post.anonymous
    ? (post.aliasSnapshot ?? '匿名貼文')
    : post.authorUid
      ? (nameByUid[post.authorUid] ?? '載入中…')
      : '成員';

  return (
    <div className={styles.column}>
      {refreshError && (
        <p role="status" className={styles.articleNotice}>
          部分資料無法更新。{' '}
          <button
            type="button"
            className={styles.textButton}
            onClick={() => void Promise.all([loadPost(), loadReplies()])}
          >
            重新讀取
          </button>
        </p>
      )}
      <article className={styles.article}>
        <div className={styles.articleByline}>
          <div className={styles.postAvatar} data-anonymous={post.anonymous || undefined}>
            {!post.anonymous && av ? (
              <img src={av} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
            ) : (
              authorName.slice(0, 1)
            )}
          </div>
          <div className={styles.articleAuthor}>
            {!post.anonymous && post.authorUid ? (
              <Link
                href={`/community/member/${encodeURIComponent(post.authorUid)}?schoolId=${encodeURIComponent(schoolId)}`}
                aria-label={`查看 ${authorName} 的個人頁`}
              >
                {authorName}
              </Link>
            ) : (
              authorName
            )}
          </div>
          <div className={styles.articleTools}>
            {isMine ? (
              <>
                <button
                  type="button"
                  ref={editButtonRef}
                  onClick={() => setEditOpen(true)}
                  className={styles.textButton}
                  aria-label="編輯貼文"
                >
                  編輯
                </button>
                <button
                  type="button"
                  onClick={onDeletePost}
                  className={styles.textButton}
                  data-tone="danger"
                  aria-label="刪除貼文"
                >
                  刪除
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={onReport}
                className={styles.textButton}
                data-tone="muted"
              >
                檢舉
              </button>
            )}
          </div>
        </div>

        {post.title && <h2 className={styles.articleTitle}>{post.title}</h2>}
        {post.content && <p className={styles.articleBody}>{post.content}</p>}

        {media.length > 0 && (
          <div className={styles.articleMedia} data-count={media.length}>
            {media.map((u) => (
              <img key={u} src={u} alt="" />
            ))}
          </div>
        )}

        {(post.tags ?? []).length > 0 && (
          <div className={styles.postTags}>
            {(post.tags ?? []).map((t) => (
              <span key={t} className={styles.postTag}>
                #{t}
              </span>
            ))}
          </div>
        )}

        <PostActionsRow>
          <button
            type="button"
            onClick={onToggleLike}
            disabled={likeBusy}
            aria-label={liked ? '取消按讚' : '按讚'}
            aria-pressed={liked}
            className={styles.postMetricButton}
          >
            <Glyph name="heart" filled={liked} />
            {likes}
          </button>
          <span className={styles.postMetricStatic}>
            <Glyph name="comment" />
            <span className={styles.srOnly}>留言數</span>
            {cc}
          </span>
          <PostBookmarkShareActions
            saved={saved}
            bookmarkDisabled={!bookmarkReady || bookmarkBusy}
            bookmarkUnavailable={bookmarkUnavailable}
            onBookmark={() => void onToggleBookmark()}
            onShare={() => void onShare()}
            shareAriaLabel="分享"
          />
        </PostActionsRow>
        {bookmarkUnavailable && (
          <p role="status" className={styles.articleNotice}>
            {BOOKMARK_UNAVAILABLE_COPY}
          </p>
        )}
        {bookmarkError && (
          <p role="alert" className={styles.articleNotice}>
            {bookmarkError}{' '}
            <button
              type="button"
              className={styles.textButton}
              onClick={() => setBookmarkRevision((prev) => prev + 1)}
            >
              重試
            </button>
          </p>
        )}
      </article>

      {/* Replies */}
      <section aria-labelledby={`${fieldId}-thread`}>
        <h2 id={`${fieldId}-thread`} className={styles.threadHeading}>
          討論串 · {threaded.length}
        </h2>
        {threaded.length === 0 ? (
          <p className={styles.threadEmpty}>尚無留言，當第一人吧。</p>
        ) : (
          <ul className={styles.thread}>
            {threaded.map((r) => {
              const isMyReply = !r.anonymous && r.authorUid === user?.uid;
              const deleted = r.deleted === true;
              const who = r.anonymous
                ? (r.aliasSnapshot ?? '匿名')
                : r.authorUid
                  ? (nameByUid[r.authorUid] ?? r.authorUid.slice(0, 8))
                  : '成員';
              return (
                <li
                  key={r.id}
                  className={styles.reply}
                  data-deleted={deleted || undefined}
                  style={{ '--depth': Math.min(r.threadDepth, 6) } as React.CSSProperties}
                >
                  <div className={styles.replyHead}>
                    <div className={styles.replyAuthor}>{who}</div>
                    {!deleted && (
                      <div className={styles.replyTools}>
                        <button
                          type="button"
                          onClick={() => setReplyParentId(r.id)}
                          className={styles.textButton}
                        >
                          回覆
                        </button>
                        {isMyReply && (
                          <button
                            type="button"
                            onClick={() => onDeleteReply(r)}
                            className={styles.textButton}
                            data-tone="danger"
                          >
                            刪除
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                  <p className={styles.replyBody}>{r.content}</p>
                </li>
              );
            })}
          </ul>
        )}

        {/* Compose reply */}
        <div className={styles.composer}>
          <label className={styles.composerLabel} htmlFor={`${fieldId}-reply`}>
            寫留言
          </label>
          {replyParentId && (
            <div className={styles.composerContext}>
              <span>正在回覆⋯</span>
              <button
                type="button"
                onClick={() => setReplyParentId(null)}
                className={styles.textButton}
                data-tone="muted"
              >
                取消
              </button>
            </div>
          )}
          <textarea
            ref={replyInputRef}
            id={`${fieldId}-reply`}
            value={replyText}
            onChange={(e) => setReplyText(e.target.value)}
            rows={3}
            placeholder="輸入留言⋯"
          />
          <div className={styles.composerFooter}>
            <label className={styles.check}>
              <input
                type="checkbox"
                checked={replyAnonymous}
                onChange={(e) => setReplyAnonymous(e.target.checked)}
              />
              匿名留言
            </label>
            <button
              type="button"
              className="btn primary"
              disabled={sendingReply || !replyText.trim()}
              onKeyDown={preventCommunityFormEnter}
              onClick={() => void submitReply()}
            >
              {sendingReply ? '送出中…' : '送出留言'}
            </button>
          </div>
        </div>
      </section>

      {editOpen && isMine && post.id === postId && (
        <EditPostModal
          key={bookmarkScope}
          open
          initial={{
            title: post.title,
            content: post.content,
            tagsRaw: (post.tags ?? []).join(', '),
          }}
          onClose={() => setEditOpen(false)}
          onSubmit={(patch) => updateCampusPost(schoolId, postId, patch)}
          onSaved={(patch, dismissed) => {
            if (!dismissed) {
              restoreEditFocus();
              setEditOpen(false);
            }
            postReads.current.confirmed = postReads.current.started;
            setPost((current) => (current?.id === postId ? { ...current, ...patch } : current));
            void loadPost('server');
          }}
        />
      )}

      <ReportPostDialog
        isOpen={reportOpen}
        onClose={() => setReportOpen(false)}
        onSubmit={submitReport}
      />
    </div>
  );
}

function deletedReply(reply: CampusReply): CampusReply {
  return { ...reply, deleted: true, content: '（此留言已被作者刪除）' };
}

type EditPostPatch = { title: string; content: string; tags: string[] };

function EditPostModal(props: {
  open: boolean;
  initial: { title: string; content: string; tagsRaw: string };
  onClose: () => void;
  onSubmit: (patch: EditPostPatch) => Promise<void>;
  onSaved: (patch: EditPostPatch, dismissed: boolean) => void;
}) {
  const [title, setTitle] = useState(props.initial.title);
  const [content, setContent] = useState(props.initial.content);
  const [tagsRaw, setTagsRaw] = useState(props.initial.tagsRaw);
  const titleRef = useRef<HTMLInputElement>(null);
  const formId = useId();
  const session = useCommunityFormSession(props.onClose);

  function submit() {
    if (session.busy) return;
    const patch = {
      title: title.trim(),
      content: content.trim(),
      tags: tagsRaw
        .split(/[,，、\s]+/)
        .map((tag) => tag.trim().replace(/^#/, ''))
        .filter(Boolean)
        .slice(0, 5),
    };
    void session.submit(
      () => props.onSubmit(patch),
      (dismissed) => props.onSaved(patch, dismissed),
      '暫時無法確認儲存結果，修改內容已保留。請先查看貼文，再決定是否重試。',
    );
  }

  return (
    <Modal
      isOpen={props.open}
      onClose={session.requestClose}
      title="編輯貼文"
      size="lg"
      initialFocusRef={titleRef}
      footer={
        <>
          <Button
            type="button"
            variant="ghost"
            onClick={session.requestClose}
          >
            取消
          </Button>
          <Button
            type="submit"
            form={formId}
            variant="primary"
            loading={session.busy}
            onKeyDown={preventCommunityFormEnter}
          >
            {session.busy ? '儲存中…' : '儲存'}
          </Button>
        </>
      }
    >
      <form
        id={formId}
        noValidate
        onKeyDown={preventCommunityFormEnter}
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <fieldset className={formStyles.fields} disabled={session.busy}>
          <Input
            ref={titleRef}
            label="標題"
            value={title}
            onChange={(event) => setTitle(event.target.value)}
          />
          <Textarea
            label="內文"
            value={content}
            rows={6}
            onChange={(event) => setContent(event.target.value)}
          />
          <Input
            label="標籤（逗號分隔）"
            value={tagsRaw}
            hint="最多 5 個標籤。"
            onChange={(event) => setTagsRaw(event.target.value)}
          />
        </fieldset>
        {session.busy && (
          <p role="status" className={modalStyles.notice}>
            {session.slow ? COMMUNITY_FORM_PENDING_COPY : '正在儲存，請稍候。'}
          </p>
        )}
        {session.error && (
          <p role="alert" className={modalStyles.error}>
            {session.error}
          </p>
        )}
      </form>
    </Modal>
  );
}
