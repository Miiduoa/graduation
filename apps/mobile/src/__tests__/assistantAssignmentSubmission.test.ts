import { parseAssistantAssignmentSubmissionArgs, parseAssistantAssignmentSubmissionTask, parseAssistantAssignmentSubmissionResult } from '@campus/shared/src/assistantAssignmentSubmission';
import { assignmentArgs, assignmentReceipt, nativeAccount, nativeMutation } from './helpers/nativeAssistantFixtures';
const expected = { schoolId: 'pu', mutationId: nativeMutation, platformAccountId: nativeAccount, args: assignmentArgs };
test('task trims only outside whitespace and signed args preserve the exact literal body', () => {
  const task = { workspaceId: assignmentArgs.workspaceId, assignmentId: assignmentArgs.assignmentId, body: ` \n${assignmentArgs.body}\n ` };
  expect(parseAssistantAssignmentSubmissionTask(task).body).toBe(assignmentArgs.body);
  expect(parseAssistantAssignmentSubmissionArgs(assignmentArgs)).toEqual(assignmentArgs);
  expect(() => parseAssistantAssignmentSubmissionArgs({ ...assignmentArgs, body: task.body })).toThrow();
  expect(parseAssistantAssignmentSubmissionResult(assignmentReceipt(), expected)).toEqual(assignmentReceipt());
});
test.each([
  { platformAccountId: 'pa_22222222-2222-4222-8222-222222222222' }, { schoolId: 'nthu' },
  { mutationId: 'av2_' + 'd'.repeat(32) }, { workspaceId: assignmentArgs.workspaceId.replace('11111111', '22222222') },
  { assignmentId: assignmentArgs.assignmentId.replace('11111111', '22222222') }, { body: '其他內容' },
  { bodyHash: 'd'.repeat(64) }, { operation: 'calendar.create' }, { replay: 'false' },
  { submittedAt: '2027-02-01' }, { extra: true },
])('rejects a mismatched or malformed success receipt %#', changes => {
  expect(() => parseAssistantAssignmentSubmissionResult({ ...assignmentReceipt(), ...changes }, expected)).toThrow();
});
test.each(['absent', 'conflict', 'revoked'] as const)('%s is a non-success with no retry authority', status => {
  const value = { version: 1, operation: 'assignment.submit', schoolId: 'pu', mutationId: nativeMutation,
    workspaceId: assignmentArgs.workspaceId, assignmentId: assignmentArgs.assignmentId, status,
    checkedAt: '2027-02-01T01:02:04.000Z', authorizationValid: false, retryable: false };
  expect(parseAssistantAssignmentSubmissionResult(value, expected)).toEqual(value);
  expect(() => parseAssistantAssignmentSubmissionResult({ ...value, retryable: true }, expected)).toThrow();
});
test('input parsers reject oversize bodies, foreign fields and accessors without executing them', () => {
  const getter = jest.fn(() => assignmentArgs.body);
  const raw = { ...assignmentArgs };
  Object.defineProperty(raw, 'body', { get: getter, enumerable: true });
  expect(() => parseAssistantAssignmentSubmissionArgs(raw)).toThrow(); expect(getter).not.toHaveBeenCalled();
  expect(() => parseAssistantAssignmentSubmissionTask({ workspaceId: assignmentArgs.workspaceId, assignmentId: assignmentArgs.assignmentId, body: 'x'.repeat(8001) })).toThrow();
  expect(() => parseAssistantAssignmentSubmissionArgs({ ...assignmentArgs, uid: 'other' })).toThrow();
});
