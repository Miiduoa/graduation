import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import type { TronClassClient } from '@/lib/tronClassIntegrationClient';
import type { TronClassPreparation } from '@/lib/tronClassIntegrationTypes';
import { TronClassAssignment } from './TronClassAssignment';
import { clearPendingOperation, legacyPendingOperationKey, pendingOperationKey } from './tronClassPendingOperation';

const owner = 'firebase:test-student';
const student = 'a'.repeat(64);
const revision = 'c'.repeat(32);
const operation = 'original-school-operation';
const oldKey = legacyPendingOperationKey(owner, 12, 51);
const homework = { id: 51, courseId: 12, courseName: '資料庫', title: '資料庫作業', deadline: null,
  deadlineLabel: '', submitted: null, description: '', href: 'https://tronclass.pu.edu.tw/course/12/learning-activity#/51' };
const preparation: TronClassPreparation = { source: 'tronclass', schoolId: 'pu', courseId: 12, homeworkId: 51,
  revision, title: homework.title, description: '', deadline: null, canSubmit: false, blockedReason: null,
  maxFiles: 0, maxFileBytes: 0, allowedContentTypes: [], receipt: null };

function fixture(studentKey = student, lookup = vi.fn<TronClassClient['recoverOperation']>().mockResolvedValue(operation)) {
  const client = { prepare: vi.fn(async () => preparation), upload: vi.fn(), submit: vi.fn(), recoverOperation: lookup,
    reconcile: vi.fn<TronClassClient['reconcile']>(async id => ({ status: 'unknown', operationId: id, receipt: null })) };
  const props = { client, owner, revision, studentKey, homework, onClose: vi.fn(), onBusy: vi.fn(),
    onConnectionChanged: vi.fn(), onSubmitted: vi.fn() };
  return { client, props, view: render(<TronClassAssignment {...props} />), key: pendingOperationKey(owner, studentKey, revision, 12, 51) };
}
beforeEach(() => { sessionStorage.clear(); localStorage.clear(); });

it('migrates a legacy marker only after the backend verifies the same owner, student and assignment', async () => {
  sessionStorage.setItem(oldKey, operation);
  const other = fixture('b'.repeat(64), vi.fn<TronClassClient['recoverOperation']>().mockResolvedValue(null));
  await waitFor(() => expect(other.client.recoverOperation).toHaveBeenCalledWith(12, 51, revision, operation, expect.any(AbortSignal)));
  expect(screen.queryByRole('heading', { name: '繳交結果待確認' })).toBeNull();
  expect(sessionStorage.getItem(oldKey)).toBe(operation);
  expect(localStorage.getItem(other.key)).toBeNull();
  other.view.unmount();
  const match = fixture();
  await screen.findByRole('heading', { name: '繳交結果待確認' });
  expect(sessionStorage.getItem(oldKey)).toBeNull();
  expect(localStorage.getItem(match.key)).toBe(operation);
  expect(match.client.reconcile).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '查證繳交結果' }));
  await waitFor(() => expect(match.client.reconcile).toHaveBeenCalledWith(operation, revision));
  expect(match.client.submit).not.toHaveBeenCalled();
});

it('recovers a server-side claim after browser storage is lost, and a new tab can resume only the same student', async () => {
  const first = fixture();
  fireEvent.click(await screen.findByRole('button', { name: '找回先前的繳交操作' }));
  await screen.findByRole('heading', { name: '繳交結果待確認' });
  expect(first.client.recoverOperation).toHaveBeenCalledWith(12, 51, revision, undefined, expect.any(AbortSignal));
  first.view.unmount();
  sessionStorage.clear();
  const next = fixture();
  await screen.findByRole('heading', { name: '繳交結果待確認' });
  expect(next.client.recoverOperation).not.toHaveBeenCalled();
  next.view.unmount();
  const other = fixture('b'.repeat(64));
  await waitFor(() => expect(screen.queryByText('正在確認繳交條件與既有紀錄…')).toBeNull());
  expect(screen.queryByRole('heading', { name: '繳交結果待確認' })).toBeNull();
  expect(other.client.reconcile).not.toHaveBeenCalled();
  expect(other.client.submit).not.toHaveBeenCalled();
});

it('does not import a legacy operation after the school identity changes while recovery is in flight', async () => {
  let finish!: (id: string) => void;
  sessionStorage.setItem(oldKey, operation);
  const first = fixture(student, vi.fn<TronClassClient['recoverOperation']>(() => new Promise(resolve => { finish = resolve; })));
  const signal = first.client.recoverOperation.mock.calls[0][4];
  first.view.unmount();
  expect(signal?.aborted).toBe(true);
  const other = fixture('b'.repeat(64), vi.fn<TronClassClient['recoverOperation']>().mockResolvedValue(null));
  await act(async () => finish(operation));
  expect(sessionStorage.getItem(oldKey)).toBe(operation);
  expect(localStorage.getItem(other.key)).toBeNull();
  expect(localStorage.getItem(first.key)).toBeNull();
  expect(other.client.submit).not.toHaveBeenCalled();
});

it('observes a pending ID published by a second tab before editing can turn into another submission', async () => {
  const s = fixture();
  await waitFor(() => expect(screen.queryByText('正在確認繳交條件與既有紀錄…')).toBeNull());
  localStorage.setItem(s.key, operation);
  act(() => window.dispatchEvent(new StorageEvent('storage', { key: s.key, newValue: operation })));
  await screen.findByRole('heading', { name: '繳交結果待確認' });
  expect(screen.queryByLabelText('作業內容')).toBeNull();
  expect(s.client.reconcile).not.toHaveBeenCalled();
  expect(s.client.submit).not.toHaveBeenCalled();
});

it('clears the finished tab’s ID without deleting a different operation retained by another tab', () => {
  const key = pendingOperationKey(owner, student, revision, 12, 51);
  sessionStorage.setItem(key, operation);
  localStorage.setItem(key, 'another-school-operation');
  expect(clearPendingOperation(key, operation)).toBe('cleared');
  expect(sessionStorage.getItem(key)).toBeNull();
  expect(localStorage.getItem(key)).toBe('another-school-operation');
});
