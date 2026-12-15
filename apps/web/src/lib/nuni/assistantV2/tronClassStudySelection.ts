import { parseAssistantCourseworkIdentity } from '@campus/shared/src/assistantCourseworkFollowup';
import { canonical, fail, isSessionInvalidation, type Adapter, type Task } from './contracts';
import { readCourseworkStudySource, studyGuardForTask } from './courseworkStudy';
import { operationSignal } from './operation';
import type { TronClassDueWorkTask } from './tronClassDueWork';

/** A display row only chooses the source to verify. Re-read the student's
 * current membership, homework, grant and content before allowing planning. */
export async function loadTronClassStudyTasks(
  adapter: Adapter, selected: readonly TronClassDueWorkTask[], options: { reserveLedgerRead?: boolean } = {},
) {
  const tasks = new Map<string, Task>();
  const unavailable: { id: string; reason: string }[] = [];
  const groups = new Map<number, TronClassDueWorkTask[]>();
  if (selected.length > 4 || new Set(selected.map(task => task.id)).size !== selected.length) return fail();
  for (const item of selected) {
    const target = parseAssistantCourseworkIdentity(item.courseworkSource);
    if (target.source !== 'tronclass' || item.source !== 'tronclass') return fail();
    const group = groups.get(target.courseId) ?? [];
    group.push(item);
    groups.set(target.courseId, group);
  }
  for (const candidates of groups.values()) {
    // A batch costs one adapter read and two account checks. Keep the ledger
    // read plus one final source check for every proposed school event in
    // reserve, so later course reads cannot consume the ability to sign an
    // already verified proposal.
    const remaining = (adapter.remainingApiCalls?.() ?? Infinity) - (options.reserveLedgerRead === false ? 0 : 1) - tasks.size;
    const capacity = adapter.tronClassCourseworkBatch ? remaining - 3 : Math.floor(remaining / 4);
    const count = Math.max(0, Math.min(candidates.length, capacity));
    const group = candidates.slice(0, count);
    unavailable.push(...candidates.slice(count).map(item => ({ id: item.id, reason: 'API_BUDGET_EXCEEDED' })));
    if (!group.length) continue;
    try {
      operationSignal()?.throwIfAborted();
      const identities = group.map(item => item.courseworkSource);
      const result = adapter.tronClassCourseworkBatch
        ? await adapter.tronClassCourseworkBatch(identities)
        : await Promise.all(identities.map(target => readCourseworkStudySource(adapter, target)))
          .then(rows => ({ course: rows[0].course, tasks: rows.map(row => row.task) }));
      operationSignal()?.throwIfAborted();
      if (result.course.id !== String(identities[0].courseId) || result.tasks.length !== group.length)
        return fail('COURSEWORK_UNAVAILABLE', 502);
      const verified = group.map(item => {
        const matching = result.tasks.filter(task => task.courseworkSource &&
          canonical(task.courseworkSource) === canonical(item.courseworkSource));
        if (matching.length !== 1) return fail('COURSEWORK_UNAVAILABLE', 502);
        const task = matching[0];
        if (task.id !== String(item.courseworkSource.homeworkId) ||
            task.courseId !== String(item.courseworkSource.courseId) || task.kind !== 'assignment')
          return fail('COURSEWORK_UNAVAILABLE', 502);
        // Includes grant version, content hash, submission status and a zoned deadline.
        studyGuardForTask(task, 'study');
        return { ...task, id: item.id, courseId: item.courseId };
      });
      verified.forEach(task => tasks.set(task.id, task));
    } catch (error) {
      operationSignal()?.throwIfAborted();
      if (isSessionInvalidation(error)) throw error;
      const reason = (error as { code?: string }).code ?? 'COURSEWORK_UNAVAILABLE';
      unavailable.push(...group.map(item => ({ id: item.id, reason })));
    }
  }
  return { tasks, unavailable };
}
