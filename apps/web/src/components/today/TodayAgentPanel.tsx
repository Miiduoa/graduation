'use client';

import { useId } from 'react';
import Link from 'next/link';
import { formatTaipeiDateTime, parseTaipeiInstant } from '@campus/shared/src/taipeiTime';
import { parseAssistantCalendarReceipt } from '@campus/shared/src/assistantExecution';
import type { AssistantCourseworkFollowup } from '@campus/shared/src/assistantCourseworkFollowup';
import { AssistantCardStack } from '@/features/nuni/assistant/AssistantCards';
import { AssistantMarkdown } from '@/features/nuni/assistant/AssistantMarkdown';
import { formatEventWhen } from '@/features/nuni/assistant/copy';
import { isAssistantCalendarActionReady } from '@/features/nuni/assistant/execution';
import type { V2ActionStates, V2Card, V2Reply } from '@/features/nuni/assistant/types';
import { todayAgentTaskKey, todayAgentFollowupTaskKey, todayAgentTaskHref, unresolvedTronClassArrangement,
  type TodayAgentTask as HomeTask } from '@/lib/todayAgentTasks';
import { buildTronClassWorkHref } from '@/lib/tronClassWorkLanding';
import { textId } from '@/lib/courseWorkLanding';
import { courseTaskHref } from '@/lib/todayCourseWork';
import styles from './TodayAgentPanel.module.css';

export const COURSEWORK_PREVIEW_WINDOW_MS = 7 * 86_400_000;

export type TodayAgentPanelProps = {
  /** Today already displays the task list; keep its planning picker secondary. */
  compact?: boolean;
  schoolId?: string;
  tasks: HomeTask[];
  schoolCoursework?: { source: 'tronclass'; tasks: readonly HomeTask[]; loading: boolean; error?: string };
  now: Date | null;
  loading?: boolean;
  error?: string;
  selectedTaskId?: string;
  reply?: V2Reply | null;
  states: V2ActionStates;
  pending: 'plan' | 'confirm' | 'reconcile' | 'cancel' | 'followup' | null;
  followups?: AssistantCourseworkFollowup[];
  tracking?: boolean;
  planningBlocked?: boolean;
  onRefreshFollowups?: () => void;
  onPlan: (task: HomeTask, recoveryMutationId?: string) => void;
  onConfirm: (cards: V2Card[]) => void;
  onCancel: (index: number) => void;
  onReconcile: (card: V2Card) => void;
  onRetry?: () => void;
};

/** Presentation identity only; callers pass the original IDs to the action API. */
export { todayAgentTaskKey } from '@/lib/todayAgentTasks';

/** Display eligibility only. The server re-authenticates the saved proof and current sources. */
export function recoverableTodayArrangement(
  task: HomeTask, followups: readonly AssistantCourseworkFollowup[], now: number,
): AssistantCourseworkFollowup | null {
  if (!Number.isFinite(now)) return null;
  const tracked = followups.filter(row => row.task &&
    todayAgentFollowupTaskKey(row.task) === todayAgentTaskKey(task));
  const end = (row: AssistantCourseworkFollowup) => parseTaipeiInstant(
    `${row.event.endDate || row.event.date}T${row.event.allDay ? '23:59' : row.event.endTime}:00+08:00`,
  );
  if (!tracked.length || tracked.some(row => {
    const due = row.source?.dueAt ? parseTaipeiInstant(row.source.dueAt) : null;
    const ended = end(row);
    return row.source?.state !== 'open' || row.source.submitted !== false || due === null || due <= now ||
      row.status !== 'elapsed' || row.calendar !== 'matching' || ended === null || ended > now;
  })) return null;
  // Keep historical parents, but continue from the latest eligible arrangement.
  return [...tracked].sort((left, right) => (end(right) ?? 0) - (end(left) ?? 0) ||
    right.mutationId.localeCompare(left.mutationId))[0];
}

const TIMETABLE_RECOVERY: Readonly<Record<string, { title: string; next: string }>> = {
  SCHEDULE_MISSING: { title: '還沒有已同步的課表', next: '先在我的課表選本學期並同步，或匯入正確的課表，再回來安排。' },
  SCHEDULE_STALE_TERM: { title: '已同步的課表不是可核對的本學期資料', next: '先在我的課表切換到本學期，確認課程後同步，再回來安排。' },
  SCHEDULE_MISSING_TIMES: { title: '有課程缺少上課時間', next: '先在我的課表核對本學期，補齊有排課但缺少的星期與時間；不確定時請先核對校方資料。' },
  SCHEDULE_INCOMPLETE: { title: '目前無法核對已同步的課表', next: '先在我的課表核對學期與同步狀態，再回來安排。' },
};

const pendingLabels = {
  plan: '正在核對作業期限、已同步課表與個人行程，準備 30 分鐘的安排…',
  confirm: '正在加入行事曆並讀回核對…',
  reconcile: '正在查核原本那筆行程…',
  cancel: '正在取消這份安排…',
  followup: '正在核對已安排的時間與最新作業狀態…',
};

function followupTaskKey(row: AssistantCourseworkFollowup): string | null {
  return todayAgentFollowupTaskKey(row.task);
}

function needsFollowup(row: AssistantCourseworkFollowup): boolean {
  return row.calendar === 'changed' || row.calendar === 'missing' ||
    !['scheduled', 'in_progress', 'submitted', 'not_coursework'].includes(row.status);
}

function followupCopy(row: AssistantCourseworkFollowup): { label: string; note?: string } {
  const work = row.task?.kind === 'quiz' ? '測驗' : '作業';
  switch (row.status) {
    case 'scheduled': return { label: '已安排' };
    case 'in_progress': return { label: '準備時間進行中' };
    case 'elapsed': return { label: '準備時間已結束', note: row.source
      ? `${work}${row.task?.kind === 'quiz' ? '仍待作答' : '仍待繳交'}。`
      : `${work}狀態仍待確認。` };
    case 'source_changed': return { label: `${work}內容或期限有變更`, note: row.source?.dueAt
      ? `目前期限：${formatTaipeiDateTime(row.source.dueAt, { seconds: false })}。請確認原安排是否仍合適。`
      : `請查看${work}的新內容，再確認原安排。` };
    case 'submitted': return { label: row.task?.kind === 'quiz' ? '測驗已作答' : '作業已繳交' };
    case 'closed': return { label: `${work}已停止收件`, note: '請查看課程中的收件狀態，確認後續處理方式。' };
    case 'conflict': return { label: '準備時間與最新安排重疊', note: '請開啟行事曆，確認這段時間的安排。' };
    case 'event_changed': return { label: '原行程有變更', note: '下方保留原準備時間，目前內容請以行事曆為準。' };
    case 'event_missing': return { label: '目前查不到原行程', note: '請查看行事曆，確認這段準備時間。' };
    case 'unavailable': return { label: '最新狀態尚未確認', note: row.calendar === 'matching'
      ? row.source
        ? `${work}與原行程已核對，準備時段仍待確認。`
        : `已核對原行程，${work}資料暫時讀不到。`
      : '先保留上次安排，資料讀取完成後再更新狀態。' };
    case 'not_coursework': return { label: '個人行程紀錄', note: '這筆行程沒有對應的課程待辦。' };
  }
}

function TrackedArrangement({ row, showTitle = false, onRecover, disabled }: {
  row: AssistantCourseworkFollowup;
  showTitle?: boolean;
  onRecover?: () => void;
  disabled?: boolean;
}) {
  const title = row.source?.title ?? row.event.title;
  const copy = followupCopy(row);
  const calendarNote = ['submitted', 'closed'].includes(row.status)
    ? row.calendar === 'changed'
      ? '原行程有變更，目前內容請以行事曆為準。'
      : row.calendar === 'missing'
        ? '目前查不到原行程，請查看行事曆確認。'
        : null
    : null;
  const time = formatEventWhen({ ...row.event });
  const calendarHref = '/calendar?schoolId=' + encodeURIComponent(row.schoolId) +
    '&eventId=' + encodeURIComponent(row.mutationId);
  // The source identity comes from the verified follow-up, never a title or a supplied URL.
  const taskHref = row.task
    ? 'source' in row.task && row.task.source === 'tronclass'
      ? row.schoolId === 'pu' ? buildTronClassWorkHref(row.task) : null
      : `/classroom/course/${encodeURIComponent(row.task.workspaceId)}#${row.task.kind}-${encodeURIComponent(row.task.taskId)}`
    : null;
  return (
    <div className={styles.followup} role="group" aria-label={`「${title}」的安排追蹤`}
      data-attention={needsFollowup(row) || undefined}>
      {showTitle && <div className={styles.taskContent}>
        <h3>{title}</h3>
        {row.source?.courseName && <p>{row.source.courseName}</p>}
      </div>}
      <p className={styles.followupStatus}>
        <strong>{copy.label}</strong>
        <span>{row.calendar !== 'matching' ? '原準備時間：' : ''}{time}</span>
      </p>
      {copy.note && <p className={styles.followupNote}>{copy.note}</p>}
      {calendarNote && <p className={styles.followupNote}>{calendarNote}</p>}
      <div className={styles.followupActions}>
        {onRecover && <button type="button" className={styles.textButton} disabled={disabled}
          aria-label={`替「${title}」重新找 30 分鐘準備時間`} onClick={onRecover}>
          重新找 30 分鐘
        </button>}
        <Link href={calendarHref} aria-label={`查看「${title}」的行程`}>
          {row.calendar === 'matching' ? '查看安排' : '查看行事曆'}
        </Link>
        {taskHref && <Link href={taskHref} aria-label={`查看「${title}」的${row.task?.kind === 'quiz' ? '測驗' : '作業'}`}>
          {row.task?.kind === 'quiz' ? '查看測驗' : '查看作業'}
        </Link>}
        <span className={styles.followupChecked}>{formatTaipeiDateTime(row.checkedAt, { seconds: false })} 核對</span>
      </div>
    </div>
  );
}

function matchesTrackedCard(row: AssistantCourseworkFollowup, card: V2Card): boolean {
  if (row.schoolId !== card.schoolId || row.mutationId !== card.mutationId ||
      row.status === 'unavailable' || row.calendar !== 'matching') return false;
  return (['title', 'date', 'allDay', 'endDate', 'startTime', 'endTime', 'location'] as const)
    .every((key) => row.event[key] === card.args[key]);
}

function upcomingCourseworkBrief(task: HomeTask | undefined, now: number | undefined) {
  if (!task?.schoolId || !task.dueAt || now === undefined || !textId(task.id) || !textId(task.courseId)) return null;
  const due = parseTaipeiInstant(task.dueAt);
  if (due === null || due <= now || due - now > COURSEWORK_PREVIEW_WINDOW_MS) return null;
  const kind = task.kind ?? 'assignment';
  const href = todayAgentTaskHref(task);
  if (!href) return null;
  return {
    task, dueAt: task.dueAt, kind: kind === 'quiz' ? '測驗' : '作業',
    href,
  };
}

/** This surface never dispatches an operation on mount or derives authority from a task row. */
export function TodayAgentPanel(props: TodayAgentPanelProps) {
  const titleId = useId();
  const tasksId = useId();
  const trackingId = useId();
  const clock = props.now?.getTime();
  const clockReady = typeof clock === 'number' && Number.isFinite(clock);
  const waiting = Boolean(props.loading) || !clockReady;
  const eligible = clockReady
    ? props.tasks.filter((task) => {
      const deadline = task.dueAt ? parseTaipeiInstant(task.dueAt) : null;
      return deadline !== null && deadline > clock;
    }).sort((first, second) =>
      parseTaipeiInstant(first.dueAt!)! - parseTaipeiInstant(second.dueAt!)! ||
      todayAgentTaskKey(first).localeCompare(todayAgentTaskKey(second)))
    : [];
  const seen = new Set<string>();
  const unique = eligible.filter((task) => {
    const key = todayAgentTaskKey(task);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  const tracking = !!props.tracking || props.pending === 'followup';
  const followups = props.followups ?? [];
  const taskFollowups = new Map<string, AssistantCourseworkFollowup[]>();
  for (const row of followups) {
    const key = followupTaskKey(row);
    if (key) taskFollowups.set(key, [...(taskFollowups.get(key) ?? []), row]);
  }
  const candidates = props.compact
    ? unique.filter((task) => !taskFollowups.has(todayAgentTaskKey(task)))
    : unique;
  const tasks = candidates.slice(0, 3);
  const schoolTasks = (props.schoolCoursework?.tasks ?? []).flatMap(task => {
    const href = courseTaskHref(task);
    return href.startsWith('/classroom/school/') ? [{ task, href,
      due: task.dueAt ? parseTaipeiInstant(task.dueAt) : null }] : [];
  }).sort((first, second) => (first.due ?? -Infinity) - (second.due ?? -Infinity));
  const firstDue = tasks[0]?.dueAt ? parseTaipeiInstant(tasks[0].dueAt) : null;
  const schoolPriority = props.compact && !props.reply && props.pending !== 'plan'
    ? schoolTasks.find(item => item.due === null || firstDue === null || item.due <= firstDue) : undefined;
  const visibleKeys = new Set(waiting || props.compact ? [] : tasks.map(todayAgentTaskKey));
  const otherFollowups = followups.filter((row) => {
    const key = followupTaskKey(row);
    return key === null || !visibleKeys.has(key);
  });
  const attentionCount = otherFollowups.filter(needsFollowup).length;
  const cards = props.reply?.cards ?? [];
  const calendarOnly = cards.every((card) => card.tool === 'propose_personal_event');
  const states = { ...props.states };
  // Check the receipt's association before presenting completion or a record
  // link. This is display validation; only reconciliation can refresh evidence.
  for (const card of cards) {
    const state = states[card.mutationId];
    if (card.tool !== 'propose_personal_event' || state?.status !== 'verified') continue;
    try {
      parseAssistantCalendarReceipt(state.receipt, { schoolId: card.schoolId,
        mutationId: card.mutationId, event: card.args, storage: 'synced' });
    } catch {
      states[card.mutationId] = { status: 'unknown',
        message: '這份回執與目前安排無法核對，請重新核對原操作。' };
    }
  }
  const activePlan = cards.some((card) => {
    const state = states[card.mutationId];
    return !['cancelled', 'superseded'].includes(state?.status ?? '') && !isAssistantCalendarActionReady(state);
  });
  const unresolved = Object.values(states).some((state) =>
    ['unknown', 'checking', 'executing', 'conflict', 'absent'].includes(state.status) ||
    (state.status === 'verified' && !isAssistantCalendarActionReady(state)));
  const planningFailure = !cards.length ? props.reply?.steps.find(item =>
    item.name === 'propose_coursework_study' && item.status === 'error')?.summary : undefined;
  const timetableRecovery = planningFailure && Object.prototype.hasOwnProperty.call(TIMETABLE_RECOVERY, planningFailure)
    ? TIMETABLE_RECOVERY[planningFailure] : undefined;
  const permissionRecovery = planningFailure === 'ASSISTANT_PERMISSION_DENIED'
    || planningFailure === 'TRONCLASS_AGENT_PERMISSION_REQUIRED';
  const campusSuffix = props.schoolId ? 'campus=' + encodeURIComponent(props.schoolId) : '';
  const actionableRecovery = timetableRecovery || permissionRecovery;
  const blocked = !!actionableRecovery || waiting || tracking || !!props.planningBlocked || !!props.pending || activePlan || unresolved;
  const recoveryTasks = new Map(unique.flatMap(task => {
    const row = clockReady ? recoverableTodayArrangement(task, followups, clock) : null;
    return row ? [[row.mutationId, task] as const] : [];
  }));
  const arrangement = (row: AssistantCourseworkFollowup, showTitle = false) => {
    const task = recoveryTasks.get(row.mutationId);
    return <TrackedArrangement key={row.mutationId} row={row} showTitle={showTitle} disabled={blocked}
      onRecover={task ? () => props.onPlan(task, row.mutationId) : undefined} />;
  };
  const completed = cards.length > 0 && calendarOnly && cards.every((card) =>
    isAssistantCalendarActionReady(states[card.mutationId]));
  const step = completed ? 3 : cards.length ? 2 : 1;
  const sourceReady = !waiting && (tasks.length > 0 || !props.error);
  const detailedCards = cards.filter((card) => {
    return card.tool !== 'propose_personal_event' || !isAssistantCalendarActionReady(states[card.mutationId]) ||
      !followups.some((row) => matchesTrackedCard(row, card));
  });
  const compacted = cards.length - detailedCards.length;
  const showReply = props.reply && (!calendarOnly || !cards.length || detailedCards.length > 0);

  if (props.compact && !waiting && !props.error && !tasks.length && !schoolPriority && !props.reply &&
      !followups.length && !props.pending && !tracking && !unresolved) return null;

  // A recovered or manually selected preview belongs only to its original task.
  // Keep the source link independent of permission to create a calendar event.
  const selected = props.selectedTaskId
    ? candidates.find(task => todayAgentTaskKey(task) === props.selectedTaskId)
    : undefined;
  const candidate = props.reply || props.pending === 'plan' ? selected : tasks[0];
  const brief = props.compact && !waiting && !tracking && !attentionCount && !schoolPriority
    ? upcomingCourseworkBrief(candidate, clock)
    : null;

  const taskList = <div>
    <p id={tasksId} className={styles.listHeading}>先處理近期截止的事</p>
    <ul className={styles.tasks} aria-labelledby={tasksId}>
      {tasks.map((task) => {
        const key = todayAgentTaskKey(task);
        const selected = props.selectedTaskId === key;
        const due = formatTaipeiDateTime(task.dueAt!, { seconds: false });
        const tracked = taskFollowups.get(key) ?? [];
        const priorBinding = unresolvedTronClassArrangement(task, followups);
        return (
          <li key={key} className={styles.task} data-selected={selected || undefined}>
            <div className={styles.taskContent}>
              <h3>{task.title}</h3>
              <p>{task.courseName}</p>
              <p className={styles.deadline}>{due} 截止</p>
              {priorBinding && <p role="status">這份作業有一筆先前連線的安排，請先查看原行程。</p>}
              {tracked.map((row) => arrangement(row))}
            </div>
            {!tracked.length && !actionableRecovery && <button type="button" className={styles.planButton} disabled={blocked || !!priorBinding}
              aria-label={`替「${task.title}」找 30 分鐘準備時間`}
              onClick={() => props.onPlan(task)}>
              {props.pending === 'plan' && selected ? '正在安排…' : '找 30 分鐘'}
            </button>}
          </li>
        );
      })}
    </ul>
    {candidates.length > 3 && <p className={styles.message}>
      先列出最接近截止的 3 件，其他 {candidates.length - 3} 件可在課程中查看。
    </p>}
  </div>;
  const taskPicker = !props.compact ? taskList : tasks.length ? (
    <details className={styles.taskPicker}>
      <summary className={styles.pickerSummary}>
        選一件待辦，找 30 分鐘空檔
      </summary>
      {taskList}
    </details>
  ) : null;

  return (
    <section className={styles.panel} data-compact={props.compact || undefined} data-brief={brief ? true : undefined} aria-labelledby={titleId}>
      <header className={styles.header}>
        <div>
          <h2 id={titleId} className={styles.title}>{props.compact ? '先處理這件事' : '替待辦安排時間'}</h2>
        </div>
        <Link className={styles.settings} href="/settings?section=assistant">代辦權限</Link>
      </header>
      {schoolPriority ? <div className={styles.brief}>
        <Link prefetch={false} href={schoolPriority.href}>查看作業 · {schoolPriority.task.title}</Link>
        {schoolPriority.task.dueAt && schoolPriority.due !== null && <p>
          <time dateTime={schoolPriority.task.dueAt}>{formatTaipeiDateTime(schoolPriority.task.dueAt, { seconds: false })}</time> 截止
        </p>}
      </div> : brief ? <div className={styles.brief} role="group" aria-label="近期截止提醒">
        <h3>{brief.task.title}</h3>
        <p>「{brief.task.courseName}」的{brief.kind}{brief.task.kind === 'quiz' ? '待作答' : '待繳交'}，七天內截止。</p>
        <p><time dateTime={brief.dueAt}>{formatTaipeiDateTime(brief.dueAt, { seconds: false })}</time> 截止（台北時間）</p>
        {unresolvedTronClassArrangement(brief.task, followups) && <p role="status">這份作業有一筆先前連線的安排，請先查看原行程。</p>}
        <div className={styles.briefActions}>
          {!cards.length && !actionableRecovery && <button type="button" className={styles.planButton} disabled={blocked || !!unresolvedTronClassArrangement(brief.task, followups)}
            onClick={() => props.onPlan(brief.task)}>找準備時段</button>}
          <Link prefetch={false} href={brief.href}>
            查看這份{brief.kind}
          </Link>
        </div>
      </div> : null}
      {!props.compact &&
        (!followups.length || cards.length > 0 || props.pending === 'plan') && <ol className={styles.progress} aria-label="代辦步驟">
        {['讀取待辦', '安排空檔', '加入行事曆'].map((label, index) => {
          const done = index === 0 ? sourceReady : index === 1 ? cards.length > 0 : completed;
          const current = !completed && (waiting ? index === 0 : props.pending === 'plan' ? index === 1 : index === step);
          return (
            <li key={label} data-state={done ? 'done' : current ? 'current' : 'waiting'}
              aria-current={current ? 'step' : undefined}>
              <span className={styles.stepNumber} aria-hidden="true">{index + 1}</span>
              <span>{label}</span>
            </li>
          );
        })}
      </ol>}

      {props.error && <div className={styles.error}>
        <p role="alert">{props.error}</p>
        {props.onRetry && <button type="button" className={styles.textButton}
          disabled={!!props.pending || !!props.loading} onClick={props.onRetry}>
          重新確認資料
        </button>}
      </div>}

      {waiting && <p className={styles.message} role="status">正在讀取可安排的課程待辦…</p>}
      {actionableRecovery && <div className={styles.result} role="status" aria-label="安排前要處理的事項">
        <p><strong>{timetableRecovery?.title ?? '目前沒有安排所需的權限'}</strong></p>
        <p>{timetableRecovery?.next ?? '請到助理權限確認並儲存，再回來安排。這次沒有建立行程。'}</p>
        {timetableRecovery ? <div className={styles.briefActions}>
          <Link prefetch={false} href={'/timetable' + (campusSuffix ? '?' + campusSuffix : '')}>前往本學期課表</Link>
          <Link prefetch={false} href={'/import?kind=timetable' + (campusSuffix ? '&' + campusSuffix : '')}>匯入課表</Link>
        </div> : <Link prefetch={false} href={'/settings?section=assistant' +
          (planningFailure === 'TRONCLASS_AGENT_PERMISSION_REQUIRED' ? '#tronclass-assistant-access' : '')}>開啟助理權限設定</Link>}
      </div>}
      {!actionableRecovery && showReply && props.reply && <div className={styles.result} aria-label="這次代辦結果">
        {props.reply.answer && (!props.compact || !cards.length || props.reply.steps.some(item => item.status === 'error')) &&
          <div className={styles.answer}><AssistantMarkdown text={props.reply.answer} /></div>}
        {props.reply.steps.some(item => !props.compact || item.status === 'error') && <ul className={styles.checks} aria-label="本次已執行的檢查">
          {props.reply.steps.filter(item => !props.compact || item.status === 'error').map((item, index) => (
            <li key={`${item.name}:${index}`} data-failed={item.status === 'error' || undefined}>
              {item.status === 'error' ? '這一步尚未完成，請依上方說明處理。' : item.summary}
            </li>
          ))}
        </ul>}
        {calendarOnly ? <AssistantCardStack
          compact={props.compact}
          cards={detailedCards}
          states={states}
          pending={!!props.pending}
          onConfirm={props.onConfirm}
          onCancel={(index) => {
            const originalIndex = cards.indexOf(detailedCards[index]);
            if (originalIndex >= 0) props.onCancel(originalIndex);
          }}
          onReconcile={props.onReconcile}
          allowBatchConfirmation={false}
        /> : <p role="alert">這份安排無法核對為個人行程，請重新確認資料。</p>}
        {calendarOnly && cards.map((card, index) => {
          const action = states[card.mutationId];
          return action?.status === 'absent' && !action.retryable ? <div key={card.mutationId} className={styles.message}>
            <p>這份確認已無法繼續。可以請系統核對能否停止原提議，再重新安排。</p>
            <button type="button" className={styles.textButton} disabled={!!props.pending}
              onClick={() => props.onCancel(index)}>停止這份未完成安排</button>
          </div> : null;
        })}
      </div>}

      {tasks.length && (props.compact || !waiting) ? taskPicker
        : !waiting && !props.error && (!props.compact || !followups.length) ? (
          <div className={styles.empty}>
            <p>{props.tasks.length
              ? '目前讀到的待辦沒有可提前安排的期限，請先查看作業收件狀態。'
              : '目前沒有可安排的作業或測驗。'}</p>
            <Link href="/classroom">查看課程與作業</Link>
          </div>
        ) : null}

      {props.pending ? <p className={styles.pending} role="status">{pendingLabels[props.pending]}</p>
        : !props.compact && (activePlan || unresolved) && <p className={styles.message}>
          先完成或取消下方安排，再選下一件。結果尚未確認時，請先核對原操作。
        </p>}

      {otherFollowups.length > 0 && <details className={styles.recent}
        open={props.compact && (attentionCount > 0 || compacted > 0) ? true : undefined}>
        <summary className={styles.recentSummary}>
          <span>最近安排（{otherFollowups.length}）</span>
          {attentionCount > 0 && <span className={styles.needsAttention}>需要確認 {attentionCount} 件</span>}
        </summary>
        <ul className={styles.recentList} aria-label="最近安排的追蹤狀態">
          {otherFollowups.map((row) => <li key={row.mutationId}>
            {arrangement(row, true)}
          </li>)}
        </ul>
      </details>}

      {(followups.length > 0 || tracking) && <div className={styles.trackingFooter}>
        {tracking && <p id={trackingId} className={styles.followupNote}>正在核對已安排的事項…</p>}
        {props.onRefreshFollowups && <button type="button" className={styles.textButton}
          aria-describedby={tracking ? trackingId : undefined} disabled={!!props.pending}
          onClick={props.onRefreshFollowups}>更新安排狀態</button>}
      </div>}

      {compacted > 0 && <p className={styles.compactReceipt} role="status">
        已儲存並核對的 {compacted} 筆安排，最新狀態已列入追蹤。
      </p>}

    </section>
  );
}
