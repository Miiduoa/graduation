import {
  COURSEWORK_WORKLOAD_MAX_SESSIONS, courseworkWorkloadKey, courseworkWorkloadSessionTitle,
  courseworkWorkloadCourseKey, courseworkWorkloadIdentity,
  parseCourseworkWorkloadRequest, parseCourseworkWorkloadResult,
  type CourseworkWorkloadReason, type CourseworkWorkloadRequest, type CourseworkWorkloadResult,
  type CourseworkWorkloadSession, type CourseworkWorkloadTask,
} from '@campus/shared/src/courseworkWorkload';
import { parsePersonalImportSnapshot } from '@campus/shared/src/imports/sync';
import { isPersonalImportDate } from '@campus/shared/src/imports/validation';
import { planStudy, plannerTaskKey, type FreeSlot, type PlannerTask } from '@campus/shared/src/lms/studyPlanner';
import { beginProposal, signCard } from './actions';
import { studyGuardForTask } from './courseworkStudy';
import { readCourseworkWorkloadTracking } from './courseworkWorkloadTracking';
import { bounded, fail, isSessionInvalidation, requireAssistantPermission, taipeiDate, addDays, text,
  type Adapter, type Binding, type Card, type Course, type EventArgs, type Step, type Task,
  type TronClassCourseworkSource } from './contracts';
import { withOperationSignal } from './operation';
import { freeTime, validateEventProposal } from './tools';

export function courseworkWorkloadRequest(raw: unknown): CourseworkWorkloadRequest {
  try { return parseCourseworkWorkloadRequest(raw); }
  catch { return fail(); }
}

function sourceDeadline(raw: unknown): string | null {
  if (typeof raw !== 'string' ||
      !/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,3})?)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/.test(raw) ||
      !isPersonalImportDate(raw.slice(0, 10)) || !Number.isFinite(Date.parse(raw))) return null;
  return raw;
}

function reasonForFailure(error: unknown): CourseworkWorkloadReason {
  const failure = error as { code?: string; status?: number; statusCode?: number };
  if (failure.code === 'API_BUDGET_EXCEEDED') return 'api_budget';
  if ([403, 404].includes(failure.status || failure.statusCode || 0) || failure.code === 'COURSEWORK_UNAVAILABLE')
    return 'selection_unavailable';
  return 'source_unavailable';
}

/** Each course is authorized before and after one work read, even for several selected tasks. */
async function readSelectedCourse(adapter: Adapter, workspaceId: string, signal: AbortSignal) {
  const check = async (): Promise<Course> => {
    signal.throwIfAborted();
    const course = adapter.workloadCourse ? await adapter.workloadCourse(workspaceId)
      : adapter.course ? await adapter.course(workspaceId)
      : (await adapter.courses()).courses.find(row => row.id === workspaceId);
    signal.throwIfAborted();
    if (!course || course.id !== workspaceId) return fail('COURSEWORK_UNAVAILABLE', 403);
    return { id: course.id, title: text(course.title, 1000) };
  };
  await check();
  const tasks = await adapter.work(workspaceId);
  signal.throwIfAborted();
  if (!Array.isArray(tasks) || tasks.length > 200) return fail('SOURCE_UNAVAILABLE', 502);
  const snapshot = tasks.map(task => ({ ...task }));
  const course = await check();
  return { course, tasks: snapshot };
}

async function readSelectedTronClassCourse(adapter: Adapter, selected: readonly CourseworkWorkloadTask[], signal: AbortSignal) {
  if (!adapter.tronClassCourseworkBatch || !adapter.assertTronClassCourseworkCurrent)
    return fail('COURSEWORK_UNAVAILABLE', 503);
  const targets = selected.map(task => {
    const target = courseworkWorkloadIdentity(task);
    if (target.source !== 'tronclass') return fail();
    return target;
  });
  const first = targets[0];
  signal.throwIfAborted();
  const result = await adapter.tronClassCourseworkBatch(targets);
  signal.throwIfAborted();
  if (result.course.id !== String(first.courseId) || !Array.isArray(result.tasks) || result.tasks.length !== targets.length)
    return fail('COURSEWORK_UNAVAILABLE', 502);
  const tasks = targets.map(target => {
    const matching = result.tasks.filter(task => task.courseId === String(target.courseId) && task.id === String(target.homeworkId));
    if (matching.length !== 1) return fail('COURSEWORK_UNAVAILABLE', 502);
    const task = matching[0];
    if (!task.courseworkSource || courseworkWorkloadKey(task.courseworkSource) !== courseworkWorkloadKey(target) ||
      task.kind !== 'assignment' || !['open', 'closed'].includes(task.state) || typeof task.submitted !== 'boolean' ||
      typeof task.courseworkGrantVersion !== 'string' || !/^[a-f0-9]{32}$/.test(task.courseworkGrantVersion) ||
      typeof task.courseworkContentHash !== 'string' || !/^[a-f0-9]{64}$/.test(task.courseworkContentHash))
      return fail('COURSEWORK_UNAVAILABLE', 502);
    return { ...task };
  });
  const grantVersion = tasks[0].courseworkGrantVersion!;
  if (tasks.some(task => task.courseworkGrantVersion !== grantVersion)) return fail('COURSEWORK_UNAVAILABLE', 502);
  return { course: { id: result.course.id, title: text(result.course.title, 1000) }, tasks,
    authority: { target: first, grantVersion } };
}

export async function prepareCourseworkWorkload(input: {
  workload: CourseworkWorkloadRequest; adapter: Adapter; binding: Binding; secret: string;
  writes: boolean; now: number; signal: AbortSignal;
}): Promise<{ answer: string; cards: Card[]; steps: Step[]; stopReason: string;
  dataRead: true; workload: CourseworkWorkloadResult }> {
  const request = courseworkWorkloadRequest(input.workload);
  if (request.tasks.some(task => task.source === 'tronclass') && input.binding.schoolId !== 'pu')
    return fail('FORBIDDEN_SCOPE', 403);
  const started = Date.now(), currentTime = () => input.now + Math.max(0, Date.now() - started);
  const fromDate = taipeiDate(input.now), toDate = addDays(fromDate, 6);
  const tasks: CourseworkWorkloadTask[] = request.tasks.map(task => ({ ...task, title: null, courseTitle: null,
    dueAt: null, reservedMinutes: 0, plannedMinutes: 0, unplannedMinutes: task.estimatedMinutes, reasons: ['source_unavailable'] }));
  const steps: Step[] = [];
  let issued = false;
  const result = (sessions: CourseworkWorkloadSession[], cards: Card[], stopReason: string) => {
    const sourceCoverage = tasks.some(task => !task.title || !task.courseTitle || task.reasons.some(reason =>
      ['source_unavailable', 'selection_unavailable', 'api_budget', 'schedule_unavailable', 'existing_plan_unavailable'].includes(reason))) ? 'partial' : 'complete';
    const raw: CourseworkWorkloadResult = { dailyBudgetMinutes: request.dailyBudgetMinutes,
      sessionMinutes: request.sessionMinutes, fromTime: request.fromTime, toTime: request.toTime,
      version: 1, schoolId: input.binding.schoolId, fromDate, toDate,
      tasks, sessions, sourceCoverage, plannedMinutes: tasks.reduce((sum, task) => sum + task.plannedMinutes, 0),
      reservedMinutes: tasks.reduce((sum, task) => sum + (task.reservedMinutes ?? 0), 0),
      unplannedMinutes: tasks.reduce((sum, task) => sum + task.unplannedMinutes, 0) };
    const workload = parseCourseworkWorkloadResult(raw, { schoolId: input.binding.schoolId, request, cards });
    const answer = stopReason === 'SCHEDULE_INCOMPLETE'
      ? '請先確認並同步目前學期的課表與個人行程，再重新安排。'
      : sessions.length
      ? `${workload.reservedMinutes ? `原有安排已涵蓋 ${workload.reservedMinutes} 分鐘。` : ''}已找到 ${sessions.length} 個準備時段，共 ${workload.plannedMinutes} 分鐘。${workload.unplannedMinutes
        ? `另有 ${workload.unplannedMinutes} 分鐘尚未安排，請查看各項原因。` : ''}${input.writes
        ? '確認後會逐項核對作業與行事曆，再儲存並讀回結果。' : '目前尚未開放儲存行程，這次只有預覽。'}`
      : workload.reservedMinutes && !workload.unplannedMinutes
        ? `原有安排已涵蓋 ${workload.reservedMinutes} 分鐘，本次沒有新增時段。`
        : '目前沒有可確認的準備時段，請查看各項原因並調整選取或時間。';
    return { answer, cards, steps, stopReason, dataRead: true as const, workload };
  };
  try {
    return await bounded(signal => withOperationSignal(signal, async () => {
      await requireAssistantPermission(input.adapter, 'createPersonalEvent');
      const rawLedger = await input.adapter.ledger();
      signal.throwIfAborted();
      if (rawLedger.schoolId !== input.binding.schoolId) return fail('FORBIDDEN_SCOPE', 403);
      let ledger: ReturnType<typeof parsePersonalImportSnapshot>;
      const slots: FreeSlot[] = [];
      try {
        ledger = parsePersonalImportSnapshot(rawLedger, input.binding.schoolId);
        const timetable = ledger.records.filter(row => row.kind === 'timetable');
        // The existing day projection defaults to the latest imported term. A
        // future-term import must not silently hide the student's current class.
        // This request has no trusted active-term selection, so require one term.
        if (!timetable.length || new Set(timetable.map(row => JSON.stringify([row.academicYear, row.semester]))).size !== 1)
          return fail('SCHEDULE_INCOMPLETE', 409);
        for (let day = fromDate; day <= toDate; day = addDays(day, 1)) {
          const available = freeTime(ledger, { date: day, from: request.fromTime, to: request.toTime, minMinutes: 1 }, currentTime() + 1);
          for (const slot of available.slots) slots.push({ start: `${slot.date}T${slot.startTime}:00+08:00`,
            end: `${slot.date}T${slot.endTime}:00+08:00` });
        }
      } catch (error) {
        if (signal.aborted || isSessionInvalidation(error)) throw error;
        for (const task of tasks) task.reasons = ['schedule_unavailable'];
        steps.push({ name: 'find_workload_time', status: 'error', summary: 'SCHEDULE_INCOMPLETE' });
        return result([], [], 'SCHEDULE_INCOMPLETE');
      }
      steps.push({ name: 'find_workload_time', status: 'ok', summary: '已核對七天課表與個人行程' });
      const sources = new Map<string, Task>();
      const courses = [...new Set(tasks.map(courseworkWorkloadCourseKey))];
      const authorityChecks = new Map<string, { target: TronClassCourseworkSource; grantVersion: string; keys: Set<string> }>();
      const clearSource = (task: CourseworkWorkloadTask, reason: CourseworkWorkloadReason) => {
        task.title = null; task.courseTitle = null; task.dueAt = null;
        task.reasons = [reason];
        sources.delete(courseworkWorkloadKey(task));
      };
      for (const courseKey of courses) {
        signal.throwIfAborted();
        const selected = tasks.filter(task => courseworkWorkloadCourseKey(task) === courseKey);
        const target = selected[0];
        // Reserve the entire before/work/after read. Never release data whose
        // final membership check was skipped because the request budget ran out.
        // TC reserves its possible profile-cookie rotation and one final current
        // grant check. School pagination keeps its own bound inside the reader.
        const calls = (target.source === 'tronclass' ? 4 : input.adapter.workloadCourse ? 4 : input.adapter.course ? 6 : 4)
          + authorityChecks.size + (target.source === 'tronclass' ? 1 : 0);
        if ((input.adapter.remainingApiCalls?.() ?? Infinity) < calls) {
          for (const task of selected) task.reasons = ['api_budget'];
          continue;
        }
        try {
          const source: { course: Course; tasks: Task[]; authority?: { target: TronClassCourseworkSource; grantVersion: string } } = target.source === 'tronclass'
            ? await readSelectedTronClassCourse(input.adapter, selected, signal)
            : await readSelectedCourse(input.adapter, target.workspaceId, signal);
          for (const task of selected) {
            const courseId = task.source === 'tronclass' ? String(task.courseId) : task.workspaceId;
            const taskId = task.source === 'tronclass' ? String(task.homeworkId) : task.taskId;
            const matching = source.tasks.filter(row => row.courseId === courseId && row.id === taskId &&
              (row.kind ?? 'assignment') === task.kind);
            if (matching.length !== 1) { task.reasons = ['selection_unavailable']; continue; }
            const current = matching[0];
            if (!['open', 'closed'].includes(current.state) || typeof current.submitted !== 'boolean') {
              task.reasons = ['source_unavailable']; continue;
            }
            task.title = text(current.title, 1000);
            task.courseTitle = source.course.title;
            task.dueAt = sourceDeadline(current.dueAt);
            if (current.submitted) task.reasons = ['submitted'];
            else if (current.state === 'closed') task.reasons = ['closed'];
            else if (current.dueAt === null) task.reasons = ['deadline_missing'];
            else if (!task.dueAt) task.reasons = ['deadline_invalid'];
            else if (Date.parse(task.dueAt) <= currentTime()) task.reasons = ['deadline'];
            else {
              const checked = { ...current, title: task.title, kind: task.kind };
              studyGuardForTask(checked, 'study');
              sources.set(courseworkWorkloadKey(task), checked);
              task.reasons = [];
            }
          }
          if (source.authority) {
            const authority = source.authority;
            const key = JSON.stringify([authority.target.revision, authority.grantVersion]);
            const existing = authorityChecks.get(key) ?? { ...authority, keys: new Set<string>() };
            for (const task of selected) existing.keys.add(courseworkWorkloadKey(task));
            authorityChecks.set(key, existing);
          }
        } catch (error) {
          if (signal.aborted || isSessionInvalidation(error)) throw error;
          for (const task of selected) clearSource(task, reasonForFailure(error));
        }
      }
      await requireAssistantPermission(input.adapter, 'createPersonalEvent');
      for (const authority of authorityChecks.values()) {
        try {
          if ((input.adapter.remainingApiCalls?.() ?? Infinity) < 1) return fail('API_BUDGET_EXCEEDED', 429);
          await input.adapter.assertTronClassCourseworkCurrent!(authority.target, authority.grantVersion);
          signal.throwIfAborted();
        } catch (error) {
          if (signal.aborted || isSessionInvalidation(error)) throw error;
          for (const task of tasks)
            if (authority.keys.has(courseworkWorkloadKey(task))) clearSource(task, reasonForFailure(error));
        }
      }
      // No asynchronous work remains between this authority check and signing.
      // Read-only previews and existing-plan coverage take the same boundary.
      signal.throwIfAborted();
      steps.push({ name: 'get_workload_sources', status: tasks.some(task => !task.title) ? 'error' : 'ok',
        summary: tasks.some(task => !task.title) ? '部分選取項目尚未核對' : '已重新核對選取作業與課程資格' });
      const now = currentTime();
      const tracking = readCourseworkWorkloadTracking({ existingPlans: request.existingPlans ?? [],
        binding: input.binding, secret: input.secret, ledger, now, fromDate, toDate, tasks, sources });
      for (const task of tasks) {
        const key = courseworkWorkloadKey(task), blocked = tracking.blockedByTask.get(key);
        if (blocked) {
          task.reasons = [...new Set([...task.reasons, ...blocked])];
          sources.delete(key);
        } else {
          task.reservedMinutes = tracking.reservedByTask.get(key) ?? 0;
          task.unplannedMinutes = task.estimatedMinutes - task.reservedMinutes;
        }
      }
      if (request.existingPlans?.length) steps.push({ name: 'check_workload_reservations',
        status: tracking.blockedByTask.size ? 'error' : 'ok',
        summary: tracking.blockedByTask.size ? '既有安排仍有項目待核對' : '已核對原行程與每日已預留時間' });
      const plannerTasks: PlannerTask[] = tasks.filter(task => sources.has(courseworkWorkloadKey(task)) && task.unplannedMinutes > 0).map(task => ({
        id: courseworkWorkloadKey(task), courseId: courseworkWorkloadCourseKey(task), courseName: task.courseTitle!, title: task.title!,
        kind: task.kind === 'assignment' ? 'homework' : 'quiz', dueAt: task.dueAt,
        estimatedMinutes: task.unplannedMinutes, importance: 50,
      }));
      const mapped = new Map(plannerTasks.map(task => [plannerTaskKey(task),
        tasks.find(row => courseworkWorkloadKey(row) === task.id)!]));
      const plan = planStudy(plannerTasks, { now: new Date(now).toISOString(), freeSlots: slots,
        dailyBudgetMinutes: request.dailyBudgetMinutes, pomodoroMinutes: request.sessionMinutes,
        dailyUsedMinutes: tracking.dailyUsedMinutes,
        maxSessions: COURSEWORK_WORKLOAD_MAX_SESSIONS });
      if (plan.issues.length || plan.unknownTaskCount) return fail('SCHEDULE_INCOMPLETE', 409);
      for (const allocation of plan.allocations) {
        const task = mapped.get(allocation.taskKey)!;
        task.plannedMinutes = allocation.allocatedMinutes;
        task.unplannedMinutes = task.estimatedMinutes - (task.reservedMinutes ?? 0) - task.plannedMinutes;
        task.reasons = task.unplannedMinutes > 0 ? allocation.reasons.filter(reason =>
          ['capacity', 'deadline', 'deadline_missing', 'deadline_invalid', 'session_limit'].includes(reason)) as CourseworkWorkloadReason[] : [];
        if (task.unplannedMinutes && !task.reasons.length) task.reasons = ['capacity'];
      }
      const scheduled = [...plan.pomodoros].sort((a, b) => Date.parse(a.startAt!) - Date.parse(b.startAt!));
      if (scheduled.length > COURSEWORK_WORKLOAD_MAX_SESSIONS || scheduled.some(slot => !slot.startAt || !slot.endAt))
        return fail('SCHEDULE_INCOMPLETE', 409);
      const sessions: CourseworkWorkloadSession[] = scheduled.map(slot => {
        const task = mapped.get(slot.taskKey)!;
        return { ...courseworkWorkloadIdentity(task),
          startAt: slot.startAt!, endAt: slot.endAt!,
          minutes: (Date.parse(slot.endAt!) - Date.parse(slot.startAt!)) / 60000, cardIndex: null };
      });
      const events: EventArgs[] = [];
      for (const session of sessions) {
        const task = tasks.find(row => courseworkWorkloadKey(row) === courseworkWorkloadKey(session))!;
        const localStart = new Date(Date.parse(session.startAt) + 28800000).toISOString();
        const localEnd = new Date(Date.parse(session.endAt) + 28800000).toISOString();
        events.push(validateEventProposal(ledger, { title: courseworkWorkloadSessionTitle(task), allDay: false,
          date: localStart.slice(0, 10), startTime: localStart.slice(11, 16), endTime: localEnd.slice(11, 16) }, events, currentTime(), true));
      }
      signal.throwIfAborted();
      const cards: Card[] = [];
      if (input.writes && events.length) {
        const issuedAt = currentTime(), sequence = beginProposal(input.binding, issuedAt);
        issued = true;
        for (const [index, event] of events.entries()) {
          const task = sources.get(courseworkWorkloadKey(sessions[index]))!;
          cards.push(signCard(input.binding, 'propose_personal_event', event, ledger.revision + index,
            input.secret, issuedAt, sequence, cards.at(-1), studyGuardForTask(task, 'study')));
          sessions[index].cardIndex = index;
        }
      }
      return result(sessions, cards, !input.writes && sessions.length ? 'WRITES_DISABLED'
        : tasks.some(task => task.unplannedMinutes) ? 'WORKLOAD_PARTIAL' : '');
    }), input.signal, 40000);
  } catch (error) {
    if (issued) beginProposal(input.binding, currentTime());
    throw error;
  }
}
