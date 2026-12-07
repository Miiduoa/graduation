/**
 * My Quiz Scores Screen — 學生個人所有測驗成績總覽
 *
 * 跨所有課程列每份 quiz / exam 的：分數 / 滿分 / 提交時間 / 通過與否 / 加權佔比
 * 資料源：tcFetchCourses → 對每門課呼 tcFetchCourseExams → tcFetchExamSubmissions
 */
import React, { useEffect, useMemo, useState, useCallback } from 'react';
import { ScrollView, View, Text, RefreshControl, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useNavigation } from '@react-navigation/native';
import { safeNavigate } from '../utils/safeNavigate';
import { theme } from '../ui/theme';
import { useThemeVersion } from '../ui/useThemeStyleSheet';
import { ActionPressable } from '../ui/interactive/ActionPressable';
import { ErrorState } from '../ui/components';
import { useHaptics } from '../ui/haptics';
import { FadeIn, useStagger } from '../ui/motion';
import { CoursePageSkeleton, StatusLine } from './detailParts';

import {
  tcFetchCourses,
  tcFetchCourseExams,
  tcFetchExamSubmissions,
  type TCExamInfo,
} from '../services/tronClassClient';
import { isTronClassDataFetchEnabled } from '../services/tronClassDataEnabled';

interface ExamRow {
  courseName: string;
  courseId: number;
  exam: TCExamInfo;
  score: number | null;
  percentage: number | null;
  total: number | null;
  /** The submission read failed, so the score is unknown (not 未繳 or 待批改). */
  scoreUnknown: boolean;
}

export default function MyQuizScoresScreen() {
  useThemeVersion();
  const haptics = useHaptics();
  const navigation = useNavigation<any>();
  // With TronClass reading switched off the course list comes back empty; that is
  // "not available here", never "no scores yet".
  const lmsEnabled = isTronClassDataFetchEnabled();
  const [loading, setLoading] = useState(lmsEnabled);
  const [refreshing, setRefreshing] = useState(false);
  const [rows, setRows] = useState<ExamRow[]>([]);
  const [filter, setFilter] = useState<'all' | 'quiz' | 'exam'>('all');
  // A failed course list is an error with a retry, never "no scores".
  const [loadFailed, setLoadFailed] = useState(false);
  const [skippedCourses, setSkippedCourses] = useState(0);

  const load = useCallback(async () => {
    try {
      const courses = await tcFetchCourses();
      const collected: ExamRow[] = [];
      let skipped = 0;
      for (const c of courses) {
        try {
          const exams = await tcFetchCourseExams(c.id);
          for (const e of exams) {
            let scoreUnknown = false;
            const sub = await tcFetchExamSubmissions(e.id).catch(() => {
              scoreUnknown = true;
              return null;
            });
            const score = sub?.exam_final_score ?? sub?.exam_score ?? null;
            collected.push({
              courseName: c.name,
              courseId: c.id,
              exam: e,
              score,
              total: e.total_score,
              percentage:
                typeof score === 'number' && e.total_score ? (score / e.total_score) * 100 : null,
              scoreUnknown,
            });
          }
        } catch {
          /* 跳過該課，但要讓使用者知道清單不完整 */
          skipped += 1;
        }
      }
      if (courses.length > 0 && skipped === courses.length) {
        // Every course failed: that is a failed read, not "no scores yet".
        throw new Error('every course failed');
      }
      setRows(collected);
      setSkippedCourses(skipped);
      setLoadFailed(false);
    } catch {
      setLoadFailed(true);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    if (lmsEnabled) void load();
  }, [load, lmsEnabled]);

  const filtered = useMemo(() => {
    if (filter === 'all') return rows;
    return rows.filter((r) => r.exam.type === filter);
  }, [rows, filter]);

  const stats = useMemo(() => {
    const graded = filtered.filter((r) => r.percentage !== null);
    if (graded.length === 0) return { count: filtered.length, gradedCount: 0, avg: null };
    const avg = graded.reduce((acc, r) => acc + (r.percentage ?? 0), 0) / graded.length;
    return {
      count: filtered.length,
      gradedCount: graded.length,
      avg: Math.round(avg * 10) / 10,
    };
  }, [filtered]);

  const stagger = useStagger(!loading && filtered.length > 0);

  if (!lmsEnabled) {
    return (
      <View
        style={{
          flex: 1,
          backgroundColor: theme.colors.bg,
          gap: theme.space.sm,
          paddingHorizontal: theme.layout.screenHorizontalPadding,
          paddingVertical: theme.space.xl,
        }}
      >
        <Text
          accessibilityRole="header"
          style={{ ...theme.typography.headline, color: theme.colors.text }}
        >
          這個版本沒有讀取 TronClass 測驗成績
        </Text>
        {/* No in-app link: this build also blocks opening TronClass pages. */}
        <Text style={{ ...theme.typography.bodySmall, color: theme.colors.textSecondary }}>
          測驗成績請用瀏覽器到 TronClass 網站查看。
        </Text>
      </View>
    );
  }

  if (loading) {
    return (
      <View style={{ flex: 1, backgroundColor: theme.colors.bg }}>
        <CoursePageSkeleton label="正在讀取各課程的測驗成績" groups={2} rows={3} leading={false} />
      </View>
    );
  }

  if (loadFailed && rows.length === 0) {
    return (
      <View
        style={{
          flex: 1,
          justifyContent: 'center',
          backgroundColor: theme.colors.bg,
          paddingHorizontal: theme.layout.screenHorizontalPadding,
        }}
      >
        <ErrorState
          title="無法讀取測驗成績"
          subtitle="這次沒有取得課程清單。"
          hint=""
          actionText="重新讀取"
          onAction={() => {
            setLoading(true);
            void load();
          }}
        />
      </View>
    );
  }

  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: theme.colors.bg }}
      contentContainerStyle={{
        paddingHorizontal: theme.layout.screenHorizontalPadding,
        paddingTop: theme.space.md,
        paddingBottom: theme.space.xl,
      }}
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          tintColor={theme.colors.accent}
          onRefresh={() => {
            setRefreshing(true);
            load();
          }}
        />
      }
    >
      {/* 成績總覽 */}
      <View
        style={{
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
            ...theme.typography.caption,
            fontWeight: '600',
            color: theme.colors.textSecondary,
          }}
        >
          我的測驗成績總覽
        </Text>
        <View
          style={{
            flexDirection: 'row',
            justifyContent: 'space-between',
            alignItems: 'flex-end',
            marginTop: theme.space.sm,
          }}
        >
          <View>
            <Text
              style={{
                ...theme.typography.title1,
                color: theme.colors.text,
                fontVariant: ['tabular-nums'],
              }}
            >
              {stats.avg ?? '—'}
              {stats.avg !== null && (
                <Text style={{ ...theme.typography.bodySmall, color: theme.colors.textSecondary }}>
                  {' '}
                  分
                </Text>
              )}
            </Text>
            <Text style={{ ...theme.typography.caption, color: theme.colors.muted }}>
              平均（百分比）
            </Text>
          </View>
          <View style={{ alignItems: 'flex-end' }}>
            <Text
              style={{
                ...theme.typography.title2,
                color: theme.colors.text,
                fontVariant: ['tabular-nums'],
              }}
            >
              {stats.gradedCount} / {stats.count}
            </Text>
            <Text style={{ ...theme.typography.caption, color: theme.colors.muted }}>
              已批改 / 總數
            </Text>
          </View>
        </View>
      </View>

      {skippedCourses > 0 || loadFailed ? (
        <StatusLine tone="warning" style={{ marginTop: theme.space.md }}>
          {loadFailed
            ? '這次沒有更新成績，以下是上次讀到的紀錄；下拉可以重新讀取。'
            : `有 ${skippedCourses} 門課的測驗沒有讀到，清單可能不完整；下拉可以重新讀取。`}
        </StatusLine>
      ) : null}

      {/* 類型篩選 */}
      <View style={{ flexDirection: 'row', gap: theme.space.sm, marginTop: theme.space.md }}>
        {(['all', 'quiz', 'exam'] as const).map((f) => {
          const active = filter === f;
          return (
            <ActionPressable
              key={f}
              onPress={() => {
                if (active) return;
                haptics.selection();
                setFilter(f);
              }}
              accessibilityRole="button"
              accessibilityState={{ selected: active }}
              style={({ pressed }) => ({
                flex: 1,
                minHeight: 44,
                justifyContent: 'center',
                alignItems: 'center',
                borderRadius: theme.radius.md,
                backgroundColor: active
                  ? theme.colors.accent
                  : pressed
                    ? theme.colors.surfaceInteractive
                    : theme.colors.surface,
                borderWidth: 1,
                borderColor: active ? theme.colors.accent : theme.colors.border,
              })}
            >
              <Text
                style={{
                  ...theme.typography.footnote,
                  color: active ? theme.colors.onAccent : theme.colors.text,
                  fontWeight: active ? '700' : '600',
                }}
              >
                {f === 'all' ? '全部' : f === 'quiz' ? '小考' : '考試'}
              </Text>
            </ActionPressable>
          );
        })}
      </View>

      {/* 測驗紀錄列表 */}
      <Text
        accessibilityRole="header"
        style={{
          ...theme.typography.caption,
          marginTop: theme.space.lg,
          marginBottom: theme.space.sm,
          color: theme.colors.textSecondary,
          fontWeight: '600',
        }}
      >
        測驗紀錄（{filtered.length}）
      </Text>

      {filtered.length === 0 ? (
        <View
          style={{
            alignItems: 'center',
            paddingVertical: theme.space.xl,
            paddingHorizontal: theme.space.md,
            gap: theme.space.sm,
            borderTopWidth: StyleSheet.hairlineWidth,
            borderTopColor: theme.colors.separator,
          }}
        >
          <Ionicons
            name="document-text-outline"
            size={32}
            color={theme.colors.muted}
            accessible={false}
          />
          <Text
            style={{
              ...theme.typography.bodySmall,
              color: theme.colors.textSecondary,
              textAlign: 'center',
            }}
          >
            {skippedCourses > 0
              ? '讀到的課程裡還沒有這類測驗成績。'
              : filter === 'all'
                ? '還沒有測驗成績；教師發布後會出現在這裡。'
                : '這個類型還沒有測驗成績。'}
          </Text>
        </View>
      ) : (
        <View
          style={{
            backgroundColor: theme.colors.surface,
            borderRadius: theme.radius.lg,
            borderWidth: 1,
            borderColor: theme.colors.border,
            overflow: 'hidden',
          }}
        >
          {filtered.map((r, i) => {
            const pass = (r.percentage ?? 0) >= 60;
            const tone =
              r.percentage === null
                ? theme.colors.muted
                : pass
                  ? theme.colors.success
                  : theme.colors.danger;
            const slot = stagger(i);
            return (
              <FadeIn
                key={`${r.courseId}-${r.exam.id}`}
                delay={slot.delay}
                disabled={slot.disabled}
              >
                <ActionPressable
                  pressScale={1}
                  onPress={() =>
                    safeNavigate(
                      navigation,
                      'CourseModules',
                      {
                        groupId: String(r.courseId),
                        groupName: r.courseName,
                      },
                      { fallbackMessage: '即將跳到課程教材' },
                    )
                  }
                  accessibilityRole="button"
                  accessibilityHint="開啟這門課的教材"
                  style={({ pressed }) => ({
                    minHeight: 56,
                    padding: theme.space.md,
                    backgroundColor: pressed
                      ? theme.colors.surfaceInteractive
                      : theme.colors.surface,
                    borderTopWidth: i === 0 ? 0 : StyleSheet.hairlineWidth,
                    borderTopColor: theme.colors.separator,
                  })}
                >
                  <View
                    style={{
                      flexDirection: 'row',
                      justifyContent: 'space-between',
                      alignItems: 'flex-start',
                      gap: theme.space.md,
                    }}
                  >
                    <View style={{ flex: 1 }}>
                      <Text
                        style={{ ...theme.typography.label, color: theme.colors.text }}
                        numberOfLines={1}
                      >
                        {r.exam.title}
                      </Text>
                      <Text
                        style={{
                          ...theme.typography.caption,
                          color: theme.colors.textSecondary,
                          marginTop: theme.space.xxs,
                        }}
                      >
                        {r.courseName} · {r.exam.type === 'exam' ? '考試' : '小考'}
                      </Text>
                      {r.exam.end_time && (
                        <Text
                          style={{
                            ...theme.typography.caption,
                            color: theme.colors.muted,
                            marginTop: theme.space.xxs,
                          }}
                        >
                          截止 {new Date(r.exam.end_time).toLocaleString('zh-TW')}
                        </Text>
                      )}
                    </View>
                    <View style={{ alignItems: 'flex-end' }}>
                      {r.score !== null ? (
                        <>
                          <Text
                            style={{
                              ...theme.typography.title3,
                              color: tone,
                              fontVariant: ['tabular-nums'],
                            }}
                          >
                            {r.score}
                            {r.total ? (
                              <Text
                                style={{ ...theme.typography.caption, color: theme.colors.muted }}
                              >
                                {' '}
                                / {r.total}
                              </Text>
                            ) : null}
                          </Text>
                          {r.percentage !== null && (
                            <Text
                              style={{
                                ...theme.typography.caption,
                                color: tone,
                                fontWeight: '600',
                              }}
                            >
                              {Math.round(r.percentage)}%
                            </Text>
                          )}
                        </>
                      ) : (
                        <Text style={{ ...theme.typography.caption, color: theme.colors.muted }}>
                          {r.scoreUnknown ? '未取得' : r.exam.is_closed ? '未繳' : '待批改'}
                        </Text>
                      )}
                    </View>
                  </View>
                  {/* 進度條 */}
                  {r.percentage !== null && (
                    <View
                      style={{
                        marginTop: theme.space.sm,
                        height: 4,
                        backgroundColor: theme.colors.surface3,
                        borderRadius: theme.radius.xs,
                        overflow: 'hidden',
                      }}
                    >
                      <View
                        style={{
                          width: `${Math.min(100, r.percentage)}%`,
                          height: 4,
                          backgroundColor: tone,
                        }}
                      />
                    </View>
                  )}
                </ActionPressable>
              </FadeIn>
            );
          })}
        </View>
      )}
    </ScrollView>
  );
}
