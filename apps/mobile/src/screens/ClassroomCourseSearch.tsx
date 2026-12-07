import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ScrollView, Text, TextInput, View } from 'react-native';
import { createNuniClasses, type NuniWorkspace } from '@campus/shared/src/nuni';
import { Button, Screen } from '../ui/components';
import { ActionPressable } from '../ui/interactive/ActionPressable';
import { FadeIn, motionPressScale } from '../ui/motion';
import { theme } from '../ui/theme';
import { useThemeVersion } from '../ui/useThemeStyleSheet';
import { RowsSkeleton } from './campusServices/ServiceSkeletons';
import { StatusLine } from './detailParts';
import { useNuniSession } from '../state/nuniSession';
import { safeNavigate } from '../utils/safeNavigate';
import {
  classroomQueryMatchKind,
  courseSearchKey,
  filterCoursesByClassroomQuery,
} from '../hooks/timetableClassroomNav';

type Props = {
  query: string;
  courseCode?: string;
  navigation: { navigate?: (name: string, params?: unknown) => void };
};

/**
 * Timetable fallback when a course has no linkedCourseId:
 * land on Classroom with q and prefilter the nuni course list (no auto-link writes).
 * Editing the search box leaves timetable attribution (same idea as web WorkspaceList).
 */
export function ClassroomCourseSearch({ query, courseCode, navigation }: Props) {
  useThemeVersion();
  const auth = useNuniSession();
  const [rows, setRows] = useState<NuniWorkspace[] | null>(null);
  const [error, setError] = useState('');
  // Signed-out or still checking: an honest status, not an error.
  const [gate, setGate] = useState<'checking' | 'signedOut' | null>(null);
  const [loading, setLoading] = useState(true);
  const [activeQuery, setActiveQuery] = useState(query.trim().slice(0, 120));
  const [fromTimetable, setFromTimetable] = useState(true);
  const [activeCode, setActiveCode] = useState((courseCode ?? '').trim().slice(0, 40));
  const generation = useRef(0);

  const load = useCallback(async () => {
    const run = ++generation.current;
    if (!auth.session || auth.loading || auth.pendingLogout) {
      if (run === generation.current) {
        setRows(null);
        setLoading(false);
        setError('');
        setGate(auth.loading ? 'checking' : 'signedOut');
      }
      return;
    }
    setGate(null);
    setLoading(true);
    setError('');
    try {
      const list = await createNuniClasses(
        (path, input) => auth.request(path, auth.session!.context, input),
        auth.session.platformAccountId,
      ).list();
      if (run !== generation.current) return;
      setRows(list.filter((item) => item.state === 'active'));
    } catch {
      if (run === generation.current) {
        setRows(null);
        setError('課程沒有載入，請再試一次。');
      }
    } finally {
      if (run === generation.current) setLoading(false);
    }
  }, [auth]);

  useEffect(() => {
    void load();
    return () => {
      generation.current += 1;
    };
  }, [load]);

  const leaveTimetableAttribution = () => {
    if (!fromTimetable && !activeCode) return;
    setFromTimetable(false);
    setActiveCode('');
  };

  const changeQuery = (value: string) => {
    setActiveQuery(value.slice(0, 120));
    leaveTimetableAttribution();
  };

  const matched = useMemo(
    () =>
      filterCoursesByClassroomQuery(rows ?? [], activeQuery, {
        fromTimetable,
        courseCode: activeCode || undefined,
      }),
    [rows, activeQuery, fromTimetable, activeCode],
  );
  const matchKind = classroomQueryMatchKind(matched.length, Boolean(courseSearchKey(activeQuery)));

  const openCourse = (courseId: string) => {
    void safeNavigate(navigation, 'CourseHub', { courseId });
  };
  const clearQuery = () => {
    setActiveQuery('');
    leaveTimetableAttribution();
  };

  const unique = fromTimetable && matchKind === 'unique';
  const body = { ...theme.typography.bodySmall, color: theme.colors.textSecondary };

  return (
    <Screen title="課程空間" noPadding>
      <ScrollView
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{
          paddingHorizontal: theme.layout.screenHorizontalPadding,
          paddingTop: theme.space.md,
          // A stack page: the page's own margin, no tab-bar clearance.
          paddingBottom: theme.space.xl,
          gap: theme.space.md - theme.space.xs,
        }}
        testID="classroom-course-search"
      >
        <TextInput
          value={activeQuery}
          onChangeText={changeQuery}
          placeholder="搜尋課程名稱"
          placeholderTextColor={theme.colors.muted}
          accessibilityLabel="搜尋課程名稱"
          autoCapitalize="none"
          autoCorrect={false}
          style={{
            ...theme.typography.body,
            minHeight: 44,
            borderWidth: 1,
            borderColor: theme.colors.border,
            borderRadius: theme.radius.md,
            paddingHorizontal: theme.space.md - theme.space.xs,
            paddingVertical: theme.space.sm,
            color: theme.colors.text,
            backgroundColor: theme.colors.surface,
          }}
        />
        {activeQuery && fromTimetable ? (
          <Text
            style={{ ...theme.typography.bodySmall, color: theme.colors.text, fontWeight: '600' }}
          >
            課表搜尋：{activeQuery}
          </Text>
        ) : activeQuery ? (
          <Text style={body}>搜尋：{activeQuery}</Text>
        ) : (
          <Text style={body}>顯示全部進行中課程</Text>
        )}
        {loading ? <RowsSkeleton label="正在讀取課程…" rows={3} inset={false} /> : null}
        {gate === 'checking' ? <StatusLine tone="progress">正在確認登入…</StatusLine> : null}
        {gate === 'signedOut' ? (
          <StatusLine tone="muted" live={false}>
            登入平台帳號後才能尋找課程。
          </StatusLine>
        ) : null}
        {error ? (
          <View style={{ gap: theme.space.sm }}>
            <StatusLine tone="danger">{error}</StatusLine>
            <Button text="重新載入" onPress={() => void load()} />
          </View>
        ) : null}
        {!loading && rows ? (
          matchKind === 'none' ? (
            <View style={{ gap: theme.space.sm }} testID="classroom-query-none">
              <Text style={{ ...theme.typography.bodySmall, color: theme.colors.text }}>
                {fromTimetable
                  ? `找不到「${activeQuery}」。課表上的這門課尚未對應到課程空間。`
                  : `找不到「${activeQuery}」。換個課程關鍵字，或清除篩選再找一次。`}
              </Text>
              <Button text="全部課程" onPress={clearQuery} />
              {fromTimetable ? (
                <Button
                  text="加入課程"
                  kind="primary"
                  onPress={() => {
                    void safeNavigate(navigation, 'NuniWorkspace', { tab: 'courses' });
                  }}
                />
              ) : null}
            </View>
          ) : (
            <FadeIn style={{ gap: theme.space.sm }}>
              <Text style={body} testID={`classroom-query-status-${matchKind}`}>
                {unique
                  ? `剛好找到「${activeQuery}」這門課`
                  : activeQuery
                    ? `「${activeQuery}」找到 ${matched.length} 門課程`
                    : `全部課程 · ${matched.length} 門`}
              </Text>
              {activeQuery ? <Button text="全部課程" onPress={clearQuery} /> : null}
              {matched.map((course) => (
                <ActionPressable
                  key={course.id}
                  pressScale={motionPressScale.card}
                  accessibilityRole="button"
                  accessibilityLabel={course.title}
                  accessibilityHint="開啟作業與教材"
                  testID={unique ? 'classroom-query-unique' : undefined}
                  onPress={() => openCourse(course.id)}
                  style={({ pressed }) => ({
                    minHeight: 56,
                    paddingVertical: theme.space.md - theme.space.xs,
                    paddingHorizontal: theme.space.md - theme.space.xs,
                    borderWidth: 1,
                    borderColor: unique ? theme.colors.accent : theme.colors.border,
                    borderRadius: theme.radius.md,
                    backgroundColor: pressed
                      ? theme.colors.surfaceInteractive
                      : theme.colors.surface,
                    gap: theme.space.xs,
                  })}
                >
                  <Text
                    style={{
                      ...theme.typography.callout,
                      color: theme.colors.text,
                      fontWeight: '600',
                    }}
                  >
                    {course.title}
                    {unique ? ' · 課表對應' : ''}
                  </Text>
                  <Text style={{ ...theme.typography.footnote, color: theme.colors.textSecondary }}>
                    開啟作業與教材
                  </Text>
                </ActionPressable>
              ))}
            </FadeIn>
          )
        ) : null}
        {!loading && !error && !auth.session ? (
          <Button
            text="前往登入與加入課程"
            kind="primary"
            onPress={() => {
              void safeNavigate(navigation, 'NuniWorkspace');
            }}
          />
        ) : null}
      </ScrollView>
    </Screen>
  );
}
