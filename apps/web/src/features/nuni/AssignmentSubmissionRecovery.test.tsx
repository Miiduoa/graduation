import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { NuniAssignment, NuniWorkspace } from '@campus/shared/src/nuni';
import type { AssistantAssignmentSubmissionReceipt } from '@campus/shared/src/assistantAssignmentSubmission';
import {
  saveAssistantSubmissionJournal,
  readAssistantSubmissionJournal,
  markAssistantSubmissionJournalVerified,
} from '@/lib/assistantSubmissionJournal';
import { AssignmentCard } from './AssignmentCard';

const state = vi.hoisted(() => ({
  accountId: 'pa_11111111-1111-4111-8111-111111111111',
  context: 'a'.repeat(43),
  schoolId: 'pu' as string | null,
  loading: false,
  fileSubmit: false,
  request: vi.fn(),
  upload: vi.fn(),
  fetch: vi.fn(),
  confirmed: vi.fn(),
}));
vi.mock('./Session', () => ({
  browserRequest: state.request,
  browserUpload: state.upload,
  useNuniSession: () => ({
    session: {
      platformAccountId: state.accountId,
      context: state.context,
      assignmentFileSubmit: state.fileSubmit,
    },
    loading: state.loading,
    pendingLogout: false,
    error: '',
    refresh: vi.fn(),
  }),
}));
vi.mock('@/components/SelectedSchoolProvider', () => ({
  useOptionalSelectedSchool: () => ({
    selectedSchoolId: state.schoolId,
    loading: false,
    requestedUnavailable: false,
  }),
}));
const accountId = 'pa_11111111-1111-4111-8111-111111111111';
const workspace: NuniWorkspace = {
  id: 'cw_11111111-1111-4111-8111-111111111111',
  title: '網頁程式設計',
  memberRole: 'student',
  state: 'active',
};
const item: NuniAssignment = {
  id: 'cwa_22222222-2222-4222-8222-222222222222',
  workspaceId: workspace.id,
  title: '作業三',
  instructions: '請交自己的作業文字',
  state: 'open',
  dueAt: '2099-12-31T15:59:00.000Z',
  createdAt: '2026-12-01T00:00:00.000Z',
  closedAt: null,
  unitId: null,
  unitTitle: null,
  submissionCount: 0,
  mySubmission: null,
};
const scope = { owner: 'platform:' + accountId, context: 'a'.repeat(43), schoolId: 'pu' };
const card = {
  tool: 'propose_assignment_submission' as const,
  token: 'original_payload.original_signature',
  mutationId: 'av2_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
  schoolId: 'pu',
  destination: '課程作業',
  args: {
    workspaceId: workspace.id,
    assignmentId: item.id,
    body: '我的原始作業文字',
    courseTitle: workspace.title,
    assignmentTitle: item.title,
    bodyHash: 'a'.repeat(64),
    sourceFingerprint: 'b'.repeat(64),
    dueAt: item.dueAt,
  },
};
const receipt: AssistantAssignmentSubmissionReceipt = {
  version: 1,
  operation: 'assignment.submit',
  schoolId: 'pu',
  mutationId: card.mutationId,
  workspaceId: workspace.id,
  assignmentId: item.id,
  status: 'verified',
  platformAccountId: accountId,
  body: card.args.body,
  bodyHash: card.args.bodyHash,
  submittedAt: '2026-12-12T02:00:00.000Z',
  verifiedAt: '2026-12-12T02:01:00.000Z',
  replay: true,
};
const fresh: NuniAssignment = {
  ...item,
  submissionCount: 1,
  mySubmission: {
    assignmentId: item.id,
    platformAccountId: accountId,
    displayName: '測試同學',
    body: receipt.body,
    submittedAt: receipt.submittedAt,
    state: 'submitted',
    teacherFeedback: '已收到',
    reviewedAt: '2026-12-12T02:00:30.000Z',
    files: [],
  },
};
const props = { item, workspace, reload: vi.fn(), onConfirmed: state.confirmed };
function save(overrides: Partial<typeof scope> = {}, next = card) {
  saveAssistantSubmissionJournal(
    { ...scope, ...overrides },
    { conversationId: 'original_conversation', card: next },
    () => true,
  );
}
async function openAndCheck() {
  fireEvent.click(screen.getByRole('button', { name: '核對原操作', exact: true }));
  fireEvent.click(screen.getByRole('button', { name: '重新核對原操作', exact: true }));
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
beforeEach(() => {
  sessionStorage.clear();
  localStorage.clear();
  vi.clearAllMocks();
  state.accountId = accountId;
  state.context = scope.context;
  state.schoolId = 'pu';
  state.loading = false;
  state.fileSubmit = false;
  state.request.mockReset().mockResolvedValue({ assignments: [fresh] });
  state.fetch.mockReset().mockImplementation(async () => Response.json(receipt));
  vi.stubGlobal('fetch', state.fetch);
});
afterEach(() => {
  cleanup();
  sessionStorage.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('shows M204 only for an exact original operation and blocks manual submission without making a request', () => {
  save();
  render(<AssignmentCard {...props} />);
  expect(screen.getByText('有待核對的原操作')).toBeTruthy();
  expect(screen.getByRole('button', { name: '繳交作業', exact: true })).toHaveProperty(
    'disabled',
    true,
  );
  expect(screen.getByLabelText('作業內容')).toHaveProperty('disabled', true);
  expect(state.fetch).not.toHaveBeenCalled();
  expect(state.request).not.toHaveBeenCalled();
});

it('moves to M203 and back without a write or a read until the explicit readback action', () => {
  save();
  render(<AssignmentCard {...props} />);
  fireEvent.click(screen.getByRole('button', { name: '核對原操作', exact: true }));
  expect(screen.getByRole('region', { name: '核對原繳交操作' })).toBeTruthy();
  expect(screen.getByText('請核對原操作，不要再次送出。')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '查看這份作業紀錄', exact: true }));
  expect(screen.getByRole('button', { name: '核對原操作', exact: true })).toBeTruthy();
  expect(state.fetch).not.toHaveBeenCalled();
});

it('reconciles the original proof, separately verifies the exact current submission, then updates the visible receipt before unlock', async () => {
  save();
  render(<AssignmentCard {...props} />);
  await openAndCheck();
  await screen.findByRole('region', { name: '原操作核對回執' });
  expect(state.fetch).toHaveBeenCalledTimes(1);
  const [url, request] = state.fetch.mock.calls[0];
  expect(url).toBe('/api/nuni/assistant/reconcile');
  expect(JSON.parse(request.body)).toEqual({
    schoolId: 'pu',
    conversationId: 'original_conversation',
    token: card.token,
    args: card.args,
  });
  expect(request.headers['X-Campus-Session']).toBe(scope.context);
  expect(
    within(screen.getByRole('region', { name: '我的繳交紀錄' })).getByText(card.args.body),
  ).toBeTruthy();
  expect(screen.getByText('已收到')).toBeTruthy();
  expect(state.confirmed).toHaveBeenCalledWith(fresh);
  expect(readAssistantSubmissionJournal(scope)).toEqual([]);
  expect(screen.getByRole('button', { name: '更新繳交內容', exact: true })).toHaveProperty(
    'disabled',
    false,
  );
  expect(
    state.request.mock.calls.every(
      (call) => String(call[0]).endsWith('/assignments') && call[2] === undefined,
    ),
  ).toBe(true);
});

it('a verified journal marker remains blocked until a fresh exact readback and current receipt are both verified', async () => {
  save();
  markAssistantSubmissionJournalVerified(scope, card.mutationId, () => true);
  render(<AssignmentCard {...props} item={fresh} />);
  expect(screen.getByRole('button', { name: '更新繳交內容', exact: true })).toHaveProperty(
    'disabled',
    true,
  );
  expect(state.fetch).not.toHaveBeenCalled();
  await openAndCheck();
  await screen.findByRole('region', { name: '原操作核對回執' });
  expect(screen.getByRole('button', { name: '更新繳交內容', exact: true })).toHaveProperty(
    'disabled',
    false,
  );
});

it.each(['absent', 'conflict', 'revoked'] as const)(
  'retains %s original evidence and never retries a write',
  async (status) => {
    save();
    state.fetch.mockResolvedValue(
      Response.json({
        version: 1,
        operation: 'assignment.submit',
        schoolId: 'pu',
        mutationId: card.mutationId,
        workspaceId: workspace.id,
        assignmentId: item.id,
        status,
        checkedAt: receipt.verifiedAt,
        authorizationValid: false,
        retryable: false,
      }),
    );
    render(<AssignmentCard {...props} />);
    await openAndCheck();
    await screen.findByRole('alert');
    expect(readAssistantSubmissionJournal(scope)).toHaveLength(1);
    expect(screen.getByRole('button', { name: '繳交作業', exact: true })).toHaveProperty(
      'disabled',
      true,
    );
    expect(state.fetch).toHaveBeenCalledTimes(1);
    expect(state.request).not.toHaveBeenCalled();
  },
);

it('treats a formerly verified operation with a missing current receipt as historical', async () => {
  save();
  markAssistantSubmissionJournalVerified(scope, card.mutationId, () => true);
  state.fetch.mockResolvedValue(
    Response.json({
      version: 1,
      operation: 'assignment.submit',
      schoolId: 'pu',
      mutationId: card.mutationId,
      workspaceId: workspace.id,
      assignmentId: item.id,
      status: 'absent',
      checkedAt: receipt.verifiedAt,
      authorizationValid: false,
      retryable: false,
    }),
  );
  render(<AssignmentCard {...props} />);
  await openAndCheck();
  expect(await screen.findByText(/先前曾核對成功，目前紀錄已變更/)).toBeTruthy();
  expect(screen.getByRole('button', { name: '繳交作業', exact: true })).toHaveProperty(
    'disabled',
    true,
  );
});

it.each([
  'platformAccountId',
  'workspaceId',
  'assignmentId',
  'mutationId',
  'body',
  'schoolId',
] as const)('rejects a receipt with changed %s', async (field) => {
  save();
  state.fetch.mockResolvedValue(
    Response.json({ ...receipt, [field]: field === 'schoolId' ? 'nthu' : 'other' }),
  );
  render(<AssignmentCard {...props} />);
  await openAndCheck();
  await screen.findByRole('alert');
  expect(state.request).not.toHaveBeenCalled();
  expect(readAssistantSubmissionJournal(scope)).toHaveLength(1);
  expect(screen.getByRole('button', { name: '繳交作業', exact: true })).toHaveProperty(
    'disabled',
    true,
  );
});

it.each(['body', 'time', 'account', 'files', 'missing'] as const)(
  'keeps the write lock when the authoritative assignment has a different %s',
  async (difference) => {
    save();
    const submission = { ...fresh.mySubmission! };
    if (difference === 'body') submission.body = '別的版本';
    if (difference === 'time') submission.submittedAt = '2026-12-12T03:00:00.000Z';
    if (difference === 'account')
      submission.platformAccountId = 'pa_33333333-3333-4333-8333-333333333333';
    if (difference === 'files')
      submission.files = [
        {
          id: 'caf_11111111-1111-4111-8111-111111111111',
          originalName: '稿.pdf',
          contentType: 'application/pdf',
          byteSize: 10,
          kind: 'file',
          downloadPath: '/test.pdf',
          downloadExp: '2099-01-01T00:00:00Z',
          downloadSig: 'proof',
        },
      ];
    state.request.mockResolvedValue({
      assignments: [{ ...fresh, mySubmission: difference === 'missing' ? null : submission }],
    });
    render(<AssignmentCard {...props} />);
    await openAndCheck();
    await screen.findByRole('alert');
    expect(state.confirmed).not.toHaveBeenCalled();
    expect(readAssistantSubmissionJournal(scope)).toHaveLength(1);
    expect(screen.getByRole('button', { name: '繳交作業', exact: true })).toHaveProperty(
      'disabled',
      true,
    );
  },
);

it('keeps newer visible content when it arrives while current-receipt readback is pending', async () => {
  save();
  const waiting = deferred<unknown>();
  state.request.mockReturnValue(waiting.promise);
  const view = render(<AssignmentCard {...props} />);
  await openAndCheck();
  await waitFor(() => expect(state.request).toHaveBeenCalledTimes(1));
  const newer = {
    ...fresh,
    mySubmission: {
      ...fresh.mySubmission!,
      body: '更新後的版本',
      submittedAt: '2026-12-12T03:00:00.000Z',
    },
  };
  view.rerender(<AssignmentCard {...props} item={newer} />);
  await act(async () => waiting.resolve({ assignments: [fresh] }));
  expect(await screen.findByText(/核對期間作業紀錄已更新/)).toBeTruthy();
  expect(
    within(screen.getByRole('region', { name: '我的繳交紀錄' })).getByText('更新後的版本'),
  ).toBeTruthy();
  expect(screen.getByRole('button', { name: '更新繳交內容', exact: true })).toHaveProperty(
    'disabled',
    true,
  );
  expect(readAssistantSubmissionJournal(scope)).toHaveLength(1);
});

it('does not unlock after an unreadable current assignment even when reconciliation returned verified', async () => {
  save();
  state.request.mockRejectedValue(new Error('read failed'));
  render(<AssignmentCard {...props} />);
  await openAndCheck();
  await screen.findByRole('alert');
  expect(readAssistantSubmissionJournal(scope)).toHaveLength(1);
  expect(screen.getByRole('button', { name: '繳交作業', exact: true })).toHaveProperty(
    'disabled',
    true,
  );
});

it('keeps the original text draft when an unresolved operation appears during editing', () => {
  render(<AssignmentCard {...props} />);
  fireEvent.change(screen.getByLabelText('作業內容'), { target: { value: '保留我的草稿' } });
  save();
  fireEvent.focusIn(screen.getByLabelText('作業內容'));
  expect(screen.getByLabelText('作業內容')).toHaveProperty('value', '保留我的草稿');
  expect(screen.getByRole('button', { name: '繳交作業', exact: true })).toHaveProperty(
    'disabled',
    true,
  );
});

it('rechecks storage at submit time even if no display notification has occurred', async () => {
  render(<AssignmentCard {...props} />);
  fireEvent.change(screen.getByLabelText('作業內容'), { target: { value: '草稿' } });
  save();
  fireEvent.submit(screen.getByRole('button', { name: '繳交作業', exact: true }).closest('form')!);
  await screen.findByText('有待核對的原操作');
  expect(state.request).not.toHaveBeenCalled();
  expect(state.upload).not.toHaveBeenCalled();
});

it('blocks both file replacement and withdrawal for the exact pending assignment', () => {
  save();
  state.fileSubmit = true;
  render(<AssignmentCard {...props} item={fresh} />);
  expect(screen.getByRole('button', { name: '撤回繳交', exact: true })).toHaveProperty(
    'disabled',
    true,
  );
  expect(screen.getByRole('button', { name: '更新繳交內容', exact: true })).toHaveProperty(
    'disabled',
    true,
  );
});

it.each(['nthu', null])(
  'cannot bypass the same-assignment lock by selecting %s, and reveals no other-campus body',
  (schoolId) => {
    save();
    const view = render(<AssignmentCard {...props} />);
    state.schoolId = schoolId;
    view.rerender(<AssignmentCard {...props} />);
    expect(screen.getByRole('link', { name: '回原校園核對' }).getAttribute('href')).toContain(
      '?campus=pu#assignment-',
    );
    expect(screen.queryByRole('button', { name: '核對原操作', exact: true })).toBeNull();
    expect(screen.queryByText(card.args.body)).toBeNull();
    expect(screen.getByRole('button', { name: '繳交作業', exact: true })).toHaveProperty(
      'disabled',
      true,
    );
    expect(state.fetch).not.toHaveBeenCalled();
  },
);

it.each(['account', 'context', 'assignment', 'workspace'] as const)(
  'does not block a different %s',
  (changed) => {
    save();
    let assignment = item,
      course = workspace;
    if (changed === 'account') state.accountId = 'pa_33333333-3333-4333-8333-333333333333';
    if (changed === 'context') state.context = 'b'.repeat(43);
    if (changed === 'assignment')
      assignment = { ...item, id: 'cwa_33333333-3333-4333-8333-333333333333' };
    if (changed === 'workspace') {
      course = { ...workspace, id: 'cw_33333333-3333-4333-8333-333333333333' };
      assignment = { ...item, workspaceId: course.id };
    }
    render(<AssignmentCard {...props} item={assignment} workspace={course} />);
    expect(screen.queryByText('有待核對的原操作')).toBeNull();
    expect(screen.getByRole('button', { name: '繳交作業', exact: true })).toHaveProperty(
      'disabled',
      false,
    );
  },
);

it('aborts a late readback and never applies it after A -> B -> A', async () => {
  save();
  const waiting = deferred<Response>();
  state.fetch.mockReturnValue(waiting.promise);
  const view = render(<AssignmentCard {...props} />);
  await openAndCheck();
  const signal = state.fetch.mock.calls[0][1].signal as AbortSignal;
  state.accountId = 'pa_33333333-3333-4333-8333-333333333333';
  view.rerender(<AssignmentCard {...props} />);
  expect(signal.aborted).toBe(true);
  state.accountId = accountId;
  view.rerender(<AssignmentCard {...props} />);
  await act(async () => waiting.resolve(Response.json(receipt)));
  expect(state.confirmed).not.toHaveBeenCalled();
  expect(state.request).not.toHaveBeenCalled();
  expect(screen.getByRole('button', { name: '繳交作業', exact: true })).toHaveProperty(
    'disabled',
    true,
  );
  expect(readAssistantSubmissionJournal(scope)).toHaveLength(1);
});

it('synchronously fences repeated readback clicks and keeps the manual form locked during loading', async () => {
  save();
  const waiting = deferred<Response>();
  state.fetch.mockReturnValue(waiting.promise);
  render(<AssignmentCard {...props} />);
  await openAndCheck();
  expect(screen.getByRole('button', { name: '正在核對原操作…', exact: true })).toHaveProperty(
    'disabled',
    true,
  );
  fireEvent.click(screen.getByRole('button', { name: '正在核對原操作…', exact: true }));
  expect(state.fetch).toHaveBeenCalledTimes(1);
  expect(screen.getByRole('button', { name: '繳交作業', exact: true })).toHaveProperty(
    'disabled',
    true,
  );
});

it('fails closed when session storage is corrupt and leaves the original bytes untouched', () => {
  save();
  const key = sessionStorage.key(0)!;
  sessionStorage.setItem(key, '{broken');
  render(<AssignmentCard {...props} />);
  expect(screen.getByRole('region', { name: '作業核對紀錄無法讀取' })).toBeTruthy();
  expect(screen.getByRole('button', { name: '繳交作業', exact: true })).toHaveProperty(
    'disabled',
    true,
  );
  expect(sessionStorage.getItem(key)).toBe('{broken');
});
