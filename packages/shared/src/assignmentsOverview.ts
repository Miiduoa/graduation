/**
 * Cross-source 作業 list (Figma M08). Normalizes course work from each source
 * into one row model, groups it by real deadline and maps its state to a pill.
 * Nothing here invents a row: every item comes from a source read.
 */
import { studyTaskStatus, type NuniStudyTask } from './nuniStudyAgenda';
import { parseTaipeiInstant, taipeiParts } from './taipeiTime';
import type { StatusPillTone } from './statusPill';

export type AssignmentSource = 'nuni' | 'tronclass' | 'legacy';

export type AssignmentSubmitState =
  | 'none'
  | 'draft'
  | 'pending'
  | 'submitted'
  | 'graded'
  | 'returned'
  | 'closed';

export type AssignmentOverviewItem = {
  source: AssignmentSource;
  id: string;
  courseId: string;
  courseName: string;
  title: string;
  dueAt: string | null;
  submitState: AssignmentSubmitState;
  hasFeedback: boolean;
};

export type AssignmentTab = 'todo' | 'submitted';
export type AssignmentStatusFilter = 'all' | 'todo' | 'submitted' | 'week' | 'overdue';
export type AssignmentSort = 'due' | 'course';

export type DueBucket =
  | 'overdue'
  | 'today'
  | 'tomorrow'
  | 'week'
  | 'nextWeek'
  | 'later'
  | 'undated';

export const DUE_BUCKET_LABEL: Readonly<Record<DueBucket, string>> = {
  overdue: '已過期',
  today: '今天',
  tomorrow: '明天',
  week: '本週',
  nextWeek: '下週',
  later: '之後',
  undated: '未設定截止',
};

export const ASSIGNMENT_STATUS_FILTERS: ReadonlyArray<[AssignmentStatusFilter, string]> = [
  ['all', '全部'],
  ['todo', '待繳交'],
  ['submitted', '已繳交'],
  ['week', '七天內待繳'],
  ['overdue', '已過期'],
];

export const ASSIGNMENT_SORTS: ReadonlyArray<[AssignmentSort, string]> = [
  ['due', '期限優先'],
  ['course', '課程'],
];

type Instant = string | number | Date;
const DAY_MS = 24 * 60 * 60 * 1000;
const BUCKET_ORDER: DueBucket[] = ['overdue', 'today', 'tomorrow', 'week', 'nextWeek', 'later', 'undated'];

/** nuni course work → row. Quizzes are not assignments and return null. */
export function assignmentFromNuniTask(task: NuniStudyTask): AssignmentOverviewItem | null {
  if (task.kind !== 'assignment') return null;
  const status = studyTaskStatus(task);
  return {
    source: 'nuni',
    id: task.id,
    courseId: task.courseId,
    courseName: task.courseTitle,
    title: task.title,
    dueAt: task.dueAt,
    submitState:
      status === 'feedback'
        ? 'graded'
        : status === 'submitted'
          ? 'submitted'
          : status === 'closed'
            ? 'closed'
            : 'none',
    hasFeedback: !!task.feedback?.trim(),
  };
}

function dueTime(item: Pick<AssignmentOverviewItem, 'dueAt'>): number | null {
  return item.dueAt === null ? null : parseTaipeiInstant(item.dueAt);
}

function dayNumber(time: number): number {
  const parts = taipeiParts(time)!;
  return Date.UTC(parts.year, parts.month - 1, parts.day) / DAY_MS;
}

/** Monday-based week index of a Taipei calendar day. */
function weekNumber(day: number): number {
  // 1970-01-01 was a Thursday; shift so weeks start on Monday.
  return Math.floor((day + 3) / 7);
}

export function dueBucket(dueAt: string | null, now: Instant): DueBucket {
  const due = dueAt === null ? null : parseTaipeiInstant(dueAt);
  const instant = parseTaipeiInstant(now);
  if (due === null || instant === null) return 'undated';
  if (due < instant) return 'overdue';
  const days = dayNumber(due) - dayNumber(instant);
  if (days === 0) return 'today';
  if (days === 1) return 'tomorrow';
  const weeks = weekNumber(dayNumber(due)) - weekNumber(dayNumber(instant));
  if (weeks === 0) return 'week';
  if (weeks === 1) return 'nextWeek';
  return 'later';
}

export function hasConfirmedSubmission(item: AssignmentOverviewItem): boolean {
  return item.submitState === 'submitted' || item.submitState === 'graded' || item.submitState === 'returned';
}

/** 待完成: not submitted and still accepting; unknown results stay here as 待確認. */
export function assignmentTab(item: AssignmentOverviewItem): AssignmentTab | null {
  if (hasConfirmedSubmission(item)) return 'submitted';
  if (item.submitState === 'closed') return null;
  return 'todo';
}

export function assignmentPill(
  item: AssignmentOverviewItem,
  now: Instant,
): { label: string; tone: StatusPillTone } | null {
  switch (item.submitState) {
    case 'graded':
      return { label: '已評分', tone: 'success' };
    case 'returned':
      return { label: '退回重做', tone: 'warning' };
    case 'submitted':
      return { label: '已繳交', tone: 'success' };
    case 'closed':
      return { label: '已截止', tone: 'danger' };
    case 'pending':
      return { label: '待確認', tone: 'warning' };
    case 'draft':
      return { label: '準備中', tone: 'brand' };
    default: {
      const due = dueTime(item);
      const instant = parseTaipeiInstant(now);
      if (due !== null && instant !== null && due - instant <= DAY_MS) {
        return { label: '待繳交', tone: 'warning' };
      }
      return null;
    }
  }
}

function pad(value: number): string {
  return String(value).padStart(2, '0');
}

/** Deadline words only: 「23:59 截止」 today, 「12/18 23:59」 otherwise. */
export function assignmentDeadlineLabel(dueAt: string | null, now: Instant): string {
  const due = dueAt === null ? null : parseTaipeiInstant(dueAt);
  if (due === null) return '未設定截止';
  const parts = taipeiParts(due)!;
  const clock = `${pad(parts.hour24)}:${pad(parts.minute)}`;
  if (dueBucket(dueAt, now) === 'today') return `${clock} 截止`;
  return `${pad(parts.month)}/${pad(parts.day)} ${clock}`;
}

/** The one secondary line of a task card: 「{課程}・{deadline}」. */
export function assignmentMeta(item: AssignmentOverviewItem, now: Instant): string {
  return `${item.courseName}・${assignmentDeadlineLabel(item.dueAt, now)}`;
}

export function matchesAssignmentQuery(item: AssignmentOverviewItem, query: string): boolean {
  const needle = query.trim().toLocaleLowerCase();
  if (!needle) return true;
  return (
    item.title.toLocaleLowerCase().includes(needle) ||
    item.courseName.toLocaleLowerCase().includes(needle)
  );
}

export function matchesAssignmentStatus(
  item: AssignmentOverviewItem,
  filter: AssignmentStatusFilter,
  now: Instant,
): boolean {
  const bucket = dueBucket(item.dueAt, now);
  switch (filter) {
    case 'todo':
      return assignmentTab(item) === 'todo';
    case 'submitted':
      return hasConfirmedSubmission(item);
    case 'week': {
      if (assignmentTab(item) !== 'todo') return false;
      const due = dueTime(item);
      const instant = parseTaipeiInstant(now);
      return due !== null && instant !== null && due >= instant && due - instant <= 7 * DAY_MS;
    }
    case 'overdue':
      return bucket === 'overdue' && !hasConfirmedSubmission(item);
    default:
      return true;
  }
}

export function sortAssignments(
  items: readonly AssignmentOverviewItem[],
  sort: AssignmentSort = 'due',
): AssignmentOverviewItem[] {
  const due = (item: AssignmentOverviewItem) => dueTime(item) ?? Infinity;
  return [...items].sort((a, b) => {
    if (sort === 'course') {
      const course = a.courseName.localeCompare(b.courseName, 'zh-Hant');
      if (course !== 0) return course;
    }
    const time = due(a) - due(b);
    if (time !== 0 && Number.isFinite(time)) return time;
    if (due(a) !== due(b)) return due(a) === Infinity ? 1 : -1;
    return (
      a.courseName.localeCompare(b.courseName, 'zh-Hant') ||
      a.title.localeCompare(b.title, 'zh-Hant') ||
      a.id.localeCompare(b.id)
    );
  });
}

export type AssignmentBucketGroup = {
  bucket: DueBucket;
  label: string;
  items: AssignmentOverviewItem[];
};

/** Section groups by due bucket, in deadline order; empty buckets are dropped. */
export function groupAssignmentsByDue(
  items: readonly AssignmentOverviewItem[],
  now: Instant,
): AssignmentBucketGroup[] {
  const sorted = sortAssignments(items, 'due');
  return BUCKET_ORDER.map((bucket) => {
    const list = sorted.filter((item) => dueBucket(item.dueAt, now) === bucket);
    // Work already handed in is not 「已過期」: its deadline has simply passed.
    const label =
      bucket === 'overdue' && list.length > 0 && list.every(hasConfirmedSubmission)
        ? '已截止'
        : DUE_BUCKET_LABEL[bucket];
    return { bucket, label, items: list };
  }).filter((group) => group.items.length > 0);
}

/** The accessible name of a card: title, course, deadline and state together. */
export function assignmentAccessibilityLabel(item: AssignmentOverviewItem, now: Instant): string {
  const pill = assignmentPill(item, now);
  return [item.title, item.courseName, assignmentDeadlineLabel(item.dueAt, now), pill?.label]
    .filter(Boolean)
    .join('，');
}
