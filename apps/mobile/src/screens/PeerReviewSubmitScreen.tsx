/**
 * Peer Review Submit Screen — 同儕互評本地化
 *
 * 學生在 APP 內看分配到的同儕作業 + 用 Rubric 打分 + 回饋 + 送出
 * 對應引擎：packages/shared/src/lms/rubricScoring
 * 對應端點：POST /courses/{id}/peer_reviews/{rid}/submissions
 */
import React, { useEffect, useState, useMemo, useCallback } from 'react';
import {
  ScrollView,
  View,
  Text,
  TextInput,
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  RefreshControl,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useNavigation } from '@react-navigation/native';
import { safeNavigate } from '../utils/safeNavigate';

import { evaluateRubric, type Rubric, type RubricScore } from '@campus/shared';
import { tcFetchPeerReviews, tcSubmitPeerReview } from '../services/tronClassClient';
import { isDemoCourseId, demoFetchPeerReviews } from '../data/demoCoursesAdapter';
import { theme } from '../ui/theme';
import { useThemeVersion } from '../ui/useThemeStyleSheet';
import { EmptyState, ErrorState } from '../ui/components';
import { ActionPressable } from '../ui/interactive/ActionPressable';
import { useHaptics } from '../ui/haptics';
import {
  CourseChipHeader,
  CourseDemoDataRibbon,
  courseChipScrollContentStyle,
} from '../ui/courseChipShell';
import { CoursePageSkeleton, StatusLine } from './detailParts';

type RouteProps = {
  route?: {
    params?: {
      reviewId?: string;
      assignmentTitle?: string;
      anonymousAuthor?: string;
      submissionContent?: string;
      submissionAttachments?: Array<{ name: string; url: string }>;
      rubric?: Rubric;
      courseId?: string;
    };
  };
};

const SAMPLE_RUBRIC: Rubric = {
  id: 'r_pr',
  title: '同儕互評 Rubric',
  criteria: [
    {
      id: 'c1',
      title: '論述清晰',
      weight: 35,
      levels: [
        { id: 'l4', label: '優', points: 4 },
        { id: 'l3', label: '良', points: 3 },
        { id: 'l2', label: '可', points: 2 },
        { id: 'l1', label: '差', points: 1 },
      ],
    },
    {
      id: 'c2',
      title: '證據充分',
      weight: 35,
      levels: [
        { id: 'l4', label: '優', points: 4 },
        { id: 'l3', label: '良', points: 3 },
        { id: 'l1', label: '差', points: 1 },
      ],
    },
    {
      id: 'c3',
      title: '創意與洞察',
      weight: 30,
      levels: [
        { id: 'l4', label: '優', points: 4 },
        { id: 'l2', label: '可', points: 2 },
      ],
    },
  ],
};

/**
 * The school system's rubric, only when it has the shape this screen scores and sends
 * (criteria with ids and point levels). Anything else is treated as "no rubric", so the
 * sample criteria are never sent in its place and a malformed one cannot crash the form.
 */
function usableRubric(value: unknown): Rubric | null {
  if (!value || typeof value !== 'object') return null;
  const criteria = (value as { criteria?: unknown }).criteria;
  if (!Array.isArray(criteria) || criteria.length === 0) return null;
  const valid = criteria.every((criterion) => {
    const c = criterion as Partial<Rubric['criteria'][number]> | null;
    return (
      !!c &&
      typeof c.id === 'string' &&
      typeof c.title === 'string' &&
      Array.isArray(c.levels) &&
      c.levels.length > 0 &&
      c.levels.every(
        (level) =>
          !!level &&
          typeof level.id === 'string' &&
          typeof level.label === 'string' &&
          Number.isFinite(level.points),
      )
    );
  });
  return valid ? (value as Rubric) : null;
}

export default function PeerReviewSubmitScreen(props: RouteProps) {
  useThemeVersion();
  const haptics = useHaptics();
  const navigation = useNavigation<any>();
  const passedAssignmentTitle = props.route?.params?.assignmentTitle ?? '同儕互評';
  const courseId = Number(String(props.route?.params?.courseId ?? '').replace(/^tc:/, '')) || 0;

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [availableReviews, setAvailableReviews] = useState<
    Awaited<ReturnType<typeof tcFetchPeerReviews>>
  >([]);
  const [activeReviewIdx, setActiveReviewIdx] = useState(0);
  // A failed read is an error with a retry, never "no review tasks".
  const [loadFailed, setLoadFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  const fetchReviewsData = useCallback(async () => {
    if (!courseId) return [] as Awaited<ReturnType<typeof tcFetchPeerReviews>>;
    if (isDemoCourseId(courseId)) {
      return demoFetchPeerReviews(courseId) as Awaited<ReturnType<typeof tcFetchPeerReviews>>;
    }
    return await tcFetchPeerReviews(courseId);
  }, [courseId]);

  // 拉該課程的互評任務
  useEffect(() => {
    let cancelled = false;
    (async () => {
      if (!courseId) {
        setLoading(false);
        return;
      }
      try {
        const list = await fetchReviewsData();
        if (!cancelled) {
          setAvailableReviews(list);
          setLoadFailed(false);
        }
      } catch {
        if (!cancelled) setLoadFailed(true);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [courseId, fetchReviewsData, attempt]);

  const onRefresh = useCallback(async () => {
    if (!courseId) return;
    setRefreshing(true);
    try {
      const list = await fetchReviewsData();
      setAvailableReviews(list);
      setLoadFailed(false);
    } catch {
      setLoadFailed(true);
    } finally {
      setRefreshing(false);
    }
  }, [courseId, fetchReviewsData]);

  // 當前要評的：優先看 route param > 線上拉的第一個
  const onlineReview = availableReviews[activeReviewIdx];
  const assignmentTitle = onlineReview?.assignment_title ?? passedAssignmentTitle;
  const anonymousAuthor =
    onlineReview?.target_anonymous_name ?? props.route?.params?.anonymousAuthor ?? '匿名同學';
  const submissionContent =
    props.route?.params?.submissionContent ??
    '這裡沒有對方的繳交內容，請到 TronClass 查看原始作業。';
  const submissionAttachments = props.route?.params?.submissionAttachments ?? [];
  const onlineRubric = usableRubric(onlineReview?.rubric);
  const rubric = onlineRubric ?? props.route?.params?.rubric ?? SAMPLE_RUBRIC;
  // Where the criteria on screen came from. Only a real review scored on its own rubric
  // can be sent; the built-in sample rubric and demo courses never leave the phone.
  const rubricSource: 'online' | 'route' | 'sample' = onlineRubric
    ? 'online'
    : props.route?.params?.rubric
      ? 'route'
      : 'sample';
  const demoCourse = isDemoCourseId(props.route?.params?.courseId);
  // A real review the school sent without criteria: say before any scoring that these are
  // sample criteria and nothing will be sent, instead of only after 送出.
  const sampleForRealReview = !!onlineReview && rubricSource === 'sample' && !demoCourse;
  const reviewId = String(onlineReview?.id ?? props.route?.params?.reviewId ?? '');

  const [scores, setScores] = useState<Record<string, string>>({});
  const [comments, setComments] = useState<Record<string, string>>({});
  const [overallFeedback, setOverallFeedback] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [notice, setNotice] = useState<{
    tone: 'danger' | 'warning' | 'muted';
    text: string;
  } | null>(null);

  // 切換不同 review 時清空輸入
  useEffect(() => {
    setScores({});
    setComments({});
    setOverallFeedback('');
    setSubmitted(false);
    setNotice(null);
  }, [activeReviewIdx]);

  const evaluation = useMemo(() => {
    const rs: RubricScore[] = Object.entries(scores)
      .filter(([, v]) => v)
      .map(([criterionId, levelId]) => ({
        criterionId,
        levelId,
        comment: comments[criterionId],
      }));
    return evaluateRubric(rubric, rs);
  }, [rubric, scores, comments]);

  const complete = rubric.criteria.every((c) => scores[c.id]);

  const handleSubmit = async () => {
    if (!complete) {
      haptics.warning();
      setNotice({ tone: 'danger', text: '每個評分項都要選一個等級才能送出。' });
      return;
    }
    const reviewIdNum = Number(String(reviewId).replace(/^tc:/, '')) || 0;
    const sendable = rubricSource !== 'sample' && !demoCourse && reviewIdNum > 0 && courseId > 0;
    if (!sendable) {
      // Nothing is sent from here (a sample or demo review, or one this screen cannot
      // write back), so it is neither a send nor a hand-in.
      const sampleOnly = demoCourse || (!onlineReview && rubricSource === 'sample');
      setNotice({
        tone: 'muted',
        text: sampleOnly
          ? '這是示範互評，評分沒有送到校方系統。'
          : rubricSource === 'sample'
            ? '評分沒有送出：校方系統沒有提供這份互評的評分標準，請到 TronClass 完成。'
            : '評分沒有送出：這份互評目前無法從 App 送到校方系統，請到 TronClass 完成。',
      });
      return;
    }
    haptics.commit();
    setNotice(null);
    setSubmitting(true);
    try {
      const result = await tcSubmitPeerReview(courseId, reviewIdNum, {
        scores,
        comments,
        overallFeedback,
        totalScore: evaluation.totalScore,
      });
      if (!result.success) {
        haptics.warning();
        setNotice({ tone: 'danger', text: '互評沒有送出，評分已保留，請再試一次。' });
        return;
      }
      // 記錄 companion signal
      try {
        const { onPeerReviewGiven } = await import('../services/companionHooks');
        onPeerReviewGiven({ submissionId: reviewId });
      } catch {
        /* swallow */
      }
      // The school system accepted the review.
      haptics.success();
      setSubmitted(true);
    } catch {
      haptics.warning();
      setNotice({
        tone: 'warning',
        text: '尚未確認互評已送出；評分已保留，請下拉重新整理確認後再決定是否重送。',
      });
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return (
      <View style={{ flex: 1, backgroundColor: theme.colors.surfaceMuted }}>
        <CoursePageSkeleton label="正在讀取互評任務" groups={3} rows={2} leading={false} />
      </View>
    );
  }

  if (loadFailed && availableReviews.length === 0 && !props.route?.params?.rubric) {
    return (
      <View
        style={{
          flex: 1,
          backgroundColor: theme.colors.surfaceMuted,
          paddingHorizontal: theme.layout.screenHorizontalPadding,
          justifyContent: 'center',
        }}
      >
        <ErrorState
          title="無法讀取互評任務"
          subtitle="這次沒有取得互評名單。"
          hint=""
          actionText="重新讀取"
          onAction={() => {
            setLoading(true);
            setAttempt((value) => value + 1);
          }}
        />
      </View>
    );
  }

  // 沒有線上互評任務 + 沒有傳入 reviewId → 顯示空狀態
  if (availableReviews.length === 0 && !props.route?.params?.rubric) {
    return (
      <View
        style={{
          flex: 1,
          backgroundColor: theme.colors.surfaceMuted,
          paddingHorizontal: theme.layout.screenHorizontalPadding,
          justifyContent: 'center',
          paddingBottom: theme.space.xl,
        }}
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
        <CourseChipHeader emoji="💯" eyebrow="同儕互評" title={passedAssignmentTitle} />
        <EmptyState
          icon="ribbon-outline"
          title="尚未有互評任務"
          subtitle="老師在 TronClass 發布並分配互評後，你評分的對象會出現在這裡。"
          showCalmHero
          actionText="返回上一頁"
          onAction={() => navigation.goBack()}
        />
      </View>
    );
  }

  return (
    <KeyboardAvoidingView
      style={{ flex: 1, backgroundColor: theme.colors.surfaceMuted }}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <ScrollView
        contentContainerStyle={courseChipScrollContentStyle()}
        accessibilityLabel="同儕互評表單"
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            title="重新整理"
            tintColor={theme.colors.primary}
            accessibilityLabel="重新整理同儕互評任務"
            onRefresh={onRefresh}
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
          emoji="💯"
          eyebrow="同儕互評"
          title={assignmentTitle}
          meta={`對象 · ${anonymousAuthor}`}
        />
        {availableReviews.length > 1 && (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            style={{ marginBottom: theme.space.md }}
          >
            {availableReviews.map((r, i) => (
              <ActionPressable
                key={String(r.id)}
                onPress={() => {
                  if (i === activeReviewIdx) return;
                  haptics.selection();
                  setActiveReviewIdx(i);
                }}
                accessibilityRole="button"
                accessibilityLabel={`互評第 ${i + 1} 份，${r.target_anonymous_name}${r.submitted ? '，已送出' : ''}`}
                accessibilityState={{ selected: i === activeReviewIdx }}
                style={{
                  paddingHorizontal: theme.space.md,
                  borderRadius: theme.radius.full,
                  backgroundColor:
                    i === activeReviewIdx ? theme.colors.primary : theme.colors.surface,
                  borderWidth: 1,
                  borderColor: i === activeReviewIdx ? theme.colors.primary : theme.colors.border,
                  marginRight: theme.space.sm,
                  minHeight: 44,
                  justifyContent: 'center',
                }}
              >
                <Text
                  style={{
                    ...theme.typography.footnote,
                    color: i === activeReviewIdx ? theme.colors.onAccent : theme.colors.text,
                  }}
                >
                  {i + 1}. {r.target_anonymous_name}
                  {r.submitted ? ' · 已送出' : ''}
                </Text>
              </ActionPressable>
            ))}
          </ScrollView>
        )}

        <View
          style={{
            marginTop: theme.space.sm,
            backgroundColor: theme.colors.infoSoft,
            borderRadius: theme.radius.lg,
            padding: theme.space.md,
            borderWidth: 1,
            borderColor: theme.colors.border,
          }}
        >
          <Text style={{ ...theme.typography.footnote, color: theme.colors.text }}>
            對方看不到你是誰；請給具體、有建設性的回饋。
          </Text>
        </View>
        {sampleForRealReview ? (
          <StatusLine tone="warning" live={false} style={{ marginTop: theme.space.sm }}>
            校方系統沒有提供這份互評的評分標準，以下是示範評分項，評分不會送出；請到 TronClass
            完成。
          </StatusLine>
        ) : null}

        {/* 同學的作業內容 */}
        <View
          style={{
            marginTop: theme.space.md,
            backgroundColor: theme.colors.surface,
            borderRadius: theme.radius.lg,
            padding: theme.space.md,
            borderWidth: 1,
            borderColor: theme.colors.border,
          }}
        >
          <Text
            accessibilityRole="header"
            style={{
              ...theme.typography.label,
              color: theme.colors.text,
              marginBottom: theme.space.sm,
            }}
          >
            對方的作業
          </Text>
          <Text style={{ ...theme.typography.footnote, color: theme.colors.textSecondary }}>
            {submissionContent}
          </Text>
          {submissionAttachments.map((att, i) => (
            <ActionPressable
              key={`att-${i}-${att.name}`}
              pressScale={1}
              accessibilityRole="button"
              accessibilityLabel={`開啟附件 ${att.name}`}
              style={({ pressed }) => ({
                flexDirection: 'row',
                alignItems: 'center',
                gap: theme.space.sm,
                paddingHorizontal: theme.space.sm,
                marginTop: theme.space.sm,
                backgroundColor: pressed ? theme.colors.surfaceInteractive : theme.colors.surface2,
                borderRadius: theme.radius.md,
                minHeight: 44,
              })}
              onPress={() =>
                safeNavigate(navigation, 'CourseMaterialViewer', {
                  url: att.url,
                  title: att.name,
                  kind: 'homework',
                })
              }
            >
              <Ionicons
                name="document-outline"
                size={16}
                color={theme.colors.muted}
                accessible={false}
              />
              <Text style={{ ...theme.typography.footnote, color: theme.colors.primary }}>
                {att.name}
              </Text>
            </ActionPressable>
          ))}
        </View>

        {/* Rubric 評分 */}
        <Text
          accessibilityRole="header"
          style={{ ...theme.typography.h3, marginTop: theme.space.lg, color: theme.colors.text }}
        >
          依評分規準打分
        </Text>
        {rubric.criteria.map((c) => (
          <View
            key={c.id}
            style={{
              marginTop: theme.space.md,
              backgroundColor: theme.colors.surface,
              borderRadius: theme.radius.lg,
              padding: theme.space.md,
              borderWidth: 1,
              borderColor: theme.colors.border,
            }}
          >
            <View
              style={{
                flexDirection: 'row',
                justifyContent: 'space-between',
                alignItems: 'center',
              }}
            >
              <Text style={{ ...theme.typography.label, color: theme.colors.text }}>{c.title}</Text>
              <Text style={{ ...theme.typography.caption, color: theme.colors.muted }}>
                權重 {c.weight}%
              </Text>
            </View>
            <View style={{ flexDirection: 'row', gap: theme.space.sm, marginTop: theme.space.sm }}>
              {c.levels.map((l) => (
                <ActionPressable
                  key={l.id}
                  disabled={submitted}
                  onPress={() => {
                    if (submitted || scores[c.id] === l.id) return;
                    haptics.selection();
                    setScores((s) => ({ ...s, [c.id]: l.id }));
                  }}
                  accessibilityRole="button"
                  accessibilityLabel={`${c.title}：${l.label}，${l.points} 分`}
                  accessibilityState={{ selected: scores[c.id] === l.id, disabled: submitted }}
                  style={({ pressed }) => ({
                    flex: 1,
                    padding: theme.space.sm,
                    borderRadius: theme.radius.md,
                    backgroundColor:
                      scores[c.id] === l.id
                        ? theme.colors.primary
                        : pressed
                          ? theme.colors.surfaceInteractive
                          : theme.colors.surface2,
                    alignItems: 'center',
                    minHeight: 44,
                    justifyContent: 'center',
                  })}
                >
                  <Text
                    style={{
                      ...theme.typography.label,
                      color: scores[c.id] === l.id ? theme.colors.onAccent : theme.colors.text,
                    }}
                  >
                    {l.label}
                  </Text>
                  <Text
                    style={{
                      ...theme.typography.caption,
                      color: scores[c.id] === l.id ? theme.colors.onAccent : theme.colors.muted,
                    }}
                  >
                    {l.points} 分
                  </Text>
                </ActionPressable>
              ))}
            </View>
            <TextInput
              value={comments[c.id] ?? ''}
              onChangeText={(t) => setComments((cs) => ({ ...cs, [c.id]: t }))}
              editable={!submitted}
              accessibilityLabel={`${c.title}的逐項回饋`}
              placeholder="這一項的具體回饋（選填）"
              placeholderTextColor={theme.colors.muted}
              style={{
                ...theme.typography.footnote,
                marginTop: theme.space.sm,
                backgroundColor: theme.colors.surfaceMuted,
                borderRadius: theme.radius.md,
                padding: theme.space.sm,
                borderWidth: 1,
                borderColor: theme.colors.border,
                minHeight: 50,
                textAlignVertical: 'top',
                color: theme.colors.text,
              }}
              multiline
            />
          </View>
        ))}

        {/* 即時預覽 */}
        {complete && (
          <View
            style={{
              marginTop: theme.space.md,
              padding: theme.space.md,
              backgroundColor: theme.colors.surface,
              borderRadius: theme.radius.lg,
              borderWidth: 1,
              borderColor: theme.colors.border,
            }}
          >
            <Text style={{ ...theme.typography.footnote, color: theme.colors.textSecondary }}>
              依目前選擇試算的總分
            </Text>
            <Text
              style={{
                ...theme.typography.title1,
                color: theme.colors.text,
                fontVariant: ['tabular-nums'],
              }}
            >
              {evaluation.totalScore} / 100
            </Text>
          </View>
        )}

        {/* 整體回饋 */}
        <Text
          style={{ ...theme.typography.label, marginTop: theme.space.md, color: theme.colors.text }}
        >
          整體回饋（匿名給對方）
        </Text>
        <TextInput
          value={overallFeedback}
          onChangeText={setOverallFeedback}
          editable={!submitted}
          accessibilityLabel="整體匿名回饋"
          placeholder="例如：你的論述很清晰，但建議補一個反例會更有說服力。"
          placeholderTextColor={theme.colors.muted}
          multiline
          style={{
            ...theme.typography.footnote,
            marginTop: theme.space.xs,
            backgroundColor: theme.colors.surface,
            borderRadius: theme.radius.md,
            padding: theme.space.sm,
            borderWidth: 1,
            borderColor: theme.colors.border,
            minHeight: 80,
            textAlignVertical: 'top',
            color: theme.colors.text,
          }}
        />

        {notice ? (
          <StatusLine tone={notice.tone} style={{ marginTop: theme.space.md }}>
            {notice.text}
          </StatusLine>
        ) : null}

        {submitted ? (
          <View
            style={{
              marginTop: theme.space.lg,
              padding: theme.space.md,
              gap: theme.space.sm,
              borderRadius: theme.radius.lg,
              backgroundColor: theme.colors.surface,
              borderWidth: 1,
              borderColor: theme.colors.border,
            }}
          >
            <StatusLine tone="success">
              {`互評已送出，總分 ${evaluation.totalScore} / 100；對方會看到匿名版本。`}
            </StatusLine>
            <ActionPressable
              accessibilityRole="button"
              onPress={() => navigation.goBack()}
              style={({ pressed }) => ({
                alignSelf: 'flex-start',
                minHeight: 44,
                paddingHorizontal: theme.space.md,
                justifyContent: 'center',
                borderRadius: theme.radius.md,
                borderWidth: 1,
                borderColor: theme.colors.border,
                backgroundColor: pressed ? theme.colors.surfaceInteractive : theme.colors.surface,
              })}
            >
              <Text style={{ ...theme.typography.label, color: theme.colors.text }}>完成</Text>
            </ActionPressable>
          </View>
        ) : null}

        {!submitted && (
          <ActionPressable
            onPress={handleSubmit}
            disabled={submitting || !complete}
            accessibilityRole="button"
            accessibilityLabel={complete ? '送出互評' : '送出互評（尚未完成評分）'}
            accessibilityState={{ disabled: submitting || !complete }}
            style={({ pressed }) => ({
              marginTop: theme.space.lg,
              paddingHorizontal: theme.space.md,
              borderRadius: theme.radius.lg,
              backgroundColor:
                !complete || submitting
                  ? theme.colors.disabledBg
                  : pressed
                    ? theme.colors.accentHover
                    : theme.colors.primary,
              flexDirection: 'row',
              gap: theme.space.sm,
              alignItems: 'center',
              minHeight: 52,
              justifyContent: 'center',
            })}
          >
            {submitting ? <ActivityIndicator color={theme.colors.disabledText} /> : null}
            <Text
              style={{
                ...theme.typography.body,
                fontWeight: '700',
                color: complete && !submitting ? theme.colors.onAccent : theme.colors.disabledText,
              }}
            >
              {submitting ? '正在送出…' : complete ? '送出互評' : '請先完成所有評分項'}
            </Text>
          </ActionPressable>
        )}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
