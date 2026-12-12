export const ASSISTANT_ASSIGNMENT_SUBMISSION_MESSAGES: Readonly<Record<string, string>> = {
  INVALID_ASSIGNMENT_SUBMISSION: '請選擇作業並貼上要繳交的文字，內容需在 1 到 8000 字之間。',
  ASSIGNMENT_SUBMISSION_NOT_CONNECTED: '目前尚未接通可安全確認首次繳交的作業服務。',
  ASSIGNMENT_SUBMISSION_UNAVAILABLE: '目前無法讀取或核對作業繳交服務，請先查核原作業的繳交紀錄。',
  ASSIGNMENT_ALREADY_SUBMITTED: '這份作業已有繳交內容。請先查看目前的繳交紀錄。',
  ASSIGNMENT_SUBMISSION_CHANGED: '課程或作業內容已變更，請重新查詢作業並核對繳交文字。',
  ASSIGNMENT_CLOSED: '這門課程或作業已關閉，請重新查詢目前狀態。',
  CLASS_WORKSPACE_CLOSED: '這門課程已封存，目前無法繳交作業。',
  CLASS_WORKSPACE_ASSIGNMENT_CLOSED: '這份作業已關閉，目前無法繳交。',
  ASSIGNMENT_SUBMISSION_DEADLINE_PASSED: '這份作業已過繳交期限，請向授課老師確認。',
  ASSIGNMENT_SUBMISSION_SUPERSEDED: '目前繳交內容已有較新的版本，請讀回原作業核對。',
  ASSIGNMENT_FILE_STORE_UNAVAILABLE: '目前無法核對繳交與附件紀錄，請先查核原作業的繳交結果。',
};

export type AssistantAssignmentSubmissionTask = {
  workspaceId: string; assignmentId: string; body: string;
};
export type AssistantAssignmentSubmissionArgs = AssistantAssignmentSubmissionTask & {
  courseTitle: string; assignmentTitle: string; bodyHash: string;
  sourceFingerprint: string; dueAt: string | null;
};
type SubmissionScope = {
  version: 1; operation: 'assignment.submit'; schoolId: string;
  mutationId: string; workspaceId: string; assignmentId: string;
};
export type AssistantAssignmentSubmissionReceipt = SubmissionScope & {
  status: 'verified'; platformAccountId: string; body: string; bodyHash: string;
  submittedAt: string; verifiedAt: string; replay: boolean;
};
export type AssistantAssignmentSubmissionResult = AssistantAssignmentSubmissionReceipt | (SubmissionScope & {
  status: 'absent' | 'conflict' | 'revoked'; checkedAt: string;
  authorizationValid: boolean; retryable: false;
});
export type AssistantAssignmentSubmissionExpectation = {
  schoolId: string; mutationId: string; platformAccountId: string;
  args: AssistantAssignmentSubmissionArgs;
};

const TASK = ['workspaceId', 'assignmentId', 'body'] as const;
const ARGS = [...TASK, 'courseTitle', 'assignmentTitle', 'bodyHash', 'sourceFingerprint', 'dueAt'];
const SCOPE = ['version', 'operation', 'schoolId', 'mutationId', 'workspaceId', 'assignmentId', 'status'];
const RECEIPT = [...SCOPE, 'platformAccountId', 'body', 'bodyHash', 'submittedAt', 'verifiedAt', 'replay'];
const CHECK = [...SCOPE, 'checkedAt', 'authorizationValid', 'retryable'];
const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
function invalid(): never { throw new Error('作業操作內容或回執無法核對，請重新查核原操作。'); }
function object(raw: unknown, keys: readonly string[]): Record<string, unknown> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return invalid();
  const prototype = Object.getPrototypeOf(raw);
  if (prototype !== Object.prototype && prototype !== null) return invalid();
  const descriptors = Object.getOwnPropertyDescriptors(raw), result: Record<string, unknown> = {};
  const names = Reflect.ownKeys(descriptors);
  if (names.length !== keys.length || names.some(key => typeof key !== 'string' || !keys.includes(key))) return invalid();
  for (const key of keys) {
    const descriptor = descriptors[key];
    if (!descriptor?.enumerable || !('value' in descriptor) || descriptor.value === undefined) return invalid();
    result[key] = descriptor.value;
  }
  return result;
}
function id(raw: unknown, prefix: string): string {
  if (typeof raw !== 'string' || !new RegExp(`^${prefix}_${UUID}$`).test(raw)) return invalid();
  return raw;
}
function body(raw: unknown, canonical = false): string {
  if (typeof raw !== 'string' || raw.length > 8000 || !raw.trim() ||
      Array.from(raw).some(character => { const code = character.charCodeAt(0); return code === 127 || (code < 32 && ![9, 10, 13].includes(code)); }) ||
      (canonical && raw !== raw.trim())) return invalid();
  return raw.trim();
}
function title(raw: unknown): string {
  if (typeof raw !== 'string' || !raw.trim() || raw.length > 240 ||
      /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(raw)) return invalid();
  return raw;
}
function digest(raw: unknown): string {
  if (typeof raw !== 'string' || !/^[a-f0-9]{64}$/.test(raw)) return invalid();
  return raw;
}
function instant(raw: unknown): string {
  if (typeof raw !== 'string' || !Number.isFinite(Date.parse(raw)) || new Date(raw).toISOString() !== raw) return invalid();
  return raw;
}
export function parseAssistantAssignmentSubmissionTask(raw: unknown): AssistantAssignmentSubmissionTask {
  const value = object(raw, TASK);
  return { workspaceId: id(value.workspaceId, 'cw'), assignmentId: id(value.assignmentId, 'cwa'), body: body(value.body) };
}
export function parseAssistantAssignmentSubmissionArgs(raw: unknown): AssistantAssignmentSubmissionArgs {
  const value = object(raw, ARGS);
  return { workspaceId: id(value.workspaceId, 'cw'), assignmentId: id(value.assignmentId, 'cwa'), body: body(value.body, true),
    courseTitle: title(value.courseTitle), assignmentTitle: title(value.assignmentTitle),
    bodyHash: digest(value.bodyHash), sourceFingerprint: digest(value.sourceFingerprint),
    dueAt: value.dueAt === null ? null : instant(value.dueAt) };
}
export function parseAssistantAssignmentSubmissionResult(raw: unknown,
  expected: AssistantAssignmentSubmissionExpectation): AssistantAssignmentSubmissionResult {
  const args = parseAssistantAssignmentSubmissionArgs(expected.args);
  const status = raw && typeof raw === 'object' ? Object.getOwnPropertyDescriptor(raw, 'status')?.value : undefined;
  const value = object(raw, status === 'verified' ? RECEIPT : CHECK);
  if (value.version !== 1 || value.operation !== 'assignment.submit' ||
      value.schoolId !== expected.schoolId || value.mutationId !== expected.mutationId ||
      typeof expected.schoolId !== 'string' || !/^[a-z0-9][a-z0-9-]{0,79}$/.test(expected.schoolId) ||
      !/^[A-Za-z0-9_-]{8,100}$/.test(expected.mutationId) ||
      value.workspaceId !== args.workspaceId || value.assignmentId !== args.assignmentId) return invalid();
  const scope: SubmissionScope = { version: 1, operation: 'assignment.submit', schoolId: expected.schoolId,
    mutationId: expected.mutationId, workspaceId: args.workspaceId, assignmentId: args.assignmentId };
  if (status === 'verified') {
    if (id(value.platformAccountId, 'pa') !== expected.platformAccountId ||
        body(value.body, true) !== args.body || digest(value.bodyHash) !== args.bodyHash || typeof value.replay !== 'boolean') return invalid();
    return { ...scope, status, platformAccountId: expected.platformAccountId, body: args.body, bodyHash: args.bodyHash,
      submittedAt: instant(value.submittedAt), verifiedAt: instant(value.verifiedAt), replay: value.replay };
  }
  if (!['absent', 'conflict', 'revoked'].includes(String(status)) || typeof value.authorizationValid !== 'boolean' ||
      value.retryable !== false || (status === 'revoked' && value.authorizationValid !== false)) return invalid();
  return { ...scope, status: status as 'absent' | 'conflict' | 'revoked', checkedAt: instant(value.checkedAt),
    authorizationValid: value.authorizationValid, retryable: false };
}
