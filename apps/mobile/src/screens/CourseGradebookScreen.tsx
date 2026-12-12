/* eslint-disable */
import { GroupSubmissionAttachments } from './GroupSubmissionAttachments';
import React, { useEffect, useMemo, useRef } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';

import type { CourseGradebookData, CourseSpace } from '../data';
import { Button, Card, LoadingState, Pill, Screen } from '../ui/components';
import { TAB_BAR_CONTENT_BOTTOM_PADDING } from '../ui/navigationTheme';
import { theme } from '../ui/theme';
import { StatePanel, SummaryRow } from '../ui/kit';
import { useAuth } from '../state/auth';
import { shouldBlockForNoLogin, isDemoUid } from '../services/demoSession';
import { useSchool } from '../state/school';
import { useAsyncList } from '../hooks/useAsyncList';
import { useDataSource } from '../hooks/useDataSource';
import { listCourseSpaces, getCourseGradebook } from '../data/courseSpaceSource';
import { canManageCourse, formatDateTime } from '../services/courseWorkspace';
import { navigateToCourseScreen } from '../utils/courseNavigation';
import {
  ASSIGNMENT_FOCUS_MISSING,
  parseAssignmentFocusId,
  resolveAssignmentFocus,
} from './assignmentDeepLink';

/** Route params that return to the course list (`courseId` is read as the selected course too). */
const COURSE_PICKER_PARAMS = {
  groupId: undefined,
  courseId: undefined,
  groupName: undefined,
  assignmentId: undefined,
};

export function CourseGradebookScreen(props: any) {
  const nav = props?.navigation;
  const routeGroupId = (props?.route?.params?.groupId ?? props?.route?.params?.courseId) as
    | string
    | undefined;
  const routeGroupName = props?.route?.params?.groupName as string | undefined;
  const focusAssignmentId = parseAssignmentFocusId(props?.route?.params?.assignmentId);
  const auth = useAuth();
  const { school } = useSchool();
  const ds = useDataSource();
  const workspaceSource = props?.route?.params?.sourceSystem === 'workspace';
  const schoolId = auth.profile?.schoolId ?? school.id;
  const scrollRef = useRef<ScrollView>(null);
  const didScrollFocus = useRef<string | null>(null);

  const {
    items: memberships,
    loading: membershipsLoading,
    error: membershipsError,
    reload: reloadMemberships,
  } = useAsyncList<CourseSpace>(async () => {
    if (!auth.user) return [];
    if (workspaceSource) return listCourseSpaces(auth.user.uid, schoolId);
    return ds.listCourseSpaces(auth.user.uid, school.id);
  }, [ds, auth.user?.uid, school.id, schoolId, workspaceSource]);

  const {
    items: gradebookRows,
    loading: gradebookLoading,
    error: gradebookError,
    reload: reloadGradebook,
  } = useAsyncList<CourseGradebookData>(async () => {
    if (!routeGroupId) return [];
    const gradebook = await (workspaceSource
      ? getCourseGradebook(routeGroupId)
      : ds.getCourseGradebook(routeGroupId));
    return gradebook ? [gradebook] : [];
  }, [ds, routeGroupId, workspaceSource]);

  const selectedMembership =
    memberships.find((membership) => membership.groupId === routeGroupId) ?? null;
  const selectedCourseName = routeGroupName ?? selectedMembership?.name ?? '課內成績簿';
  const isTeacher = canManageCourse(selectedMembership?.role);
  const gradebook = gradebookRows[0];

  const visibleRows = useMemo(() => {
    if (!gradebook) return [];
    if (isTeacher) return gradebook.rows;
    return gradebook.rows.filter((row) => row.uid === auth.user?.uid);
  }, [auth.user?.uid, gradebook, isTeacher]);

  const assignmentIds = useMemo(() => {
    const ids = new Set<string>();
    for (const assignment of gradebook?.assignments ?? []) ids.add(assignment.id);
    for (const row of visibleRows) {
      for (const entry of row.assignmentBreakdown) ids.add(entry.assignmentId);
    }
    return [...ids];
  }, [gradebook?.assignments, visibleRows]);

  const inGradebook = Boolean(focusAssignmentId && assignmentIds.includes(focusAssignmentId));
  const canProbeAssignment = typeof ds.getAssignment === 'function';
  const shouldProbeAssignment = Boolean(
    focusAssignmentId &&
      routeGroupId &&
      gradebook &&
      !gradebookLoading &&
      !inGradebook,
  );

  const {
    items: probedAssignments,
    loading: probeLoading,
  } = useAsyncList<{ id: string }>(async () => {
    if (!shouldProbeAssignment || !focusAssignmentId || !routeGroupId || !canProbeAssignment) {
      return [];
    }
    const row = await ds.getAssignment(focusAssignmentId, routeGroupId);
    return row?.id ? [{ id: String(row.id) }] : [];
  }, [
    shouldProbeAssignment,
    focusAssignmentId,
    routeGroupId,
    canProbeAssignment,
    ds,
    'assignment-focus-probe',
  ]);

  const focusIds = useMemo(() => {
    const ids = new Set(assignmentIds);
    for (const row of probedAssignments) ids.add(row.id);
    return [...ids];
  }, [assignmentIds, probedAssignments]);

  const focusReady =
    !focusAssignmentId ||
    (!gradebookLoading &&
      !!gradebook &&
      (focusIds.includes(focusAssignmentId) ||
        (canProbeAssignment
          ? shouldProbeAssignment && !probeLoading
          : // 無作業清單探查時：成績簿已有其他項目才可判定找不到；空清單不誤報。
            assignmentIds.length > 0)));

  const assignmentFocus = resolveAssignmentFocus(focusIds, focusAssignmentId, {
    ready: focusReady,
  });

  useEffect(() => {
    didScrollFocus.current = null;
  }, [focusAssignmentId, routeGroupId]);

  const scrollFocusedAssignmentIntoView = (target: View | null) => {
    if (!target || !focusAssignmentId || !assignmentFocus.found) return;
    if (didScrollFocus.current === focusAssignmentId) return;
    const scroll = scrollRef.current as
      | (ScrollView & { getInnerViewNode?: () => unknown })
      | null;
    if (!scroll) return;
    const inner = typeof scroll.getInnerViewNode === 'function' ? scroll.getInnerViewNode() : scroll;
    // measureLayout 在部分測試環境可能不存在，失敗時略過捲動即可。
    const measurable = target as View & {
      measureLayout?: (
        relativeTo: unknown,
        onSuccess: (x: number, y: number) => void,
        onFail: () => void,
      ) => void;
    };
    if (typeof measurable.measureLayout !== 'function') return;
    measurable.measureLayout(
      inner,
      (_x, y) => {
        didScrollFocus.current = focusAssignmentId;
        scroll.scrollTo({ y: Math.max(0, y - 24), animated: true });
      },
      () => {},
    );
  };

  if (shouldBlockForNoLogin({ uid: auth.user?.uid ?? null, hasUser: !!auth.user })) {
    return (
      <Screen>
        <StatePanel kind="unavailable" title="登入後查看課內成績簿" />
      </Screen>
    );
  }

  if (membershipsLoading || (routeGroupId ? gradebookLoading : false)) {
    return <LoadingState title="課內成績簿" subtitle="整理課程成績中..." rows={4} />;
  }

  const combinedError = membershipsError ?? gradebookError;
  if (combinedError) {
    return (
      <Screen>
        <StatePanel
          testID="gradebook-error"
          kind="error"
          title="成績簿讀取失敗"
          message={combinedError}
          primaryAction={{
            label: '重新讀取',
            onPress: () => {
              reloadMemberships();
              reloadGradebook();
            },
          }}
          secondaryAction={
            nav?.goBack ? { label: '返回授課課程', onPress: () => nav.goBack() } : undefined
          }
        />
      </Screen>
    );
  }

  if (!routeGroupId) {
    return (
      <Screen noPadding>
        <ScrollView
          style={{ flex: 1 }}
          contentContainerStyle={{
            gap: 14,
            padding: 16,
            paddingBottom: TAB_BAR_CONTENT_BOTTOM_PADDING,
          }}
        >
          <Text accessibilityRole="header" style={{ ...theme.typography.h2, color: theme.colors.text }}>
            課內成績簿
          </Text>
          {memberships.length === 0 ? (
            <StatePanel
              kind="empty"
              title="目前沒有可查看的課程"
              primaryAction={nav?.goBack ? { label: '返回授課工作台', onPress: () => nav.goBack() } : undefined}
            />
          ) : null}

          {memberships.map((membership) => (
            <Card
              key={membership.groupId}
              title={membership.name}
              onPress={() =>
                nav?.navigate?.('CourseGradebook', {
                  groupId: membership.groupId,
                  groupName: membership.name,
                })
              }
            >
              <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
                <Pill
                  text={canManageCourse(membership.role) ? '教師視角' : '學生視角'}
                  kind="accent"
                />
                <Pill text="來源：nuni 課程" kind="success" />
              </View>
            </Card>
          ))}
        </ScrollView>
      </Screen>
    );
  }

  if (!gradebook) {
    // The course is not in this account's course list or has no gradebook: never show another course.
    return (
      <Screen>
        <StatePanel
          testID="gradebook-unavailable"
          kind="unavailable"
          title="無法開啟這門課的成績"
          rows={[{ label: '課程', value: selectedCourseName }]}
          primaryAction={{
            label: '重新選擇授課課程',
            onPress: () => nav?.navigate?.('CourseGradebook', COURSE_PICKER_PARAMS),
          }}
        />
      </Screen>
    );
  }

  const hasFinalScore = (row: CourseGradebookData['rows'][number]) =>
    row.finalScore !== null && Number.isFinite(row.finalScore) &&
    ((gradebook.finalScoresPublished && row.published) || (row.totalAssignments > 0 && row.gradedAssignments >= row.totalAssignments));
  const gradedRows = gradebook.rows.filter(hasFinalScore);
  const classAverage =
    isTeacher && gradedRows.length > 0
      ? Math.round(
          (gradedRows.reduce((sum, row) => sum + (row.finalScore ?? 0), 0) / gradedRows.length) *
            10,
        ) / 10
      : null;

  return (
    <Screen noPadding>
      <ScrollView
        ref={scrollRef}
        style={{ flex: 1 }}
        contentContainerStyle={{
          gap: 14,
          padding: 16,
          paddingBottom: TAB_BAR_CONTENT_BOTTOM_PADDING,
        }}
      >
        <Card
          title={`${selectedCourseName} 成績簿`}
        >
          <Text
            style={{ color: theme.colors.muted }}
            accessibilityHint="待評與尚未取得的分數不視為零分；已公布的總分與評分進度分開呈現"
          >
            來源：nuni 課程 · 期末公布：{formatDateTime(gradebook.finalScoresPublishedAt, '尚未發布')}
          </Text>
          <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
            <Pill text={`${gradebook.assignments.length} 項評分項目`} kind="accent" />
            <Pill
              text={`${visibleRows.length} 位${isTeacher ? '學生' : '我的成績'}`}
              kind="default"
            />
            <Pill
              text={gradebook.finalScoresPublished ? '期末總分已發布' : '期末總分未發布'}
              kind={gradebook.finalScoresPublished ? 'success' : 'warning'}
            />
            {classAverage !== null ? <Pill text={`班平均 ${classAverage}`} kind="default" /> : null}
          </View>
        </Card>

        {isTeacher ? (
          <Card title="課程作業與批改">
            <View style={{ gap: 10 }}>
              <Button
                text="前往作業與期末發布"
                kind="primary"
                onPress={() =>
                  navigateToCourseScreen(nav, auth.profile?.role, 'CourseHub', {
                    groupId: routeGroupId,
                    groupName: selectedCourseName,
                  })
                }
              />
            </View>
          </Card>
        ) : null}

        {assignmentFocus.missing ? (
          <StatePanel
            testID="gradebook-focus-missing"
            kind="unavailable"
            title="通知中的作業無法定位"
            message={ASSIGNMENT_FOCUS_MISSING}
            rows={[{ label: '課程', value: selectedCourseName }]}
            primaryAction={{
              label: '查看整份成績簿',
              onPress: () => scrollRef.current?.scrollTo?.({ y: 0, animated: true }),
            }}
            secondaryAction={{
              label: '選擇其他課程',
              onPress: () => nav?.navigate?.('CourseGradebook', COURSE_PICKER_PARAMS),
            }}
          />
        ) : null}

        <Card title="評分項目">
          <View style={{ gap: 10 }}>
            {gradebook.finalScoresPublishedAt ? (
              <SummaryRow
                label="最後發布"
                value={formatDateTime(gradebook.finalScoresPublishedAt, '—')}
              />
            ) : null}
            {gradebook.assignments.length === 0 ? (
              <Text style={{ color: theme.colors.muted, lineHeight: 22 }}>
                這門課目前還沒有可計算的評分項目。先在作業或測驗中心建立評量即可開始累積成績。
              </Text>
            ) : (
              gradebook.assignments.map((assignment) => (
                <View
                  key={assignment.id}
                  ref={
                    assignment.id === focusAssignmentId
                      ? (node) => scrollFocusedAssignmentIntoView(node)
                      : undefined
                  }
                  style={{
                    padding: 12,
                    borderRadius: theme.radius.md,
                    backgroundColor: theme.colors.surface2,
                    borderWidth: assignment.id === focusAssignmentId ? 2 : 1,
                    borderColor:
                      assignment.id === focusAssignmentId ? theme.colors.accent : theme.colors.border,
                    gap: 6,
                  }}
                  accessibilityState={
                    assignment.id === focusAssignmentId ? { selected: true } : undefined
                  }
                  accessibilityLabel={
                    assignment.id === focusAssignmentId
                      ? `${assignment.title}（通知定位）`
                      : undefined
                  }
                >
                  <View
                    style={{
                      flexDirection: 'row',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 10,
                    }}
                  >
                    <Text style={{ color: theme.colors.text, fontWeight: '700', flex: 1 }}>
                      {assignment.title}
                    </Text>
                    <Pill text={`${assignment.weight}%`} kind="accent" />
                    {isTeacher && routeGroupId && <GroupSubmissionAttachments key={JSON.stringify([auth.user?.uid, routeGroupId, assignment.id])} groupId={routeGroupId} assignmentId={assignment.id} />}
                  </View>
                  <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
                    <Pill
                      text={`截止 ${formatDateTime(assignment.dueAt, '未設定')}`}
                      kind="default"
                    />
                    {assignment.averageScore !== null ? (
                      <Pill text={`平均 ${assignment.averageScore}`} kind="default" />
                    ) : null}
                    <Pill
                      text={assignment.gradesPublished ? '已發布' : '未發布'}
                      kind={assignment.gradesPublished ? 'success' : 'warning'}
                    />
                  </View>
                </View>
              ))
            )}
          </View>
        </Card>

        {visibleRows.map((row) => (
          <Card
            key={row.uid}
            title={isTeacher ? row.displayName : '我的課程成績'}
          >
            <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
              <Pill
                text={`總分 ${hasFinalScore(row) ? row.finalScore : row.gradedAssignments < row.totalAssignments ? '未知（仍有待評項目）' : '未知'}`}
                kind={hasFinalScore(row) ? 'accent' : 'muted'}
              />
              <Pill
                text={`評分進度 ${row.gradedAssignments}/${row.totalAssignments}`}
                kind="default"
              />
              <Pill
                text={
                  !hasFinalScore(row) ? (row.gradedAssignments < row.totalAssignments ? '尚有待評項目' : '尚未完成') : row.result === 'passed' ? '通過' : row.result === 'failed' ? '未通過' : '尚未完成'
                }
                kind={
                  hasFinalScore(row) && row.result === 'passed'
                    ? 'success'
                    : hasFinalScore(row) && row.result === 'failed'
                      ? 'danger'
                      : 'warning'
                }
              />
            </View>

            <View style={{ gap: 8, marginTop: 12 }}>
              {row.assignmentBreakdown.map((entry) => (
                <View
                  key={`${row.uid}-${entry.assignmentId}`}
                  ref={
                    entry.assignmentId === focusAssignmentId
                      ? (node) => scrollFocusedAssignmentIntoView(node)
                      : undefined
                  }
                  style={{
                    padding: 12,
                    borderRadius: theme.radius.md,
                    backgroundColor: theme.colors.surface2,
                    borderWidth: entry.assignmentId === focusAssignmentId ? 2 : 1,
                    borderColor:
                      entry.assignmentId === focusAssignmentId
                        ? theme.colors.accent
                        : theme.colors.border,
                    gap: 6,
                  }}
                  accessibilityState={
                    entry.assignmentId === focusAssignmentId ? { selected: true } : undefined
                  }
                  accessibilityLabel={
                    entry.assignmentId === focusAssignmentId
                      ? `${entry.title}（通知定位）`
                      : undefined
                  }
                >
                  <View
                    style={{
                      flexDirection: 'row',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 8,
                    }}
                  >
                    <Text style={{ color: theme.colors.text, fontWeight: '700', flex: 1 }}>
                      {entry.title}
                    </Text>
                    <Text style={{ color: theme.colors.textSecondary, fontWeight: '700' }}>
                      {entry.grade ?? '-'}
                    </Text>
                  </View>
                  <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
                    <Pill text={`${entry.weight}%`} kind="default" />
                    <Pill
                      text={`繳交 ${formatDateTime(entry.submittedAt, '未繳交')}`}
                      kind="default"
                    />
                    {entry.isLate ? <Pill text="遲交" kind="warning" /> : null}
                  </View>
                  <Text style={{ color: theme.colors.muted }}>{entry.grade === null ? entry.submittedAt ? '待評 · 尚無分數' : '缺件 · 尚未繳交' : '已評分'}</Text>
                  <Button text="查看原始作業／測驗紀錄" onPress={() => nav?.navigate?.('HomeworkSubmit', { courseId: routeGroupId, hwId: entry.assignmentId, hwTitle: entry.title })} />
                  {entry.feedback ? (
                    <Text style={{ color: theme.colors.muted, lineHeight: 20 }}>
                      回饋：{entry.feedback}
                    </Text>
                  ) : null}
                </View>
              ))}
            </View>
          </Card>
        ))}
      </ScrollView>
    </Screen>
  );
}
