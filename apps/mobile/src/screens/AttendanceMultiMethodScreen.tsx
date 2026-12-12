/**
 * 課堂出席 (Figma LA177 list; empty / failed / not-enabled states LA564 / LA563 /
 * LA765 / LA766). Lists the course's attendance sessions; an open one leads to the
 * check-in screen (M13), a finished one to the attendance history.
 */
import React, { useEffect, useState } from 'react';
import { RefreshControl, ScrollView, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { listAttendanceSessions } from '../data/courseSpaceSource';
import { isDemoCourseId } from '../data/demoCoursesAdapter';
import type { AttendanceSession } from '../data/types';
import { useAuth } from '../state/auth';
import { useSchool } from '../state/school';
import { theme } from '../ui/theme';
import { useThemeVersion } from '../ui/useThemeStyleSheet';
import { useTabBarContentBottomPadding } from '../ui/navigationTheme';
import {
  ActionButton,
  PageTitle,
  SegmentedTabs,
  StatePanel,
  StatusPill,
  TaskCard,
} from '../ui/kit';
import { safeNavigate } from '../utils/safeNavigate';
import { parseSessionFocusId } from './sessionDeepLink';
import { formatClock, formatMonthDay } from './attendance/attendanceCopy';

type RouteProps = {
  route?: {
    params?: {
      sessionConfig?: { courseId?: string; sessionId?: string };
      courseId?: string;
      sessionId?: string;
    };
  };
};

type Filter = 'all' | 'active' | 'ended';
const FILTERS: ReadonlyArray<{ id: Filter; label: string }> = [
  { id: 'all', label: '全部' },
  { id: 'active', label: '進行中' },
  { id: 'ended', label: '已結束' },
];

export default function AttendanceMultiMethodScreen(props: RouteProps) {
  useThemeVersion();
  const navigation = useNavigation();
  const bottomPadding = useTabBarContentBottomPadding();
  const auth = useAuth();
  const { school } = useSchool();
  const params = props.route?.params;
  const courseId = params?.courseId ?? params?.sessionConfig?.courseId ?? '';
  const rawSessionId = params?.sessionId ?? params?.sessionConfig?.sessionId;
  const sessionId =
    parseSessionFocusId(params?.sessionId) ??
    parseSessionFocusId(params?.sessionConfig?.sessionId) ??
    '';
  const invalidSessionFocus =
    rawSessionId != null && String(rawSessionId).trim() !== '' && !sessionId;
  const userId = auth.user?.uid ?? '';
  const schoolId = school.id ?? auth.profile?.schoolId;
  const supportedCourse =
    !!courseId && courseId !== 'demo' && !courseId.startsWith('tc:') && !isDemoCourseId(courseId);
  const enabled =
    supportedCourse &&
    !!userId &&
    !!schoolId &&
    !auth.loading &&
    !auth.tokenExpired &&
    !auth.tokenError;
  const scope = JSON.stringify([userId, schoolId, courseId, sessionId, !!enabled]);
  const [revision, setRevision] = useState(0);
  const [filter, setFilter] = useState<Filter>('all');
  const [state, setState] = useState<{
    scope: string;
    user: typeof auth.user;
    loading: boolean;
    sessions: AttendanceSession[];
    error: boolean;
  }>({ scope, user: auth.user, loading: true, sessions: [], error: false });

  useEffect(() => {
    let cancelled = false;
    setState({ scope, user: auth.user, loading: !!enabled, sessions: [], error: false });
    if (!enabled) return;
    listAttendanceSessions(userId, courseId, schoolId).then(
      (sessions) => {
        if (!cancelled)
          setState({
            scope,
            user: auth.user,
            loading: false,
            sessions: sessions.filter(
              (session) => session.groupId === courseId && session.sourceSystem !== 'tronclass',
            ),
            error: false,
          });
      },
      () => {
        if (!cancelled)
          setState({ scope, user: auth.user, loading: false, sessions: [], error: true });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [scope, auth.user, enabled, userId, courseId, schoolId, revision]);

  const current = state.scope === scope && state.user === auth.user ? state : null;
  const sessions = current?.sessions ?? [];
  const loading = enabled && (!current || current.loading);
  const refresh = () => setRevision((value) => value + 1);
  // Only the focused session (or, without a focus, any open one) can lead to check-in.
  const canCheckIn = (session: AttendanceSession) =>
    session.active && (!sessionId || session.id === sessionId);
  const focusMissing =
    !!(sessionId || invalidSessionFocus) && !sessions.some((session) => canCheckIn(session));
  const visible = sessions.filter((session) =>
    filter === 'active' ? session.active : filter === 'ended' ? !session.active : true,
  );

  const openSession = (session: AttendanceSession) => {
    if (canCheckIn(session)) {
      safeNavigate(navigation, 'ClassCheckIn', {
        groupId: session.groupId,
        groupName: session.groupName,
        sessionId: session.id,
      });
    } else {
      safeNavigate(navigation, 'MyAttendanceHistory');
    }
  };

  let body: React.ReactNode;
  if (!userId && !auth.loading) {
    body = <StatePanel kind="unavailable" title="請先登入校園帳號" />;
  } else if (!supportedCourse) {
    body = (
      <StatePanel
        kind="unavailable"
        title="這個入口尚未開放簽到"
        primaryAction={{
          label: '返回課程',
          onPress: () => (navigation as { goBack?: () => void }).goBack?.(),
        }}
      />
    );
  } else if (loading) {
    body = <StatePanel kind="loading" title="正在確認課程與點名場次…" />;
  } else if (current?.error) {
    body = (
      <StatePanel
        kind="error"
        title="無法讀取點名紀錄"
        rows={[{ label: '狀態', value: '課程存取或簽到來源無法核對' }]}
        primaryAction={{ label: '重新讀取', onPress: refresh }}
      />
    );
  } else {
    body = (
      <>
        {focusMissing ? (
          <StatePanel
            kind="empty"
            title="找不到原點名場次"
            primaryAction={{
              label: '查看出席紀錄',
              onPress: () => void safeNavigate(navigation, 'MyAttendanceHistory'),
            }}
            secondaryAction={{ label: '更新目前課堂', onPress: refresh }}
          />
        ) : !sessions.some((session) => session.active) ? (
          <StatePanel kind="empty" title="目前沒有進行中的課堂" />
        ) : null}
        {sessions.length > 0 ? (
          <>
            <SegmentedTabs<Filter>
              tabs={[...FILTERS]}
              selected={filter}
              onSelect={setFilter}
              accessibilityLabel="篩選課堂出席"
              testID="attendance-filter"
            />
            <View style={{ gap: 12 }}>
              {visible.map((session) => {
                const started = session.startedAt?.getTime() ?? null;
                const title = [formatMonthDay(started), session.groupName].filter(Boolean).join(' ');
                const time = formatClock(started);
                const label = session.active ? '點名進行中' : '已結束';
                return (
                  <TaskCard
                    key={session.id}
                    title={title}
                    meta={time ?? undefined}
                    status={
                      <StatusPill label={label} tone={session.active ? ('brand' as const) : ('neutral' as const)} />
                    }
                    onPress={() => openSession(session)}
                    accessibilityLabel={[title, label, time].filter(Boolean).join('，')}
                    accessibilityHint={canCheckIn(session) ? '開啟課堂點名' : '查看出席紀錄'}
                    testID={`attendance-session-${session.id}`}
                  />
                );
              })}
              {visible.length === 0 ? (
                <StatePanel
                  kind="empty"
                  title={filter === 'active' ? '目前沒有進行中的課堂' : '目前沒有已結束的點名'}
                  variant="plain"
                />
              ) : null}
            </View>
          </>
        ) : null}
        <ActionButton label="更新紀錄" variant="secondary" onPress={refresh} />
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
      accessibilityLabel="課堂出席"
      refreshControl={
        <RefreshControl
          refreshing={loading && revision > 0}
          onRefresh={refresh}
          tintColor={theme.colors.accent}
        />
      }
    >
      <PageTitle title="課堂出席" />
      {body}
    </ScrollView>
  );
}
