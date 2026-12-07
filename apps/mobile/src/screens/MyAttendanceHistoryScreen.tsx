import React, { useEffect, useMemo, useState } from 'react';
import { RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useNavigation } from '@react-navigation/native';
import { useAuth } from '../state/auth';
import { useSchool } from '../state/school';
import { theme } from '../ui/theme';
import { useThemeStyleSheet } from '../ui/useThemeStyleSheet';
import { courseChipScrollContentStyle } from '../ui/courseChipShell';
import { safeNavigate } from '../utils/safeNavigate';
import { ActionPressable } from '../ui/interactive/ActionPressable';
import { FadeIn, useAnimateNextLayout, useStagger } from '../ui/motion';
import { RowsSkeleton } from './campusServices/ServiceSkeletons';
import {
  loadMyVerifiedAttendanceHistory,
  summarizeVerifiedAttendance,
  type AttendanceReceiptStatus,
  type AttendanceHistoryEntry,
  type VerifiedCourseHistory,
} from '../services/verifiedAttendanceHistory';

type HistoryState = {
  scope: string;
  loading: boolean;
  courses: VerifiedCourseHistory[];
  error: boolean;
};

const statusText: Record<AttendanceReceiptStatus, string> = {
  present: '已確認簽到',
  late: '已記錄遲到',
  absent: '已登記缺席',
  excused: '已核准請假',
  unconfirmed: '尚無簽到紀錄',
  unavailable: '暫時無法核實',
};

function formatTime(date: Date | null): string {
  return date
    ? date.toLocaleString('zh-TW', {
        timeZone: 'Asia/Taipei',
        month: 'numeric',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      })
    : '時間待確認';
}

function historyRecordHint(entry: AttendanceHistoryEntry): string {
  const state = entry.active ? '進行中' : '已結束';
  if (entry.source === 'manual') {
    const confirmedAt = entry.correctedAt ?? entry.checkedInAt;
    return confirmedAt ? `${state} · 教師核定 ${formatTime(confirmedAt)}` : `${state} · 教師更正`;
  }
  if (entry.checkedInAt) {
    return `${state} · ${entry.source === 'qr' ? '掃碼簽到' : '確認紀錄'} ${formatTime(entry.checkedInAt)}`;
  }
  return state;
}

export default function MyAttendanceHistoryScreen() {
  const styles = useThemeStyleSheet(createStyles);
  const animateNext = useAnimateNextLayout();
  const navigation = useNavigation();
  const auth = useAuth();
  const { school } = useSchool();
  const uid = auth.user?.uid ?? '';
  const schoolId = school.id ?? auth.profile?.schoolId;
  const ready = !!uid && !!schoolId && !auth.loading && !auth.tokenExpired && !auth.tokenError;
  const scope = JSON.stringify([uid, schoolId, ready]);
  const [revision, setRevision] = useState(0);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [visibleCount, setVisibleCount] = useState(8);
  const [state, setState] = useState<HistoryState>({
    scope,
    loading: true,
    courses: [],
    error: false,
  });

  useEffect(() => {
    let disposed = false;
    setState({ scope, loading: ready, courses: [], error: false });
    setExpanded(null);
    setVisibleCount(8);
    if (!ready) return;
    Promise.resolve()
      .then(() => loadMyVerifiedAttendanceHistory(uid, schoolId))
      .then(
        (courses) => {
          if (!disposed) setState({ scope, loading: false, courses, error: false });
        },
        () => {
          if (!disposed) setState({ scope, loading: false, courses: [], error: true });
        },
      );
    return () => {
      disposed = true;
    };
  }, [scope, ready, uid, schoolId, revision]);

  const current =
    state.scope === scope ? state : { scope, loading: true, courses: [], error: false };
  const stats = useMemo(() => summarizeVerifiedAttendance(current.courses), [current.courses]);
  const invalidCourses = current.courses.filter((course) => course.error).length;
  const stagger = useStagger(!current.loading && current.courses.length > 0);
  const pressedRow = ({ pressed }: { pressed: boolean }) => [
    styles.courseTop,
    pressed && styles.rowPressed,
  ];
  const pressedButton = ({ pressed }: { pressed: boolean }) => [
    styles.secondaryButton,
    pressed && styles.rowPressed,
  ];

  return (
    <ScrollView
      style={styles.page}
      contentContainerStyle={courseChipScrollContentStyle()}
      accessibilityLabel="個人課堂點名紀錄"
      refreshControl={
        <RefreshControl
          refreshing={current.loading && revision > 0}
          onRefresh={() => setRevision((value) => value + 1)}
          tintColor={theme.colors.accent}
        />
      }
    >
      <View style={styles.content}>
        <View style={styles.heading} accessibilityRole="header">
          <Ionicons
            name="checkmark-done-outline"
            size={22}
            color={theme.colors.accent}
            accessible={false}
          />
          <View style={styles.headingText}>
            <Text style={styles.title}>我的課堂出席</Text>
            <Text style={styles.subtitle}>以課堂系統保存的個人紀錄為準</Text>
          </View>
        </View>

        {!uid && !auth.loading ? (
          <View style={styles.panel}>
            <Text style={styles.panelTitle}>請先登入校園帳號</Text>
            <Text style={styles.muted}>登入後才能確認屬於你的課程與簽到紀錄。</Text>
          </View>
        ) : !ready && !auth.loading ? (
          <View style={styles.panel}>
            <Text style={styles.panelTitle}>目前無法確認登入資格</Text>
            <Text style={styles.muted}>請更新登入狀態，再重新載入出席紀錄。</Text>
          </View>
        ) : current.loading ? (
          <RowsSkeleton label="正在向課堂系統核對紀錄" rows={4} inset={false} />
        ) : current.error ? (
          <View style={styles.panel}>
            <Text style={styles.panelTitle}>出席紀錄暫時無法讀取</Text>
            <Text style={styles.muted}>這次沒有讀到紀錄；未查到的資料不會被算成缺席。</Text>
            <ActionPressable
              accessibilityRole="button"
              style={pressedButton}
              onPress={() => setRevision((v) => v + 1)}
            >
              <Text style={styles.actionText}>重新載入</Text>
            </ActionPressable>
          </View>
        ) : (
          <>
            <View style={styles.summary}>
              <Text style={styles.summaryEyebrow}>已確認的簽到</Text>
              <Text style={styles.summaryValue}>
                {stats.confirmed}
                <Text style={styles.summaryUnit}> 次</Text>
              </Text>
              <Text style={styles.summaryDescription}>
                最近每門課最多 30 場點名 · 只有教師系統保存的紀錄會列為已簽到
              </Text>
              <View style={styles.metrics}>
                <View style={styles.metric}>
                  <Text style={styles.metricValue}>{stats.sessions}</Text>
                  <Text style={styles.metricLabel}>可查場次</Text>
                </View>
                <View style={styles.metric}>
                  <Text style={styles.metricValue}>{stats.unconfirmed}</Text>
                  <Text style={styles.metricLabel}>尚無紀錄</Text>
                </View>
                <View style={styles.metric}>
                  <Text style={styles.metricValue}>{stats.excused}</Text>
                  <Text style={styles.metricLabel}>已核假</Text>
                </View>
              </View>
            </View>
            {(stats.unavailable > 0 || invalidCourses > 0) && (
              <View style={styles.warningPanel}>
                <Ionicons
                  name="alert-circle-outline"
                  size={18}
                  color={theme.colors.warning}
                  accessible={false}
                />
                <Text style={styles.warningText}>
                  有 {stats.unavailable} 場點名、{invalidCourses}{' '}
                  門課暫時無法核實。下拉重新整理，不會推定為缺席。
                </Text>
              </View>
            )}
            {stats.absent > 0 && (
              <View style={styles.notePanel}>
                <Text style={styles.muted}>
                  教師已正式登記缺席：{stats.absent} 次。若有疑義請向授課教師申請更正。
                </Text>
              </View>
            )}
            <View style={styles.sectionHeading}>
              <Text style={styles.sectionTitle}>各課程紀錄</Text>
              <Text style={styles.sectionCaption}>{current.courses.length} 門課</Text>
            </View>
            {current.courses.length === 0 ? (
              <View style={styles.panel}>
                <Text style={styles.panelTitle}>目前沒有可驗證的課堂點名</Text>
                <Text style={styles.muted}>
                  這裡只顯示 nuni 正式課程的點名；外部 LMS 資料不會以範例取代。
                </Text>
              </View>
            ) : (
              <View style={styles.courseGroup}>
                {current.courses.map((course, courseIndex) => {
                  const complete = course.sessions.filter(
                    (row) => row.status === 'present' || row.status === 'late',
                  ).length;
                  const isExpanded = expanded === course.courseId;
                  const slot = stagger(courseIndex);
                  return (
                    <FadeIn
                      key={course.courseId}
                      delay={slot.delay}
                      disabled={slot.disabled}
                      style={[styles.courseCard, courseIndex > 0 && styles.courseDivider]}
                    >
                      {/* A full-width row: it only changes background when pressed. */}
                      <ActionPressable
                        pressScale={1}
                        accessibilityRole="button"
                        accessibilityLabel={`展開${course.courseName}點名紀錄`}
                        accessibilityState={{ expanded: isExpanded }}
                        style={pressedRow}
                        onPress={() => {
                          animateNext();
                          setExpanded(isExpanded ? null : course.courseId);
                          setVisibleCount(8);
                        }}
                      >
                        <View style={styles.courseTitleArea}>
                          <Text style={styles.courseName} numberOfLines={2}>
                            {course.courseName}
                          </Text>
                          <Text style={styles.courseSub}>
                            {course.error
                              ? '紀錄無法讀取'
                              : `已確認 ${complete} 次 · 最近 ${course.sessions.length} 場`}
                          </Text>
                        </View>
                        <Ionicons
                          name={isExpanded ? 'chevron-up' : 'chevron-down'}
                          size={20}
                          color={theme.colors.muted}
                          accessible={false}
                        />
                      </ActionPressable>
                      {isExpanded && (
                        <View style={styles.courseDetails}>
                          {course.sessions.length === 0 ? (
                            <Text style={styles.muted}>
                              {course.error
                                ? '這門課目前無法讀取，請稍後重試。'
                                : '尚無正式點名場次。'}
                            </Text>
                          ) : (
                            course.sessions.slice(0, visibleCount).map((entry) => {
                              const verified =
                                entry.status === 'present' || entry.status === 'late';
                              return (
                                <View key={entry.sessionId} style={styles.recordRow}>
                                  <View style={styles.recordMain}>
                                    <Text style={styles.recordDate}>
                                      {formatTime(entry.startedAt)}
                                    </Text>
                                    <Text style={styles.recordHint}>
                                      {historyRecordHint(entry)}
                                    </Text>
                                  </View>
                                  <Text
                                    style={[
                                      styles.recordStatus,
                                      verified
                                        ? styles.successText
                                        : entry.status === 'unconfirmed' ||
                                            entry.status === 'unavailable'
                                          ? styles.mutedText
                                          : styles.warningStatus,
                                    ]}
                                  >
                                    {statusText[entry.status]}
                                  </Text>
                                </View>
                              );
                            })
                          )}
                          {course.sessions.length > visibleCount && (
                            <ActionPressable
                              accessibilityRole="button"
                              style={pressedButton}
                              onPress={() => {
                                animateNext();
                                setVisibleCount((count) =>
                                  Math.min(count + 8, course.sessions.length),
                                );
                              }}
                            >
                              <Text style={styles.actionText}>
                                顯示更多紀錄（剩餘 {course.sessions.length - visibleCount} 場）
                              </Text>
                              <Ionicons
                                name="chevron-down-outline"
                                size={16}
                                color={theme.colors.accent}
                                accessible={false}
                              />
                            </ActionPressable>
                          )}
                          <ActionPressable
                            accessibilityRole="button"
                            style={pressedButton}
                            onPress={() =>
                              safeNavigate(navigation, 'AttendanceMultiMethod', {
                                courseId: course.courseId,
                              })
                            }
                          >
                            <Text style={styles.actionText}>前往課堂簽到</Text>
                            <Ionicons
                              name="arrow-forward"
                              size={17}
                              color={theme.colors.accent}
                              accessible={false}
                            />
                          </ActionPressable>
                        </View>
                      )}
                    </FadeIn>
                  );
                })}
              </View>
            )}
            <Text style={styles.footer}>
              {/* ui-copy-allow: official record */}「尚無紀錄」不是缺席；請假或外部教務資料以學校正式紀錄為準。
            </Text>
          </>
        )}
      </View>
    </ScrollView>
  );
}

const createStyles = () =>
  StyleSheet.create({
    page: { flex: 1, backgroundColor: theme.colors.bg },
    content: { gap: theme.space.md },
    heading: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: theme.space.sm,
      paddingVertical: theme.space.sm,
    },
    headingText: { flex: 1, gap: theme.space.xxs },
    title: { ...theme.typography.title2, color: theme.colors.text },
    subtitle: { ...theme.typography.footnote, color: theme.colors.textSecondary },
    summary: {
      paddingVertical: theme.space.md,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderColor: theme.colors.separator,
      gap: theme.space.xs,
    },
    summaryEyebrow: {
      ...theme.typography.footnote,
      fontWeight: '600',
      color: theme.colors.textSecondary,
    },
    summaryValue: {
      ...theme.typography.display,
      color: theme.colors.text,
      fontVariant: ['tabular-nums'],
    },
    summaryUnit: { ...theme.typography.body, fontWeight: '500', color: theme.colors.muted },
    summaryDescription: { ...theme.typography.caption, color: theme.colors.muted },
    metrics: {
      flexDirection: 'row',
      marginTop: theme.space.md,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: theme.colors.separator,
      paddingTop: theme.space.md,
    },
    metric: { flex: 1, alignItems: 'flex-start', gap: theme.space.xxs },
    metricValue: {
      ...theme.typography.title3,
      color: theme.colors.text,
      fontVariant: ['tabular-nums'],
    },
    metricLabel: { ...theme.typography.caption, color: theme.colors.textSecondary },
    panel: {
      paddingVertical: theme.space.md,
      gap: theme.space.sm,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderColor: theme.colors.separator,
    },
    panelTitle: { ...theme.typography.body, fontWeight: '700', color: theme.colors.text },
    muted: { ...theme.typography.footnote, color: theme.colors.muted },
    sectionHeading: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingTop: theme.space.sm,
    },
    sectionTitle: {
      ...theme.typography.h3,
      fontSize: theme.typography.body.fontSize,
      color: theme.colors.text,
    },
    sectionCaption: { ...theme.typography.caption, color: theme.colors.muted },
    courseGroup: {
      borderTopWidth: StyleSheet.hairlineWidth,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderColor: theme.colors.separator,
    },
    courseCard: { overflow: 'hidden' },
    courseDivider: {
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: theme.colors.separator,
    },
    courseTop: {
      paddingVertical: theme.space.md,
      flexDirection: 'row',
      alignItems: 'center',
      minHeight: 64,
      gap: theme.space.md,
    },
    rowPressed: { backgroundColor: theme.colors.surfaceInteractive },
    courseTitleArea: { flex: 1, gap: theme.space.xs },
    courseName: { ...theme.typography.body, fontWeight: '700', color: theme.colors.text },
    courseSub: { ...theme.typography.caption, color: theme.colors.muted },
    courseDetails: {
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: theme.colors.separator,
      paddingVertical: theme.space.sm,
      gap: theme.space.xs,
    },
    recordRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: theme.space.sm,
      paddingVertical: theme.space.sm,
      minHeight: 44,
    },
    recordMain: { flex: 1, gap: theme.space.xxs },
    recordDate: { ...theme.typography.footnote, fontWeight: '600', color: theme.colors.text },
    recordHint: { ...theme.typography.caption, color: theme.colors.muted },
    recordStatus: { ...theme.typography.caption, fontWeight: '600' },
    successText: { color: theme.colors.success },
    mutedText: { color: theme.colors.muted },
    warningStatus: { color: theme.colors.warning },
    secondaryButton: {
      marginTop: theme.space.sm,
      flexDirection: 'row',
      justifyContent: 'center',
      alignItems: 'center',
      gap: theme.space.sm,
      minHeight: 44,
      paddingHorizontal: theme.space.md,
      borderRadius: theme.radius.md,
      borderWidth: 1,
      borderColor: theme.colors.border,
    },
    actionText: { ...theme.typography.footnote, color: theme.colors.accent, fontWeight: '700' },
    warningPanel: {
      paddingVertical: theme.space.md,
      paddingLeft: theme.space.md,
      borderLeftWidth: 3,
      borderLeftColor: theme.colors.warning,
      flexDirection: 'row',
      gap: theme.space.sm,
      alignItems: 'flex-start',
    },
    warningText: { ...theme.typography.caption, flex: 1, color: theme.colors.text },
    notePanel: { paddingVertical: theme.space.xs },
    footer: {
      ...theme.typography.caption,
      color: theme.colors.muted,
      paddingVertical: theme.space.md,
    },
  });
