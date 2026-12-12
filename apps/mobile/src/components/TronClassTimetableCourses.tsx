import React, { useCallback, useState, useSyncExternalStore } from 'react';
import { AppState, Pressable, StyleSheet, Text, View } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { isProvidenceSchoolId } from '@campus/shared/src/schoolIds';
import type { TronClassCourseIndex } from '@campus/shared/src/tronClassCourseIndex';
import {
  readTronClassCoursework,
  subscribeTronClassCoursework,
} from '../services/tronClassCourseworkStore';
import { isTronClassDataFetchEnabled } from '../services/tronClassDataEnabled';
import { createNativeTronClassClient } from '../services/tronClassIntegration';
import { useNuniSession } from '../state/nuniSession';
import { theme } from '../ui/theme';
import { useThemeStyleSheet } from '../ui/useThemeStyleSheet';

type Session = ReturnType<typeof useNuniSession>;
type Result = null | 'loading' | 'error' | TronClassCourseIndex;

/** The workspace belongs to the platform account; school-specific screens pass their selected campus. */
export function TronClassTimetableCourses({ schoolId }: { schoolId: string | null | undefined }) {
  if (!isProvidenceSchoolId(schoolId) || !isTronClassDataFetchEnabled('student-workspace'))
    return null;
  return <PlatformCourses />;
}

function PlatformCourses() {
  const auth = useNuniSession(true);
  const session = auth?.session;
  const owner = session ? `platform:${session.platformAccountId}` : null;
  const connection = useSyncExternalStore(
    subscribeTronClassCoursework,
    () => readTronClassCoursework(owner).connection,
    () => null,
  );
  if (
    !auth ||
    !session ||
    auth.loading ||
    auth.error ||
    auth.pendingLogout ||
    !auth.isSessionCurrent(session.platformAccountId, session.context)
  )
    return null;
  return (
    <BoundCourses
      key={JSON.stringify([
        session.platformAccountId,
        session.context,
        connection?.connected,
        connection?.revision,
      ])}
      accountId={session.platformAccountId}
      context={session.context}
      sessionExpires={session.expiresAt}
      request={auth.bffRequest}
      isCurrent={auth.isSessionCurrent}
    />
  );
}

function BoundCourses({
  accountId,
  context,
  sessionExpires,
  request,
  isCurrent,
}: {
  accountId: string;
  context: string;
  sessionExpires: number;
  request: NonNullable<Session>['bffRequest'];
  isCurrent: NonNullable<Session>['isSessionCurrent'];
}) {
  const s = useThemeStyleSheet(createStyles);
  const [result, setResult] = useState<Result>(null);
  const [retry, setRetry] = useState(0);
  useFocusEffect(
    useCallback(() => {
      let controller: AbortController | undefined;
      let expiry: ReturnType<typeof setTimeout> | undefined;
      const stop = () => {
        controller?.abort();
        clearTimeout(expiry);
        setResult(null);
      };
      const read = async () => {
        stop();
        if (!isCurrent(accountId, context)) return;
        controller = new AbortController();
        const { signal } = controller;
        const current = () => !signal.aborted && isCurrent(accountId, context);
        const client = createNativeTronClassClient({
          owner: `platform:${accountId}`,
          isCurrent: current,
          request: (input) => request('tronclass', context, input, undefined, undefined, signal),
        });
        try {
          const connection = await client.status();
          if (!current() || !connection.connected || !connection.revision) return;
          const expiresAt = connection.expiresAt
            ? Math.min(Date.parse(connection.expiresAt), sessionExpires)
            : sessionExpires;
          if (expiresAt <= Date.now()) return;
          expiry = setTimeout(stop, Math.min(expiresAt - Date.now(), 2_147_483_647));
          setResult('loading');
          const index = await client.courses(connection.revision, true);
          if (current()) setResult(index);
        } catch {
          if (current()) setResult('error');
        }
      };
      void read();
      const subscription = AppState.addEventListener('change', (state) => {
        if (state === 'active') void read();
        else stop();
      });
      return () => {
        subscription.remove();
        stop();
      };
    }, [accountId, context, sessionExpires, request, isCurrent, retry]),
  );

  if (!result) return null;
  return (
    <View style={s.panel}>
      <Text accessibilityRole="header" style={s.heading}>
        TronClass 課表
      </Text>
      {result === 'loading' ? (
        <Text style={s.detail} accessibilityLiveRegion="polite">
          正在取得課表…
        </Text>
      ) : null}
      {typeof result === 'object' ? (
        <>
          {result.courses.map((course) => (
            <View key={course.id} style={s.row}>
              <Text style={s.name}>{course.name}</Text>
              <Text style={s.detail}>{course.scheduleText || '上課時間待確認'}</Text>
              {course.semester || course.teachers.length ? (
                <Text style={s.detail}>
                  {[course.semester, ...course.teachers].filter(Boolean).join(' · ')}
                </Text>
              ) : null}
            </View>
          ))}
          {!result.partial && !result.courses.length ? (
            <Text style={s.detail}>目前沒有進行中或即將開始的課程。</Text>
          ) : null}
        </>
      ) : null}
      {result === 'error' || (typeof result === 'object' && result.partial) ? (
        <>
          <Text style={s.detail} accessibilityRole="alert">
            {result === 'error' ? '暫時無法取得 TronClass 課表。' : '部分課程暫時無法取得。'}
          </Text>
          <Pressable
            accessibilityRole="button"
            style={s.retry}
            onPress={() => setRetry((value) => value + 1)}
          >
            <Text style={s.action}>重試 TronClass 課表</Text>
          </Pressable>
        </>
      ) : null}
    </View>
  );
}

const createStyles = () =>
  StyleSheet.create({
    panel: { gap: 8 },
    heading: { color: theme.colors.text, fontSize: 18, fontWeight: '600' },
    row: {
      gap: 3,
      paddingVertical: 6,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: theme.colors.border,
    },
    name: { color: theme.colors.text, fontSize: 16, fontWeight: '600' },
    detail: { color: theme.colors.textSecondary, fontSize: 14, lineHeight: 21 },
    retry: { alignSelf: 'flex-start', minHeight: 44, justifyContent: 'center' },
    action: { color: theme.colors.accent, fontSize: 15 },
  });
