import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { StrictMode, type ComponentProps } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTronClassDraftHandoff, readTronClassDraftHandoff, acknowledgeTronClassDraftHandoff,
  discardTronClassDraftHandoff } from '@/lib/tronClassDraftHandoff';
import type { TronClassClient } from '@/lib/tronClassIntegrationClient';
import type { TronClassPreparation, TronClassSubmissionResult } from '@/lib/tronClassIntegrationTypes';
import { TronClassAssignment } from './TronClassAssignment';
import type { TronClassLocalDraft } from './tronClassLocalDraft';
import { pendingOperationKey } from './tronClassPendingOperation';

const owner = 'platform:handoff-student';
const revision = 'a'.repeat(32);
const scope = { owner, context: 'b'.repeat(43), campus: 'pu' as const, revision, courseId: 12, homeworkId: 51 };
const homework = { id: 51, courseId: 12, courseName: '資訊管理', title: '期中報告', deadline: null,
  deadlineLabel: '未提供截止時間', submitted: false, description: '完成指定報告',
  href: 'https://tronclass.pu.edu.tw/course/12/learning-activity#/51' };
const preparation: TronClassPreparation = { source: 'tronclass', schoolId: 'pu', courseId: 12, homeworkId: 51,
  revision, title: homework.title, description: homework.description, deadline: null, canSubmit: true,
  blockedReason: null, maxFiles: 4, maxFileBytes: 10 * 1024 * 1024, allowedContentTypes: ['application/pdf'],
  rules: { status: 'confirmed', allowsText: true, allowsAttachments: true, maxTotalBytes: 20 * 1024 * 1024 },
  receipt: null };
type Client = Pick<TronClassClient, 'prepare' | 'upload' | 'submit' | 'reconcile'>;
type Props = ComponentProps<typeof TronClassAssignment>;
const handoffIds: string[] = [];
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((accept, fail) => { resolve = accept; reject = fail; });
  return { promise, resolve, reject };
}
function fixture() {
  const files = [new File(['private report'], 'report.pdf', { type: 'application/pdf' })];
  const draft: TronClassLocalDraft = { courseId: 12, homeworkId: 51, content: '準備好的私有草稿', files };
  const client = { prepare: vi.fn<Client['prepare']>(async () => preparation),
    upload: vi.fn<Client['upload']>(), submit: vi.fn<Client['submit']>(), reconcile: vi.fn<Client['reconcile']>() };
  const props = { client, owner, revision, homework, initialDraft: draft,
    onClose: vi.fn(), onBusy: vi.fn(), onConnectionChanged: vi.fn(), onSubmitted: vi.fn(),
    onDraftChange: vi.fn(), canRestoreDraft: vi.fn(() => true), onDraftRestored: vi.fn() } satisfies Props;
  return { draft, client, props };
}
async function prepared() {
  await waitFor(() => expect(screen.queryByText('正在確認繳交條件與既有紀錄…')).toBeNull());
}
function issued(draft: TronClassLocalDraft) {
  const id = createTronClassDraftHandoff(scope, draft);
  handoffIds.push(id);
  return id;
}
beforeEach(() => sessionStorage.clear());
afterEach(() => { for (const id of handoffIds.splice(0)) discardTronClassDraftHandoff(id); vi.restoreAllMocks(); });

describe('fresh preparation accepts a local draft without accepting old submission authority', () => {
  it('restores the original File only after an exact fresh prepare and acknowledges once in StrictMode', async () => {
    const f = fixture();
    const first = deferred<TronClassPreparation>(), second = deferred<TronClassPreparation>();
    f.client.prepare.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    const view = render(<StrictMode><TronClassAssignment {...f.props} /></StrictMode>);
    expect((screen.getByLabelText('作業內容') as HTMLTextAreaElement).value).toBe('');
    expect(screen.queryByText('report.pdf')).toBeNull();
    expect(f.props.onDraftRestored).not.toHaveBeenCalled();
    await act(async () => first.resolve(preparation));
    expect(f.props.onDraftRestored).not.toHaveBeenCalled();
    await act(async () => second.resolve(preparation));
    expect((screen.getByLabelText('作業內容') as HTMLTextAreaElement).value).toBe(f.draft.content);
    expect(screen.getByText('report.pdf')).toBeTruthy();
    expect(f.props.onDraftRestored).toHaveBeenCalledExactlyOnceWith(f.draft);
    expect(f.props.onDraftRestored.mock.calls[0][0].files[0]).toBe(f.draft.files[0]);
    expect(f.props.canRestoreDraft).toHaveBeenCalledExactlyOnceWith(f.draft);
    view.rerender(<StrictMode><TronClassAssignment {...f.props} /></StrictMode>);
    expect(f.props.onDraftRestored).toHaveBeenCalledOnce();
    expect(f.client.upload).not.toHaveBeenCalled();
    expect(f.client.submit).not.toHaveBeenCalled();
    expect(f.client.reconcile).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: '確認送出到 TronClass' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '預覽繳交內容' }));
    expect((screen.getByLabelText('我已確認課程、作業內容與附件正確') as HTMLInputElement).checked).toBe(false);
    expect((screen.getByRole('button', { name: '確認送出到 TronClass' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('keeps the handoff hidden after failed prepare and restores it after an explicit successful retry', async () => {
    const f = fixture();
    f.client.prepare.mockRejectedValueOnce(new Error('school unavailable'));
    render(<TronClassAssignment {...f.props} />);
    await prepared();
    expect((screen.getByLabelText('作業內容') as HTMLTextAreaElement).value).toBe('');
    expect(f.props.canRestoreDraft).not.toHaveBeenCalled();
    expect(f.props.onDraftRestored).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: '重新確認繳交條件' }));
    await waitFor(() => expect(f.props.onDraftRestored).toHaveBeenCalledExactlyOnceWith(f.draft));
    expect((screen.getByLabelText('作業內容') as HTMLTextAreaElement).value).toBe(f.draft.content);
  });

  it.each(['revision', 'courseId', 'homeworkId'] as const)('does not restore a fresh response for another %s', async field => {
    const f = fixture();
    f.client.prepare.mockResolvedValueOnce({ ...preparation,
      [field]: field === 'revision' ? 'c'.repeat(32) : 999 });
    render(<TronClassAssignment {...f.props} />);
    await waitFor(() => expect(f.props.onConnectionChanged).toHaveBeenCalledOnce());
    expect((screen.getByLabelText('作業內容') as HTMLTextAreaElement).value).toBe('');
    expect(f.props.canRestoreDraft).not.toHaveBeenCalled();
    expect(f.props.onDraftRestored).not.toHaveBeenCalled();
  });

  it('rechecks expiry after the school read and does not expose or acknowledge an expired handoff', async () => {
    const f = fixture();
    const id = issued(f.draft);
    const response = deferred<TronClassPreparation>();
    f.client.prepare.mockReturnValueOnce(response.promise);
    const restored = vi.fn(() => { acknowledgeTronClassDraftHandoff(id, scope); });
    render(<TronClassAssignment {...f.props} canRestoreDraft={() => readTronClassDraftHandoff(id, scope) !== null}
      onDraftRestored={restored} />);
    const clock = Date.now();
    vi.spyOn(Date, 'now').mockReturnValue(clock + 10 * 60_000);
    await act(async () => response.resolve(preparation));
    expect(screen.getByText('這份草稿交接已失效，請返回助理重新帶入。')).toBeTruthy();
    expect((screen.getByLabelText('作業內容') as HTMLTextAreaElement).value).toBe('');
    expect(screen.queryByText('report.pdf')).toBeNull();
    expect(restored).not.toHaveBeenCalled();
  });

  it('keeps the draft private if the handoff expires between validation and acknowledgement', async () => {
    const f = fixture();
    f.props.onDraftRestored.mockReturnValue(false);
    render(<TronClassAssignment {...f.props} />);
    await screen.findByText('這份草稿交接已失效，請返回助理重新帶入。');
    expect(f.props.canRestoreDraft).toHaveBeenCalledExactlyOnceWith(f.draft);
    expect(f.props.onDraftRestored).toHaveBeenCalledExactlyOnceWith(f.draft);
    expect(screen.getByLabelText<HTMLTextAreaElement>('作業內容').value).toBe('');
    expect(screen.queryByText('report.pdf')).toBeNull();
    expect(f.client.upload).not.toHaveBeenCalled();
    expect(f.client.submit).not.toHaveBeenCalled();
  });

  it('ignores a late owner response and cannot restore the original owner draft into a replacement scope', async () => {
    const f = fixture();
    const response = deferred<TronClassPreparation>();
    f.client.prepare.mockReturnValueOnce(response.promise);
    const view = render(<TronClassAssignment {...f.props} />);
    view.rerender(<TronClassAssignment {...f.props} owner="platform:other-student" />);
    await act(async () => response.resolve(preparation));
    await prepared();
    expect((screen.getByLabelText('作業內容') as HTMLTextAreaElement).value).toBe('');
    expect(f.props.onDraftRestored).not.toHaveBeenCalled();
    expect(f.props.canRestoreDraft).not.toHaveBeenCalled();
  });

  it('preserves a new handoff while an older pending operation is reconciled, then accepts it on a fresh reopen', async () => {
    const f = fixture();
    const id = issued(f.draft);
    const oldOperation = 'old_submission_operation_123';
    const key = pendingOperationKey(owner, null, revision, 12, 51);
    sessionStorage.setItem(key, oldOperation);
    const oldResult: TronClassSubmissionResult = { status: 'submitted', operationId: oldOperation,
      receipt: { source: 'tronclass', status: 'submitted', id: 'old-receipt', courseId: 12, homeworkId: 51,
        submittedAt: '2026-11-29T03:00:00.000Z', content: '先前送出的內容', attachments: [] } };
    f.client.reconcile.mockResolvedValue(oldResult);
    const restored = vi.fn(() => { expect(acknowledgeTronClassDraftHandoff(id, scope)).toBe(true); });
    const canRestore = vi.fn(() => readTronClassDraftHandoff(id, scope) !== null);
    const view = render(<TronClassAssignment {...f.props} canRestoreDraft={canRestore} onDraftRestored={restored} />);
    await prepared();
    expect(screen.getByText('這份作業有先前的繳交需要核對，帶入的草稿尚未接手。請先核對原操作，再重新開啟草稿。')).toBeTruthy();
    expect(screen.queryByText('report.pdf')).toBeNull();
    expect(restored).not.toHaveBeenCalled();
    expect(canRestore).not.toHaveBeenCalled();
    expect(sessionStorage.getItem(key)).toBe(oldOperation);
    fireEvent.click(screen.getByRole('button', { name: '查證繳交結果' }));
    await screen.findByRole('heading', { name: 'TronClass 已確認收到' });
    expect(sessionStorage.getItem(key)).toBeNull();
    expect(f.props.onDraftChange).toHaveBeenCalledWith(null);
    expect(readTronClassDraftHandoff(id, scope)?.content).toBe(f.draft.content);
    expect(restored).not.toHaveBeenCalled();
    expect(f.client.upload).not.toHaveBeenCalled();
    expect(f.client.submit).not.toHaveBeenCalled();
    view.unmount();
    render(<TronClassAssignment {...f.props} initialDraft={readTronClassDraftHandoff(id, scope)!}
      canRestoreDraft={canRestore} onDraftRestored={restored} />);
    await waitFor(() => expect(restored).toHaveBeenCalledOnce());
    expect((screen.getByLabelText('作業內容') as HTMLTextAreaElement).value).toBe(f.draft.content);
    expect(readTronClassDraftHandoff(id, scope)).toBeNull();
  });
});
