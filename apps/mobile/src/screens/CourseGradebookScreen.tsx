/* eslint-disable */
import { GroupSubmissionAttachments } from './GroupSubmissionAttachments';
import React, { useEffect, useMemo, useRef } from 'react';
import { ScrollView, Text, View } from 'react-native';

import type { CourseGradebookData, CourseSpace } from '../data';
import { Button, Card, ErrorState, Pill, Screen } from '../ui/components';
import { FadeIn } from '../ui/motion';
import { CoursePageSkeleton, LearnMore } from './detailParts';
import { theme } from '../ui/theme';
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
    focusAssignmentId && routeGroupId && gradebook && !gradebookLoading && !inGradebook,
  );

  const { items: probedAssignments, loading: probeLoading } = useAsyncList<{
    id: string;
  }>(async () => {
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
    const scroll = scrollRef.current as (ScrollView & { getInnerViewNode?: () => unknown }) | null;
    if (!scroll) return;
    const inner =
      typeof scroll.getInnerViewNode === 'function' ? scroll.getInnerViewNode() : scroll;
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
        scroll.scrollTo({ y: Math.max(0, y - theme.space.lg), animated: true });
      },
      () => {},
    );
  };

  if (shouldBlockForNoLogin({ uid: auth.user?.uid ?? null, hasUser: !!auth.user })) {
    return (
      <Screen>
        <Card title="課內成績簿" subtitle="登入後可查看課程內的評分與總成績" />
      </Screen>
    );
  }

  if (membershipsLoading || (routeGroupId ? gradebookLoading : false)) {
    return (
      <Screen noPadding>
        <CoursePageSkeleton label="正在載入成績簿…" groups={2} rows={3} leading={false} />
      </Screen>
    );
  }

  const combinedError = membershipsError ?? gradebookError;
  if (combinedError) {
    return (
      <ErrorState
        title="課內成績簿"
        subtitle="成績簿沒有載入，請再試一次。"
        hint=""
        actionText="重試"
        onAction={() => {
          reloadMemberships();
          reloadGradebook();
        }}
      />
    );
  }

  if (!routeGroupId) {
    return (
      <Screen noPadding>
        <ScrollView
          style={{ flex: 1 }}
          contentContainerStyle={{
            gap: theme.layout.sectionGap,
            padding: theme.layout.screenPadding,
            paddingBottom: theme.space.xl,
          }}
        >
          <Text
            accessibilityRole="header"
            style={{ ...theme.typography.h2, color: theme.colors.text }}
          >
            課內成績簿
          </Text>
          {memberships.length === 0 ? (
            <Text style={{ ...theme.typography.bodySmall, color: theme.colors.textSecondary }}>
              目前沒有已加入的課程。
            </Text>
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
              <View style={{ flexDirection: 'row', gap: theme.space.sm, flexWrap: 'wrap' }}>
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
    return (
      <ErrorState
        title="課內成績簿"
        subtitle="沒有拿到這門課的成績資料，請再試一次。"
        hint=""
        actionText="重新載入"
        onAction={reloadGradebook}
      />
    );
  }

  const hasFinalScore = (row: CourseGradebookData['rows'][number]) =>
    row.finalScore !== null &&
    Number.isFinite(row.finalScore) &&
    ((gradebook.finalScoresPublished && row.published) ||
      (row.totalAssignments > 0 && row.gradedAssignments >= row.totalAssignments));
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
          gap: theme.layout.sectionGap,
          padding: theme.layout.screenPadding,
          paddingBottom: theme.space.xl,
        }}
      >
        <FadeIn>
          <Card title={`${selectedCourseName} 成績簿`}>
            <Text style={{ ...theme.typography.bodySmall, color: theme.colors.textSecondary }}>
              來源：nuni 課程 · 更新時間：未知 · 期末公布：
              {formatDateTime(gradebook.finalScoresPublishedAt, '未知（尚未發布）')}
            </Text>
            {/* Honesty-critical: stays visible. */}
            <Text style={{ ...theme.typography.bodySmall, color: theme.colors.text }}>
              待評與未取得的分數不算零分。
            </Text>
            <LearnMore topic="成績簿的計算方式">
              <Text style={{ ...theme.typography.bodySmall, color: theme.colors.textSecondary }}>
                已公布的總分另列；評分進度顯示已評／全部項目。
              </Text>
            </LearnMore>
            <View style={{ flexDirection: 'row', gap: theme.space.sm, flexWrap: 'wrap' }}>
              <Pill text={`${gradebook.assignments.length} 項評分項目`} kind="accent" />
              <Pill
                text={`${visibleRows.length} 位${isTeacher ? '學生' : '我的成績'}`}
                kind="default"
              />
              <Pill
                text={gradebook.finalScoresPublished ? '期末總分已發布' : '期末總分未發布'}
                kind={gradebook.finalScoresPublished ? 'success' : 'warning'}
              />
              {classAverage !== null ? (
                <Pill text={`班平均 ${classAverage}`} kind="default" />
              ) : null}
            </View>
          </Card>
        </FadeIn>

        {isTeacher ? (
          <Card title="教師操作" subtitle="期末總分的計算與發布仍沿用課程作業頁的權重邏輯">
            <View style={{ gap: theme.space.sm }}>
              <Text style={{ ...theme.typography.bodySmall, color: theme.colors.textSecondary }}>
                各作業評分完成後，到作業頁發布期末成績。
              </Text>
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
          <Card title="通知作業">
            <Text
              accessibilityRole="text"
              style={{ ...theme.typography.bodySmall, color: theme.colors.textSecondary }}
            >
              {ASSIGNMENT_FOCUS_MISSING}
            </Text>
          </Card>
        ) : null}

        <Card
          title="評分項目"
          subtitle={`最後發布：${formatDateTime(gradebook.finalScoresPublishedAt, '尚未發布')}`}
        >
          <View style={{ gap: theme.space.sm }}>
            {gradebook.assignments.length === 0 ? (
              <Text style={{ ...theme.typography.bodySmall, color: theme.colors.textSecondary }}>
                這門課還沒有可計算的評分項目。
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
                    padding: theme.space.md - theme.space.xs,
                    borderRadius: theme.radius.md,
                    backgroundColor: theme.colors.surface2,
                    borderWidth: assignment.id === focusAssignmentId ? 2 : 1,
                    borderColor:
                      assignment.id === focusAssignmentId
                        ? theme.colors.accent
                        : theme.colors.border,
                    gap: theme.space.sm,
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
                      gap: theme.space.sm,
                    }}
                  >
                    <Text
                      style={{
                        ...theme.typography.callout,
                        color: theme.colors.text,
                        fontWeight: '700',
                        flex: 1,
                      }}
                    >
                      {assignment.title}
                    </Text>
                    <Pill text={`${assignment.weight}%`} kind="accent" />
                  </View>
                  <View style={{ flexDirection: 'row', gap: theme.space.sm, flexWrap: 'wrap' }}>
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
                  {isTeacher && routeGroupId && (
                    <GroupSubmissionAttachments
                      key={JSON.stringify([auth.user?.uid, routeGroupId, assignment.id])}
                      groupId={routeGroupId}
                      assignmentId={assignment.id}
                    />
                  )}
                </View>
              ))
            )}
          </View>
        </Card>

        {visibleRows.map((row) => (
          <Card
            key={row.uid}
            title={isTeacher ? row.displayName : '我的課程成績'}
            subtitle={row.department ?? (isTeacher ? `UID ${row.uid.slice(0, 8)}` : undefined)}
          >
            <View style={{ flexDirection: 'row', gap: theme.space.sm, flexWrap: 'wrap' }}>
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
                  !hasFinalScore(row)
                    ? row.gradedAssignments < row.totalAssignments
                      ? '尚有待評項目'
                      : '尚未完成'
                    : row.result === 'passed'
                      ? '通過'
                      : row.result === 'failed'
                        ? '未通過'
                        : '尚未完成'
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

            <View style={{ gap: theme.space.sm, marginTop: theme.space.md - theme.space.xs }}>
              {row.assignmentBreakdown.map((entry) => (
                <View
                  key={`${row.uid}-${entry.assignmentId}`}
                  ref={
                    entry.assignmentId === focusAssignmentId
                      ? (node) => scrollFocusedAssignmentIntoView(node)
                      : undefined
                  }
                  style={{
                    padding: theme.space.md - theme.space.xs,
                    borderRadius: theme.radius.md,
                    backgroundColor: theme.colors.surface2,
                    borderWidth: entry.assignmentId === focusAssignmentId ? 2 : 1,
                    borderColor:
                      entry.assignmentId === focusAssignmentId
                        ? theme.colors.accent
                        : theme.colors.border,
                    gap: theme.space.sm,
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
                      gap: theme.space.sm,
                    }}
                  >
                    <Text
                      style={{
                        ...theme.typography.callout,
                        color: theme.colors.text,
                        fontWeight: '700',
                        flex: 1,
                      }}
                    >
                      {entry.title}
                    </Text>
                    <Text
                      accessibilityLabel={entry.grade === null ? '尚無分數' : `${entry.grade} 分`}
                      style={{
                        ...theme.typography.callout,
                        color: theme.colors.textSecondary,
                        fontWeight: '700',
                        fontVariant: ['tabular-nums'],
                      }}
                    >
                      {entry.grade ?? '—'}
                    </Text>
                  </View>
                  <View style={{ flexDirection: 'row', gap: theme.space.sm, flexWrap: 'wrap' }}>
                    <Pill text={`${entry.weight}%`} kind="default" />
                    <Pill
                      text={`繳交 ${formatDateTime(entry.submittedAt, '未繳交')}`}
                      kind="default"
                    />
                    {entry.isLate ? <Pill text="遲交" kind="warning" /> : null}
                  </View>
                  <Text style={{ ...theme.typography.footnote, color: theme.colors.textSecondary }}>
                    {entry.grade === null
                      ? entry.submittedAt
                        ? '待評 · 尚無分數'
                        : '缺件 · 尚未繳交'
                      : '已評分'}
                  </Text>
                  <Button
                    text="查看原始作業／測驗紀錄"
                    onPress={() =>
                      nav?.navigate?.('HomeworkSubmit', {
                        courseId: routeGroupId,
                        hwId: entry.assignmentId,
                        hwTitle: entry.title,
                      })
                    }
                  />
                  {entry.feedback ? (
                    <Text
                      style={{ ...theme.typography.bodySmall, color: theme.colors.textSecondary }}
                    >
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
