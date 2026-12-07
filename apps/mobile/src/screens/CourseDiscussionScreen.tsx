/**
 * Course Discussion Screen — 課程討論串本地畫面
 *
 * 對應 TronClass endpoint：GET /courses/{id}/discussions  → tcFetchDiscussions
 *                          GET /courses/{id}/discussions/{did}/posts → tcFetchDiscussionPosts
 *                          POST /courses/{id}/discussions → tcCreateDiscussion (本檔新增)
 *
 * 使用真實資料；空資料時顯示空狀態而非 mock。
 */
import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  ScrollView,
  View,
  Text,
  TextInput,
  ActivityIndicator,
  RefreshControl,
  KeyboardAvoidingView,
  Platform,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';

import {
  tcFetchDiscussions,
  tcPostDiscussion,
  type TCDiscussion,
} from '../services/tronClassClient';
import { isDemoCourseId, demoFetchDiscussions } from '../data/demoCoursesAdapter';
import { isTronClassDataFetchEnabled } from '../services/tronClassDataEnabled';
import { theme } from '../ui/theme';
import { useThemeVersion } from '../ui/useThemeStyleSheet';
import { EmptyState } from '../ui/components';
import { ActionPressable } from '../ui/interactive/ActionPressable';
import { useHaptics } from '../ui/haptics';
import { FadeIn, motionPressScale, useAnimateNextLayout, useStagger } from '../ui/motion';
import { CoursePageSkeleton, StatusLine } from './detailParts';
import { useAuth } from '../state/auth';
import { emitDiscussionPosted, emitHelpRequested } from '../services/roleEventBus';
import {
  canRequestHelp,
  getDiscussionTargets,
  getHelpRequestTargets,
} from '../services/roleEventTargets';
import {
  CourseChipErrorBanner,
  CourseChipHeader,
  CourseDemoDataRibbon,
  courseChipScrollContentStyle,
} from '../ui/courseChipShell';
import { useNavigation } from '@react-navigation/native';
import { safeNavigate } from '../utils/safeNavigate';

type RouteProps = {
  route?: {
    params?: {
      groupId?: string;
      groupName?: string;
    };
  };
};

type PostNotice =
  | { tone: 'success'; text: string }
  | { tone: 'muted'; text: string }
  | { tone: 'danger'; text: string }
  | { tone: 'warning'; text: string };

export default function CourseDiscussionScreen(props: RouteProps) {
  useThemeVersion();
  const haptics = useHaptics();
  const animateNext = useAnimateNextLayout();
  const navigation = useNavigation<any>();
  const auth = useAuth();
  const groupName = props.route?.params?.groupName ?? '課程討論';
  const groupIdStr = props.route?.params?.groupId ?? '';
  const courseId = Number(groupIdStr.replace(/^tc:/, '')) || 0;
  // A real course with TronClass reading switched off reads back as an empty list;
  // say the discussion is not available here instead of "no threads".
  const lmsOff = !!courseId && !isDemoCourseId(courseId) && !isTronClassDataFetchEnabled();
  const canCompose = !!courseId && !lmsOff;

  const [threads, setThreads] = useState<TCDiscussion[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [composing, setComposing] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [newBody, setNewBody] = useState('');
  const [posting, setPosting] = useState(false);
  const [titleError, setTitleError] = useState(false);
  // Composer failures stay inside the composer; a confirmed post is reported above the list.
  const [composeNotice, setComposeNotice] = useState<PostNotice | null>(null);
  const [postedNotice, setPostedNotice] = useState<PostNotice | null>(null);
  const titleInputRef = useRef<TextInput>(null);

  /** Demo 模式下使用者在本機新增的討論串（依 courseId 分桶）；下拉重新整理時與 mock 合併，避免貼文被刷掉 */
  const demoUserThreadsByCourseRef = useRef<Map<number, TCDiscussion[]>>(new Map());

  const mergeDemoThreads = useCallback((cid: number, base: TCDiscussion[]) => {
    const userAdded = demoUserThreadsByCourseRef.current.get(cid) ?? [];
    const baseIds = new Set(base.map((b) => b.id));
    const extras = userAdded.filter((t) => !baseIds.has(t.id));
    return [...extras, ...base];
  }, []);

  const load = useCallback(async () => {
    setError(null);
    if (!courseId || lmsOff) {
      if (!courseId) setError('找不到這門課的討論，請從課程頁重新開啟。');
      setLoading(false);
      setRefreshing(false);
      return;
    }
    try {
      if (isDemoCourseId(courseId)) {
        // demo course → 直接用 mock data，不打 TronClass
        const base = demoFetchDiscussions(courseId) as TCDiscussion[];
        setThreads(mergeDemoThreads(courseId, base));
      } else {
        const data = await tcFetchDiscussions(courseId);
        setThreads(data);
      }
    } catch {
      // Do not guess the cause; the banner keeps a retry.
      setError('無法讀取討論串，請再試一次。');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [courseId, lmsOff, mergeDemoThreads]);

  useEffect(() => {
    load();
  }, [load]);

  const handlePost = useCallback(async () => {
    if (!newTitle.trim()) {
      setTitleError(true);
      haptics.warning();
      titleInputRef.current?.focus();
      return;
    }
    if (!courseId) return;
    haptics.commit();
    setTitleError(false);
    setComposeNotice(null);
    setPostedNotice(null);
    setPosting(true);
    try {
      if (isDemoCourseId(courseId)) {
        // demo course → 本地新增、不打後端
        const newId = Date.now();
        const newThread: TCDiscussion = {
          id: newId,
          course_id: courseId,
          title: newTitle.trim(),
          description: newBody.trim() || '剛剛建立的討論',
          post_count: 0,
          created_at: new Date().toISOString(),
          last_post_at: new Date().toISOString(),
          is_locked: false,
        };
        const prevUser = demoUserThreadsByCourseRef.current.get(courseId) ?? [];
        demoUserThreadsByCourseRef.current.set(courseId, [newThread, ...prevUser]);
        setThreads(mergeDemoThreads(courseId, demoFetchDiscussions(courseId) as TCDiscussion[]));
        try {
          const { onDiscussionPosted } = await import('../services/companionHooks');
          onDiscussionPosted({ threadId: String(newId) });
        } catch {
          /* swallow */
        }
        // ─ Demo：emit discussion_posted（依角色決定收件人，避免老師送給老師） ─
        try {
          const actorUid = auth.user?.uid ?? 'demo_student_kuchih';
          const actorName = auth.profile?.displayName ?? '顧晉瑋';
          const actorRole = auth.profile?.role ?? null;
          await emitDiscussionPosted({
            actorUid,
            actorName,
            targetUids: getDiscussionTargets(actorRole, actorUid),
            courseId,
            courseName: groupName ?? '課程',
            payload: {
              threadId: String(newId),
              threadTitle: newTitle.trim(),
              authorName: actorName,
              preview: (newBody.trim() || '').slice(0, 80),
            },
          });
          // 標題含問號 / 「為什麼」/「怎麼」/ HELP 標記 → 升級為 help_requested
          // 注意：教師 / TA 自己提問不會走 help_requested（targets 會排除自己）
          const looksLikeHelp = /[?？]|為什麼|怎麼|不會|不懂|help|HELP/i.test(
            newTitle + ' ' + newBody,
          );
          if (looksLikeHelp && canRequestHelp(actorRole)) {
            const helpTargets = getHelpRequestTargets(actorUid);
            if (helpTargets.length > 0) {
              await emitHelpRequested({
                actorUid,
                actorName,
                targetUids: helpTargets,
                courseId,
                courseName: groupName ?? '課程',
                payload: {
                  topic: newTitle.trim().slice(0, 40),
                  preview: (newBody.trim() || newTitle.trim()).slice(0, 120),
                  urgency: /緊急|急|要交|今天/i.test(newTitle + ' ' + newBody) ? 'high' : 'medium',
                },
              });
            }
          }
        } catch {
          /* swallow */
        }
        animateNext();
        setNewTitle('');
        setNewBody('');
        setComposing(false);
        // Demo threads live only in this session; say so instead of claiming it was published.
        setPostedNotice({
          tone: 'muted',
          text: '示範課程：討論只加在這台裝置上，不會送到校方系統。',
        });
        return;
      }

      const result = await tcPostDiscussion(courseId, {
        title: newTitle.trim(),
        content: newBody.trim(),
      });
      if (result?.success) {
        try {
          const { onDiscussionPosted } = await import('../services/companionHooks');
          onDiscussionPosted({ threadId: String(result.id ?? Date.now()) });
        } catch {
          /* swallow */
        }
        // The school system confirmed the post.
        haptics.success();
        animateNext();
        setNewTitle('');
        setNewBody('');
        setComposing(false);
        setPostedNotice({ tone: 'success', text: '討論已發布。' });
        await load();
      } else {
        haptics.warning();
        setComposeNotice({ tone: 'danger', text: '討論沒有發布，內容已保留，請再試一次。' });
      }
    } catch {
      // The request may or may not have reached the school system: keep the draft and ask to check.
      haptics.warning();
      setComposeNotice({
        tone: 'warning',
        text: '尚未確認討論是否已發布；內容已保留，請先下拉重新整理確認，再決定是否重送。',
      });
    } finally {
      setPosting(false);
    }
  }, [newTitle, newBody, courseId, load, mergeDemoThreads, haptics, animateNext]);

  const stagger = useStagger(!loading && threads.length > 0);

  if (loading) {
    return (
      <View style={{ flex: 1, backgroundColor: theme.colors.surfaceMuted }}>
        <CoursePageSkeleton label="正在讀取課程討論" groups={1} rows={4} leading={false} />
      </View>
    );
  }

  const inputStyle = {
    ...theme.typography.body,
    minHeight: 44,
    paddingHorizontal: theme.space.sm,
    paddingVertical: theme.space.sm,
    color: theme.colors.text,
  };

  return (
    <KeyboardAvoidingView
      style={{ flex: 1, backgroundColor: theme.colors.surfaceMuted }}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <ScrollView
        contentContainerStyle={courseChipScrollContentStyle(false)}
        accessibilityLabel="課程討論列表"
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            title="重新整理"
            tintColor={theme.colors.primary}
            accessibilityLabel="重新整理討論列表"
            onRefresh={() => {
              setRefreshing(true);
              load();
            }}
          />
        }
      >
        {isDemoCourseId(courseId) ? (
          <View
            style={{
              flexDirection: 'row',
              justifyContent: 'flex-end',
              marginBottom: theme.space.sm,
            }}
          >
            <CourseDemoDataRibbon />
          </View>
        ) : null}
        <CourseChipHeader
          emoji="💬"
          eyebrow="課程討論"
          title={groupName}
          // A failed first read has no count to report; "0 則" would read as "none".
          meta={
            (error && threads.length === 0) || lmsOff ? undefined : `討論串 ${threads.length} 則`
          }
        />

        {error ? (
          courseId ? (
            <CourseChipErrorBanner message={error} onRetry={() => load()} />
          ) : (
            // Retrying cannot find a course that was never passed in.
            <StatusLine tone="danger" style={{ marginTop: theme.space.md }}>
              {error}
            </StatusLine>
          )
        ) : null}

        {lmsOff ? (
          // No in-app link: this build also blocks opening TronClass pages.
          <StatusLine tone="muted" live={false} style={{ marginTop: theme.space.md }}>
            這個版本沒有讀取 TronClass 討論，請用瀏覽器到 TronClass 網站查看。
          </StatusLine>
        ) : null}

        {postedNotice && !composing ? (
          <StatusLine tone={postedNotice.tone} style={{ marginTop: theme.space.md }}>
            {postedNotice.text}
          </StatusLine>
        ) : null}

        {/* 新發文 */}
        {composing ? (
          <View
            style={{
              marginTop: theme.space.md,
              padding: theme.space.md,
              gap: theme.space.sm,
              backgroundColor: theme.colors.surface,
              borderRadius: theme.radius.lg,
              borderWidth: 1,
              borderColor: theme.colors.border,
            }}
          >
            <TextInput
              ref={titleInputRef}
              placeholder="想討論的問題（限 60 字）"
              placeholderTextColor={theme.colors.muted}
              accessibilityLabel="討論標題"
              accessibilityHint="限 60 字"
              maxLength={60}
              value={newTitle}
              editable={!posting}
              onChangeText={(value) => {
                setNewTitle(value);
                if (titleError && value.trim()) setTitleError(false);
              }}
              style={{
                ...inputStyle,
                fontWeight: '600',
                borderBottomWidth: 1,
                borderBottomColor: titleError ? theme.colors.danger : theme.colors.border,
              }}
            />
            {titleError ? <StatusLine tone="danger">請先輸入討論標題。</StatusLine> : null}
            <TextInput
              placeholder="補充內容（選填）"
              placeholderTextColor={theme.colors.muted}
              accessibilityLabel="討論內容"
              value={newBody}
              editable={!posting}
              onChangeText={setNewBody}
              multiline
              numberOfLines={4}
              style={{
                ...inputStyle,
                ...theme.typography.bodySmall,
                minHeight: 88,
                textAlignVertical: 'top',
              }}
            />
            {composeNotice ? (
              <StatusLine tone={composeNotice.tone}>{composeNotice.text}</StatusLine>
            ) : null}
            <View style={{ flexDirection: 'row', gap: theme.space.sm }}>
              <ActionPressable
                accessibilityRole="button"
                accessibilityLabel="取消發文"
                disabled={posting}
                onPress={() => {
                  if (!posting) {
                    animateNext();
                    setComposing(false);
                    setNewTitle('');
                    setNewBody('');
                    setTitleError(false);
                    setComposeNotice(null);
                  }
                }}
                style={({ pressed }) => ({
                  flex: 1,
                  minHeight: 44,
                  paddingHorizontal: theme.space.md,
                  borderRadius: theme.radius.md,
                  borderWidth: 1,
                  borderColor: theme.colors.border,
                  alignItems: 'center',
                  justifyContent: 'center',
                  backgroundColor: pressed ? theme.colors.surfaceInteractive : theme.colors.surface,
                })}
              >
                <Text style={{ ...theme.typography.label, color: theme.colors.textSecondary }}>
                  取消
                </Text>
              </ActionPressable>
              <ActionPressable
                accessibilityRole="button"
                accessibilityLabel={
                  posting ? '正在送出討論' : composeNotice ? '重新送出討論' : '送出討論'
                }
                accessibilityState={{ disabled: posting, busy: posting }}
                onPress={handlePost}
                disabled={posting}
                style={({ pressed }) => ({
                  flex: 1,
                  minHeight: 44,
                  paddingHorizontal: theme.space.md,
                  borderRadius: theme.radius.md,
                  backgroundColor: posting
                    ? theme.colors.disabledBg
                    : pressed
                      ? theme.colors.accentHover
                      : theme.colors.primary,
                  flexDirection: 'row',
                  gap: theme.space.sm,
                  alignItems: 'center',
                  justifyContent: 'center',
                })}
              >
                {posting ? (
                  <ActivityIndicator color={theme.colors.disabledText} size="small" />
                ) : null}
                <Text
                  style={{
                    ...theme.typography.label,
                    color: posting ? theme.colors.disabledText : theme.colors.onAccent,
                  }}
                >
                  {posting ? '正在送出…' : composeNotice ? '重新送出' : '送出討論'}
                </Text>
              </ActionPressable>
            </View>
          </View>
        ) : canCompose ? (
          <ActionPressable
            accessibilityRole="button"
            accessibilityLabel="發起新討論"
            onPress={() => {
              animateNext();
              setPostedNotice(null);
              setComposing(true);
            }}
            style={({ pressed }) => ({
              marginTop: theme.space.md,
              paddingHorizontal: theme.space.md,
              backgroundColor: pressed ? theme.colors.accentHover : theme.colors.primary,
              borderRadius: theme.radius.lg,
              flexDirection: 'row',
              alignItems: 'center',
              gap: theme.space.sm,
              justifyContent: 'center',
              minHeight: 48,
            })}
          >
            <Ionicons
              name="add-circle-outline"
              size={18}
              color={theme.colors.onAccent}
              accessible={false}
            />
            <Text style={{ ...theme.typography.label, color: theme.colors.onAccent }}>
              發起新討論
            </Text>
          </ActionPressable>
        ) : null}

        {/* 討論串列表 */}
        {lmsOff ? null : threads.length === 0 && !error ? (
          <EmptyState
            icon="chatbubbles-outline"
            title="還沒有討論串"
            subtitle="老師或同學發起討論後，會出現在這裡。"
            showCalmHero
          />
        ) : (
          threads.map((t, index) => {
            const slot = stagger(index);
            return (
              <FadeIn key={String(t.id)} delay={slot.delay} disabled={slot.disabled}>
                <ActionPressable
                  accessibilityRole="button"
                  accessibilityLabel={`討論：${t.title || '未命名'}${t.is_locked ? '，已鎖定' : ''}`}
                  pressScale={motionPressScale.card}
                  style={({ pressed }) => ({
                    marginTop: theme.space.md,
                    backgroundColor: pressed
                      ? theme.colors.surfaceInteractive
                      : theme.colors.surface,
                    borderRadius: theme.radius.lg,
                    padding: theme.space.md,
                    borderWidth: 1,
                    borderColor: theme.colors.border,
                  })}
                  onPress={() => {
                    safeNavigate(navigation, 'DiscussionThreadDetail', {
                      groupId: groupIdStr || `tc:${courseId}`,
                      groupName,
                      discussionId: t.id,
                      threadTitle: t.title || '討論串',
                    });
                  }}
                >
                  <Text
                    style={{
                      ...theme.typography.callout,
                      fontWeight: '600',
                      color: theme.colors.text,
                    }}
                  >
                    {t.title || '（未命名）'}
                  </Text>
                  {t.description ? (
                    <Text
                      style={{
                        ...theme.typography.footnote,
                        color: theme.colors.muted,
                        marginTop: theme.space.xs,
                      }}
                      numberOfLines={2}
                    >
                      {t.description}
                    </Text>
                  ) : null}
                  <View
                    style={{
                      flexDirection: 'row',
                      alignItems: 'center',
                      gap: theme.space.md,
                      marginTop: theme.space.sm,
                      flexWrap: 'wrap',
                    }}
                  >
                    <View
                      style={{ flexDirection: 'row', alignItems: 'center', gap: theme.space.xs }}
                    >
                      <Ionicons
                        name="chatbubble-outline"
                        size={12}
                        color={theme.colors.muted}
                        accessible={false}
                      />
                      <Text style={{ ...theme.typography.caption, color: theme.colors.muted }}>
                        {t.post_count} 則
                      </Text>
                    </View>
                    {t.last_post_at ? (
                      <Text style={{ ...theme.typography.caption, color: theme.colors.muted }}>
                        最後回覆 {new Date(t.last_post_at).toLocaleString('zh-TW')}
                      </Text>
                    ) : null}
                    {t.is_locked ? (
                      <View
                        style={{ flexDirection: 'row', alignItems: 'center', gap: theme.space.xs }}
                      >
                        <Ionicons
                          name="lock-closed-outline"
                          size={12}
                          color={theme.colors.danger}
                          accessible={false}
                        />
                        <Text style={{ ...theme.typography.caption, color: theme.colors.danger }}>
                          已鎖定
                        </Text>
                      </View>
                    ) : null}
                  </View>
                </ActionPressable>
              </FadeIn>
            );
          })
        )}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
