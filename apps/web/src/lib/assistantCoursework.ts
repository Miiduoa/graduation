import type { NuniStudyTask } from '@campus/shared/src/nuniStudyAgenda';
import type { AssistantCourseworkIdentity } from '@campus/shared/src/assistantCourseworkFollowup';
import { courseworkWorkloadIdentity, courseworkWorkloadKey } from '@campus/shared/src/courseworkWorkload';
import { courseWorkHrefFromData } from './courseWorkLanding';
import { schoolCourseHref } from './schoolCourseRoutes';
import { buildTronClassWorkHref } from './tronClassWorkLanding';

/** A selection hint, never proof of current course access or permission to write. */
export type AssistantCourseworkIdentitySource = AssistantCourseworkIdentity & { title: string; courseTitle: string };
export type AssistantCourseworkTarget = AssistantCourseworkIdentitySource & { dueAt: string };

type CourseworkSource = {
  workspaceId: string;
  taskId: string;
  kind: 'assignment' | 'quiz';
  title: string;
  courseTitle: string;
};
export type AssistantNuniCourseworkSource = CourseworkSource & { source?: 'nuni' };
export type AssistantSchoolDisplaySource = CourseworkSource & {
  source: 'tronclass';
  schoolId: 'pu';
  revision: string;
};
export type AssistantSchoolIdentitySource = Extract<AssistantCourseworkIdentity, { source: 'tronclass' }> & {
  title: string;
  courseTitle: string;
};
export type AssistantSchoolCourseworkSource = AssistantSchoolDisplaySource | AssistantSchoolIdentitySource;
export type AssistantCourseworkSource =
  | AssistantNuniCourseworkSource
  | AssistantSchoolCourseworkSource
  | AssistantCourseworkIdentitySource;

export function assistantCourseworkKey(
  value: AssistantCourseworkIdentity | AssistantCourseworkSource,
): string {
  if (value.source === 'tronclass' && 'workspaceId' in value && !('courseId' in value)) {
    return JSON.stringify(['tronclass', value.revision, Number(value.workspaceId), 'assignment', Number(value.taskId)]);
  }
  return courseworkWorkloadKey(value as AssistantCourseworkIdentity);
}

export function assistantCourseworkSource(task: NuniStudyTask): AssistantNuniCourseworkSource {
  return { workspaceId: task.courseId, taskId: task.id, title: task.title, courseTitle: task.courseTitle, kind: task.kind };
}

/** Display destinations preserve their source namespace; a link never authorizes a write. */
export function assistantCourseworkSourcePath(source?: AssistantCourseworkSource): string | null {
  if (!source || !plainLabel(source.title) || !plainLabel(source.courseTitle) ||
    (source.kind !== 'assignment' && source.kind !== 'quiz')) return null;
  if (source.source === 'tronclass') {
    if ('schoolId' in source && 'workspaceId' in source) {
      if (source.schoolId !== 'pu' || source.kind !== 'assignment' || !/^[a-f0-9]{32}$/.test(source.revision) ||
        !/^[1-9]\d*$/.test(source.workspaceId) || !/^[1-9]\d*$/.test(source.taskId) ||
        !Number.isSafeInteger(Number(source.workspaceId)) || !Number.isSafeInteger(Number(source.taskId))) return null;
      return schoolCourseHref(Number(source.workspaceId), { homeworkId: Number(source.taskId) });
    }
    if (!('courseId' in source)) return null;
    return source.kind === 'assignment' ? buildTronClassWorkHref(source) : null;
  }
  if (source.source !== undefined && source.source !== 'nuni') return null;
  const path = courseWorkHrefFromData({
    workspaceId: source.workspaceId, kind: source.kind,
    [source.kind === 'quiz' ? 'quizId' : 'assignmentId']: source.taskId,
  });
  return path?.startsWith('/classroom/course/') ? path : null;
}

export type AssistantCourseworkSelection = { target: AssistantCourseworkTarget; date?: string };
const identifier = /^[A-Za-z0-9][A-Za-z0-9_-]{0,99}$/;
const plainLabel = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0 &&
  value.length <= 500 && !/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(value);

/** Keep only bounded display metadata and exact, source-qualified selection identity. */
export function parseAssistantCourseworkTargets(value: unknown): AssistantCourseworkTarget[] {
  if (!Array.isArray(value) || value.length > 12) return [];
  const result: AssistantCourseworkTarget[] = [];
  const seen = new Set<string>();
  let schoolRevision: string | undefined;
  for (const raw of value) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return [];
    const row = raw as Record<string, unknown>;
    if (!plainLabel(row.title) || !plainLabel(row.courseTitle) || typeof row.dueAt !== 'string' ||
      row.dueAt.length > 40 ||
      !/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,3})?)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/.test(row.dueAt) ||
      !Number.isFinite(Date.parse(row.dueAt))) return [];
    const day = row.dueAt.slice(0, 10);
    if (new Date(day + 'T00:00:00Z').toISOString().slice(0, 10) !== day) return [];
    let identity: AssistantCourseworkIdentity;
    if (row.source === 'tronclass') {
      if (row.kind !== 'assignment' || typeof row.courseId !== 'number' || !Number.isSafeInteger(row.courseId) || row.courseId <= 0 ||
        typeof row.homeworkId !== 'number' || !Number.isSafeInteger(row.homeworkId) || row.homeworkId <= 0 ||
        typeof row.revision !== 'string' || !/^[a-f0-9]{32}$/.test(row.revision) ||
        row.workspaceId !== undefined || row.taskId !== undefined ||
        (row.schoolId !== undefined && row.schoolId !== 'pu') || (schoolRevision && schoolRevision !== row.revision)) return [];
      schoolRevision = row.revision;
      identity = { source: 'tronclass', courseId: row.courseId, homeworkId: row.homeworkId,
        revision: row.revision, kind: 'assignment' };
    } else {
      if (row.source !== undefined || row.courseId !== undefined || row.homeworkId !== undefined || row.revision !== undefined ||
        typeof row.workspaceId !== 'string' || !identifier.test(row.workspaceId) ||
        typeof row.taskId !== 'string' || !identifier.test(row.taskId) || (row.kind !== 'assignment' && row.kind !== 'quiz')) return [];
      identity = { workspaceId: row.workspaceId, taskId: row.taskId, kind: row.kind };
    }
    const key = assistantCourseworkKey(identity);
    if (seen.has(key)) return [];
    seen.add(key);
    result.push({ ...identity, title: row.title, courseTitle: row.courseTitle, dueAt: row.dueAt });
  }
  return result;
}

// A question about where to go only offers the original course page.
export function courseworkLocationQuestion(question: string): AssistantCourseworkTarget['kind'] | null {
  if (question.length > 100 || /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(question)) return null;
  const text = question.normalize('NFKC').trim().replace(/[?。!]$/, '');
  const request = text.replace(/^(?:請問)?(?:那)?(?:剛才|剛剛)?(?:這份|那份)/u, '');
  if (request === text) return null;
  if (/^(?:作業)?(?:要|可以)?(?:在|去|到)?哪(?:裡|邊)?(?:繳交|繳|交)(?:呢)?$/u.test(request)) return 'assignment';
  if (/^(?:測驗)?(?:要|可以)?(?:在|去|到)?哪(?:裡|邊)?(?:作答|考)(?:呢)?$/u.test(request)) return 'quiz';
  return null;
}

/** Understand a narrow follow-up without exporting private reader output to a model. */
export function courseworkStudyFollowup(
  question: string,
  now = new Date(),
): { date?: string } | null {
  if (
    !Number.isFinite(now.getTime()) ||
    question.length > 240 ||
    /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}「」『』“”"'`]/u.test(question)
  )
    return null;
  const text = question.normalize('NFKC').replace(/[\s，,。．！？?!、]/g, '');
  // A quoted example, negative instruction or different operation is not a scheduling request.
  if (
    !/(?:30分鐘|三十分鐘|半小時)/.test(text) ||
    !/找|安排|幫我排|替我排|準備|複習|讀書/.test(text)
  )
    return null;
  const withoutDueHint = text.replace(/(?:今天|今日|明天|明日|後天)(?:要交|要繳|截止)/g, '');
  const dayWords = withoutDueHint.match(/今天|今日|明天|明日|後天/g) ?? [];
  if (dayWords.length > 1) return null;
  const terms =
    /(?:剛才那份|剛剛那份|剛才這份|剛剛這份|三十分鐘|30分鐘|半小時|這份|那份|這個|上面|作業|測驗|今天|今日|明天|明日|後天|幫我排|替我排|可不可以|能不能|可以|幫我|替我|麻煩|請問|請|幫|替|我|找出|找|安排|準備|複習|讀書|空堂|空檔|時段|時間|一段|一個|哪|能|的|嗎|呢|吧)/uy;
  let offset = 0;
  while (offset < withoutDueHint.length) {
    terms.lastIndex = offset;
    const match = terms.exec(withoutDueHint);
    if (!match) return null;
    offset = terms.lastIndex;
  }
  if (!dayWords.length) return {};
  const dayWord = dayWords[0] ?? '';
  const days = /後天/.test(dayWord) ? 2 : /明天|明日/.test(dayWord) ? 1 : 0;
  return {
    date: new Date(now.getTime() + 8 * 60 * 60 * 1000 + days * 86400000).toISOString().slice(0, 10),
  };
}

export function courseworkStudyTarget(selection: AssistantCourseworkSelection) {
  return { ...courseworkWorkloadIdentity(selection.target), ...(selection.date ? { date: selection.date } : {}) };
}
