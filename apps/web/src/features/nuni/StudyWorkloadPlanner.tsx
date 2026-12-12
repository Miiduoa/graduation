'use client';

import Link from 'next/link';
import { useEffect, useId, useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import {
  courseworkWorkloadIdentity,
  courseworkWorkloadKey,
  parseCourseworkWorkloadRequest,
  type CourseworkWorkloadRequest,
} from '@campus/shared/src/courseworkWorkload';
import type { NuniStudyTask } from '@campus/shared/src/nuniStudyAgenda';
import { formatTaipeiDateTime, parseTaipeiInstant } from '@campus/shared/src/taipeiTime';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { CampusIcon } from '@/components/CampusIcon';
import { usePersonalImportScope } from '@/lib/usePersonalImports';
import { useTronClassCoursework } from '@/lib/useTronClassCoursework';
import { useClientNow } from '@/lib/useMaterialClientState';
import { useNuniSession } from './Session';
import { StudyWorkloadCards } from './StudyWorkloadCards';
import { StudyWeek } from './StudyWeek';
import { StudyFocus } from './StudyFocus';
import { isAssistantCalendarActionReady } from './assistant/execution';
import {
  nuniWorkloadSources,
  tronClassWorkloadSources,
  workloadSourceHref,
  workloadSourceLabel,
  workloadSourceSnapshot,
  type StudyWorkloadSource,
} from './studyWorkloadSources';
import { useStudyWorkloadExecution } from './useStudyWorkloadExecution';
import { useStudyWorkloadPreferences } from './useStudyWorkloadPreferences';
import { parseStudyWorkloadSettings } from './studyWorkloadPreferences';
import {
  requestStudyWorkload,
  type StudyWorkloadPreview,
  type StudyWorkloadScope,
} from './studyWorkloadClient';
import styles from './StudyWorkloadPlanner.module.css';

type Props = {
  showWeek?: boolean;
  tasks: NuniStudyTask[];
  loading?: boolean;
  partial?: boolean;
  platformIncomplete?: boolean;
  context?: string;
  onRefresh?: () => void;
  school?: Pick<ReturnType<typeof useTronClassCoursework>, 'view' | 'load'>;
  /** Display filter only; undefined includes all verified school courses, null includes none. */
  schoolCourseId?: number | null;
};
const EMPTY_CARDS: StudyWorkloadPreview['cards'] = [];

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
  existing_plan_changed: '先前安排已刪除或修改，請到行事曆核對後再安排',
  existing_source_changed: '先前安排的課務已變更，請先核對原安排',
  existing_plan_unavailable: '先前安排暫時無法核對，請稍後重試',
};

type PreviewState = {
  result: StudyWorkloadPreview;
  request: CourseworkWorkloadRequest;
  keys: string[];
  source: string;
  inputs: string;
};

/** The key on the parent makes a session or school change a new, empty working lifetime. */
export function StudyWorkloadPlannerContent(props: Props & { scope: StudyWorkloadScope }) {
  const preferences = useStudyWorkloadPreferences(props.scope);
  if (!preferences.ready)
    return (
      <section className={styles.panel} aria-label="課業時間安排">
        <Button type="button" variant="outline" disabled>
          安排讀書時間
        </Button>
      </section>
    );
  return (
    <StudyWorkloadPlannerForm
      {...props}
      preferences={preferences}
      key={JSON.stringify([
        props.scope.context,
        props.scope.accountId,
        props.scope.schoolId,
        preferences.generation,
      ])}
    />
  );
}

function StudyWorkloadPlannerForm({
  scope,
  showWeek,
  preferences,
  tasks,
  loading = false,
  partial = false,
  platformIncomplete = false,
  school,
  schoolCourseId,
  context = '',
  onRefresh,
}: Props & {
  scope: StudyWorkloadScope;
  preferences: ReturnType<typeof useStudyWorkloadPreferences>;
}) {
  const panelId = useId();
  const [expanded, setExpanded] = useState(preferences.generation > 1);
  const [editing, setEditing] = useState(true);
  const formRef = useRef<HTMLFormElement>(null);
  const cardsRef = useRef<HTMLDivElement>(null);
  const [selection, setSelection] = useState<Record<string, string>>({});
  const [fromTime, setFromTime] = useState(preferences.loaded.fromTime);
  const [toTime, setToTime] = useState(preferences.loaded.toTime);
  const [dailyBudget, setDailyBudget] = useState(String(preferences.loaded.dailyBudgetMinutes));
  const [sessionMinutes, setSessionMinutes] = useState(String(preferences.loaded.sessionMinutes));
  const [estimates, setEstimates] = useState<Record<string, number>>(preferences.loaded.estimates);
  const [preview, setPreview] = useState<PreviewState | null>(null);
  const [planning, setPlanning] = useState(false);
  const [error, setError] = useState('');
  const flight = useRef<AbortController | null>(null);
  const mounted = useRef(false);
  const clock = useClientNow();
  const schoolSource = tronClassWorkloadSources(school?.view, scope.schoolId, clock ?? NaN);
  const schoolItems = schoolSource.items.filter(
    (item) =>
      schoolCourseId === undefined ||
      (item.identity.source === 'tronclass' && item.identity.courseId === schoolCourseId),
  );
  const sources = [...nuniWorkloadSources(platformIncomplete ? [] : tasks), ...schoolItems];
  const source = useRef(sources);
  const candidates = sources.filter((item) => item.pending);
  const validKeys = new Set(candidates.map((item) => item.key));
  const selectedKeys = Object.keys(selection).filter((key) => validKeys.has(key));
  const selectedLoading =
    loading &&
    sources.some((item) => selectedKeys.includes(item.key) && item.identity.source !== 'tronclass');
  const sourceLoading = useRef(selectedLoading);
  if (selectedKeys.length !== Object.keys(selection).length) {
    // A source that disappears or stops accepting work must be selected again if it returns.
    setSelection(Object.fromEntries(selectedKeys.map((key) => [key, selection[key]])));
  }
  const currentSnapshot = workloadSourceSnapshot(sources, selectedKeys);
  const sourceSnapshot = JSON.stringify([selectedLoading, currentSnapshot]);
  const [observedSource, setObservedSource] = useState({ snapshot: sourceSnapshot, epoch: 0 });
  if (observedSource.snapshot !== sourceSnapshot) {
    // Keep a refresh or transient source change from reviving an older confirmation.
    setObservedSource({ snapshot: sourceSnapshot, epoch: observedSource.epoch + 1 });
  }
  const inputs = JSON.stringify([
    selectedKeys.map((key) => [key, selection[key]]),
    fromTime,
    toTime,
    dailyBudget,
    sessionMinutes,
    preferences.epoch,
    observedSource.epoch,
  ]);
  const currentInputs = useRef(inputs);
  useLayoutEffect(() => {
    source.current = sources;
    sourceLoading.current = selectedLoading;
    currentInputs.current = inputs;
  });
  const sourceCurrent =
    !preview ||
    (!selectedLoading &&
      workloadSourceSnapshot(sources, preview.keys) === preview.source &&
      inputs === preview.inputs);
  const execution = useStudyWorkloadExecution(
    scope,
    preview?.result.cards ?? EMPTY_CARDS,
    preview?.result.expiresAt ?? null,
    sourceCurrent,
  );
  const [recoveryCount, setRecoveryCount] = useState(0);
  if (recoveryCount !== execution.recoveryCards.length) {
    setRecoveryCount(execution.recoveryCards.length);
    if (execution.recoveryCards.length > recoveryCount) {
      setExpanded(true);
      setEditing(false);
    }
  }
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

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      flight.current?.abort();
    };
  }, []);

  function changeSelection(task: StudyWorkloadSource, checked: boolean) {
    if (locked) return;
    setError('');
    const key = task.key;
    setSelection((current) => {
      if (checked) return { ...current, [key]: String(estimates[key] ?? 60) };
      const next = { ...current };
      delete next[key];
      return next;
    });
  }

  function changeEstimate(key: string, value: string) {
    if (locked) return;
    setSelection((current) => ({ ...current, [key]: value }));
    const minutes = Number(value);
    if (!value.trim() || !Number.isSafeInteger(minutes) || minutes < 1 || minutes > 480) return;
    setEstimates((current) => ({ ...current, [key]: minutes }));
    preferences.save({ estimate: { key, minutes } });
  }

  function changeSettings(
    change: Partial<{
      fromTime: string;
      toTime: string;
      dailyBudget: string;
      sessionMinutes: string;
    }>,
  ) {
    if (locked) return;
    const next = { fromTime, toTime, dailyBudget, sessionMinutes, ...change };
    setFromTime(next.fromTime);
    setToTime(next.toTime);
    setDailyBudget(next.dailyBudget);
    setSessionMinutes(next.sessionMinutes);
    try {
      const settings = parseStudyWorkloadSettings({
        fromTime: next.fromTime,
        toTime: next.toTime,
        dailyBudgetMinutes: Number(next.dailyBudget),
        sessionMinutes: Number(next.sessionMinutes),
      });
      preferences.save({ settings });
    } catch {
      /* Keep incomplete form input editable without replacing valid saved preferences. */
    }
  }

  async function prepare(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (
      flight.current ||
      busy ||
      selectedLoading ||
      !preferences.ready ||
      !execution.checkBeforePreview()
    )
      return;
    let request: CourseworkWorkloadRequest;
    try {
      request = parseCourseworkWorkloadRequest({
        tasks: selectedKeys.map((key) => {
          const task = candidates.find((item) => item.key === key)!;
          return {
            ...courseworkWorkloadIdentity(task.identity),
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
        workloadSourceSnapshot(source.current, keys) !== snapshot ||
        currentInputs.current !== inputs
      ) {
        setError('選取的課務已變更，請更新後重新安排。');
        return;
      }
      if (!execution.checkBeforePreview('finish')) return;
      setPreview({ result, request, keys, source: snapshot, inputs });
      setEditing(false);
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
  const showSetup = editing || hiddenDraft || (!preview && !execution.recoveryCards.length);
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
      {showWeek && (
        <div hidden={!expanded}>
          <StudyFocus courses={[...new Set(sources.map(item => item.courseTitle).filter(Boolean))]} />
        </div>
      )}
      {expanded && (
        <div id={panelId} className={styles.workspace}>
          {showWeek && clock !== null && <StudyWeek scope={scope} now={clock} />}
          <div className={styles.heading}>
            <h3>{execution.recoveryCards.length ? '接續未完成的安排' : '七天課務安排'}</h3>
            {onRefresh && (
              <Button type="button" variant="ghost" disabled={busy || loading} onClick={onRefresh}>
                更新課務
              </Button>
            )}
          </div>
          <div className={styles.resultLayout}>
            <div className={styles.mainColumn}>
              {school &&
                scope.schoolId === 'pu' &&
                (showSetup || school.view.phase !== 'ready' || schoolSource.message) && (
                  <div className={styles.schoolSource}>
                    {school.view.phase === 'checking' || school.view.phase === 'reading' ? (
                      <p role="status" className={styles.status}>
                        {school.view.phase === 'checking'
                          ? '正在核對校方連接…'
                          : '正在讀取校方作業…'}
                      </p>
                    ) : school.view.phase === 'disconnected' ? (
                      <Link className="btn" href="/tronclass?campus=pu">
                        {school.view.reconnect ? '重新連接玩課雲' : '連接玩課雲'}
                      </Link>
                    ) : (
                      school.view.phase !== 'disabled' && (
                        <Button
                          type="button"
                          variant="outline"
                          disabled={busy}
                          onClick={() => {
                            void school.load(school.view.phase === 'ready');
                          }}
                        >
                          {school.view.phase === 'error'
                            ? '重新核對校方連接'
                            : school.view.snapshot
                              ? '更新校方作業'
                              : '讀取校方作業'}
                        </Button>
                      )
                    )}
                    {(schoolSource.message || school.view.phase === 'error') && (
                      <p role="alert" className={styles.error}>
                        {schoolSource.message || school.view.message}
                      </p>
                    )}
                  </div>
                )}
              <form
                ref={formRef}
                id={`${panelId}-settings`}
                className={styles.setupPanel}
                hidden={!showSetup}
                onSubmit={(event) => {
                  void prepare(event);
                }}
              >
                <fieldset className={styles.tasks} disabled={locked}>
                  <legend>選擇課務與剩餘分鐘</legend>
                  {candidates.map((task) => {
                    const key = task.key;
                    const selected = Object.hasOwn(selection, key);
                    const label = workloadSourceLabel(task);
                    const sourcePending = task.identity.source !== 'tronclass' && loading;
                    return (
                      <div className={styles.choice} key={key}>
                        <label>
                          <input
                            type="checkbox"
                            checked={selected}
                            disabled={sourcePending}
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
                            disabled={sourcePending}
                            inputMode="numeric"
                            onChange={(event) => changeEstimate(key, event.target.value)}
                          />
                        ) : (
                          <span />
                        )}
                      </div>
                    );
                  })}
                  {!candidates.length &&
                    !loading &&
                    (!school ||
                      scope.schoolId !== 'pu' ||
                      (clock !== null &&
                        school.view.phase === 'ready' &&
                        school.view.snapshot &&
                        !schoolSource.message)) && (
                      <p className={styles.status}>目前沒有可安排的課務。</p>
                    )}
                </fieldset>
                <div className={styles.settings}>
                  <Input
                    type="time"
                    label="每天開始時間"
                    value={fromTime}
                    disabled={locked}
                    onChange={(event) => changeSettings({ fromTime: event.target.value })}
                  />
                  <Input
                    type="time"
                    label="每天結束時間"
                    value={toTime}
                    disabled={locked}
                    onChange={(event) => changeSettings({ toTime: event.target.value })}
                  />
                  <Input
                    type="number"
                    label="每日上限（含休息，分鐘）"
                    min={1}
                    max={480}
                    step={1}
                    value={dailyBudget}
                    disabled={locked}
                    onChange={(event) => changeSettings({ dailyBudget: event.target.value })}
                  />
                  <Input
                    type="number"
                    label="每段最長（分鐘）"
                    min={5}
                    max={120}
                    step={1}
                    value={sessionMinutes}
                    disabled={locked}
                    onChange={(event) => changeSettings({ sessionMinutes: event.target.value })}
                  />
                </div>
                <div className={styles.actions}>
                  <Button
                    type="submit"
                    variant="primary"
                    loading={planning}
                    disabled={
                      locked ||
                      selectedLoading ||
                      !preferences.ready ||
                      !selectedKeys.length ||
                      !execution.canPrepare
                    }
                  >
                    {planning ? '正在核對時間…' : '預覽安排'}
                  </Button>
                </div>
              </form>
              {loading && (
                <p role="status" className={styles.status}>
                  正在讀取課務…
                </p>
              )}
              {platformIncomplete && (
                <p role="status" className={styles.status}>
                  {scope.schoolId === 'pu'
                    ? 'nuni 課務尚未完整讀取，可先安排已核對的校方作業。'
                    : 'nuni 課務尚未完整讀取，請更新課務。'}
                </p>
              )}
              {(partial || (schoolSource.partial && !schoolSource.message)) &&
                !platformIncomplete && (
                  <p role="status" className={styles.status}>
                    部分課務尚未讀取，請更新課務後補齊。
                  </p>
                )}
              {error && (
                <p role="alert" className={styles.error}>
                  {error}
                </p>
              )}
              {preferences.error && (
                <div>
                  <p role="alert" className={styles.error}>
                    {preferences.error}
                  </p>
                  <Button
                    type="button"
                    variant="ghost"
                    disabled={busy || execution.hasUnresolved}
                    onClick={preferences.reload}
                  >
                    載入已保存設定
                  </Button>
                </div>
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
              {preview && !sourceCurrent && !preferences.error && (
                <p role="alert" className={styles.error}>
                  {savedSome || execution.hasUnresolved
                    ? '課務或時間設定已變更，請先核對已送出的行程並取消剩餘安排。'
                    : '課務或時間設定已變更，請重新預覽安排。'}
                </p>
              )}
              {result && !hiddenDraft && !showSetup && (
                <section className={styles.preview} aria-label="工作量預覽">
                  <h4>安排總覽</h4>
                  <dl className={styles.totals}>
                    <div>
                      <dt>預估需要</dt>
                      <dd>
                        {result.tasks.reduce((sum, task) => sum + task.estimatedMinutes, 0)} 分鐘
                      </dd>
                    </div>
                    <div>
                      <dt>已有安排涵蓋</dt>
                      <dd>{result.reservedMinutes ?? 0} 分鐘</dd>
                    </div>
                    <div>
                      <dt>這次新增</dt>
                      <dd>{result.plannedMinutes} 分鐘</dd>
                    </div>
                    <div>
                      <dt>尚未安排</dt>
                      <dd>{result.unplannedMinutes} 分鐘</dd>
                    </div>
                  </dl>
                  {(result.reservedMinutes ?? 0) > 0 &&
                    result.plannedMinutes === 0 &&
                    result.unplannedMinutes === 0 && (
                      <p role="status" className={styles.status}>
                        所需時間已由先前的安排涵蓋。
                      </p>
                    )}
                  {result.unplannedMinutes > 0 && (
                    <p role="status" className={styles.shortage}>
                      還有 {result.unplannedMinutes} 分鐘尚未安排。
                    </p>
                  )}
                  {result.tasks
                    .filter((task) => task.reasons.length > 0)
                    .map((task) => (
                      <p className={styles.error} key={courseworkWorkloadKey(task)}>
                        {task.source === 'tronclass' ? '玩課雲・' : ''}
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
                              courseworkWorkloadKey(task) === courseworkWorkloadKey(session),
                          )!;
                          return (
                            <li key={`${session.startAt}:${index}`}>
                              <Link href={workloadSourceHref(task, context)}>
                                {task.source === 'tronclass' ? '玩課雲・' : ''}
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
              {(execution.recoveryCards.length > 0 || !hiddenDraft) && !showSetup && (
                <div ref={cardsRef} id={`${panelId}-cards`} tabIndex={-1}>
                  <StudyWorkloadCards
                    sourceLabels={[
                      ...(result?.tasks.some((task) => task.source === 'tronclass')
                        ? ['TronClass']
                        : []),
                      ...(result?.tasks.some((task) => task.source !== 'tronclass')
                        ? ['nuni']
                        : []),
                    ]}
                    sourceLinks={Object.fromEntries(
                      (result?.sessions ?? []).flatMap((session) => {
                        const card = preview?.result.cards[session.cardIndex ?? -1];
                        const task = result?.tasks.find(
                          (item) => courseworkWorkloadKey(item) === courseworkWorkloadKey(session),
                        );
                        return card && task
                          ? [
                              [
                                card.mutationId,
                                {
                                  href: workloadSourceHref(task, context),
                                  label: `${task.source === 'tronclass' ? '玩課雲・' : ''}${task.courseTitle}・${task.title}`,
                                },
                              ],
                            ]
                          : [];
                      }),
                    )}
                    cards={execution.displayCards}
                    states={execution.states}
                    pending={busy}
                    confirmationDisabled={!execution.canConfirm}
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
                </div>
              )}
            </div>
            {(preview || execution.recoveryCards.length > 0) && (
              <aside className={styles.adjustments} aria-label="調整安排">
                <h4>調整安排</h4>
                <Button
                  type="button"
                  variant="ghost"
                  className={styles.adjustmentEntry}
                  aria-controls={`${panelId}-settings`}
                  onClick={() => {
                    setEditing(true);
                    window.requestAnimationFrame(() =>
                      formRef.current?.querySelector<HTMLInputElement>('input')?.focus(),
                    );
                  }}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src="/design/services/services.svg" alt="" width={24} height={24} />
                  <span>修改剩餘時間</span>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src="/design/workload/arrow.svg" alt="" width={24} height={24} />
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  className={styles.adjustmentEntry}
                  aria-controls={`${panelId}-cards`}
                  onClick={() => {
                    setEditing(false);
                    window.requestAnimationFrame(() => cardsRef.current?.focus());
                  }}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src="/design/services/services.svg" alt="" width={24} height={24} />
                  <span>核對未完成的操作</span>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src="/design/workload/arrow.svg" alt="" width={24} height={24} />
                </Button>
                {execution.recoveryCards.length > 0 && !preferences.error && (
                  <Button
                    type="button"
                    variant="outline"
                    disabled={busy || execution.hasUnresolved}
                    onClick={preferences.reload}
                  >
                    載入已保存設定
                  </Button>
                )}
                {savedSome && allSettled && (
                  <Button
                    type="button"
                    variant="outline"
                    disabled={busy}
                    onClick={() => {
                      if (!execution.resetCompleted()) return;
                      setSelection({});
                      setPreview(null);
                      setEditing(true);
                      setError('');
                      onRefresh?.();
                    }}
                  >
                    安排其他課務
                  </Button>
                )}
              </aside>
            )}
          </div>
        </div>
      )}
    </section>
  );
}

export function ScopedStudyWorkloadPlanner(
  props: Props & { scope: StudyWorkloadScope; onSessionInvalidated: () => void },
) {
  const school = useTronClassCoursework({
    session: { accountId: props.scope.accountId, context: props.scope.context },
    schoolId: props.scope.schoolId,
    onSessionInvalidated: props.onSessionInvalidated,
  });
  return (
    <StudyWorkloadPlannerContent
      {...props}
      school={props.scope.schoolId === 'pu' ? school : undefined}
    />
  );
}

export function StudyWorkloadPlanner(props: Props) {
  const { session, loading, error, pendingLogout, refresh } = useNuniSession();
  const { scope, loading: scopeLoading, canPrepareSchoolDraft } = usePersonalImportScope();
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
  if (props.school)
    return (
      <StudyWorkloadPlannerContent
        key={JSON.stringify(identity)}
        {...props}
        scope={identity}
        showWeek={canPrepareSchoolDraft}
      />
    );
  return (
    <ScopedStudyWorkloadPlanner
      key={JSON.stringify(identity)}
      {...props}
      scope={identity}
      showWeek={canPrepareSchoolDraft}
      onSessionInvalidated={() => {
        void refresh();
      }}
    />
  );
}
