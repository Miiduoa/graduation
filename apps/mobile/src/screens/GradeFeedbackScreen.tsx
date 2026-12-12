/**
 * 評分與回饋 (Figma M59 + list LA170). Reads the published teacher feedback of
 * nuni course work. nuni has no numeric score, so the score card shows the
 * state pill instead of inventing a number; pending work reads 等待公布.
 */
import React, { useMemo, useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { feedbackPredatesSubmission } from '@campus/shared/src/lmsReviewQueue';
import { studyTaskStatus, type NuniStudyTask } from '@campus/shared/src/nuniStudyAgenda';
import { parseTaipeiInstant, taipeiParts } from '@campus/shared/src/taipeiTime';
import type { StatusPillTone } from '@campus/shared/src/statusPill';
import { theme } from '../ui/theme';
import { useThemeVersion } from '../ui/useThemeStyleSheet';
import { useTabBarContentBottomPadding } from '../ui/navigationTheme';
import {
  ActionButton,
  EntryGroup,
  EntryRow,
  PageTitle,
  SegmentedTabs,
  StatePanel,
  StatusPill,
  SummaryCard,
  TaskCard,
  kitSize,
  kitType,
} from '../ui/kit';
import { safeNavigate } from '../utils/safeNavigate';
import { useNuniCoursework } from './assignments/useNuniCoursework';

type Params = {
  source?: unknown;
  courseId?: unknown;
  itemId?: unknown;
  kind?: unknown;
};

type Props = {
  navigation?: Parameters<typeof safeNavigate>[0];
  route?: { params?: Params };
};

export type GradeFeedbackState = 'graded' | 'waiting' | 'missing';
type Filter = 'all' | GradeFeedbackState;

const FILTERS: ReadonlyArray<{ id: Filter; label: string }> = [
  { id: 'all', label: '全部' },
  { id: 'graded', label: '已評分' },
  { id: 'waiting', label: '等待公布' },
  { id: 'missing', label: '缺交' },
];

const PILL: Record<GradeFeedbackState, { label: string; tone: StatusPillTone }> = {
  graded: { label: '已評分', tone: 'success' },
  waiting: { label: '等待公布', tone: 'neutral' },
  missing: { label: '缺交', tone: 'danger' },
};

/** Only work with a record (or a closed task without one) has a grade state. */
export function gradeFeedbackState(task: NuniStudyTask): GradeFeedbackState | null {
  const status = studyTaskStatus(task);
  if (status === 'feedback') return 'graded';
  if (status === 'submitted') return task.feedback?.trim() ? 'graded' : 'waiting';
  if (status === 'closed') return 'missing';
  return null;
}

function pad(value: number) {
  return String(value).padStart(2, '0');
}

function shortTime(value: string | null): string | null {
  if (!value || parseTaipeiInstant(value) === null) return null;
  const parts = taipeiParts(value)!;
  return `${pad(parts.month)}/${pad(parts.day)} ${pad(parts.hour24)}:${pad(parts.minute)}`;
}

function text(value: unknown): string {
  return typeof value === 'string' ? value.slice(0, 200) : '';
}

export default function GradeFeedbackScreen({ navigation, route }: Props) {
  useThemeVersion();
  const bottomPadding = useTabBarContentBottomPadding();
  const { state, reload, accountId } = useNuniCoursework();
  const [filter, setFilter] = useState<Filter>('all');
  const courseId = text(route?.params?.courseId);
  const itemId = text(route?.params?.itemId);
  const kind = route?.params?.kind === 'quiz' ? 'quiz' : 'assignment';

  const rows = useMemo(() => {
    if (state.status !== 'ready') return [];
    return state.agenda.tasks
      .map((task) => ({ task, grade: gradeFeedbackState(task) }))
      .filter((row): row is { task: NuniStudyTask; grade: GradeFeedbackState } => row.grade !== null)
      .sort(
        (a, b) =>
          (parseTaipeiInstant(b.task.reviewedAt ?? b.task.submittedAt ?? '') ?? 0) -
          (parseTaipeiInstant(a.task.reviewedAt ?? a.task.submittedAt ?? '') ?? 0),
      );
  }, [state]);

  const openCourse = (workspaceId: string, activityId?: string) => {
    safeNavigate(navigation, 'NuniWorkspace', {
      tab: 'courses',
      workspaceId,
      assignmentId: activityId,
      assistantAccountId: accountId,
    });
  };

  const container = (children: React.ReactNode) => (
    <ScrollView
      testID="grade-feedback-screen"
      style={{ flex: 1, backgroundColor: theme.colors.bg }}
      contentContainerStyle={{
        paddingHorizontal: theme.layout.screenHorizontalPadding,
        paddingTop: 12,
        paddingBottom: bottomPadding,
        gap: 16,
      }}
    >
      <PageTitle title="評分與回饋" />
      {children}
    </ScrollView>
  );

  if (state.status === 'signed-out')
    return container(
      <StatePanel
        kind="unavailable"
        title="登入後查看評分與回饋"
        primaryAction={{
          label: '登入',
          onPress: () => safeNavigate(navigation, 'NuniWorkspace', { tab: 'courses' }),
        }}
      />,
    );
  if (state.status === 'loading')
    return container(<StatePanel kind="loading" title="正在讀取評分" variant="plain" />);
  if (state.status === 'error')
    return container(
      <StatePanel
        kind="error"
        title="無法讀取評分"
        message={state.message}
        primaryAction={{ label: '重新讀取', onPress: () => void reload() }}
      />,
    );

  const partial = state.agenda.failedCourseIds.length > 0 ? (
    <StatePanel
      kind="error"
      variant="plain"
      title="部分課程未讀取"
      primaryAction={{ label: '重新讀取', onPress: () => void reload() }}
    />
  ) : null;

  if (!itemId) {
    const visible = rows.filter((row) => filter === 'all' || row.grade === filter);
    return container(
      <>
        <SegmentedTabs
          tabs={FILTERS}
          selected={filter}
          onSelect={(id) => setFilter(id as Filter)}
          accessibilityLabel="評分狀態"
          testID="grade-feedback-filter"
        />
        {partial}
        {visible.length ? (
          <View style={{ gap: 12 }}>
            {visible.map(({ task, grade }) => {
              const when = shortTime(task.reviewedAt ?? task.submittedAt);
              return (
                <TaskCard
                  key={`${task.kind}:${task.courseId}:${task.id}`}
                  title={task.title}
                  status={<StatusPill label={PILL[grade].label} tone={PILL[grade].tone} icon={null} />}
                  meta={when ? `${task.courseTitle}・${when}` : task.courseTitle}
                  accessibilityLabel={[task.title, task.courseTitle, PILL[grade].label, when]
                    .filter(Boolean)
                    .join('，')}
                  onPress={() =>
                    safeNavigate(navigation, 'GradeFeedback', {
                      source: 'nuni',
                      courseId: task.courseId,
                      itemId: task.id,
                      kind: task.kind,
                    })
                  }
                />
              );
            })}
          </View>
        ) : (
          <StatePanel
            kind="empty"
            title={filter === 'all' ? '還沒有評分紀錄' : '沒有符合條件的項目'}
          />
        )}
      </>,
    );
  }

  const row = rows.find(
    ({ task }) => task.id === itemId && task.courseId === courseId && task.kind === kind,
  );
  const task =
    row?.task ??
    state.agenda.tasks.find(
      (item) => item.id === itemId && item.courseId === courseId && item.kind === kind,
    );
  if (!task)
    return container(
      <>
        {partial}
        <StatePanel
          kind="empty"
          title="找不到這份評分"
          primaryAction={{ label: '返回', onPress: () => safeNavigate(navigation, 'GradeFeedback') }}
        />
      </>,
    );

  const grade = row?.grade ?? 'waiting';
  const pill = PILL[grade];
  const feedback = task.feedback?.trim() ?? '';
  const updated = shortTime(task.reviewedAt);
  const stale =
    !!feedback && !!task.submittedAt && feedbackPredatesSubmission(task.reviewedAt, task.submittedAt);
  const submitted = shortTime(task.submittedAt);

  return container(
    <>
      <View
        testID="grade-score-card"
        accessible
        accessibilityLabel={[task.title, pill.label, updated ? `${updated} 更新` : null]
          .filter(Boolean)
          .join('，')}
        style={{
          gap: 12,
          padding: kitSize.cardPadding,
          borderRadius: kitSize.cardRadius,
          backgroundColor: theme.colors.accent,
        }}
      >
        <Text style={{ ...kitType.label, color: theme.colors.onAccent }}>{task.title}</Text>
        <View style={{ alignSelf: 'flex-start' }}>
          <StatusPill label={pill.label} tone={pill.tone} icon={null} />
        </View>
        {updated ? (
          <Text style={{ ...kitType.small, color: theme.colors.onAccent }}>{`${updated} 更新`}</Text>
        ) : null}
      </View>
      {grade !== 'waiting' && grade !== 'missing' ? (
        <SummaryCard title="老師回饋">
          <Text style={{ ...kitType.body, color: theme.colors.text }}>
            {feedback || '老師尚未留下回饋'}
          </Text>
        </SummaryCard>
      ) : null}
      {stale ? (
        <SummaryCard
          title="回饋早於最新繳交"
          rows={[
            ...(submitted ? [{ label: '最新繳交', value: submitted }] : []),
            ...(updated ? [{ label: '老師回饋', value: updated }] : []),
            { label: '狀態', value: '最新版本等待老師確認', tone: 'warning' as const },
          ]}
        >
          <ActionButton
            variant="secondary"
            label="查看最新繳交"
            onPress={() => openCourse(task.courseId, task.id)}
          />
        </SummaryCard>
      ) : null}
      <EntryGroup>
        <EntryRow icon="school-outline" name="學期成績" onPress={() => safeNavigate(navigation, 'Grades')} />
      </EntryGroup>
      <ActionButton label="返回課程" onPress={() => openCourse(task.courseId)} />
      <EntryGroup>
        <EntryRow
          icon="chatbox-ellipses-outline"
          name="對評分提出申訴"
          accessibilityHint="在課程申訴中選擇這門課"
          onPress={() => safeNavigate(navigation, 'CourseAppeals')}
        />
      </EntryGroup>
    </>,
  );
}
