'use client';

import Link from 'next/link';
import { useEffect, useId, useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import {
  parseCourseworkWorkloadRequest,
  type CourseworkWorkloadRequest,
} from '@campus/shared/src/courseworkWorkload';
import { studyTaskStatus, type NuniStudyTask } from '@campus/shared/src/nuniStudyAgenda';
import { formatTaipeiDateTime, parseTaipeiInstant } from '@campus/shared/src/taipeiTime';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { CampusIcon } from '@/components/CampusIcon';
import { usePersonalImportScope } from '@/lib/usePersonalImports';
import { useNuniSession } from './Session';
import { AssistantCardStack } from './assistant/AssistantCards';
import { isAssistantCalendarActionReady } from './assistant/execution';
import { classroomCourseHref } from './studyNavigation';
import { useStudyWorkloadExecution } from './useStudyWorkloadExecution';
import {
  requestStudyWorkload,
  type StudyWorkloadPreview,
  type StudyWorkloadScope,
} from './studyWorkloadClient';
import styles from './StudyWorkloadPlanner.module.css';

type Props = {
  tasks: NuniStudyTask[];
  loading?: boolean;
  partial?: boolean;
  context?: string;
  onRefresh?: () => void;
};
const taskKey = (task: Pick<NuniStudyTask, 'courseId' | 'kind' | 'id'>) =>
  JSON.stringify([task.courseId, task.kind, task.id]);
const EMPTY_CARDS: StudyWorkloadPreview['cards'] = [];

function taskSnapshot(tasks: NuniStudyTask[], keys: readonly string[]) {
  return JSON.stringify(
    keys.map((key) => {
      const matches = tasks.filter((task) => taskKey(task) === key);
      return matches.length === 1
        ? matches.map((task) => [
            task.courseId,
            task.kind,
            task.id,
            task.title,
            task.courseTitle,
            task.dueAt,
            task.state,
            task.submittedAt,
          ])
        : null;
    }),
  );
}

const REASONS: Record<string, string> = {
  capacity: '可用時間不足',
  deadline: '截止前的時間不足',
  deadline_missing: '尚未提供截止時間',
  deadline_invalid: '截止時間無法核對',
  submitted: '已繳交或作答，已略過',
  closed: '已停止收件，已略過',
  source_unavailable: '課務來源暫時無法核對',
  selection_unavailable: '課程資格或指定項目無法核對',
  api_budget: '本次來源查詢已達上限，請分次安排',
  session_limit: '本次已達十二段，剩餘時間尚未安排',
  schedule_unavailable: '課表、學期或行程尚未核對完整',
};

type PreviewState = {
  result: StudyWorkloadPreview;
  request: CourseworkWorkloadRequest;
  keys: string[];
  source: string;
  inputs: string;
};

/** The key on the parent makes a session or school change a new, empty working lifetime. */
export function StudyWorkloadPlannerContent({
  scope,
  tasks,
  loading = false,
  partial = false,
  context = '',
  onRefresh,
}: Props & { scope: StudyWorkloadScope }) {
  const panelId = useId();
  const [expanded, setExpanded] = useState(false);
  const [selection, setSelection] = useState<Record<string, string>>({});
  const [fromTime, setFromTime] = useState('18:00');
  const [toTime, setToTime] = useState('22:00');
  const [dailyBudget, setDailyBudget] = useState('120');
  const [sessionMinutes, setSessionMinutes] = useState('30');
  const [preview, setPreview] = useState<PreviewState | null>(null);
  const [planning, setPlanning] = useState(false);
  const [error, setError] = useState('');
  const flight = useRef<AbortController | null>(null);
  const mounted = useRef(false);
  const source = useRef(tasks);
  const sourceLoading = useRef(loading);
  const candidates = tasks.filter((task) => studyTaskStatus(task) === 'pending');
  const validKeys = new Set(candidates.map(taskKey));
  const selectedKeys = Object.keys(selection).filter((key) => validKeys.has(key));
  const inputs = JSON.stringify([
    selectedKeys.map((key) => [key, selection[key]]),
    fromTime,
    toTime,
    dailyBudget,
    sessionMinutes,
  ]);
  const currentInputs = useRef(inputs);
  useLayoutEffect(() => {
    source.current = tasks;
    sourceLoading.current = loading;
    currentInputs.current = inputs;
  }, [tasks, loading, inputs]);
  const sourceCurrent =
    !preview ||
    (!loading && taskSnapshot(tasks, preview.keys) === preview.source && inputs === preview.inputs);
  const execution = useStudyWorkloadExecution(
    scope,
    preview?.result.cards ?? EMPTY_CARDS,
    preview?.result.expiresAt ?? null,
    sourceCurrent,
  );
  const busy = planning || execution.pending !== null;
  const savedSome = execution.displayCards.some(
    (card) => execution.states[card.mutationId]?.status === 'verified',
  );
  const allSettled =
    execution.displayCards.length > 0 &&
    execution.displayCards.every((card) => {
      const state = execution.states[card.mutationId];
      return (
        state?.status === 'cancelled' ||
        state?.status === 'superseded' ||
        isAssistantCalendarActionReady(state)
      );
    });
  const locked = busy || execution.hasUnresolved || savedSome;
  const currentSnapshot = taskSnapshot(tasks, selectedKeys);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      flight.current?.abort();
    };
  }, []);

  function changeSelection(task: NuniStudyTask, checked: boolean) {
    if (locked) return;
    setError('');
    const key = taskKey(task);
    setSelection((current) => {
      if (checked) return { ...current, [key]: '60' };
      const next = { ...current };
      delete next[key];
      return next;
    });
  }

  async function prepare(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (flight.current || busy || loading || !execution.checkBeforePreview()) return;
    let request: CourseworkWorkloadRequest;
    try {
      request = parseCourseworkWorkloadRequest({
        tasks: selectedKeys.map((key) => {
          const task = candidates.find((item) => taskKey(item) === key)!;
          return {
            workspaceId: task.courseId,
            taskId: task.id,
            kind: task.kind,
            estimatedMinutes: Number(selection[key]),
          };
        }),
        dailyBudgetMinutes: Number(dailyBudget),
        sessionMinutes: Number(sessionMinutes),
        fromTime,
        toTime,
      });
    } catch {
      setError(
        '請選一至六項、最多四門課；每項與每日上限為 1–480 分鐘，每段為 5–120 分鐘，結束時間需晚於開始時間。',
      );
      return;
    }
    const controller = new AbortController();
    flight.current = controller;
    setPlanning(true);
    setError('');
    const keys = [...selectedKeys];
    const snapshot = currentSnapshot;
    try {
      const result = await requestStudyWorkload(scope, request, controller.signal);
      if (!mounted.current || controller.signal.aborted) return;
      if (
        sourceLoading.current ||
        taskSnapshot(source.current, keys) !== snapshot ||
        currentInputs.current !== inputs
      ) {
        setError('選取的課務已變更，請更新後重新安排。');
        return;
      }
      if (!execution.checkBeforePreview()) return;
      setPreview({ result, request, keys, source: snapshot, inputs });
    } catch (failure) {
      if (mounted.current && !controller.signal.aborted)
        setError(failure instanceof Error ? failure.message : '安排未完成，請稍後重試。');
    } finally {
      if (flight.current === controller) flight.current = null;
      if (mounted.current) setPlanning(false);
    }
  }

  const result = preview?.result.workload;
  const hiddenDraft = preview !== null && !sourceCurrent && !savedSome && !execution.hasUnresolved;
  return (
    <section className={styles.panel} aria-label="課業時間安排">
      <Button
        type="button"
        variant="outline"
        icon={<CampusIcon name="calendar" size={18} />}
        aria-expanded={expanded}
        aria-controls={panelId}
        onClick={() => setExpanded((value) => !value)}
      >
        安排讀書時間
      </Button>
      {expanded && (
        <div id={panelId} className={styles.workspace}>
          <div className={styles.heading}>
            <h3>接下來七天</h3>
            {onRefresh && (
              <Button type="button" variant="ghost" disabled={busy || loading} onClick={onRefresh}>
                更新課務
              </Button>
            )}
          </div>
          <form
            onSubmit={(event) => {
              void prepare(event);
            }}
          >
            <fieldset className={styles.tasks} disabled={locked || loading}>
              <legend>選擇課務與剩餘分鐘</legend>
              {candidates.map((task) => {
                const key = taskKey(task);
                const selected = Object.hasOwn(selection, key);
                const label = `${task.courseTitle}・${task.title}`;
                return (
                  <div className={styles.choice} key={key}>
                    <label>
                      <input
                        type="checkbox"
                        checked={selected}
                        aria-label={`安排${label}`}
                        onChange={(event) => changeSelection(task, event.target.checked)}
                      />
                      <span className={styles.taskName}>
                        {label}
                        <span className={styles.deadline}>
                          {task.dueAt && parseTaipeiInstant(task.dueAt) !== null
                            ? `截止 ${formatTaipeiDateTime(task.dueAt, { seconds: false })}`
                            : '未提供截止時間'}
                        </span>
                      </span>
                    </label>
                    {selected ? (
                      <Input
                        type="number"
                        min={1}
                        max={480}
                        step={1}
                        aria-label={`${label}還需要幾分鐘`}
                        value={selection[key]}
                        inputMode="numeric"
                        onChange={(event) =>
                          setSelection((current) => ({ ...current, [key]: event.target.value }))
                        }
                      />
                    ) : (
                      <span />
                    )}
                  </div>
                );
              })}
              {!candidates.length && !loading && (
                <p className={styles.status}>目前沒有可安排的課務。</p>
              )}
            </fieldset>
            <div className={styles.settings}>
              <Input
                type="time"
                label="每天開始時間"
                value={fromTime}
                disabled={locked}
                onChange={(event) => setFromTime(event.target.value)}
              />
              <Input
                type="time"
                label="每天結束時間"
                value={toTime}
                disabled={locked}
                onChange={(event) => setToTime(event.target.value)}
              />
              <Input
                type="number"
                label="每日上限（含休息，分鐘）"
                min={1}
                max={480}
                step={1}
                value={dailyBudget}
                disabled={locked}
                onChange={(event) => setDailyBudget(event.target.value)}
              />
              <Input
                type="number"
                label="每段最長（分鐘）"
                min={5}
                max={120}
                step={1}
                value={sessionMinutes}
                disabled={locked}
                onChange={(event) => setSessionMinutes(event.target.value)}
              />
            </div>
            <div className={styles.actions}>
              <Button
                type="submit"
                variant="primary"
                loading={planning}
                disabled={locked || loading || !selectedKeys.length || !execution.canPrepare}
              >
                {planning ? '正在核對時間…' : '預覽安排'}
              </Button>
              {savedSome && allSettled && (
                <Button
                  type="button"
                  variant="outline"
                  disabled={busy}
                  onClick={() => {
                    if (!execution.resetCompleted()) return;
                    setSelection({});
                    setPreview(null);
                    setError('');
                    onRefresh?.();
                  }}
                >
                  安排其他課務
                </Button>
              )}
            </div>
          </form>
          {loading && (
            <p role="status" className={styles.status}>
              正在讀取課務…
            </p>
          )}
          {partial && (
            <p role="status" className={styles.status}>
              部分課務尚未讀取，請更新課務後補齊。
            </p>
          )}
          {error && (
            <p role="alert" className={styles.error}>
              {error}
            </p>
          )}
          {execution.error && (
            <p role="alert" className={styles.error}>
              {execution.error}
            </p>
          )}
          {!execution.ready && !execution.pending && (
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                void execution.retry();
              }}
            >
              重試行程核對
            </Button>
          )}
          {preview && !sourceCurrent && (
            <p role="alert" className={styles.error}>
              {savedSome || execution.hasUnresolved
                ? '課務或時間設定已變更，請先核對已送出的行程並取消剩餘安排。'
                : '課務或時間設定已變更，請重新預覽安排。'}
            </p>
          )}
          {result && !hiddenDraft && (
            <section className={styles.preview} aria-label="工作量預覽">
              <h4>安排預覽</h4>
              <dl className={styles.totals}>
                <div>
                  <dt>預估需要</dt>
                  <dd>{result.tasks.reduce((sum, task) => sum + task.estimatedMinutes, 0)} 分鐘</dd>
                </div>
                <div>
                  <dt>可安排</dt>
                  <dd>{result.plannedMinutes} 分鐘</dd>
                </div>
                <div>
                  <dt>尚未安排</dt>
                  <dd>{result.unplannedMinutes} 分鐘</dd>
                </div>
              </dl>
              {result.unplannedMinutes > 0 && (
                <p role="status" className={styles.shortage}>
                  還有 {result.unplannedMinutes} 分鐘尚未安排。
                </p>
              )}
              {result.tasks
                .filter((task) => task.reasons.length > 0)
                .map((task) => (
                  <p
                    className={styles.error}
                    key={JSON.stringify([task.workspaceId, task.kind, task.taskId])}
                  >
                    {task.title ?? '選取的課務'}：
                    {task.reasons.map((reason) => REASONS[reason] ?? '目前無法安排').join('；')}
                  </p>
                ))}
              {result.sessions.length > 0 && (
                <details className={styles.sessionDetails} open={!preview?.result.cards.length}>
                  <summary>課程與時段</summary>
                  <ol className={styles.sessions} aria-label="準備時段">
                    {result.sessions.map((session, index) => {
                      const task = result.tasks.find(
                        (task) =>
                          task.workspaceId === session.workspaceId &&
                          task.taskId === session.taskId &&
                          task.kind === session.kind,
                      )!;
                      return (
                        <li key={`${session.startAt}:${index}`}>
                          <Link
                            href={classroomCourseHref(task.workspaceId, context, {
                              id: task.taskId,
                              kind: task.kind,
                            })}
                          >
                            {task.courseTitle}・{task.title}
                          </Link>
                          <time dateTime={session.startAt}>
                            {formatTaipeiDateTime(session.startAt, { seconds: false })}
                            {' – '}
                            {formatTaipeiDateTime(session.endAt, { seconds: false })} ·{' '}
                            {session.minutes} 分鐘
                          </time>
                        </li>
                      );
                    })}
                  </ol>
                </details>
              )}
              {result.sessions.length > 0 && preview?.result.cards.length === 0 && (
                <p role="status" className={styles.status}>
                  個人行程儲存目前未開放。
                </p>
              )}
            </section>
          )}
          {(execution.recoveryCards.length > 0 || !hiddenDraft) && (
            <AssistantCardStack
              compact
              cards={execution.displayCards}
              states={execution.states}
              pending={busy}
              confirmationDisabled={!sourceCurrent || execution.recoveryCards.length > 0}
              onConfirm={(cards) => {
                void execution.confirm(cards);
              }}
              onCancel={(index) => {
                void execution.cancel(index);
              }}
              onReconcile={(card) => {
                void execution.reconcile(card);
              }}
            />
          )}
        </div>
      )}
    </section>
  );
}

export function StudyWorkloadPlanner(props: Props) {
  const { session, loading, error, pendingLogout } = useNuniSession();
  const { scope, loading: scopeLoading } = usePersonalImportScope();
  if (
    loading ||
    error ||
    pendingLogout ||
    scopeLoading ||
    !session ||
    scope.owner !== `platform:${session.platformAccountId}` ||
    scope.schoolId === 'personal'
  )
    return null;
  const identity = {
    context: session.context,
    accountId: session.platformAccountId,
    schoolId: scope.schoolId,
  };
  return <StudyWorkloadPlannerContent key={JSON.stringify(identity)} {...props} scope={identity} />;
}
