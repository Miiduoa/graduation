/**
 * Course Scores Screen — 學生看「某一門課」的成績清單（直接走 TronClass）
 *
 * 不經過 AcademicScreen；LearnStack 外層以 courses.view 保護（職員仍可走課綱查詢等路徑）。從 TronClass 真實拉：
 *   - tcFetchSelfScore(courseId)：個人整體成績
 *   - tcFetchScoreItems(courseId)：每個評量項與加權
 *   - tcFetchHomeworkScores(courseId)：作業分數
 *   - tcFetchCourseExams(courseId) + tcFetchExamSubmissions：測驗分數
 */
import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { View, ScrollView, RefreshControl } from 'react-native';

import { predictCurrent, commonTargets } from '@campus/shared';
import {
  tcBuildScoreUrl,
  tcBuildExamViewUrl,
  tcBuildFileViewUrl,
  tcFetchSelfScore,
  tcFetchScoreItems,
  tcFetchCourseExams,
  tcFetchExamSubmissions,
  tcFetchHomeworkActivities,
} from '../services/tronClassClient';
import { webBrowserOpenWithPuTronClassGate } from '../services/tronClassWebUiGate';
import { scoreRowsToPredictorItems } from '../services/gradePredictionFromScoreRows';
import {
  isDemoCourseId,
  demoFetchSelfScore,
  demoFetchScoreItems,
  demoFetchCourseExams,
  demoFetchExamSubmissions,
  demoFetchHomeworkActivities,
} from '../data/demoCoursesAdapter';
import { theme } from '../ui/theme';
import {
  ActionButton,
  StatePanel,
  StatusPill,
  SummaryCard,
  TaskCard,
  type StatusPillStatus,
} from '../ui/kit';

type RouteProps = {
  route?: {
    params?: {
      groupId?: string;
      groupName?: string;
      courseSpaceId?: string;
    };
  };
};

interface ScoreRow {
  id: string;
  title: string;
  category: 'homework' | 'exam' | 'quiz' | 'item';
  score: number | null;
  totalScore: number | null;
  weight: number | null;
  /** open = 測驗仍開放且尚未作答（不是待批改，也不是未繳交）。 */
  status: 'graded' | 'pending' | 'open' | 'missing' | 'unknown';
}

export default function CourseScoresScreen(props: RouteProps) {
  const groupName = props.route?.params?.groupName ?? '課內成績';
  const groupIdStr = props.route?.params?.groupId ?? props.route?.params?.courseSpaceId ?? '';
  const courseId = Number(groupIdStr.replace(/^tc:/, '')) || 0;

  const [checkedAt, setCheckedAt] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selfScore, setSelfScore] = useState<unknown>(null);
  const [rows, setRows] = useState<ScoreRow[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [selfFailed, setSelfFailed] = useState(false);
  /** Every source failed: a read failure, not an incomplete list. */
  const [loadFailed, setLoadFailed] = useState(false);
  const [showOutlook, setShowOutlook] = useState(false);

  const load = useCallback(async () => {
    setError(null);
    setLoadFailed(false);
    setCheckedAt(null);
    if (!courseId) {
      setError('沒有提供課程 ID');
      setLoading(false);
      setRefreshing(false);
      return;
    }

    try {
      const failures: string[] = [];
      const useDemo = isDemoCourseId(courseId);
      const [self, items, exams, homeworks] = useDemo
        ? [
            demoFetchSelfScore(courseId),
            demoFetchScoreItems(courseId),
            demoFetchCourseExams(courseId),
            demoFetchHomeworkActivities(courseId),
          ]
        : await Promise.all([
            tcFetchSelfScore(courseId).catch(() => { failures.push('總成績'); return null; }),
            tcFetchScoreItems(courseId).catch(() => { failures.push('評分項目'); return []; }),
            tcFetchCourseExams(courseId).catch(() => { failures.push('測驗'); return []; }),
            tcFetchHomeworkActivities(courseId).catch(() => { failures.push('作業'); return []; }),
          ]);

      setSelfScore(self);
      setSelfFailed(failures.includes('總成績'));

      const out: ScoreRow[] = [];

      // 作業分數
      for (const hw of homeworks) {
        const score = (hw as { student_score?: number | null }).student_score ?? null;
        out.push({
          id: `hw-${hw.id}`,
          title: hw.title ?? '作業',
          category: 'homework',
          score,
          totalScore: hw.total_score ?? null,
          weight: hw.weight ?? null,
          status: score !== null ? 'graded' : hw.submitted ? 'pending' : 'missing',
        });
      }

      // 測驗分數
      for (const e of exams) {
        let unavailable = false;
        const sub = useDemo
          ? demoFetchExamSubmissions(e.id)
          : await tcFetchExamSubmissions(e.id).catch(() => { unavailable = true; failures.push(e.title); return null; });
        const score = sub?.exam_final_score ?? sub?.exam_score ?? null;
        out.push({
          id: `exam-${e.id}`,
          title: e.title,
          category: e.type === 'exam' ? 'exam' : 'quiz',
          score,
          totalScore: e.total_score,
          weight: null,
          status: unavailable
            ? 'unknown'
            : score !== null
              ? 'graded'
              : e.submitted_times > 0
                ? 'pending'
                : e.is_closed
                  ? 'missing'
                  : 'open',
        });
      }

      // 其他評分項目（從 scoreItems）
      for (const item of items) {
        const itemAny = item as Record<string, unknown>;
        const itemId = String(itemAny.id ?? '');
        // 已經有對應的 exam/hw 就跳過
        if (out.some((r) => r.id.endsWith(itemId))) continue;
        out.push({
          id: `item-${itemId}`,
          title: String(itemAny.title ?? itemAny.name ?? '評分項'),
          category: 'item',
          score: typeof itemAny.score === 'number' ? itemAny.score : null,
          totalScore: typeof itemAny.total_score === 'number' ? itemAny.total_score : null,
          weight: typeof itemAny.weight === 'number' ? itemAny.weight : null,
          status: typeof itemAny.score === 'number' ? 'graded' : 'pending',
        });
      }

      setRows(out);
      setCheckedAt(new Date().toISOString());
      if (['總成績', '評分項目', '測驗', '作業'].every((source) => failures.includes(source))) {
        setLoadFailed(true);
      }
      if (failures.length) setError(`${failures.join('、')}尚未取得；完整進度未知，請重新整理。`);
    } catch (e) {
      setSelfScore(null);
      setSelfFailed(true);
      setLoadFailed(true);
      setRows([]);
      setError((e as Error)?.message ?? '載入失敗');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [courseId]);

  useEffect(() => {
    load();
  }, [load]);

  const stats = useMemo(() => {
    const graded = rows.filter((r) => r.status === 'graded' && r.score !== null && r.totalScore);
    if (error || graded.length === 0) return { count: rows.length, gradedCount: graded.length, avgPct: null };
    const totalPct = graded.reduce((acc, r) => acc + (r.score! / r.totalScore!) * 100, 0);
    return {
      count: rows.length,
      gradedCount: graded.length,
      avgPct: Math.round((totalPct / graded.length) * 10) / 10,
    };
  }, [rows, error]);

  const gradeOutlook = useMemo(() => {
    if (rows.length === 0 || error) return null;
    const items = scoreRowsToPredictorItems(rows);
    if (items.length === 0) return null;
    const snapshot = predictCurrent(items);
    if (snapshot.totalWeight <= 0) return null;
    return { snapshot, targets: commonTargets(items) };
  }, [rows, error]);

  const demo = isDemoCourseId(courseId);
  const retry = () => {
    setRefreshing(true);
    void load();
  };
  const openOriginal = (r: ScoreRow) => {
    const id = Number(r.id.replace(/^(hw|exam|item)-/, ''));
    const url =
      r.category === 'homework'
        ? tcBuildFileViewUrl(courseId, id)
        : r.category === 'exam' || r.category === 'quiz'
          ? tcBuildExamViewUrl(courseId, id)
          : tcBuildScoreUrl(courseId);
    void webBrowserOpenWithPuTronClassGate(url);
  };
  const readAt = checkedAt
    ? new Date(checkedAt).toLocaleString('zh-TW', { timeZone: 'Asia/Taipei', hour12: false })
    : '待確認';

  const weightedSelf =
    selfScore &&
    typeof selfScore === 'object' &&
    selfScore !== null &&
    typeof (selfScore as { final_score?: unknown }).final_score === 'number'
      ? `${(selfScore as { final_score: number }).final_score}`
      : null;

  const page = (body: React.ReactNode) => (
    <ScrollView
      style={{ flex: 1, backgroundColor: theme.colors.bg }}
      contentContainerStyle={{
        paddingHorizontal: theme.layout.screenHorizontalPadding,
        paddingTop: 16,
        paddingBottom: 64,
        gap: 16,
      }}
      accessibilityLabel="課內成績列表"
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          title="重新整理"
          tintColor={theme.colors.accent}
          accessibilityLabel="重新整理課內成績"
          onRefresh={retry}
        />
      }
    >
      {demo ? (
        <View style={{ flexDirection: 'row' }} testID="course-scores-demo">
          <StatusPill tone="neutral" label="課內成績示範" icon="flask-outline" />
        </View>
      ) : null}
      {body}
    </ScrollView>
  );

  if (loading) {
    return page(<StatePanel kind="loading" title="正在讀取課內成績" testID="course-scores-loading" />);
  }
  if (!courseId) {
    return page(<StatePanel kind="error" title="找不到這門課的成績" testID="course-scores-missing-course" />);
  }
  if (loadFailed) {
    return page(
      <StatePanel
        kind="error"
        title="課內成績暫時無法讀取"
        primaryAction={{ label: '重新整理', onPress: retry }}
        testID="course-scores-failed"
      />,
    );
  }

  const selectedRow = selected ? rows.find((r) => r.id === selected) : null;
  if (selectedRow) {
    const r = selectedRow;
    const back = () => setSelected(null);
    const statusLabel = STATUS_PILL[r.status].label;
    const weightRow = { label: '評分權重', value: r.weight !== null ? `${r.weight}%` : '未提供' };
    if (r.status === 'graded') {
      return page(
        <>
          <SummaryCard
            title="課內評分項目"
            titleAccessory={<StatusPill status="done" label="已批改" />}
            rows={[
              { label: '項目', value: r.title },
              { label: '得分／滿分', value: `${r.score}${r.totalScore ? ` / ${r.totalScore}` : ''}` },
              weightRow,
              { label: '來源更新時間', value: '待確認' },
              { label: '本次讀取', value: readAt },
            ]}
            testID="course-score-item"
          />
          <ActionButton
            label={r.category === 'homework' ? '查看原始作業' : r.category === 'item' ? '查看校方原頁' : '查看原始測驗'}
            icon="open-outline"
            onPress={() => openOriginal(r)}
          />
          <ActionButton label="返回課內成績" variant="ghost" onPress={back} />
        </>,
      );
    }
    const title =
      r.status === 'pending'
        ? '這個評分項目尚未公布'
        : r.status === 'open'
          ? '這份測驗尚未作答'
          : r.status === 'missing'
          ? '這個評量尚未繳交'
          : '這個評量結果未知';
    return page(
      <>
        <StatePanel
          kind={r.status === 'unknown' ? 'pending' : r.status === 'missing' ? 'unavailable' : 'empty'}
          title={title}
          rows={[{ label: '項目', value: r.title }, weightRow, { label: '狀態', value: statusLabel }]}
          testID="course-score-item-state"
        />
        <ActionButton
          label={r.status === 'unknown' ? '重新整理' : '查看校方繳交紀錄'}
          icon={r.status === 'unknown' ? undefined : 'open-outline'}
          onPress={() => (r.status === 'unknown' ? retry() : openOriginal(r))}
        />
        <ActionButton label="返回成績" variant="ghost" onPress={back} />
      </>,
    );
  }

  if (showOutlook && gradeOutlook) {
    return page(
      <>
        <SummaryCard
          title="加權成績試算"
          rows={[
            {
              label: '可能情境',
              value:
                gradeOutlook.snapshot.likelyCase !== null ? `${gradeOutlook.snapshot.likelyCase}%` : '—',
            },
            {
              label: '成績區間',
              value: `${gradeOutlook.snapshot.worstCase}% — ${gradeOutlook.snapshot.bestCase}%`,
            },
            ...(gradeOutlook.snapshot.letterGrade
              ? [{ label: '參考等第', value: gradeOutlook.snapshot.letterGrade }]
              : []),
          ]}
          testID="course-score-outlook"
        />
        <SummaryCard
          title="達到目標還需要多少分"
          rows={gradeOutlook.targets.map(({ target, result }) => ({
            label: `總成績 ${target}%`,
            value:
              result.requiredAveragePercent !== null
                ? `均標 ${result.requiredAveragePercent}% · ${feasibilityLabelZh(result.feasibility)}`
                : result.explanation,
            tone: result.feasibility === 'impossible' ? ('danger' as const) : ('default' as const),
          }))}
          testID="course-score-targets"
        />
        <SummaryCard
          title="加權試算依據"
          rows={[
            { label: '已批改項目', value: `${stats.gradedCount} / ${stats.count}` },
            { label: '本次讀取', value: readAt },
            { label: '待批改與未取得', value: '不換算成零分' },
          ]}
          testID="course-score-basis"
        />
        <ActionButton label="返回課內成績" variant="ghost" onPress={() => setShowOutlook(false)} />
      </>,
    );
  }

  return page(
    <>
      <SummaryCard
        title={`${groupName}課內成績`}
        rows={[
          {
            label: '已批改項目平均',
            value: stats.avgPct === null ? '—' : `${stats.avgPct}%`,
          },
          { label: '已批改／總項目', value: error ? '待確認' : `${stats.gradedCount} / ${stats.count}` },
          {
            label: '校方總成績',
            value: selfFailed ? '待確認' : weightedSelf ?? '未公布',
            tone: selfFailed ? 'warning' : 'default',
          },
          { label: '來源', value: demo ? '示範資料' : '校方正式（TronClass）' },
        ]}
        testID="course-scores-summary"
      />
      {error ? (
        <StatePanel
          kind="pending"
          title="課內成績目前不完整"
          message={error}
          primaryAction={{ label: '重新整理', onPress: retry }}
          testID="course-scores-partial"
        />
      ) : null}
      {rows.length === 0 && !error ? (
        <StatePanel
          kind="empty"
          title="尚無可顯示的課內成績"
          primaryAction={{ label: '重新整理', onPress: retry }}
          testID="course-scores-empty"
        />
      ) : (
        <View style={{ gap: 12 }}>
          {rows.map((r) => {
            const pill = STATUS_PILL[r.status];
            const meta = [
              r.score !== null ? `${r.score}${r.totalScore ? ` / ${r.totalScore}` : ''}` : '',
              r.weight !== null ? `權重 ${r.weight}%` : '',
            ]
              .filter(Boolean)
              .join(' · ');
            return (
              <TaskCard
                key={r.id}
                testID={`course-score-${r.id}`}
                title={r.title}
                status={<StatusPill status={pill.status} label={pill.label} />}
                meta={meta || CATEGORY_LABEL[r.category]}
                accessibilityLabel={[r.title, CATEGORY_LABEL[r.category], pill.label, meta]
                  .filter(Boolean)
                  .join('，')}
                onPress={() => setSelected(r.id)}
              />
            );
          })}
        </View>
      )}
      {gradeOutlook ? (
        <ActionButton
          label="查看加權試算"
          variant="secondary"
          accessibilityHint="依目前讀到的權重與批改狀態推估總成績範圍"
          onPress={() => setShowOutlook(true)}
        />
      ) : null}
    </>,
  );
}

const STATUS_PILL: Record<ScoreRow['status'], { status: StatusPillStatus; label: string }> = {
  graded: { status: 'done', label: '已批改' },
  pending: { status: 'pending', label: '待批改' },
  open: { status: 'pending', label: '尚未作答' },
  missing: { status: 'error', label: '未繳交' },
  unknown: { status: 'unknown', label: '待確認' },
};

const CATEGORY_LABEL: Record<ScoreRow['category'], string> = {
  homework: '作業',
  exam: '考試',
  quiz: '小考',
  item: '評量項',
};

function feasibilityLabelZh(f: 'easy' | 'doable' | 'hard' | 'impossible'): string {
  switch (f) {
    case 'easy':
      return '壓力低';
    case 'doable':
      return '合理';
    case 'hard':
      return '偏高';
    case 'impossible':
      return '不可達';
    default:
      return f;
  }
}
