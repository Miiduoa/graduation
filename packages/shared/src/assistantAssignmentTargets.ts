export type AssistantAssignmentTarget = {
  workspaceId: string; assignmentId: string;
  courseTitle: string; assignmentTitle: string; dueAt: string | null;
};
export type AssistantAssignmentTargetRead = {
  version: 1; schoolId: string; accountId: string;
  targets: AssistantAssignmentTarget[]; partial: boolean;
};
const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const label = (v: unknown): v is string => typeof v === 'string' && !!v.trim() && v.length <= 240 &&
  !/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(v);
function object(raw: unknown, fields: string[]): Record<string, unknown> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw) ||
      ![Object.prototype, null].includes(Object.getPrototypeOf(raw))) throw new Error('作業來源無法核對。');
  const descriptors = Object.getOwnPropertyDescriptors(raw), result: Record<string, unknown> = {};
  if (Reflect.ownKeys(descriptors).length !== fields.length ||
      Reflect.ownKeys(descriptors).some(key => typeof key !== 'string' || !fields.includes(key)))
    throw new Error('作業來源無法核對。');
  for (const key of fields) {
    const field = descriptors[key];
    if (!field?.enumerable || !('value' in field)) throw new Error('作業來源無法核對。');
    result[key] = field.value;
  }
  return result;
}
export function parseAssistantAssignmentTarget(raw: unknown): AssistantAssignmentTarget {
  const v = object(raw, ['workspaceId', 'assignmentId', 'courseTitle', 'assignmentTitle', 'dueAt']);
  if (typeof v.workspaceId !== 'string' || !new RegExp('^cw_' + UUID + '$').test(v.workspaceId) ||
      typeof v.assignmentId !== 'string' || !new RegExp('^cwa_' + UUID + '$').test(v.assignmentId) ||
      !label(v.courseTitle) || !label(v.assignmentTitle) ||
      (v.dueAt !== null && (typeof v.dueAt !== 'string' || !Number.isFinite(Date.parse(v.dueAt)) ||
        new Date(v.dueAt).toISOString() !== v.dueAt))) throw new Error('作業來源無法核對。');
  return { workspaceId: v.workspaceId, assignmentId: v.assignmentId,
    courseTitle: v.courseTitle, assignmentTitle: v.assignmentTitle, dueAt: v.dueAt as string | null };
}
export function parseAssistantAssignmentTargetRead(raw: unknown,
  expected: { schoolId: string; accountId: string }): AssistantAssignmentTargetRead {
  const v = object(raw, ['version', 'schoolId', 'accountId', 'targets', 'partial']);
  if (v.version !== 1 || v.schoolId !== expected.schoolId || v.accountId !== expected.accountId ||
      typeof expected.schoolId !== 'string' || !/^[a-z0-9][a-z0-9-]{0,79}$/.test(expected.schoolId) || expected.schoolId === 'personal' ||
      typeof expected.accountId !== 'string' || !new RegExp('^pa_' + UUID + '$').test(expected.accountId) ||
      !Array.isArray(v.targets) || v.targets.length > 20 || typeof v.partial !== 'boolean')
    throw new Error('作業來源無法核對。');
  const targets = v.targets.map(parseAssistantAssignmentTarget);
  if (new Set(targets.map(t => t.workspaceId + ':' + t.assignmentId)).size !== targets.length)
    throw new Error('作業來源無法核對。');
  return { version: 1, ...expected, targets, partial: v.partial };
}
export function selectAssistantAssignmentTarget(targets: AssistantAssignmentTarget[], selector: string) {
  const matches = selector ? targets.filter(t => t.assignmentTitle === selector ||
    t.courseTitle + '／' + t.assignmentTitle === selector) : targets;
  return matches.length === 1 ? matches[0] : undefined;
}
