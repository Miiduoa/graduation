import {
  courseworkWorkloadKey,
  type CourseworkWorkloadExistingPlan, type CourseworkWorkloadReason, type CourseworkWorkloadTask,
} from '@campus/shared/src/courseworkWorkload';
import { authenticateCourseworkFollowup, eventInterval, eventRecord } from './actions';
import { courseworkStudyWindows, studyGuardForTask } from './courseworkStudy';
import { addDays, canonical, eventArgs, fail, taipeiDate, type Binding, type CourseworkStudyGuard, type EventArgs,
  type Ledger, type Task } from './contracts';
import { validateEventProposal } from './tools';

const MINUTE = 60_000;
type Interval = { start: number; end: number };
type ExistingPlan = Interval & {
  mutationId: string; iat: number; event: EventArgs; guard: CourseworkStudyGuard; taskKey: string;
};
type TrackingReason = Extract<CourseworkWorkloadReason,
  'existing_plan_changed' | 'existing_source_changed' | 'existing_plan_unavailable'>;

function mergeIntervals(intervals: readonly Interval[]): Interval[] {
  const merged: Interval[] = [];
  for (const interval of [...intervals].sort((a, b) => a.start - b.start || a.end - b.end)) {
    const previous = merged.at(-1);
    if (previous && interval.start <= previous.end) previous.end = Math.max(previous.end, interval.end);
    else merged.push({ ...interval });
  }
  return merged;
}

/**
 * Original signatures supply identity, never a new write permission. The same
 * fresh ledger used by the planner proves which saved events still exist.
 */
export function readCourseworkWorkloadTracking(input: {
  existingPlans: readonly CourseworkWorkloadExistingPlan[];
  binding: Binding; secret: string; ledger: Ledger; now: number; fromDate: string; toDate: string;
  tasks: readonly CourseworkWorkloadTask[]; sources: ReadonlyMap<string, Task>;
}): {
  reservedByTask: Map<string, number>;
  blockedByTask: Map<string, TrackingReason[]>;
  dailyUsedMinutes: Record<string, number>;
} {
  const selected = new Map(input.tasks.map(task => [courseworkWorkloadKey(task), task]));
  const blockedByTask = new Map<string, TrackingReason[]>();
  const block = (key: string, reason: TrackingReason) => {
    const task = selected.get(key);
    if (!task || task.reasons.some(value => value === 'submitted' || value === 'closed')) return;
    const reasons = blockedByTask.get(key) ?? [];
    if (!reasons.includes(reason)) reasons.push(reason);
    blockedByTask.set(key, reasons);
  };
  const blockAll = (reason: TrackingReason) => { for (const key of selected.keys()) block(key, reason); };
  const horizonStart = Date.parse(`${input.fromDate}T00:00:00+08:00`);
  const horizonEnd = Date.parse(`${addDays(input.toDate, 1)}T00:00:00+08:00`);
  const relevant = (start: number, end: number) => end > Math.max(horizonStart, input.now) && start < horizonEnd;
  const plans: ExistingPlan[] = [];
  const seen = new Map<string, string>();
  const matchingIds = new Set<string>();
  for (const supplied of input.existingPlans) {
    const proof = authenticateCourseworkFollowup({ ...input.binding,
      session: supplied.issuedContext, conversationId: supplied.conversationId },
    { token: supplied.token, args: supplied.args }, input.secret, input.now);
    const signature = canonical(proof);
    if (seen.has(proof.mutationId)) {
      if (seen.get(proof.mutationId) !== signature) return fail('CONFIRMATION_INVALID', 409);
      continue;
    }
    seen.set(proof.mutationId, signature);
    // A valid ordinary event is known not to represent a source-bound study task.
    if (!proof.studyGuard) continue;
    if (proof.studyGuard.source === 'tronclass' && input.binding.schoolId !== 'pu')
      return fail('FORBIDDEN_SCOPE', 403);
    const [originalStart, originalEnd] = eventInterval(proof.event);
    const matching = input.ledger.records.filter(record => record.id === proof.mutationId);
    const expected = eventRecord(proof.event, input.binding.schoolId, proof.mutationId, proof.iat);
    if (matching.length !== 1 || canonical(matching[0]) !== canonical(expected)) {
      // An old/past proof can have been moved into this week's future. Inspect
      // the current row before deciding that the original period is irrelevant.
      const currentRelevant = matching.some(row => {
        if (row.kind !== 'events') return true;
        try {
          const [start, end] = eventInterval(eventArgs({ title: row.title, date: row.date,
            endDate: row.endDate, allDay: row.allDay ?? !row.startTime,
            startTime: row.startTime, endTime: row.endTime }));
          return relevant(start, end);
        } catch { return true; }
      });
      // Even an unselected edited study event makes its daily reservation unknown.
      if (relevant(originalStart, originalEnd) || currentRelevant) blockAll('existing_plan_changed');
      continue;
    }
    const start = Math.ceil(Math.max(originalStart, horizonStart, input.now) / MINUTE) * MINUTE;
    const end = Math.floor(Math.min(originalEnd, horizonEnd) / MINUTE) * MINUTE;
    // Elapsed time is never evidence that the student did the work.
    if (end <= start) continue;
    if (proof.event.allDay) { blockAll('existing_plan_unavailable'); continue; }
    matchingIds.add(proof.mutationId);
    plans.push({ start, end, mutationId: proof.mutationId, iat: proof.iat,
      event: proof.event, guard: proof.studyGuard, taskKey: courseworkWorkloadKey(proof.studyGuard) });
  }

  // These are occupied study intervals, including unselected sources. Counting
  // their time does not claim the current validity of an unselected assignment.
  const dailyUsedMinutes: Record<string, number> = {};
  for (const interval of mergeIntervals(plans)) {
    let start = interval.start;
    while (start < interval.end) {
      const day = taipeiDate(start);
      const end = Math.min(interval.end, Date.parse(`${addDays(day, 1)}T00:00:00+08:00`));
      dailyUsedMinutes[day] = (dailyUsedMinutes[day] ?? 0) + (end - start) / MINUTE;
      start = end;
    }
  }

  const remaining = { ...input.ledger, records: input.ledger.records.filter(row => !matchingIds.has(row.id)) };
  for (const plan of plans) {
    if (plan.guard.source === 'tronclass') {
      const previous = plan.guard;
      // A new school binding is a different source even when numeric IDs happen
      // to match. Do not silently reinterpret its old reservation as unrelated.
      for (const [key, task] of selected)
        if (task.source === 'tronclass' && task.courseId === previous.courseId &&
          task.homeworkId === previous.homeworkId && task.revision !== previous.revision)
          block(key, 'existing_source_changed');
    }
    const target = selected.get(plan.taskKey);
    if (!target || target.reasons.some(reason => reason === 'submitted' || reason === 'closed')) continue;
    const source = input.sources.get(plan.taskKey);
    if (!source) {
      block(plan.taskKey, target.reasons.some(reason => ['deadline', 'deadline_missing', 'deadline_invalid'].includes(reason))
        ? 'existing_source_changed' : 'existing_plan_unavailable');
      continue;
    }
    if (studyGuardForTask(source, plan.guard.policy).fingerprint !== plan.guard.fingerprint) {
      block(plan.taskKey, 'existing_source_changed');
      continue;
    }
    const [originalStart, originalEnd] = eventInterval(plan.event);
    const due = source.dueAt === null ? NaN : Date.parse(source.dueAt);
    // A valid signature and an identical imported row do not prove that the
    // original event passed confirmation. Recheck its source-bound constraints.
    if (!Number.isFinite(due) || originalEnd > due ||
      (plan.guard.policy === 'coursework-gap' &&
        (originalEnd - originalStart !== 30 * MINUTE || originalStart % (5 * MINUTE) !== 0))) {
      block(plan.taskKey, 'existing_plan_unavailable');
      continue;
    }
    try {
      validateEventProposal(remaining, plan.event, [], input.now, false);
      if (plan.guard.policy === 'coursework-gap') {
        if (!courseworkStudyWindows(remaining, input.binding, plan.event.date)
          .some(gap => gap.start <= originalStart && gap.end >= originalEnd)) block(plan.taskKey, 'existing_plan_unavailable');
      }
    } catch { block(plan.taskKey, 'existing_plan_unavailable'); }
    // One minute cannot cover two different assignments. Same-task duplicate or
    // overlapping periods are unioned below instead of counted twice.
    if (plans.some(other => other.taskKey !== plan.taskKey && other.start < plan.end && other.end > plan.start))
      block(plan.taskKey, 'existing_plan_unavailable');
  }
  const reservedByTask = new Map<string, number>();
  for (const [key, task] of selected) {
    if (blockedByTask.has(key) || !input.sources.has(key)) continue;
    const minutes = mergeIntervals(plans.filter(plan => plan.taskKey === key))
      .reduce((sum, interval) => sum + (interval.end - interval.start) / MINUTE, 0);
    reservedByTask.set(key, Math.min(task.estimatedMinutes, minutes));
  }
  return { reservedByTask, blockedByTask, dailyUsedMinutes };
}
