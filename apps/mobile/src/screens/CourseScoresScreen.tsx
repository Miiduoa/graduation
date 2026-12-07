/**
 * Course Scores Screen — 學生看「某一門課」的成績清單（直接走 TronClass）
 *
 * 不經過 AcademicScreen；LearnStack 外層以 courses.view 保護（職員仍可走課綱查詢等路徑）。從 TronClass 真實拉：
 *   - tcFetchSelfScore(courseId)：個人整體成績
 *   - tcFetchScoreItems(courseId)：每個評量項與加權
 *   - tcFetchHomeworkScores(courseId)：作業分數
 *   - tcFetchCourseExams(courseId) + tcFetchExamSubmissions：測驗分數
 */
import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { View, Text, ScrollView, RefreshControl } from 'react-native';

import { predictCurrent, commonTargets } from '@campus/shared';
import {
  tcBuildScoreUrl,
  tcBuildExamViewUrl,
  tcBuildFileViewUrl,
  tcFetchSelfScore,
  tcFetchScoreItems,
  tcFetchCourseExams,
  tcFetchExamSubmissions,
  tcFetchHomeworkActivities,
} from '../services/tronClassClient';
import { webBrowserOpenWithPuTronClassGate } from '../services/tronClassWebUiGate';
import { isTronClassDataFetchEnabled } from '../services/tronClassDataEnabled';
import { scoreRowsToPredictorItems } from '../services/gradePredictionFromScoreRows';
import {
  isDemoCourseId,
  demoFetchSelfScore,
  demoFetchScoreItems,
  demoFetchCourseExams,
  demoFetchExamSubmissions,
  demoFetchHomeworkActivities,
} from '../data/demoCoursesAdapter';
import { theme } from '../ui/theme';
import { useThemeVersion } from '../ui/useThemeStyleSheet';
import { EmptyState } from '../ui/components';
import { ActionPressable } from '../ui/interactive/ActionPressable';
import { FadeIn, useStagger } from '../ui/motion';
import {
  CourseChipErrorBanner,
  CourseChipHeader,
  CourseDemoDataRibbon,
  courseChipScrollContentStyle,
} from '../ui/courseChipShell';
import { CoursePageSkeleton, LearnMore, StatusLine } from './detailParts';

type RouteProps = {
  route?: {
    params?: {
      groupId?: string;
      groupName?: string;
      courseSpaceId?: string;
    };
  };
};

interface ScoreRow {
  id: string;
  title: string;
  category: 'homework' | 'exam' | 'quiz' | 'item';
  score: number | null;
  totalScore: number | null;
  weight: number | null;
  status: 'graded' | 'pending' | 'missing' | 'unknown';
}

export default function CourseScoresScreen(props: RouteProps) {
  useThemeVersion();
  const groupName = props.route?.params?.groupName ?? '課內成績';
  const groupIdStr = props.route?.params?.groupId ?? props.route?.params?.courseSpaceId ?? '';
  const courseId = Number(groupIdStr.replace(/^tc:/, '')) || 0;
  // A real course with TronClass reading switched off reads back as nothing; that is
  // "not available here", never "no scores yet".
  const lmsOff = !!courseId && !isDemoCourseId(courseId) && !isTronClassDataFetchEnabled();

  const [checkedAt, setCheckedAt] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selfScore, setSelfScore] = useState<unknown>(null);
  const [rows, setRows] = useState<ScoreRow[]>([]);

  const load = useCallback(async () => {
    setError(null);
    setCheckedAt(null);
    if (!courseId || lmsOff) {
      if (!courseId) setError('找不到這門課的成績，請從課程頁重新開啟。');
      setLoading(false);
      setRefreshing(false);
      return;
    }

    try {
      const failures: string[] = [];
      const useDemo = isDemoCourseId(courseId);
      const [self, items, exams, homeworks] = useDemo
        ? [
            demoFetchSelfScore(courseId),
            demoFetchScoreItems(courseId),
            demoFetchCourseExams(courseId),
            demoFetchHomeworkActivities(courseId),
          ]
        : await Promise.all([
            tcFetchSelfScore(courseId).catch(() => {
              failures.push('總成績');
              return null;
            }),
            tcFetchScoreItems(courseId).catch(() => {
              failures.push('評分項目');
              return [];
            }),
            tcFetchCourseExams(courseId).catch(() => {
              failures.push('測驗');
              return [];
            }),
            tcFetchHomeworkActivities(courseId).catch(() => {
              failures.push('作業');
              return [];
            }),
          ]);

      setSelfScore(self);

      const out: ScoreRow[] = [];

      // 作業分數
      for (const hw of homeworks) {
        const score = (hw as { student_score?: number | null }).student_score ?? null;
        out.push({
          id: `hw-${hw.id}`,
          title: hw.title ?? '作業',
          category: 'homework',
          score,
          totalScore: hw.total_score ?? null,
          weight: hw.weight ?? null,
          status: score !== null ? 'graded' : hw.submitted ? 'pending' : 'missing',
        });
      }

      // 測驗分數
      for (const e of exams) {
        let unavailable = false;
        const sub = useDemo
          ? demoFetchExamSubmissions(e.id)
          : await tcFetchExamSubmissions(e.id).catch(() => {
              unavailable = true;
              failures.push(e.title);
              return null;
            });
        const score = sub?.exam_final_score ?? sub?.exam_score ?? null;
        out.push({
          id: `exam-${e.id}`,
          title: e.title,
          category: e.type === 'exam' ? 'exam' : 'quiz',
          score,
          totalScore: e.total_score,
          weight: null,
          status: unavailable
            ? 'unknown'
            : score !== null
              ? 'graded'
              : e.submitted_times > 0
                ? 'pending'
                : 'missing',
        });
      }

      // 其他評分項目（從 scoreItems）
      for (const item of items) {
        const itemAny = item as Record<string, unknown>;
        const itemId = String(itemAny.id ?? '');
        // 已經有對應的 exam/hw 就跳過
        if (out.some((r) => r.id.endsWith(itemId))) continue;
        out.push({
          id: `item-${itemId}`,
          title: String(itemAny.title ?? itemAny.name ?? '評分項'),
          category: 'item',
          score: typeof itemAny.score === 'number' ? itemAny.score : null,
          totalScore: typeof itemAny.total_score === 'number' ? itemAny.total_score : null,
          weight: typeof itemAny.weight === 'number' ? itemAny.weight : null,
          status: typeof itemAny.score === 'number' ? 'graded' : 'pending',
        });
      }

      setRows(out);
      setCheckedAt(new Date().toISOString());
      if (failures.length) setError(`${failures.join('、')}尚未取得；完整進度未知，請重新整理。`);
    } catch {
      setSelfScore(null);
      setRows([]);
      // Do not show a raw exception; the banner keeps a retry.
      setError('無法讀取成績，請再試一次。');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [courseId, lmsOff]);

  useEffect(() => {
    load();
  }, [load]);

  const stats = useMemo(() => {
    const graded = rows.filter((r) => r.status === 'graded' && r.score !== null && r.totalScore);
    if (error || graded.length === 0)
      return { count: rows.length, gradedCount: graded.length, avgPct: null };
    const totalPct = graded.reduce((acc, r) => acc + (r.score! / r.totalScore!) * 100, 0);
    return {
      count: rows.length,
      gradedCount: graded.length,
      avgPct: Math.round((totalPct / graded.length) * 10) / 10,
    };
  }, [rows, error]);

  const gradeOutlook = useMemo(() => {
    if (rows.length === 0 || error) return null;
    const items = scoreRowsToPredictorItems(rows);
    if (items.length === 0) return null;
    const snapshot = predictCurrent(items);
    if (snapshot.totalWeight <= 0) return null;
    return { snapshot, targets: commonTargets(items) };
  }, [rows, error]);
  const stagger = useStagger(!loading && rows.length > 0);

  if (loading) {
    return (
      <View style={{ flex: 1, backgroundColor: theme.colors.surfaceMuted }}>
        <CoursePageSkeleton label="正在讀取課程成績" groups={2} rows={3} leading={false} />
      </View>
    );
  }

  if (lmsOff) {
    return (
      <ScrollView
        style={{ flex: 1, backgroundColor: theme.colors.surfaceMuted }}
        contentContainerStyle={courseChipScrollContentStyle()}
      >
        <CourseChipHeader emoji="" eyebrow="課內成績" title={groupName} />
        {/* No in-app link: this build also blocks opening TronClass pages. */}
        <StatusLine tone="muted" live={false}>
          這個版本沒有讀取 TronClass 成績，請用瀏覽器到 TronClass 網站查看。
        </StatusLine>
      </ScrollView>
    );
  }

  const weightedSelf =
    !error &&
    selfScore &&
    typeof selfScore === 'object' &&
    selfScore !== null &&
    typeof (selfScore as { final_score?: unknown }).final_score === 'number'
      ? `${(selfScore as { final_score: number }).final_score}`
      : null;

  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: theme.colors.surfaceMuted }}
      contentContainerStyle={courseChipScrollContentStyle()}
      accessibilityLabel="課內成績列表"
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          title="重新整理"
          tintColor={theme.colors.primary}
          accessibilityLabel="重新整理課內成績"
          onRefresh={() => {
            setRefreshing(true);
            load();
          }}
        />
      }
    >
      {isDemoCourseId(courseId) ? (
        <View
          style={{ flexDirection: 'row', justifyContent: 'flex-end', marginBottom: theme.space.sm }}
        >
          <CourseDemoDataRibbon />
        </View>
      ) : null}
      <CourseChipHeader
        emoji=""
        eyebrow="課內成績"
        title={groupName}
        meta={
          weightedSelf !== null
            ? `系統試算總分 ${weightedSelf}（僅供參考） · 評分項目 ${stats.count}`
            : `評分項目 ${stats.count}`
        }
      />

      <View style={{ gap: theme.space.xs, marginBottom: theme.space.md }}>
        {/* Source, read time and "average is not the term total" stay visible. */}
        <Text style={{ ...theme.typography.footnote, color: theme.colors.muted }}>
          來源：{isDemoCourseId(courseId) ? '示範資料' : '校方正式（TronClass）'} · 本次讀取：
          {checkedAt
            ? new Date(checkedAt).toLocaleString('zh-TW', { timeZone: 'Asia/Taipei' })
            : '尚未確認'}
          ；項目平均不等於學期總分。
        </Text>
        <LearnMore topic="平均怎麼算">
          <Text style={{ ...theme.typography.footnote, color: theme.colors.muted }}>
            平均＝各已批改項目的得分百分比總和 ÷ 已批改項目數；待評與未取得的項目不換算成零分。
          </Text>
        </LearnMore>
      </View>
      {/* 頂部統計 */}
      <View
        style={{
          backgroundColor: theme.colors.primary,
          borderRadius: theme.radius.lg,
          padding: theme.space.lg,
        }}
      >
        <Text
          accessibilityRole="header"
          style={{ ...theme.typography.footnote, color: theme.colors.onAccent }}
        >
          已批改表現快照
        </Text>
        <View
          style={{
            flexDirection: 'row',
            justifyContent: 'space-between',
            marginTop: theme.space.sm,
          }}
        >
          <View>
            <Text
              style={{
                ...theme.typography.title1,
                color: theme.colors.onAccent,
                fontVariant: ['tabular-nums'],
              }}
            >
              {stats.avgPct ?? '—'}
              {stats.avgPct !== null && <Text style={theme.typography.bodySmall}>%</Text>}
            </Text>
            <Text style={{ ...theme.typography.caption, color: theme.colors.onAccent }}>
              已批改項目平均
            </Text>
          </View>
          <View style={{ alignItems: 'flex-end' }}>
            <Text
              style={{
                ...theme.typography.title2,
                color: theme.colors.onAccent,
                fontVariant: ['tabular-nums'],
              }}
            >
              {error ? '未知' : `${stats.gradedCount} / ${stats.count}`}
            </Text>
            <Text style={{ ...theme.typography.caption, color: theme.colors.onAccent }}>
              已批改 / 總項
            </Text>
          </View>
        </View>
      </View>

      {gradeOutlook ? (
        <View
          style={{
            marginTop: theme.space.md,
            backgroundColor: theme.colors.surface,
            borderRadius: theme.radius.lg,
            padding: theme.space.lg,
            borderWidth: 1,
            borderColor: theme.colors.border,
            gap: theme.space.sm,
          }}
          accessibilityRole="summary"
          accessibilityLabel="依加權試算的可能成績、樂觀與悲觀範圍"
        >
          <Text
            accessibilityRole="header"
            style={{ ...theme.typography.h3, color: theme.colors.text }}
          >
            加權成績預估（試算）
          </Text>
          <Text style={{ ...theme.typography.footnote, color: theme.colors.muted }}>
            {/* ui-copy-allow: official record */}依目前同步的權重與批改狀態推估；與校方系統不同時，以校方系統為準。
          </Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: theme.space.md }}>
            <View style={{ minWidth: '45%', flex: 1 }}>
              <Text style={{ ...theme.typography.caption, color: theme.colors.muted }}>
                可能情境
              </Text>
              <Text
                style={{
                  ...theme.typography.title2,
                  color: theme.colors.primary,
                  fontVariant: ['tabular-nums'],
                }}
              >
                {gradeOutlook.snapshot.likelyCase !== null
                  ? `${gradeOutlook.snapshot.likelyCase}%`
                  : '—'}
              </Text>
              {gradeOutlook.snapshot.letterGrade ? (
                <Text style={{ ...theme.typography.caption, color: theme.colors.muted }}>
                  參考等第 {gradeOutlook.snapshot.letterGrade}
                </Text>
              ) : null}
            </View>
            <View style={{ minWidth: '45%', flex: 1 }}>
              <Text style={{ ...theme.typography.caption, color: theme.colors.muted }}>
                成績區間（加權）
              </Text>
              <Text
                style={{
                  ...theme.typography.body,
                  fontWeight: '700',
                  color: theme.colors.text,
                  fontVariant: ['tabular-nums'],
                }}
              >
                {gradeOutlook.snapshot.worstCase}% — {gradeOutlook.snapshot.bestCase}%
              </Text>
              <Text style={{ ...theme.typography.caption, color: theme.colors.muted }}>
                悲觀 · 樂觀
              </Text>
            </View>
          </View>
          <Text
            style={{
              ...theme.typography.footnote,
              fontWeight: '700',
              color: theme.colors.text,
              marginTop: theme.space.xs,
            }}
          >
            常見目標門檻（未批改項目平均需）
          </Text>
          {gradeOutlook.targets.map(({ target, result }) => (
            <View
              key={target}
              style={{
                flexDirection: 'row',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: theme.space.sm,
                paddingVertical: theme.space.sm,
                borderTopWidth: 1,
                borderTopColor: theme.colors.separator,
              }}
            >
              <Text style={{ ...theme.typography.footnote, color: theme.colors.text }}>
                總成績 {target}%
              </Text>
              <Text
                style={{
                  ...theme.typography.footnote,
                  color: theme.colors.muted,
                  flex: 1,
                  textAlign: 'right',
                }}
              >
                {result.requiredAveragePercent !== null
                  ? `均標 ${result.requiredAveragePercent}% · ${feasibilityLabelZh(result.feasibility)}`
                  : result.explanation}
              </Text>
            </View>
          ))}
        </View>
      ) : null}

      {error ? <CourseChipErrorBanner message={error} onRetry={() => load()} /> : null}

      {rows.length === 0 && !error ? (
        <EmptyState
          icon="stats-chart-outline"
          title="還沒有成績"
          subtitle="教師批改並發布評分項目後，分數會出現在這裡。"
          showCalmHero
        />
      ) : (
        rows.map((r, index) => {
          const slot = stagger(index);
          const pct = r.score !== null && r.totalScore ? (r.score / r.totalScore) * 100 : null;
          const tone =
            r.status === 'graded'
              ? pct !== null && pct >= 60
                ? theme.colors.success
                : theme.colors.danger
              : r.status === 'pending'
                ? theme.colors.muted
                : theme.colors.danger;
          const catLabel =
            r.category === 'homework'
              ? '作業'
              : r.category === 'exam'
                ? '考試'
                : r.category === 'quiz'
                  ? '小考'
                  : '評量項';
          return (
            <FadeIn
              key={r.id}
              delay={slot.delay}
              disabled={slot.disabled}
              style={{
                marginTop: theme.space.sm,
                backgroundColor: theme.colors.surface,
                borderRadius: theme.radius.lg,
                padding: theme.space.md,
                borderLeftWidth: 4,
                borderLeftColor: tone,
                borderWidth: 1,
                borderColor: theme.colors.border,
              }}
            >
              <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                <View style={{ flex: 1 }}>
                  <Text
                    style={{ ...theme.typography.label, color: theme.colors.text }}
                    numberOfLines={1}
                  >
                    {r.title}
                  </Text>
                  <View
                    style={{ flexDirection: 'row', gap: theme.space.sm, marginTop: theme.space.xs }}
                  >
                    <Text style={{ ...theme.typography.caption, color: theme.colors.muted }}>
                      {catLabel}
                    </Text>
                    {r.weight !== null && (
                      <Text style={{ ...theme.typography.caption, color: theme.colors.muted }}>
                        權重 {r.weight}%
                      </Text>
                    )}
                  </View>
                </View>
                <View style={{ alignItems: 'flex-end' }}>
                  {r.score !== null ? (
                    <>
                      <Text
                        style={{
                          ...theme.typography.title2,
                          color: tone,
                          fontVariant: ['tabular-nums'],
                        }}
                      >
                        {r.score}
                        {r.totalScore ? (
                          <Text style={theme.typography.caption}> / {r.totalScore}</Text>
                        ) : null}
                      </Text>
                      {pct !== null && (
                        <Text style={{ ...theme.typography.caption, color: tone }}>
                          {Math.round(pct)}%
                        </Text>
                      )}
                    </>
                  ) : (
                    <Text style={{ ...theme.typography.footnote, color: theme.colors.muted }}>
                      {r.status === 'unknown'
                        ? '未知（尚未取得）'
                        : r.status === 'pending'
                          ? '待批改'
                          : '未繳交'}
                    </Text>
                  )}
                </View>
              </View>
              {/* Opens the school system outside the app, so it carries ↗. */}
              <ActionPressable
                accessibilityRole="link"
                accessibilityLabel="查看原始紀錄，更新時間未知"
                accessibilityHint="在瀏覽器開啟"
                pressScale={1}
                onPress={() => {
                  const id = Number(r.id.replace(/^(hw|exam|item)-/, ''));
                  const url =
                    r.category === 'homework'
                      ? tcBuildFileViewUrl(courseId, id)
                      : r.category === 'exam' || r.category === 'quiz'
                        ? tcBuildExamViewUrl(courseId, id)
                        : tcBuildScoreUrl(courseId);
                  void webBrowserOpenWithPuTronClassGate(url);
                }}
                style={({ pressed }) => ({
                  alignSelf: 'flex-start',
                  minHeight: 44,
                  justifyContent: 'center',
                  marginTop: theme.space.xs,
                  paddingHorizontal: theme.space.xs,
                  marginHorizontal: -theme.space.xs,
                  borderRadius: theme.radius.sm,
                  backgroundColor: pressed ? theme.colors.surfaceInteractive : 'transparent',
                })}
              >
                <Text style={{ ...theme.typography.footnote, color: theme.colors.primary }}>
                  查看原始紀錄 · 更新時間：未知 ↗
                </Text>
              </ActionPressable>
              {pct !== null && (
                <View
                  style={{
                    marginTop: theme.space.xs,
                    height: 4,
                    backgroundColor: theme.colors.border,
                    borderRadius: theme.radius.xs,
                    overflow: 'hidden',
                  }}
                >
                  <View
                    style={{
                      width: `${Math.min(100, pct)}%`,
                      height: 4,
                      backgroundColor: tone,
                    }}
                  />
                </View>
              )}
            </FadeIn>
          );
        })
      )}
    </ScrollView>
  );
}

function feasibilityLabelZh(f: 'easy' | 'doable' | 'hard' | 'impossible'): string {
  switch (f) {
    case 'easy':
      return '壓力低';
    case 'doable':
      return '合理';
    case 'hard':
      return '偏高';
    case 'impossible':
      return '不可達';
    default:
      return f;
  }
}
