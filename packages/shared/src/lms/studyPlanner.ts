/** Pure study scheduling over caller-owned tasks and explicitly available time. */

export type TaskKind =
  | 'homework'
  | 'exam'
  | 'quiz'
  | 'reading'
  | 'project'
  | 'peer_review'
  | 'discussion';

export interface PlannerTask {
  id: string;
  courseId: string;
  courseName: string;
  title: string;
  kind: TaskKind;
  /** Exact ISO deadline with an explicit offset; null means the deadline is unknown. */
  dueAt: string | null;
  estimatedMinutes: number;
  importance: number;
  progress?: number;
  done?: boolean;
}

export interface FreeSlot {
  start: string;
  end: string;
  label?: string;
}

export interface PlannerOptions {
  now?: string;
  /** Whole minutes, 1–240. */
  pomodoroMinutes?: number;
  /** Whole session count, 1–24. */
  longBreakAfter?: number;
  /** Work plus scheduled breaks, 0–1440 minutes per Taiwan calendar day. */
  dailyBudgetMinutes?: number;
  /** Already reserved minutes by Taiwan date. Counts against, never increases, the daily budget. */
  dailyUsedMinutes?: Readonly<Record<string, number>>;
  /** Maximum returned work segments; 1–4096. Consumers can match their confirmation-card limit. */
  maxSessions?: number;
  /** Undefined keeps a relative sequence. An explicit empty list means no available time. */
  freeSlots?: readonly FreeSlot[];
}

export interface PrioritizedTask extends PlannerTask {
  priorityScore: number;
  hoursUntilDue: number | null;
  urgency: 'overdue' | 'urgent' | 'soon' | 'later' | 'no_deadline';
  reason: string;
}

export interface PomodoroSlot {
  index: number;
  startMinute: number;
  endMinute: number;
  breakMinutes: number;
  taskId: string;
  taskKey: string;
  courseId: string;
  kind: TaskKind;
  label: string;
  /** Present only when the caller supplied actual availability. */
  startAt?: string;
  endAt?: string;
}

export type PlannerIssue = 'options_invalid' | 'now_invalid' | 'slots_invalid' | 'input_limit';
export type PlannerAllocationReason =
  | PlannerIssue
  | 'capacity'
  | 'deadline'
  | 'deadline_missing'
  | 'deadline_invalid'
  | 'estimate_invalid'
  | 'progress_invalid'
  | 'duplicate_task'
  | 'session_limit';
export interface PlannerTaskAllocation {
  taskKey: string;
  taskId: string;
  courseId: string;
  kind: TaskKind;
  /** Work still needed before scheduling; null means it could not be quantified safely. */
  remainingMinutes: number | null;
  allocatedMinutes: number;
  unscheduledMinutes: number | null;
  deadline: 'known' | 'missing' | 'invalid' | 'passed';
  reasons: PlannerAllocationReason[];
}

export interface PlannerOutput {
  prioritized: PrioritizedTask[];
  pomodoros: PomodoroSlot[];
  overdueTasks: PrioritizedTask[];
  summary: string;
  /** Sum of safely quantified remaining work, excluding unknown estimates. */
  totalEstimatedMinutes: number;
  mode: 'relative' | 'availability';
  allocations: PlannerTaskAllocation[];
  totalAllocatedMinutes: number;
  totalUnscheduledMinutes: number;
  /** Tasks whose remaining work is null; uncertain deadlines are reported separately per task. */
  unknownTaskCount: number;
  issues: PlannerIssue[];
}

const MINUTE = 60_000;
const DAY = 86_400_000;
const TAIPEI_OFFSET = 8 * 60 * MINUTE;
const MAX_ESTIMATE_MINUTES = 366 * 1440;
const MAX_TASKS = 500;
const MAX_WINDOWS = 512;
const MAX_SESSIONS = 4096;
const MAX_HORIZON = 366 * DAY;
type Window = { start: number; end: number; cursor: number };

/** Tuple encoding keeps cross-course and cross-kind source IDs distinct. */
export function plannerTaskKey(task: Pick<PlannerTask, 'courseId' | 'kind' | 'id'>): string {
  return JSON.stringify([task.courseId, task.kind, task.id]);
}

/** Never let Date.parse normalize an impossible date or infer the host timezone. */
function instant(value: unknown): number | null {
  if (typeof value !== 'string') return null;
  const match =
    /^(\d{4})-(\d{2})-(\d{2})T([01]\d|2[0-3]):([0-5]\d)(?::([0-5]\d)(?:\.\d{1,3})?)?(Z|[+-](\d{2}):([0-5]\d))$/.exec(
      value,
    );
  if (
    !match ||
    +match[1] < 1 ||
    +match[2] < 1 ||
    +match[2] > 12 ||
    (match[8] !== undefined && (+match[8] > 14 || (+match[8] === 14 && +match[9] !== 0)))
  )
    return null;
  const day = new Date(value.slice(0, 10) + 'T00:00:00Z');
  if (!Number.isFinite(day.getTime()) || day.toISOString().slice(0, 10) !== value.slice(0, 10))
    return null;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function boundedInteger(
  value: number | undefined,
  fallback: number,
  min: number,
  max: number,
): number | null {
  const result = value === undefined ? fallback : value;
  return Number.isSafeInteger(result) && result >= min && result <= max ? result : null;
}

function usedMinutesByDay(raw: PlannerOptions['dailyUsedMinutes']): Map<number, number> | null {
  if (raw === undefined) return new Map();
  if (!raw || typeof raw !== 'object' || Array.isArray(raw) ||
      ![Object.prototype, null].includes(Object.getPrototypeOf(raw))) return null;
  const descriptors = Object.getOwnPropertyDescriptors(raw);
  if (Reflect.ownKeys(descriptors).length > 366) return null;
  const result = new Map<number, number>();
  for (const key of Reflect.ownKeys(descriptors)) {
    if (typeof key !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(key)) return null;
    const day = instant(`${key}T00:00:00+08:00`), descriptor = descriptors[key];
    if (day === null || !descriptor.enumerable || !('value' in descriptor) ||
        !Number.isSafeInteger(descriptor.value) || descriptor.value < 0 || descriptor.value > 1440) return null;
    result.set(Math.floor((day + TAIPEI_OFFSET) / DAY), descriptor.value);
  }
  return result;
}

function urgency(hours: number | null): PrioritizedTask['urgency'] {
  if (hours === null) return 'no_deadline';
  if (hours <= 0) return 'overdue';
  return hours <= 24 ? 'urgent' : hours <= 72 ? 'soon' : 'later';
}

function score(task: PlannerTask, hours: number | null): number {
  let result = Number.isFinite(task.importance) ? Math.max(0, Math.min(100, task.importance)) : 0;
  result += hours === null ? 5 : hours <= 0 ? 400 : hours <= 24 ? 200 : hours <= 72 ? 80 : 20;
  if (task.estimatedMinutes > 120) result -= 15;
  if (Number.isFinite(task.progress) && (task.progress ?? 0) >= 0.5 && (task.progress ?? 0) <= 1)
    result += 25;
  return Math.round(result);
}

function taskReason(
  task: PlannerTask,
  timing: PrioritizedTask['urgency'],
  hours: number | null,
): string {
  if (task.dueAt !== null && instant(task.dueAt) === null) return '截止時間需要重新確認';
  switch (timing) {
    case 'overdue':
      return '已到截止時間，先核對能否補交';
    case 'urgent':
      return `${Math.ceil(hours ?? 0)} 小時內到期，優先處理`;
    case 'soon':
      return `${Math.ceil((hours ?? 0) / 24)} 天內到期`;
    case 'later':
      return `距離截止約 ${Math.ceil((hours ?? 0) / 24)} 天`;
    default:
      return '截止時間尚未確認';
  }
}

function normalizeWindows(slots: readonly FreeSlot[], now: number): Window[] | null {
  const windows: Window[] = [];
  for (const slot of slots) {
    const start = instant(slot?.start),
      end = instant(slot?.end);
    if (
      start === null ||
      end === null ||
      end <= start ||
      end - start > MAX_HORIZON ||
      end > now + MAX_HORIZON
    )
      return null;
    const clippedStart = Math.ceil(Math.max(start, now) / MINUTE) * MINUTE;
    const clippedEnd = Math.floor(end / MINUTE) * MINUTE;
    if (clippedEnd <= clippedStart) continue;
    windows.push({ start: clippedStart, end: clippedEnd, cursor: clippedStart });
  }
  windows.sort((a, b) => a.start - b.start || a.end - b.end);
  const merged: Window[] = [];
  for (const window of windows) {
    const previous = merged[merged.length - 1];
    if (previous && window.start <= previous.end) previous.end = Math.max(previous.end, window.end);
    else merged.push({ ...window });
  }
  return merged;
}

/**
 * Earliest deadlines get first access to real availability. Remaining work is split
 * into bounded sessions; no session or break crosses a window, deadline, or daily budget.
 * Relative mode is only a suggested sequence and never asserts that a calendar is free.
 */
export function planStudy(
  tasks: readonly PlannerTask[],
  options: PlannerOptions = {},
): PlannerOutput {
  const mode = options.freeSlots === undefined ? 'relative' : 'availability';
  const now = instant(options.now ?? new Date().toISOString());
  const pomodoro = boundedInteger(options.pomodoroMinutes, 25, 1, 240);
  const longBreakAfter = boundedInteger(options.longBreakAfter, 4, 1, 24);
  const dailyBudget = boundedInteger(options.dailyBudgetMinutes, 240, 0, 1440);
  const maxSessions = boundedInteger(options.maxSessions, MAX_SESSIONS, 1, MAX_SESSIONS);
  const existingByDay = usedMinutesByDay(options.dailyUsedMinutes);
  const issues: PlannerIssue[] = [];
  if (now === null) issues.push('now_invalid');
  if (pomodoro === null || longBreakAfter === null || dailyBudget === null || maxSessions === null || existingByDay === null)
    issues.push('options_invalid');
  if (tasks.length > MAX_TASKS || (options.freeSlots?.length ?? 0) > MAX_WINDOWS)
    issues.push('input_limit');

  const groups = new Map<string, PlannerTask[]>();
  for (const task of tasks) {
    const key = plannerTaskKey(task);
    const group = groups.get(key);
    if (group) group.push(task);
    else groups.set(key, [task]);
  }
  const duplicates = new Set<string>();
  const active: PlannerTask[] = [];
  for (const [key, group] of groups) {
    if (group.every((task) => task.done === true || task.progress === 1)) continue;
    if (group.length > 1) duplicates.add(key);
    active.push({ ...group[0] });
  }
  const prioritized: PrioritizedTask[] = active
    .map((task) => {
      const due = instant(task.dueAt);
      const hours = due === null || now === null ? null : (due - now) / 3_600_000;
      const timing = urgency(hours);
      return {
        ...task,
        hoursUntilDue: hours,
        urgency: timing,
        priorityScore: score(task, hours),
        reason: taskReason(task, timing, hours),
      };
    })
    .sort((a, b) => {
      if (mode === 'availability') {
        const aDue = instant(a.dueAt) ?? Infinity,
          bDue = instant(b.dueAt) ?? Infinity;
        if (aDue !== bDue) return aDue - bDue;
      }
      return (
        b.priorityScore - a.priorityScore || plannerTaskKey(a).localeCompare(plannerTaskKey(b))
      );
    });
  const allocations: PlannerTaskAllocation[] = prioritized.map((task) => {
    const due = instant(task.dueAt);
    const reasons: PlannerAllocationReason[] = [];
    const deadline =
      task.dueAt === null
        ? 'missing'
        : due === null
          ? 'invalid'
          : now !== null && due <= now
            ? 'passed'
            : 'known';
    if (deadline === 'missing') reasons.push('deadline_missing');
    if (deadline === 'invalid') reasons.push('deadline_invalid');
    if (deadline === 'passed') reasons.push('deadline');
    if (duplicates.has(plannerTaskKey(task))) reasons.push('duplicate_task');
    if (
      !Number.isFinite(task.estimatedMinutes) ||
      task.estimatedMinutes <= 0 ||
      task.estimatedMinutes > MAX_ESTIMATE_MINUTES
    )
      reasons.push('estimate_invalid');
    const progress = task.progress ?? 0;
    if (!Number.isFinite(progress) || progress < 0 || progress > 1)
      reasons.push('progress_invalid');
    const exactRemaining = task.estimatedMinutes * (1 - progress);
    // Binary floating-point progress (e.g. 100 * (1 - .7)) must not add a phantom minute.
    const remaining = reasons.some((reason) =>
      ['duplicate_task', 'estimate_invalid', 'progress_invalid'].includes(reason),
    )
      ? null
      : Math.max(
          1,
          Math.ceil(exactRemaining - Number.EPSILON * Math.max(1, task.estimatedMinutes) * 4),
        );
    return {
      taskKey: plannerTaskKey(task),
      taskId: task.id,
      courseId: task.courseId,
      kind: task.kind,
      remainingMinutes: remaining,
      allocatedMinutes: 0,
      unscheduledMinutes: remaining,
      deadline,
      reasons,
    };
  });

  let windows: Window[] = [];
  if (now !== null && dailyBudget !== null && !issues.length) {
    if (mode === 'availability') {
      const normalized = normalizeWindows(options.freeSlots!, now);
      if (normalized === null) issues.push('slots_invalid');
      else windows = normalized;
    } else {
      const start = Math.ceil(now / MINUTE) * MINUTE;
      windows = [{ start, cursor: start, end: start + dailyBudget * MINUTE }];
    }
  }
  const pomodoros: PomodoroSlot[] = [];
  const usedByDay = new Map<number, number>(existingByDay ?? []);
  let outputLimited = false;
  if (
    !issues.length &&
    now !== null &&
    pomodoro !== null &&
    dailyBudget !== null &&
    longBreakAfter !== null &&
    maxSessions !== null
  ) {
    for (let taskIndex = 0; taskIndex < prioritized.length; taskIndex += 1) {
      const task = prioritized[taskIndex],
        allocation = allocations[taskIndex];
      if (
        allocation.remainingMinutes === null ||
        allocation.deadline === 'invalid' ||
        allocation.deadline === 'passed'
      )
        continue;
      const due = instant(task.dueAt) ?? Infinity;
      let remaining = allocation.remainingMinutes;
      for (const window of windows) {
        while (remaining > 0 && window.cursor < window.end) {
          const start = window.cursor;
          if (start >= due) break;
          if (pomodoros.length >= maxSessions) {
            outputLimited = true;
            break;
          }
          const day = Math.floor((start + TAIPEI_OFFSET) / DAY);
          const dayEnd = (day + 1) * DAY - TAIPEI_OFFSET;
          const used = usedByDay.get(day) ?? 0;
          const budgetLeft = dailyBudget - used;
          if (budgetLeft < 1) {
            window.cursor = Math.min(dayEnd, window.end);
            continue;
          }
          const stop = Math.min(window.end, dayEnd, due);
          const minutes = Math.min(
            remaining,
            pomodoro,
            budgetLeft,
            Math.floor((stop - start) / MINUTE),
          );
          if (minutes < 1) {
            if (stop === dayEnd) {
              window.cursor = dayEnd;
              continue;
            }
            break;
          }
          const end = start + minutes * MINUTE;
          const index = pomodoros.length + 1;
          const rest = index % longBreakAfter === 0 ? 15 : 5;
          const breakMinutes = Math.min(
            rest,
            budgetLeft - minutes,
            Math.floor((stop - end) / MINUTE),
          );
          pomodoros.push({
            index,
            startMinute: (start - now) / MINUTE,
            endMinute: (end - now) / MINUTE,
            breakMinutes,
            taskId: task.id,
            taskKey: allocation.taskKey,
            courseId: task.courseId,
            kind: task.kind,
            label: `${task.courseName} · ${task.title}`,
            ...(mode === 'availability'
              ? { startAt: new Date(start).toISOString(), endAt: new Date(end).toISOString() }
              : {}),
          });
          remaining -= minutes;
          allocation.allocatedMinutes += minutes;
          usedByDay.set(day, used + minutes + breakMinutes);
          window.cursor = end + breakMinutes * MINUTE;
        }
        if (remaining === 0 || outputLimited) break;
      }
      allocation.unscheduledMinutes = remaining;
      if (outputLimited) break;
    }
  }
  const latestEnd = windows.reduce((latest, window) => Math.max(latest, window.end), -Infinity);
  for (let i = 0; i < allocations.length; i += 1) {
    const allocation = allocations[i];
    allocation.reasons.push(...issues);
    if (
      allocation.unscheduledMinutes !== null &&
      allocation.unscheduledMinutes > 0 &&
      allocation.deadline !== 'invalid' &&
      allocation.deadline !== 'passed' &&
      !issues.length
    ) {
      allocation.reasons.push(outputLimited ? 'session_limit' : 'capacity');
      const due = instant(prioritized[i].dueAt);
      if (due !== null && due <= latestEnd) allocation.reasons.push('deadline');
    }
  }
  const totalEstimatedMinutes = allocations.reduce(
    (sum, item) => sum + (item.remainingMinutes ?? 0),
    0,
  );
  const totalAllocatedMinutes = allocations.reduce((sum, item) => sum + item.allocatedMinutes, 0);
  const totalUnscheduledMinutes = allocations.reduce(
    (sum, item) => sum + (item.unscheduledMinutes ?? 0),
    0,
  );
  const unknownTaskCount = allocations.filter((item) => item.remainingMinutes === null).length;
  const overdueTasks = prioritized.filter((task) => task.urgency === 'overdue');
  const unconfirmedDeadlines = allocations.filter((item) =>
    ['missing', 'invalid'].includes(item.deadline),
  ).length;
  const summary = !prioritized.length
    ? '今天沒有待辦，可安排教材複習。'
    : `${mode === 'availability' ? '已知空檔' : '相對時間建議'}可安排 ${totalAllocatedMinutes} 分鐘，還有 ${totalUnscheduledMinutes} 分鐘未排入。` +
      (overdueTasks.length ? ` ${overdueTasks.length} 項已到截止時間，請先核對能否補交。` : '') +
      (unconfirmedDeadlines ? ` ${unconfirmedDeadlines} 項截止時間尚未確認。` : '') +
      (unknownTaskCount ? ` ${unknownTaskCount} 項工作量尚未確認。` : '') +
      (issues.length ? ' 排程資料需要重新確認。' : '');
  return {
    prioritized,
    pomodoros,
    overdueTasks,
    summary,
    totalEstimatedMinutes,
    mode,
    allocations,
    totalAllocatedMinutes,
    totalUnscheduledMinutes,
    unknownTaskCount,
    issues,
  };
}

export function homeworkToPlannerTask(input: {
  id: number | string;
  courseId: number | string;
  courseName: string;
  title: string;
  dueAt: string | null;
  submitted?: boolean;
  totalScore?: number;
  estimatedMinutes?: number;
}): PlannerTask {
  return {
    id: `hw_${input.id}`,
    courseId: String(input.courseId),
    courseName: input.courseName,
    title: input.title,
    kind: 'homework',
    dueAt: input.dueAt,
    estimatedMinutes: input.estimatedMinutes ?? 90,
    importance: Math.min(100, Math.round(((input.totalScore ?? 100) / 100) * 60 + 30)),
    done: input.submitted === true,
  };
}

export function examToPlannerTask(input: {
  id: number | string;
  courseId: number | string;
  courseName: string;
  title: string;
  startAt: string | null;
  isPractice?: boolean;
  submitted?: boolean;
  totalScore?: number;
}): PlannerTask {
  return {
    id: `exam_${input.id}`,
    courseId: String(input.courseId),
    courseName: input.courseName,
    title: input.title,
    kind: input.isPractice ? 'quiz' : 'exam',
    dueAt: input.startAt,
    estimatedMinutes: input.isPractice ? 30 : 120,
    importance: input.isPractice ? 50 : 90,
    done: input.submitted === true,
  };
}
