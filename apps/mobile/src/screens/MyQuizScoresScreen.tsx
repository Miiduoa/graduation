/**
 * 我的測驗成績（LA901–LA906）：跨課程列出每份測驗的批改狀態。
 *
 * 資料源：tcFetchCourses → tcFetchCourseExams → tcFetchExamSubmissions。
 * - 課程清單讀不到 → 讀取失敗（不顯示成「沒有成績」）
 * - 部分課程或分數讀不到 → 未完整取得，平均只算已批改項目
 * - 分數讀不到的項目顯示「待確認」，不當成待批改或未繳交
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { RefreshControl, ScrollView, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { safeNavigate } from '../utils/safeNavigate';
import { theme } from '../ui/theme';
import { useThemeVersion } from '../ui/useThemeStyleSheet';
import {
  ActionButton,
  SegmentedTabs,
  StatePanel,
  StatusPill,
  SummaryCard,
  TaskCard,
  type StatusPillStatus,
} from '../ui/kit';
import { isTronClassDataFetchEnabled } from '../services/tronClassDataEnabled';
import {
  tcFetchCourses,
  tcFetchCourseExams,
  tcFetchExamSubmissions,
  type TCExamInfo,
} from '../services/tronClassClient';

/** open = 尚未作答且仍開放（不是待批改，也不是未繳交）。 */
export type QuizResultState = 'graded' | 'pending' | 'open' | 'missing' | 'unknown';

export interface ExamRow {
  courseName: string;
  courseId: number;
  exam: TCExamInfo;
  score: number | null;
  percentage: number | null;
  total: number | null;
  state: QuizResultState;
}

type Filter = 'all' | 'quiz' | 'exam';

const STATE_PILL: Record<QuizResultState, { status: StatusPillStatus; label: string }> = {
  graded: { status: 'done', label: '已批改' },
  pending: { status: 'pending', label: '待批改' },
  open: { status: 'pending', label: '尚未作答' },
  missing: { status: 'error', label: '未繳交' },
  unknown: { status: 'unknown', label: '待確認' },
};

type LoadState =
  | { kind: 'loading' }
  | { kind: 'not-connected' }
  | { kind: 'failed' }
  | { kind: 'ready'; rows: ExamRow[]; failedCourses: number; totalCourses: number };

export function resultStateOf(
  exam: TCExamInfo,
  submission: Awaited<ReturnType<typeof tcFetchExamSubmissions>> | 'failed',
): { state: QuizResultState; score: number | null } {
  if (submission === 'failed' || submission === null) return { state: 'unknown', score: null };
  const score = submission.exam_final_score ?? submission.exam_score ?? null;
  if (typeof score === 'number') return { state: 'graded', score };
  const submitted = (submission.submissions?.length ?? 0) > 0 || (exam.submitted_times ?? 0) > 0;
  if (!submitted) return { state: exam.is_closed ? 'missing' : 'open', score: null };
  return { state: 'pending', score: null };
}

const dateText = (value: string | null | undefined) => {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(date.getMonth() + 1)}/${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
};

export default function MyQuizScoresScreen() {
  useThemeVersion();
  const navigation = useNavigation<any>();
  const [state, setState] = useState<LoadState>({ kind: 'loading' });
  const [refreshing, setRefreshing] = useState(false);
  const [filter, setFilter] = useState<Filter>('all');
  const [selected, setSelected] = useState<string | null>(null);
  const request = useRef(0);

  const load = useCallback(async () => {
    const version = ++request.current;
    if (!isTronClassDataFetchEnabled()) {
      setState({ kind: 'not-connected' });
      setRefreshing(false);
      return;
    }
    try {
      const courses = await tcFetchCourses();
      const collected: ExamRow[] = [];
      let failedCourses = 0;
      for (const c of courses) {
        try {
          const exams = await tcFetchCourseExams(c.id);
          for (const e of exams) {
            const sub = await tcFetchExamSubmissions(e.id).catch(() => 'failed' as const);
            const { state: resultState, score } = resultStateOf(e, sub);
            collected.push({
              courseName: c.name,
              courseId: c.id,
              exam: e,
              score,
              total: e.total_score,
              state: resultState,
              percentage:
                typeof score === 'number' && e.total_score ? (score / e.total_score) * 100 : null,
            });
          }
        } catch {
          failedCourses += 1;
        }
      }
      if (version !== request.current) return;
      if (courses.length > 0 && failedCourses === courses.length) setState({ kind: 'failed' });
      else setState({ kind: 'ready', rows: collected, failedCourses, totalCourses: courses.length });
    } catch {
      if (version === request.current) setState({ kind: 'failed' });
    } finally {
      if (version === request.current) setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void load();
    return () => {
      request.current += 1;
    };
  }, [load]);

  const rows = state.kind === 'ready' ? state.rows : [];
  const filtered = useMemo(
    () => (filter === 'all' ? rows : rows.filter((r) => r.exam.type === filter)),
    [rows, filter],
  );
  const stats = useMemo(() => {
    const graded = filtered.filter((r) => r.percentage !== null);
    const avg = graded.length
      ? Math.round((graded.reduce((acc, r) => acc + (r.percentage ?? 0), 0) / graded.length) * 10) / 10
      : null;
    return { count: filtered.length, gradedCount: graded.length, avg };
  }, [filtered]);

  const goCourse = () => {
    safeNavigate(navigation, 'CoursesHome', undefined, { fallbackMessage: '返回課程' });
  };
  const retry = () => {
    setRefreshing(true);
    void load();
  };

  const body = (() => {
    if (state.kind === 'loading') {
      return (
        <>
          <StatePanel kind="loading" title="正在讀取測驗成績" testID="quiz-scores-loading" />
          <ActionButton label="返回課程" variant="ghost" onPress={goCourse} />
        </>
      );
    }
    if (state.kind === 'not-connected') {
      return (
        <StatePanel
          kind="unavailable"
          title="課程平台尚未連線"
          primaryAction={{ label: '返回課程', onPress: goCourse }}
          testID="quiz-scores-not-connected"
        />
      );
    }
    if (state.kind === 'failed') {
      return (
        <StatePanel
          kind="error"
          title="測驗成績讀取失敗"
          primaryAction={{ label: '重新整理', onPress: retry }}
          secondaryAction={{ label: '返回課程', onPress: goCourse }}
          testID="quiz-scores-failed"
        />
      );
    }

    const row = selected ? rows.find((r) => `${r.courseId}-${r.exam.id}` === selected) : null;
    if (row) {
      const graded = row.state === 'graded';
      return (
        <>
          <SummaryCard
            title={graded ? '測驗成績明細' : row.state === 'pending' ? '測驗尚待批改' : row.state === 'open' ? '這份測驗尚未作答' : row.state === 'missing' ? '這個評量尚未繳交' : '這個評量結果未知'}
            rows={[
              { label: '課程', value: row.courseName },
              { label: '測驗', value: row.exam.title },
              {
                label: graded ? '得分／滿分' : '得分',
                value: graded
                  ? `${row.score}${row.total ? ` / ${row.total}` : ''}`
                  : STATE_PILL[row.state].label,
                tone: row.state === 'missing' ? 'danger' : row.state === 'unknown' ? 'warning' : 'default',
              },
              ...(graded && row.percentage !== null
                ? [{ label: '百分比', value: `${Math.round(row.percentage)}%` }]
                : [{ label: '平均計算', value: '不列入' }]),
            ]}
            testID="quiz-score-detail"
          />
          <ActionButton
            label="前往課程"
            variant="secondary"
            onPress={() => {
              safeNavigate(
                navigation,
                'CourseModules',
                { groupId: String(row.courseId), groupName: row.courseName },
                { fallbackMessage: '即將跳到課程教材' },
              );
            }}
          />
          <ActionButton label="返回測驗成績" variant="ghost" onPress={() => setSelected(null)} />
        </>
      );
    }

    if (rows.length === 0 && state.failedCourses === 0) {
      return (
        <StatePanel
          kind="empty"
          title="尚無測驗成績"
          primaryAction={{ label: '返回課程', onPress: goCourse }}
          testID="quiz-scores-empty"
        />
      );
    }

    return (
      <>
        {state.failedCourses > 0 ? (
          <StatePanel
            kind="pending"
            title="測驗成績未完整取得"
            rows={[
              { label: '已讀取', value: `${state.totalCourses - state.failedCourses} 門課` },
              { label: '尚未取得', value: `${state.failedCourses} 門課`, tone: 'warning' },
              { label: '完整平均', value: '待確認' },
            ]}
            primaryAction={{ label: '重新整理', onPress: retry }}
            testID="quiz-scores-partial"
          />
        ) : null}
        <SegmentedTabs
          tabs={[
            { id: 'all', label: '全部' },
            { id: 'quiz', label: '小考' },
            { id: 'exam', label: '考試' },
          ]}
          selected={filter}
          onSelect={(id) => setFilter(id as Filter)}
          accessibilityLabel="類型"
          testID="quiz-filter"
        />
        {filtered.length === 0 ? (
          <StatePanel
            kind="empty"
            title="這個篩選沒有測驗成績"
            primaryAction={{ label: '顯示全部', onPress: () => setFilter('all') }}
            testID="quiz-scores-filter-empty"
          />
        ) : (
          <>
            <SummaryCard
              rows={[
                { label: '已批改項目平均', value: stats.avg === null ? '—' : `${stats.avg}%` },
                { label: '已批改／讀取項目', value: `${stats.gradedCount} / ${stats.count}` },
              ]}
              testID="quiz-scores-summary"
            />
            <View style={{ gap: 12 }}>
              {filtered.map((r) => {
                const key = `${r.courseId}-${r.exam.id}`;
                const pill = STATE_PILL[r.state];
                const meta =
                  r.state === 'graded'
                    ? `${r.score}${r.total ? ` / ${r.total}` : ''}`
                    : dateText(r.exam.end_time);
                return (
                  <TaskCard
                    key={key}
                    testID={`quiz-row-${key}`}
                    title={`${r.courseName} · ${r.exam.title}`}
                    status={<StatusPill status={pill.status} label={pill.label} />}
                    meta={meta || undefined}
                    accessibilityLabel={[r.courseName, r.exam.title, pill.label, meta].filter(Boolean).join('，')}
                    onPress={() => setSelected(key)}
                  />
                );
              })}
            </View>
          </>
        )}
      </>
    );
  })();

  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: theme.colors.bg }}
      contentContainerStyle={{
        paddingHorizontal: theme.layout.screenHorizontalPadding,
        paddingTop: 16,
        paddingBottom: 64,
        gap: 16,
      }}
      refreshControl={
        <RefreshControl refreshing={refreshing} tintColor={theme.colors.accent} onRefresh={retry} />
      }
    >
      {body}
    </ScrollView>
  );
}
