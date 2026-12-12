import { createAssistantCalendarReceipt } from '@campus/shared/src/assistantExecution';
import type { AssistantAssignmentSubmissionArgs, AssistantAssignmentSubmissionReceipt } from '@campus/shared/src/assistantAssignmentSubmission';
export const nativeAccount = 'pa_11111111-1111-4111-8111-111111111111';
export const nativeMutation = 'av2_' + 'a'.repeat(32);
export const nativeEvent = { title: '英文讀書', date: '2027-02-02', allDay: false, startTime: '19:00', endTime: '20:00' };
export const nativeCard = { tool: 'propose_personal_event', schoolId: 'pu', mutationId: nativeMutation,
  args: nativeEvent, token: 'payload.signature', destination: '/calendar' };
export const assignmentArgs: AssistantAssignmentSubmissionArgs = { workspaceId: 'cw_11111111-1111-4111-8111-111111111111',
  assignmentId: 'cwa_11111111-1111-4111-8111-111111111111', courseTitle: '資料庫', assignmentTitle: '期末報告',
  body: '第一段原文\n\n第二段  空白保留。', bodyHash: 'b'.repeat(64), sourceFingerprint: 'c'.repeat(64), dueAt: '2027-02-03T15:59:00.000Z' };
export const assignmentCard = { ...nativeCard, tool: 'propose_assignment_submission', args: assignmentArgs, destination: '/classroom' };
export const assignmentTargets = { version: 1, schoolId: 'pu', accountId: nativeAccount, partial: false, targets: [{
  workspaceId: assignmentArgs.workspaceId, assignmentId: assignmentArgs.assignmentId, courseTitle: assignmentArgs.courseTitle,
  assignmentTitle: assignmentArgs.assignmentTitle, dueAt: assignmentArgs.dueAt,
}] };
export function calendarReceipt() {
  return createAssistantCalendarReceipt({ schoolId: 'pu', mutationId: nativeMutation, event: nativeEvent, storage: 'synced',
    revision: 1, verifiedAt: '2027-02-01T01:02:04.000Z', record: { ...nativeEvent, id: nativeMutation, kind: 'events', schoolId: 'pu',
      academicYear: '', semester: '', batchId: nativeMutation, importedAt: '2027-02-01T01:02:03.000Z', source: { type: 'paste', line: 1, rawText: '' } } });
}
export function assignmentReceipt(): AssistantAssignmentSubmissionReceipt {
  return { version: 1, operation: 'assignment.submit', schoolId: 'pu', mutationId: nativeMutation,
    workspaceId: assignmentArgs.workspaceId, assignmentId: assignmentArgs.assignmentId, status: 'verified',
    platformAccountId: nativeAccount, body: assignmentArgs.body, bodyHash: assignmentArgs.bodyHash,
    submittedAt: '2027-02-01T01:02:03.000Z', verifiedAt: '2027-02-01T01:02:04.000Z', replay: false };
}
