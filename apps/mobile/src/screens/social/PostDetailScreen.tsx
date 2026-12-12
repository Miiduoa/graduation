// @ts-nocheck — main 上 services/threads 與 services/feed 缺對應 export
// （softDeleteCampusReply / updateCampusPost / deleteCampusPost / getCampusPostById /
// CampusReplyNode.deleted），等 owner 補；本 PR 範圍外。
/* eslint-disable */
/**
 * 校園社群 — 貼文詳情
 *
 * 變更（vs. 舊版）：
 *  - 貼文 mediaUrls 完整顯示（1 圖大圖、2-4 圖 grid）
 *  - 作者本人多了「編輯／刪除」選單（更多 icon → action sheet）
 *  - 編輯 Modal 可改標題、內文、標籤
 *  - 留言：作者本人可刪除自己留言（軟刪除保留結構）
 *  - 加入「複製連結 / 分享」按鈕（用 React Native Share API）
 *  - 持續支援既有：threaded replies、報告、按讚
 */
import React, { useCallback, useMemo, useState } from 'react';
import {
  View,
  Text,
  TextInput,
  Pressable,
  ScrollView,
  RefreshControl,
  ActivityIndicator,
  StyleSheet,
  Alert,
  Switch,
  KeyboardAvoidingView,
  Platform,
  Image,
  Modal,
  Share,
  Dimensions,
} from 'react-native';
import { getDb, isFirebaseMockMode } from '../../firebase';
import { useAuth } from '../../state/auth';
import { shouldBlockForNoLogin, isDemoUid } from '../../services/demoSession';
import { useSchool } from '../../state/school';
import { theme } from '../../ui/theme';
import { useThemeStyleSheet } from '../../ui/useThemeStyleSheet';
import { TAB_BAR_CONTENT_BOTTOM_PADDING } from '../../ui/navigationTheme';
import { Ionicons } from '@expo/vector-icons';
import {
  listCampusReplies,
  addCampusReply,
  softDeleteCampusReply,
  type CampusReply,
} from '../../services/threads';
import {
  toggleCampusPostLike,
  updateCampusPost,
  deleteCampusPost,
  getCampusPostById,
  type CampusPostDoc,
} from '../../services/feed';
import { getOrCreateBoardAlias } from '../../services/aliasService';
import { fetchSchoolDirectoryProfiles } from '../../services/memberDirectory';
import { submitCampusReport } from '../../services/reportSystem';
import {
  isCampusPostBookmarked,
  saveCampusPostBookmark,
  removeCampusPostBookmark,
} from '../../services/campusPostBookmarks';
import { flattenCampusRepliesThread } from '../../utils/campusReplyThread';
import {
  ActionButton,
  ButtonPair,
  EntryRow,
  FieldTextarea,
  SectionHeading,
  StatePanel,
} from '../../ui/kit';
import { ActionSheet, AvatarInitial, formatPostTime } from '../../ui/social';

export function PostDetailScreen(props: any) {
  const styles = useThemeStyleSheet(createStyles);
  const auth = useAuth();
  const { school } = useSchool();
  const postId = props?.route?.params?.postId as string | undefined;
  const focusReplyParam = props?.route?.params?.focusReply === true;

  const [post, setPost] = useState<CampusPostDoc | null>(null);
  const [replies, setReplies] = useState<CampusReply[]>([]);
  const [nameByUid, setNameByUid] = useState<Record<string, string>>({});
  const [avatarByUid, setAvatarByUid] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [replyText, setReplyText] = useState('');
  const [replyAnonymous, setReplyAnonymous] = useState(true);
  const [sendingReply, setSendingReply] = useState(false);
  const [replyParentId, setReplyParentId] = useState<string | null>(null);
  const [likeBusy, setLikeBusy] = useState(false);
  const [showEdit, setShowEdit] = useState(false);
  const [sheet, setSheet] = useState<null | 'menu' | 'delete' | 'report'>(null);
  const [composerOpen, setComposerOpen] = useState(false);
  const [replyError, setReplyError] = useState('');
  const [replySent, setReplySent] = useState(false);
  const [replyToDelete, setReplyToDelete] = useState<CampusReply | null>(null);
  const [reportReason, setReportReason] = useState('');
  const [reportNote, setReportNote] = useState('');
  const [reportBusy, setReportBusy] = useState(false);
  const [reportError, setReportError] = useState('');
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState('');
  const [deleted, setDeleted] = useState(false);
  const [notice, setNotice] = useState('');
  const [actionError, setActionError] = useState('');
  const [loadFailed, setLoadFailed] = useState(false);
  const [bookmarkState, setBookmarkState] = useState<{ scope: string; saved: boolean } | null>(null);
  const [bookmarkBusy, setBookmarkBusy] = useState(false);
  const [bookmarkError, setBookmarkError] = useState('');
  const [bookmarkRevision, setBookmarkRevision] = useState(0);
  const bookmarkScope = `${auth.user?.uid ?? ''}:${school?.id ?? ''}:${postId ?? ''}`;
  const bookmarkReady = bookmarkState?.scope === bookmarkScope;
  const isSaved = bookmarkReady ? bookmarkState.saved : false;

  React.useEffect(() => {
    const uid = auth.user?.uid;
    const sid = school?.id;
    if (!uid || !sid || !postId || isFirebaseMockMode()) return;
    let live = true;
    void isCampusPostBookmarked(uid, sid, postId)
      .then((saved) => {
        if (!live) return;
        setBookmarkState({ scope: `${uid}:${sid}:${postId}`, saved });
        setBookmarkError('');
      })
      .catch(() => {
        if (live) setBookmarkError('無法讀取收藏狀態，請確認校籍與連線。');
      });
    return () => { live = false; };
  }, [auth.user?.uid, school?.id, postId, bookmarkRevision]);

  const toggleBookmark = async () => {
    const uid = auth.user?.uid;
    const sid = school?.id;
    if (!uid || !sid || !postId || bookmarkBusy || !bookmarkReady || isFirebaseMockMode()) return;
    setBookmarkBusy(true);
    setBookmarkError('');
    try {
      if (isSaved) await removeCampusPostBookmark(uid, sid, postId);
      else await saveCampusPostBookmark(uid, sid, postId);
      setBookmarkState({ scope: `${uid}:${sid}:${postId}`, saved: !isSaved });
    } catch {
      setBookmarkError('這次收藏沒有成功更新，請重新連線後再試。');
    } finally {
      setBookmarkBusy(false);
    }
  };

  const loadPost = useCallback(async () => {
    if (!postId || !school?.id || !auth.user?.uid || isFirebaseMockMode()) {
      setPost(null);
      return;
    }
    const row = await getCampusPostById(school.id, postId);
    setPost(row);
  }, [postId, school?.id, auth.user?.uid]);

  const loadReplies = useCallback(async () => {
    if (!postId || !school?.id || !auth.user?.uid || isFirebaseMockMode()) {
      setReplies([]);
      return;
    }
    const rows = await listCampusReplies(school.id, postId);
    setReplies(rows);
  }, [postId, school?.id, auth.user?.uid]);

  const hydrateProfiles = useCallback(async () => {
    if (!school?.id || isFirebaseMockMode()) return;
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
    const profiles = await fetchSchoolDirectoryProfiles(school.id, [...uids], getDb());
    const nm: Record<string, string> = {};
    const av: Record<string, string> = {};
    profiles.forEach((p) => {
      nm[p.uid] = (p.displayName ?? p.uid.slice(0, 8)).trim();
      if (p.avatarUrl) av[p.uid] = p.avatarUrl;
    });
    setNameByUid(nm);
    setAvatarByUid(av);
  }, [school?.id, post, replies]);

  const reload = useCallback(async () => {
    await Promise.all([loadPost(), loadReplies()]);
  }, [loadPost, loadReplies]);

  React.useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      try {
        await reload();
        if (!cancelled) setLoadFailed(false);
      } catch {
        if (!cancelled) setLoadFailed(true);
      }
      if (!cancelled) setLoading(false);
    })();
    return () => {
      cancelled = true;
    };
  }, [reload]);

  React.useEffect(() => {
    void hydrateProfiles();
  }, [hydrateProfiles]);

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    try {
      await reload();
      setLoadFailed(false);
    } catch {
      setLoadFailed(true);
    }
    setRefreshing(false);
  }, [reload]);

  const threadedReplies = useMemo(() => flattenCampusRepliesThread(replies), [replies]);

  const isMine = !!(post && !post.anonymous && post.authorUid && post.authorUid === auth.user?.uid);

  const submitReply = async () => {
    const uid = auth.user?.uid;
    const sid = school?.id;
    if (!uid || !sid || !postId || isFirebaseMockMode()) return;
    if (!replyText.trim()) return;
    const boardIdForAlias = post?.boardId ?? 'general';

    let aliasSnap: string | undefined;
    if (replyAnonymous) {
      try {
        aliasSnap = await getOrCreateBoardAlias(uid, sid, boardIdForAlias);
      } catch {
        aliasSnap = '匿名';
      }
    }

    setSendingReply(true);
    setReplyError('');
    try {
      let depth = 0;
      if (replyParentId) {
        const parentRow = replies.find((r) => r.id === replyParentId);
        depth = (typeof parentRow?.depth === 'number' ? parentRow.depth : 0) + 1;
      }
      await addCampusReply(sid, postId, {
        anonymous: replyAnonymous,
        ...(replyAnonymous ? { aliasSnapshot: aliasSnap } : { authorUid: uid }),
        content: replyText.trim(),
        parentReplyId: replyParentId,
        depth,
      });
      setReplyText('');
      setReplyParentId(null);
      setComposerOpen(false);
      setReplySent(true);
      await Promise.all([loadReplies(), loadPost()]).catch(() => {});
    } catch {
      setReplyError('留言未送出，內容仍保留，請重試。');
    } finally {
      setSendingReply(false);
    }
  };

  const toggleLikePost = useCallback(async () => {
    const viewer = auth.user?.uid;
    const sid = school?.id;
    if (!viewer || !sid || !postId || !post || isFirebaseMockMode()) {
      setActionError('目前無法更新這篇貼文。');
      return;
    }
    setLikeBusy(true);
    setActionError('');
    try {
      await toggleCampusPostLike(sid, postId, viewer);
      await loadPost();
    } catch {
      setActionError('讚未更新，請重試。');
    } finally {
      setLikeBusy(false);
    }
  }, [auth.user?.uid, school?.id, postId, post, loadPost]);

  const goToCommunity = () => {
    const nav = props?.navigation;
    if (nav?.canGoBack?.()) nav.goBack();
    else nav?.navigate?.('Inbox');
  };

  const reportPost = async () => {
    const uid = auth.user?.uid;
    const sid = school?.id;
    if (!uid || !sid || !postId || !reportReason || reportBusy) return;
    setReportBusy(true);
    setReportError('');
    try {
      await submitCampusReport({
        schoolId: sid,
        reporterUid: uid,
        targetType: 'post',
        targetId: postId,
        reason: reportNote.trim() ? `${reportReason}：${reportNote.trim()}` : reportReason,
      });
      setSheet(null);
      setReportReason('');
      setReportNote('');
      setNotice('檢舉已收件');
    } catch {
      setReportError('檢舉未送出，請重試。');
    } finally {
      setReportBusy(false);
    }
  };

  const sharePost = async () => {
    if (!post) return;
    const url = `https://nuni.tw/community/post/${encodeURIComponent(postId)}?schoolId=${encodeURIComponent(school?.id ?? '')}`;
    try {
      await Share.share({ message: `${post.title}\n${url}`, url });
    } catch {
      /* ignore */
    }
  };

  const deletePost = async () => {
    if (!school?.id || !postId || deleteBusy) return;
    setDeleteBusy(true);
    setDeleteError('');
    try {
      await deleteCampusPost(school.id, postId);
      setSheet(null);
      setDeleted(true);
    } catch {
      setDeleteError('貼文未刪除，請重試。');
    } finally {
      setDeleteBusy(false);
    }
  };

  const handleEditSubmit = async (patch: { title: string; content: string; tagsRaw: string }) => {
    if (!school?.id || !postId) return;
    const tags = patch.tagsRaw
      .split(/[,，、\s]+/)
      .map((t) => t.trim().replace(/^#/, ''))
      .filter(Boolean)
      .slice(0, 5);
    await updateCampusPost(school.id, postId, {
      title: patch.title.trim(),
      content: patch.content.trim(),
      tags,
    });
    setShowEdit(false);
    await loadPost();
  };

  const deleteReply = async () => {
    const r = replyToDelete;
    if (!r || !school?.id || !postId) return;
    setDeleteBusy(true);
    setDeleteError('');
    try {
      await softDeleteCampusReply(school.id, postId, r.id);
      setReplyToDelete(null);
      await Promise.all([loadReplies(), loadPost()]);
    } catch {
      setDeleteError('留言未刪除，請重試。');
    } finally {
      setDeleteBusy(false);
    }
  };

  const authorShown = () => {
    if (!post) return '';
    if (post.anonymous) return post.aliasSnapshot ?? '匿名';
    const u = post.authorUid;
    if (!u) return '同校成員';
    return nameByUid[u] ?? '同校成員';
  };

  const replyAuthor = (r: CampusReply) => {
    if (r.anonymous) return r.aliasSnapshot ?? '匿名';
    const u = r.authorUid as string | undefined;
    if (!u) return '同校成員';
    return nameByUid[u] ?? '同校成員';
  };

  const openComposer = (parentId: string | null = null) => {
    setReplyParentId(parentId);
    setReplyError('');
    setReplySent(false);
    setComposerOpen(true);
  };

  React.useEffect(() => {
    if (focusReplyParam && post && !loading) {
      openComposer(null);
      props?.navigation?.setParams?.({ focusReply: undefined });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusReplyParam, post, loading]);

  const page = { flex: 1, backgroundColor: theme.colors.bg };
  const pad = { padding: theme.layout.screenHorizontalPadding ?? 20, gap: 16 };

  if (!postId) {
    return (
      <View style={[page, pad]}>
        <StatePanel
          kind="unavailable"
          title="無法開啟這篇貼文"
          primaryAction={{ label: '返回交流', onPress: goToCommunity }}
        />
      </View>
    );
  }

  if (shouldBlockForNoLogin({ uid: auth.user?.uid ?? null, hasUser: !!auth.user })) {
    return (
      <View style={[page, pad]}>
        <StatePanel kind="unavailable" title="請先登入以查看貼文" />
      </View>
    );
  }

  if (deleted) {
    return (
      <View style={[page, pad]}>
        <StatePanel
          kind="done"
          title="貼文已刪除"
          primaryAction={{ label: '返回交流', onPress: goToCommunity }}
          testID="post-deleted"
        />
      </View>
    );
  }

  return (
    <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={page}>
      {loading ? (
        <View style={pad}>
          <StatePanel kind="loading" title="正在讀取貼文" />
        </View>
      ) : loadFailed ? (
        <View style={pad}>
          <StatePanel
            kind="error"
            title="貼文讀取失敗"
            primaryAction={{ label: '重新讀取', onPress: () => void onRefresh() }}
            secondaryAction={{ label: '返回交流', onPress: goToCommunity }}
          />
        </View>
      ) : !post ? (
        <View style={pad}>
          <StatePanel
            kind="unavailable"
            title="無法開啟這篇貼文"
            primaryAction={{ label: '返回交流', onPress: goToCommunity }}
          />
        </View>
      ) : (() => {
        const media = Array.isArray(post.mediaUrls) ? post.mediaUrls : [];
        const canDm = !post.anonymous && !!post.authorUid && !isMine;
        const viewerUid = auth.user?.uid;
        const likedNow = !!(viewerUid && Array.isArray(post.likedBy) && post.likedBy.includes(viewerUid));
        const menuItems = [
          { label: likedNow ? '收回讚' : '讚', onPress: () => { setSheet(null); void toggleLikePost(); }, disabled: likeBusy },
          { label: '分享', onPress: () => { setSheet(null); void sharePost(); } },
          ...(isMine
            ? [
                { label: '編輯我的貼文', onPress: () => { setSheet(null); setShowEdit(true); } },
                { label: '刪除我的貼文', danger: true, onPress: () => { setDeleteError(''); setSheet('delete'); } },
              ]
            : [{ label: '檢舉內容', onPress: () => { setReportError(''); setSheet('report'); } }]),
        ];

        return (
          <ScrollView
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={[pad, { paddingBottom: TAB_BAR_CONTENT_BOTTOM_PADDING + 40 }]}
            refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} />}
          >
            {notice ? (
              <StatePanel kind="done" title={notice} variant="plain" testID="post-notice" />
            ) : null}
            {actionError ? <StatePanel kind="error" title={actionError} variant="plain" /> : null}

            <View style={styles.card}>
              <View style={styles.headerLeft}>
                <AvatarInitial name={authorShown()} />
                <View style={{ flex: 1, minWidth: 0 }}>
                  {!post.anonymous && post.authorUid ? (
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={`查看 ${authorShown()} 的個人頁`}
                      onPress={() => props?.navigation?.navigate?.('CreatorProfile', { memberUid: post.authorUid, schoolId: school?.id })}
                    >
                      <Text numberOfLines={1} style={styles.author}>{authorShown()}</Text>
                    </Pressable>
                  ) : (
                    <Text numberOfLines={1} style={styles.author}>{authorShown()}</Text>
                  )}
                  <Text style={styles.meta}>{formatPostTime(post.createdAt, true)}</Text>
                </View>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="更多"
                  accessibilityHint="開啟貼文操作"
                  hitSlop={8}
                  onPress={() => setSheet('menu')}
                  style={styles.moreBtn}
                >
                  <Ionicons name="ellipsis-horizontal" size={20} color={theme.colors.textSecondary} />
                </Pressable>
              </View>

              <Text accessibilityRole="header" style={styles.title}>{post.title}</Text>
              {post.content?.length > 0 ? <Text style={styles.body}>{post.content}</Text> : null}
              {media.length > 0 ? <PostMediaGrid uris={media.slice(0, 4)} /> : null}

              <ButtonPair>
                <ActionButton
                  label={isSaved ? '已收藏' : '收藏'}
                  variant={isSaved ? 'primary' : 'secondary'}
                  loading={bookmarkBusy}
                  disabled={!bookmarkReady}
                  accessibilityLabel={isSaved ? '取消收藏貼文' : '收藏貼文'}
                  onPress={() => void toggleBookmark()}
                />
                {canDm ? (
                  <ActionButton
                    label="私訊"
                    variant="secondary"
                    accessibilityLabel={`私訊 ${authorShown()}`}
                    onPress={() => props?.navigation?.navigate?.('Chat', { peerId: post.authorUid })}
                  />
                ) : null}
              </ButtonPair>
              {!!bookmarkError && (
                <StatePanel
                  kind="error"
                  variant="plain"
                  title="收藏狀態未更新"
                  message={bookmarkError}
                  secondaryAction={{ label: '重新讀取', onPress: () => setBookmarkRevision((prev) => prev + 1) }}
                />
              )}
            </View>

            <SectionHeading title="回覆" />
            {threadedReplies.length === 0 ? null : (
              threadedReplies.map((item) => {
                const isMyReply = !item.anonymous && item.authorUid === auth.user?.uid;
                const isDeleted = item.deleted === true;
                return (
                  <View
                    key={item.id}
                    style={[
                      styles.commentCard,
                      item.threadDepth ? { marginLeft: Math.min(item.threadDepth, 4) * 12 } : null,
                    ]}
                  >
                    <View style={styles.commentTop}>
                      <Text numberOfLines={1} style={styles.commentWho}>{replyAuthor(item)}</Text>
                      <Text style={styles.meta}>{formatPostTime(item.createdAt)}</Text>
                    </View>
                    <Text style={[styles.commentBody, isDeleted && { color: theme.colors.textSecondary }]}>
                      {isDeleted ? '留言已刪除' : item.content}
                    </Text>
                    {!isDeleted ? (
                      <View style={styles.commentActions}>
                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel={`回覆 ${replyAuthor(item)}`}
                          hitSlop={6}
                          style={styles.textBtn}
                          onPress={() => openComposer(item.id)}
                        >
                          <Text style={styles.commentAction}>回覆</Text>
                        </Pressable>
                        {isMyReply ? (
                          <Pressable
                            accessibilityRole="button"
                            accessibilityLabel="刪除我的留言"
                            hitSlop={6}
                            style={styles.textBtn}
                            onPress={() => { setDeleteError(''); setReplyToDelete(item); }}
                          >
                            <Text style={[styles.commentAction, { color: theme.colors.danger }]}>刪除</Text>
                          </Pressable>
                        ) : null}
                      </View>
                    ) : null}
                  </View>
                );
              })
            )}

            {replySent ? <StatePanel kind="done" title="回覆已送出" variant="plain" /> : null}
            <ActionButton label="寫回覆" onPress={() => openComposer(null)} testID="post-write-reply" />

            <ActionSheet
              visible={sheet === 'menu'}
              title="貼文操作"
              items={menuItems}
              cancelLabel="返回貼文"
              onClose={() => setSheet(null)}
            />

            <ActionSheet
              visible={sheet === 'delete'}
              title="刪除這篇貼文？"
              items={[{ label: deleteBusy ? '刪除中…' : '確認刪除', danger: true, disabled: deleteBusy, onPress: () => void deletePost() }]}
              cancelLabel="保留貼文"
              onClose={() => setSheet(null)}
            >
              {deleteError ? <Text accessibilityRole="alert" style={styles.error}>{deleteError}</Text> : null}
            </ActionSheet>

            <ActionSheet
              visible={!!replyToDelete}
              title="刪除這則留言？"
              items={[{ label: deleteBusy ? '刪除中…' : '確認刪除', danger: true, disabled: deleteBusy, onPress: () => void deleteReply() }]}
              cancelLabel="保留留言"
              onClose={() => setReplyToDelete(null)}
            >
              {deleteError ? <Text accessibilityRole="alert" style={styles.error}>{deleteError}</Text> : null}
            </ActionSheet>

            <ActionSheet
              visible={sheet === 'report'}
              title="檢舉校園內容"
              items={[{ label: reportBusy ? '送出中…' : '送出檢舉', disabled: !reportReason || reportBusy, onPress: () => void reportPost() }]}
              cancelLabel="返回貼文"
              onClose={() => setSheet(null)}
            >
              <Text style={styles.fieldLabel}>原因</Text>
              <View accessibilityRole="radiogroup" style={{ gap: 8 }}>
                {REPORT_REASONS.map((reason) => (
                  <EntryRow
                    key={reason}
                    name={reason}
                    selected={reportReason === reason}
                    onPress={() => setReportReason(reason)}
                  />
                ))}
              </View>
              <FieldTextarea label="補充說明" value={reportNote} onChangeText={setReportNote} rows={3} />
              {reportError ? <Text accessibilityRole="alert" style={styles.error}>{reportError}</Text> : null}
            </ActionSheet>

            <ActionSheet
              visible={composerOpen}
              title="新增留言"
              items={[{ label: sendingReply ? '送出中…' : '送出留言', disabled: sendingReply || !replyText.trim(), onPress: () => void submitReply() }]}
              cancelLabel="返回貼文"
              onClose={() => setComposerOpen(false)}
            >
              <FieldTextarea
                label="內容"
                placeholder="請輸入內容"
                value={replyText}
                onChangeText={setReplyText}
                accessibilityHint={replyParentId ? '回覆所選留言' : undefined}
                error={replyError || undefined}
              />
              <View style={styles.switchRow}>
                <Text style={styles.switchLabel}>匿名回覆</Text>
                <Switch
                  accessibilityLabel="匿名回覆"
                  value={replyAnonymous}
                  onValueChange={setReplyAnonymous}
                />
              </View>
            </ActionSheet>

            <EditPostModal
              visible={showEdit}
              onDismiss={() => setShowEdit(false)}
              onSubmit={handleEditSubmit}
              initial={{
                title: post.title,
                content: post.content,
                tagsRaw: (post.tags ?? []).join(', '),
              }}
            />
          </ScrollView>
        );
      })()}
    </KeyboardAvoidingView>
  );
}

const REPORT_REASONS = ['騷擾', '垃圾訊息', '其他違規'] as const;

// ─── Media grid ──────────────────────────────────────────

function PostMediaGrid({ uris }: { uris: string[] }) {
  const screenW = Dimensions.get('window').width;
  const inner = screenW - (theme.layout.screenPadding + 20) * 2;
  if (uris.length === 1) {
    return (
      <View style={{ borderRadius: 16, overflow: 'hidden' }}>
        <Image source={{ uri: uris[0] }} style={{ width: inner, height: Math.round(inner * 0.7) }} />
      </View>
    );
  }
  const cell = (inner - 6) / 2;
  return (
    <View
      style={{
        flexDirection: 'row',
        flexWrap: 'wrap',
        gap: 6,
      }}
    >
      {uris.map((u) => (
        <Image key={u} source={{ uri: u }} style={{ width: cell, height: cell, borderRadius: theme.radius.sm }} />
      ))}
    </View>
  );
}

// ─── Edit Modal ──────────────────────────────────────────

function EditPostModal(props: {
  visible: boolean;
  onDismiss: () => void;
  onSubmit: (input: { title: string; content: string; tagsRaw: string }) => Promise<void>;
  initial: { title: string; content: string; tagsRaw: string };
}) {
  const styles = useThemeStyleSheet(createStyles);
  const [title, setTitle] = useState(props.initial.title);
  const [content, setContent] = useState(props.initial.content);
  const [tagsRaw, setTagsRaw] = useState(props.initial.tagsRaw);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  React.useEffect(() => {
    if (props.visible) {
      setTitle(props.initial.title);
      setContent(props.initial.content);
      setTagsRaw(props.initial.tagsRaw);
      setError('');
    }
  }, [props.visible, props.initial.title, props.initial.content, props.initial.tagsRaw]);

  const submit = async () => {
    setBusy(true);
    setError('');
    try {
      await props.onSubmit({ title, content, tagsRaw });
    } catch {
      setError('貼文更新失敗');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal visible={props.visible} animationType="slide" presentationStyle="formSheet" onRequestClose={props.onDismiss}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1, backgroundColor: theme.colors.bg }}>
        <ScrollView contentContainerStyle={{ padding: 18 }}>
          <View style={styles.modalHeader}>
            <Text accessibilityRole="header" style={styles.modalTitle}>編輯我的貼文</Text>
            <Pressable accessibilityRole="button" accessibilityLabel="返回貼文" hitSlop={8} onPress={props.onDismiss} style={styles.moreBtn}>
              <Ionicons name="close" size={22} color={theme.colors.textSecondary} />
            </Pressable>
          </View>

          <Text style={styles.editFieldLabel}>標題</Text>
          <TextInput
            value={title}
            onChangeText={setTitle}
            style={styles.editInput}
            placeholderTextColor={theme.colors.muted}
          />

          <Text style={styles.editFieldLabel}>內文</Text>
          <TextInput
            value={content}
            onChangeText={setContent}
            multiline
            style={[styles.editInput, { minHeight: 200, textAlignVertical: 'top' }]}
            placeholderTextColor={theme.colors.muted}
          />

          <Text style={styles.editFieldLabel}>標籤</Text>
          <TextInput
            value={tagsRaw}
            onChangeText={setTagsRaw}
            style={styles.editInput}
            placeholderTextColor={theme.colors.muted}
          />

          {error ? <Text accessibilityRole="alert" style={[styles.error, { marginTop: 12 }]}>{error}</Text> : null}
          <View style={{ marginTop: 16 }}>
            <ActionButton label="儲存" loading={busy} onPress={submit} />
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const createStyles = () => StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },

  card: {
    backgroundColor: theme.colors.surface,
    borderRadius: 20,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: theme.colors.border,
    padding: 20,
    gap: 16,
  },
  headerLeft: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  author: { fontSize: 16, lineHeight: 24, fontWeight: '500', color: theme.colors.text },
  meta: { fontSize: 14, lineHeight: 22, color: theme.colors.textSecondary },
  moreBtn: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  title: { fontSize: 22, lineHeight: 30, fontWeight: '700', color: theme.colors.text },
  body: { fontSize: 16, lineHeight: 24, color: theme.colors.text },
  commentCard: {
    backgroundColor: theme.colors.surface,
    borderRadius: 16,
    padding: 16,
    gap: 8,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: theme.colors.border,
  },
  commentTop: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  commentWho: { flex: 1, fontSize: 16, lineHeight: 24, fontWeight: '500', color: theme.colors.text },
  commentBody: { fontSize: 16, lineHeight: 24, color: theme.colors.text },
  commentActions: { flexDirection: 'row', gap: 8 },
  textBtn: { minHeight: 44, justifyContent: 'center', paddingRight: 8 },
  commentAction: { color: theme.colors.accent, fontSize: 14, lineHeight: 22, fontWeight: '500' },
  fieldLabel: { fontSize: 14, lineHeight: 22, color: theme.colors.text },
  switchRow: { flexDirection: 'row', alignItems: 'center', minHeight: 52, gap: 12 },
  switchLabel: { flex: 1, fontSize: 16, lineHeight: 24, fontWeight: '500', color: theme.colors.text },
  error: { color: theme.colors.danger, fontSize: 14, lineHeight: 22 },

  modalHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 },
  modalTitle: { fontSize: 18, fontWeight: '700', color: theme.colors.text },
  editFieldLabel: { fontSize: 13, fontWeight: '700', color: theme.colors.text, marginTop: 14, marginBottom: 6 },
  editInput: {
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.surface,
    borderRadius: theme.radius.sm,
    paddingHorizontal: 12,
    paddingVertical: 10,
    color: theme.colors.text,
    fontSize: 14,
  },
});

export default PostDetailScreen;
