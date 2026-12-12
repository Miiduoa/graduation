/**
 * 出席紀錄 (Figma LA767 list + R820 summary; empty R821, error R824).
 * Only server-kept receipts count; a missing receipt reads 尚無簽到紀錄 and can be
 * appealed, it is never shown as attendance or absence.
 */
import React, { useEffect, useMemo, useState } from 'react';
import { RefreshControl, ScrollView, Text, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import type { StatusPillTone } from '@campus/shared/src/statusPill';
import { useAuth } from '../state/auth';
import { useSchool } from '../state/school';
import { theme } from '../ui/theme';
import { useThemeVersion } from '../ui/useThemeStyleSheet';
import { useTabBarContentBottomPadding } from '../ui/navigationTheme';
import {
  ActionButton,
  EntryGroup,
  EntryRow,
  PageTitle,
  SectionHeading,
  StatePanel,
  StatusPill,
  SummaryCard,
  kitSize,
  kitType,
} from '../ui/kit';
import { ActionPressable } from '../ui/interactive/ActionPressable';
import { safeNavigate } from '../utils/safeNavigate';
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
const statusTone: Record<AttendanceReceiptStatus, StatusPillTone> = {
  present: 'success',
  late: 'warning',
  absent: 'danger',
  excused: 'neutral',
  unconfirmed: 'warning',
  unavailable: 'neutral',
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

/** Time-only meta line: when the receipt was made, or the teacher's correction time. */
function historyRecordMeta(entry: AttendanceHistoryEntry): string | null {
  if (entry.source === 'manual') {
    const confirmedAt = entry.correctedAt ?? entry.checkedInAt;
    return confirmedAt ? `教師核定 ${formatTime(confirmedAt)}` : '教師更正';
  }
  if (entry.checkedInAt) {
    return `${entry.source === 'qr' ? '掃碼簽到' : '確認紀錄'} ${formatTime(entry.checkedInAt)}`;
  }
  return null;
}

export default function MyAttendanceHistoryScreen() {
  useThemeVersion();
  const navigation = useNavigation();
  const bottomPadding = useTabBarContentBottomPadding();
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
  const reload = () => setRevision((value) => value + 1);

  const appeal = (course: VerifiedCourseHistory, entry: AttendanceHistoryEntry) =>
    void safeNavigate(navigation, 'CourseAppeals', {
      courseName: course.courseName,
      category: 'attendance',
      sessionId: entry.sessionId,
      sessionDate: entry.startedAt?.toISOString(),
      recordedStatus: statusText[entry.status],
    });

  let body: React.ReactNode;
  if (!uid && !auth.loading) {
    body = <StatePanel kind="unavailable" title="請先登入校園帳號" />;
  } else if (!ready && !auth.loading) {
    body = (
      <StatePanel kind="unavailable" title="目前無法確認登入資格" message="請更新登入狀態" />
    );
  } else if (current.loading) {
    body = <StatePanel kind="loading" title="正在讀取出席紀錄…" />;
  } else if (current.error) {
    body = (
      <StatePanel
        kind="error"
        title="出席摘要尚未更新"
        primaryAction={{ label: '重新讀取', onPress: reload }}
      />
    );
  } else if (current.courses.length === 0) {
    body = (
      <StatePanel
        kind="empty"
        title="尚未取得出席資料"
        primaryAction={{ label: '返回課務', onPress: () => void safeNavigate(navigation, 'LearnHome') }}
      />
    );
  } else {
    const invalidCourses = current.courses.filter((course) => course.error).length;
    body = (
      <>
        <SummaryCard
          title="我的出席摘要"
          rows={[
            { label: '已確認出席', value: `${stats.confirmed} 次` },
            ...(stats.excused ? [{ label: '已核准請假', value: `${stats.excused} 次` }] : []),
            ...(stats.absent
              ? [{ label: '教師登記缺席', value: `${stats.absent} 次`, tone: 'danger' as const }]
              : []),
            ...(stats.unavailable || invalidCourses
              ? [{ label: '暫時無法核實', value: `${stats.unavailable} 場`, tone: 'warning' as const }]
              : []),
          ]}
          testID="attendance-summary"
        />
        <SectionHeading title="各課程紀錄" />
        <View style={{ gap: 12 }}>
          {current.courses.map((course) => {
            const isExpanded = expanded === course.courseId;
            return (
              <View
                key={course.courseId}
                style={{
                  backgroundColor: theme.colors.surface,
                  borderRadius: kitSize.cardRadius,
                  overflow: 'hidden',
                }}
              >
                <ActionPressable
                  accessibilityRole="button"
                  accessibilityLabel={`展開${course.courseName}點名紀錄`}
                  accessibilityState={{ expanded: isExpanded }}
                  onPress={() => {
                    setExpanded(isExpanded ? null : course.courseId);
                    setVisibleCount(8);
                  }}
                  pressScale={1}
                  style={{
                    minHeight: kitSize.entryRow,
                    paddingHorizontal: 20,
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 12,
                  }}
                >
                  <Text
                    style={{ ...kitType.label, color: theme.colors.text, flex: 1 }}
                    numberOfLines={2}
                  >
                    {course.courseName}
                  </Text>
                  {course.error ? <StatusPill label="無法讀取" tone="danger" /> : null}
                </ActionPressable>
                {isExpanded ? (
                  <View style={{ paddingHorizontal: 20, paddingBottom: 20, gap: 12 }}>
                    {course.sessions.length === 0 ? (
                      <Text style={{ ...kitType.small, color: theme.colors.textSecondary }}>
                        {course.error ? '這門課目前無法讀取' : '尚無正式點名場次'}
                      </Text>
                    ) : (
                      course.sessions.slice(0, visibleCount).map((entry) => {
                        const meta = historyRecordMeta(entry);
                        const appealable = entry.status === 'unconfirmed';
                        return (
                          <ActionPressable
                            key={entry.sessionId}
                            disabled={!appealable}
                            onPress={
                              appealable
                                ? () => {
                                    appeal(course, entry);
                                  }
                                : undefined
                            }
                            accessibilityRole={appealable ? 'button' : undefined}
                            accessibilityHint={appealable ? '提出出席申訴' : undefined}
                            pressScale={1}
                            style={{
                              flexDirection: 'row',
                              alignItems: 'center',
                              gap: 12,
                              minHeight: 44,
                            }}
                          >
                            <View style={{ flex: 1, gap: 2 }}>
                              <Text style={{ ...kitType.label, color: theme.colors.text }}>
                                {formatTime(entry.startedAt)}
                              </Text>
                              {meta ? (
                                <Text
                                  style={{ ...kitType.small, color: theme.colors.textSecondary }}
                                >
                                  {meta}
                                </Text>
                              ) : null}
                            </View>
                            <StatusPill
                              label={statusText[entry.status]}
                              tone={statusTone[entry.status]}
                            />
                          </ActionPressable>
                        );
                      })
                    )}
                    {course.sessions.length > visibleCount ? (
                      <ActionButton
                        label={`顯示更多紀錄（剩餘 ${course.sessions.length - visibleCount} 場）`}
                        variant="ghost"
                        onPress={() =>
                          setVisibleCount((count) => Math.min(count + 8, course.sessions.length))
                        }
                      />
                    ) : null}
                    <ActionButton
                      label="前往課堂簽到"
                      variant="secondary"
                      onPress={() =>
                        void safeNavigate(navigation, 'AttendanceMultiMethod', {
                          courseId: course.courseId,
                        })
                      }
                    />
                  </View>
                ) : null}
              </View>
            );
          })}
        </View>
      </>
    );
  }

  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: theme.colors.bg }}
      contentContainerStyle={{
        paddingHorizontal: theme.layout.screenHorizontalPadding,
        paddingTop: 20,
        paddingBottom: bottomPadding,
        gap: 16,
      }}
      accessibilityLabel="出席紀錄"
      refreshControl={
        <RefreshControl
          refreshing={current.loading && revision > 0}
          onRefresh={reload}
          tintColor={theme.colors.accent}
        />
      }
    >
      <PageTitle title="出席紀錄" />
      {body}
      <EntryGroup>
        <EntryRow
          name="請假"
          icon="calendar-clear-outline"
          onPress={() => void safeNavigate(navigation, 'LeaveRequest')}
        />
        <EntryRow
          name="申請進度"
          icon="document-text-outline"
          onPress={() => void safeNavigate(navigation, 'RequestProgress')}
        />
        <EntryRow
          name="課務申訴"
          icon="chatbox-ellipses-outline"
          onPress={() => void safeNavigate(navigation, 'CourseAppeals')}
        />
      </EntryGroup>
    </ScrollView>
  );
}
