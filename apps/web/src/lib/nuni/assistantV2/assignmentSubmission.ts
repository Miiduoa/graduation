import { createHash } from 'node:crypto';
import {
  parseAssistantAssignmentSubmissionArgs,
  parseAssistantAssignmentSubmissionResult,
  parseAssistantAssignmentSubmissionTask,
  type AssistantAssignmentSubmissionArgs,
  type AssistantAssignmentSubmissionResult,
  type AssistantAssignmentSubmissionTask,
} from '@campus/shared/src/assistantAssignmentSubmission';
import type { NuniAssignment, NuniWorkspace } from '@campus/shared/src/nuni';
import type { CourseCandidate } from '@campus/shared/src/courseAccess';
import { fail, hash, requireAssistantPermission, type Adapter, type Binding } from './contracts';
import { operationSignal } from './operation';

/** Error copy describes observed state and never guesses whether a timed-out write committed. */
export { ASSISTANT_ASSIGNMENT_SUBMISSION_MESSAGES as ASSIGNMENT_SUBMISSION_MESSAGES }
  from '@campus/shared/src/assistantAssignmentSubmission';

export type AssignmentSubmissionSource = {
  platformAccountId: string;
  schoolId: string;
  workspace: NuniWorkspace;
  course: CourseCandidate;
  assignment: NuniAssignment;
  /** Includes withdrawn versions and indexed attachments; a first submit never replaces them. */
  hasPriorSubmission: boolean;
  /** Evidence from the existing file service's durable idempotency store. */
  operation: 'none' | 'pending' | 'confirmed';
};
export type AssignmentSubmissionAdapter = {
  read(task: AssistantAssignmentSubmissionTask, mutationId?: string): Promise<AssignmentSubmissionSource>;
  /** Uses assignmentFileService, then a separate authoritative read. */
  submit(args: AssistantAssignmentSubmissionArgs, mutationId: string,
    beforeDispatch: () => Promise<void>): Promise<AssignmentSubmissionSource>;
};

export function assignmentBodyHash(body: string): string {
  return createHash('sha256').update(body, 'utf8').digest('hex');
}
export function parseAssignmentSubmissionRequest(raw: unknown): AssistantAssignmentSubmissionTask {
  try { return parseAssistantAssignmentSubmissionTask(raw); }
  catch { return fail('INVALID_ASSIGNMENT_SUBMISSION', 422); }
}
export function assignmentSubmissionArgs(raw: unknown): AssistantAssignmentSubmissionArgs {
  try {
    const args = parseAssistantAssignmentSubmissionArgs(raw);
    if (assignmentBodyHash(args.body) !== args.bodyHash) return fail('CONFIRMATION_INVALID', 409);
    return args;
  } catch { return fail('CONFIRMATION_INVALID', 409); }
}
function instant(value: string | null): string | null {
  if (value === null) return null;
  if (typeof value !== 'string' || !/T.*(?:Z|[+-]\d{2}:\d{2})$/.test(value) || !Number.isFinite(Date.parse(value)))
    return fail('ASSIGNMENT_SUBMISSION_UNAVAILABLE', 502);
  return new Date(value).toISOString();
}
export function assignmentSubmissionFingerprint(source: AssignmentSubmissionSource): string {
  const { assignment, workspace, course } = source;
  return hash({
    schoolId: source.schoolId,
    course: { id: course.id, version: course.version, schoolId: course.schoolId, workspaceId: course.workspaceId,
      title: course.title, academicYear: course.academicYear, semester: course.semester },
    workspace: { id: workspace.id, title: workspace.title, state: workspace.state, memberRole: workspace.memberRole },
    assignment: { id: assignment.id, workspaceId: assignment.workspaceId, title: assignment.title,
      instructions: assignment.instructions, state: assignment.state, dueAt: instant(assignment.dueAt),
      createdAt: instant(assignment.createdAt), closedAt: instant(assignment.closedAt),
      unitId: assignment.unitId, unitTitle: assignment.unitTitle },
  });
}
export function assertAssignmentSubmissionScope(
  source: AssignmentSubmissionSource, binding: Pick<Binding, 'account' | 'schoolId'>,
  task: Pick<AssistantAssignmentSubmissionTask, 'workspaceId' | 'assignmentId'>,
) {
  if (source.platformAccountId !== binding.account || source.schoolId !== binding.schoolId ||
      source.workspace.id !== task.workspaceId || source.workspace.memberRole !== 'student' ||
      source.course.workspaceId !== task.workspaceId || source.course.schoolId !== binding.schoolId ||
      source.course.verification !== 'administrator-reviewed' ||
      source.assignment.workspaceId !== task.workspaceId || source.assignment.id !== task.assignmentId ||
      (source.assignment.mySubmission && (source.assignment.mySubmission.platformAccountId !== binding.account ||
        source.assignment.mySubmission.assignmentId !== task.assignmentId))) return fail('FORBIDDEN_SCOPE', 403);
}
export function assertFirstAssignmentSubmission(source: AssignmentSubmissionSource, now: number) {
  if (source.workspace.state !== 'active' || source.assignment.state !== 'open')
    return fail('ASSIGNMENT_CLOSED', 409);
  if (source.hasPriorSubmission || source.assignment.mySubmission)
    return fail('ASSIGNMENT_ALREADY_SUBMITTED', 409);
  const dueAt = instant(source.assignment.dueAt);
  if (dueAt && Date.parse(dueAt) <= now) return fail('ASSIGNMENT_SUBMISSION_DEADLINE_PASSED', 409);
}
export async function requireAssignmentSubmissionPermission(adapter: Adapter) {
  if (!adapter.permissions) return fail('ASSISTANT_PERMISSION_STORE_UNAVAILABLE', 503);
  await requireAssistantPermission(adapter, 'submitAssignment');
}
export function assignmentSubmissionAdapter(adapter: Adapter): AssignmentSubmissionAdapter {
  if (!adapter.assignmentSubmission) return fail('ASSIGNMENT_SUBMISSION_NOT_CONNECTED', 503);
  return adapter.assignmentSubmission;
}
export async function readAssignmentSubmissionPreview(
  binding: Binding, adapter: Adapter, raw: unknown, now: number,
): Promise<AssistantAssignmentSubmissionArgs> {
  const task = parseAssignmentSubmissionRequest(raw);
  await requireAssignmentSubmissionPermission(adapter);
  const source = await assignmentSubmissionAdapter(adapter).read(task);
  operationSignal()?.throwIfAborted();
  assertAssignmentSubmissionScope(source, binding, task);
  assertFirstAssignmentSubmission(source, now);
  await requireAssignmentSubmissionPermission(adapter);
  return assignmentSubmissionArgs({ ...task, courseTitle: source.course.title, assignmentTitle: source.assignment.title,
    bodyHash: assignmentBodyHash(task.body), sourceFingerprint: assignmentSubmissionFingerprint(source),
    dueAt: instant(source.assignment.dueAt) });
}
export function assignmentSubmissionCheck(
  binding: Binding, args: AssistantAssignmentSubmissionArgs, mutationId: string,
  source: AssignmentSubmissionSource, now: number, replay: boolean,
  authorizationValid = false, revoked = false,
): AssistantAssignmentSubmissionResult {
  assertAssignmentSubmissionScope(source, binding, args);
  const scope = { version: 1 as const, operation: 'assignment.submit' as const, schoolId: binding.schoolId,
    mutationId, workspaceId: args.workspaceId, assignmentId: args.assignmentId };
  const receipt = source.assignment.mySubmission;
  const verified = source.operation !== 'none' && receipt && receipt.body === args.body &&
    assignmentBodyHash(receipt.body) === args.bodyHash && (!receipt.files || receipt.files.length === 0);
  const result = verified ? {
    ...scope, status: 'verified' as const, platformAccountId: binding.account, body: receipt.body,
    bodyHash: args.bodyHash, submittedAt: instant(receipt.submittedAt), verifiedAt: new Date(now).toISOString(), replay,
  } : {
    ...scope, status: receipt || source.hasPriorSubmission ? 'conflict' : revoked ? 'revoked' : 'absent',
    checkedAt: new Date(now).toISOString(), authorizationValid: revoked ? false : authorizationValid, retryable: false,
  };
  try { return parseAssistantAssignmentSubmissionResult(result, { schoolId: binding.schoolId, mutationId,
    platformAccountId: binding.account, args }); }
  catch { return fail('ASSIGNMENT_SUBMISSION_UNAVAILABLE', 502); }
}
