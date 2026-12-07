import React, { useEffect, useState } from 'react';
import { RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useNavigation } from '@react-navigation/native';
import { listAttendanceSessions } from '../data/courseSpaceSource';
import { isDemoCourseId } from '../data/demoCoursesAdapter';
import type { AttendanceSession } from '../data/types';
import { useAuth } from '../state/auth';
import { useSchool } from '../state/school';
import { Button, Card } from '../ui/components';
import { FadeIn } from '../ui/motion';
import { CardListSkeleton } from './campusServices/ServiceSkeletons';
import { LearnMore } from './detailParts';
import { courseChipScrollContentStyle } from '../ui/courseChipShell';
import { theme } from '../ui/theme';
import { useThemeVersion } from '../ui/useThemeStyleSheet';
import { safeNavigate } from '../utils/safeNavigate';
import { SESSION_FOCUS_MISSING, parseSessionFocusId } from './sessionDeepLink';

type RouteProps = {
  route?: {
    params?: {
      sessionConfig?: { courseId?: string; sessionId?: string };
      courseId?: string;
      sessionId?: string;
    };
  };
};

export default function AttendanceMultiMethodScreen(props: RouteProps) {
  useThemeVersion();
  const navigation = useNavigation();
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
  const requestedSession = sessionId
    ? sessions.find((session) => session.id === sessionId && session.active)
    : undefined;
  const activeSessions = sessionId
    ? requestedSession
      ? [requestedSession]
      : []
    : sessions.filter((session) => session.active).slice(0, 1);
  const loading = enabled && (!current || current.loading);
  const refresh = () => setRevision((value) => value + 1);

  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: theme.colors.bg }}
      // A course sub-page: its own bottom margin, no tab-bar clearance.
      contentContainerStyle={courseChipScrollContentStyle()}
      accessibilityLabel="課堂簽到與點名紀錄"
      refreshControl={
        <RefreshControl
          refreshing={loading && revision > 0}
          onRefresh={refresh}
          tintColor={theme.colors.accent}
        />
      }
    >
      <View style={{ gap: theme.space.md }}>
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: theme.space.md - theme.space.xs,
          }}
        >
          <Ionicons
            name="qr-code-outline"
            color={theme.colors.accent}
            size={22}
            accessible={false}
          />
          <View style={{ flex: 1 }}>
            <Text
              accessibilityRole="header"
              style={{ ...theme.typography.title2, color: theme.colors.text }}
            >
              課堂簽到
            </Text>
            <Text style={{ ...theme.typography.footnote, color: theme.colors.textSecondary }}>
              只顯示授課教師正式開啟的點名
            </Text>
          </View>
        </View>
        {loading ? (
          <CardListSkeleton
            label="正在確認課程與點名場次…"
            cards={1}
            lines={2}
            action
            inset={false}
          />
        ) : null}
        {current?.error ? (
          <Card title="無法讀取點名紀錄" subtitle="點名紀錄沒有載入，請再試一次。">
            <Button text="重新讀取" kind="primary" onPress={refresh} />
          </Card>
        ) : !loading && activeSessions.length > 0 ? (
          activeSessions.map((session) => (
            <FadeIn key={session.id}>
              <Card
                title={session.groupName}
                subtitle="點名進行中 · 請進入課堂掃描老師顯示的 QR Code。"
              >
                <Text
                  style={{
                    ...theme.typography.bodySmall,
                    color: theme.colors.textSecondary,
                    marginBottom: theme.space.md - theme.space.xs,
                  }}
                >
                  {session.startedAt
                    ? `開始時間：${session.startedAt.toLocaleString('zh-TW', { timeZone: 'Asia/Taipei' })}`
                    : '等待開始時間同步'}
                </Text>
                <Button
                  text="進入課堂簽到"
                  icon="qr-code-outline"
                  onPress={() => {
                    safeNavigate(navigation, 'Classroom', {
                      groupId: session.groupId,
                      groupName: session.groupName,
                      sessionId: session.id,
                    });
                  }}
                />
              </Card>
            </FadeIn>
          ))
        ) : !loading ? (
          <Card
            title="目前沒有可用的課堂簽到"
            subtitle={
              !userId
                ? '請先登入，再從課程開啟老師發起的點名。'
                : !supportedCourse
                  ? '此入口尚未開放正式簽到。請回到課程，使用老師提供的點名入口。'
                  : sessionId || invalidSessionFocus
                    ? SESSION_FOCUS_MISSING
                    : '請等老師開始點名後重新整理，或從課程開啟目前進行中的課堂。'
            }
          >
            {enabled ? <Button text="重新確認" kind="ghost" onPress={refresh} /> : null}
          </Card>
        ) : null}
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'flex-start',
            gap: theme.space.md - theme.space.xs,
            paddingVertical: theme.space.md - theme.space.xs,
            borderTopWidth: StyleSheet.hairlineWidth,
            borderTopColor: theme.colors.separator,
          }}
        >
          <Ionicons
            name="shield-checkmark-outline"
            size={21}
            color={theme.colors.accent}
            accessible={false}
          />
          <View style={{ flex: 1, gap: theme.space.xs }}>
            <Text
              accessibilityRole="header"
              style={{ ...theme.typography.subhead, color: theme.colors.text, fontWeight: '700' }}
            >
              {/* ui-copy-allow: official record */}以伺服器簽到結果為準
            </Text>
            {/* Honesty-critical: stays visible. */}
            <Text style={{ ...theme.typography.footnote, color: theme.colors.textSecondary }}>
              進入課堂掃碼後，看到「已完成簽到」才算簽到完成。
            </Text>
            <LearnMore topic="簽到方式">
              <Text style={{ ...theme.typography.footnote, color: theme.colors.textSecondary }}>
                {/* ui-copy-allow: official record */}這一頁不會直接建立出席紀錄；數字密碼、定位和自拍簽到尚未開放。
              </Text>
            </LearnMore>
          </View>
        </View>
        {!loading && sessions.length > 0 ? (
          <Card title="本課程點名紀錄" subtitle="最近五次點名">
            <View style={{ gap: theme.space.sm }}>
              {sessions.slice(0, 5).map((session) => (
                <View
                  key={session.id}
                  style={{
                    gap: theme.space.xs,
                    flexDirection: 'row',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    paddingVertical: theme.space.xs,
                  }}
                >
                  <View style={{ flex: 1, gap: theme.space.xxs }}>
                    <Text
                      style={{
                        ...theme.typography.callout,
                        color: theme.colors.text,
                        fontWeight: '600',
                      }}
                    >
                      {session.startedAt?.toLocaleString('zh-TW', { timeZone: 'Asia/Taipei' }) ??
                        '未提供開始時間'}
                    </Text>
                    <Text
                      style={{ ...theme.typography.caption, color: theme.colors.textSecondary }}
                    >
                      已簽到 {session.attendeeCount ?? 0} 人
                    </Text>
                  </View>
                  <Text
                    style={{
                      ...theme.typography.caption,
                      color: session.active ? theme.colors.success : theme.colors.muted,
                      fontWeight: '700',
                    }}
                  >
                    {session.active ? '進行中' : '已結束'}
                  </Text>
                </View>
              ))}
            </View>
          </Card>
        ) : null}
      </View>
    </ScrollView>
  );
}
