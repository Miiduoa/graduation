import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { AssistantAssignmentComposer } from './AssistantAssignmentComposer';

const targets = [
  { workspaceId: 'cw_11111111-1111-4111-8111-111111111111', assignmentId: 'cwa_22222222-2222-4222-8222-222222222222',
    courseTitle: '資料庫管理', assignmentTitle: '期末報告', dueAt: null },
  { workspaceId: 'cw_33333333-3333-4333-8333-333333333333', assignmentId: 'cwa_44444444-4444-4444-8444-444444444444',
    courseTitle: '網頁程式設計', assignmentTitle: '作業三', dueAt: '2026-12-20T12:00:00.000Z' },
];

it('focuses the missing target and keeps the original draft without preparing a submission', () => {
  const prepare = vi.fn();
  render(<AssistantAssignmentComposer targets={targets} initialBody="我的草稿" expanded pending={false} onPrepare={prepare} />);
  fireEvent.click(screen.getByRole('button', { name: '核對繳交內容' }));
  expect(screen.getByRole('alert').textContent).toContain('請選擇');
  expect(document.activeElement).toBe(screen.getByLabelText('作業'));
  expect((screen.getByLabelText('繳交內容') as HTMLTextAreaElement).value).toBe('我的草稿');
  expect(prepare).not.toHaveBeenCalled();
});

it('focuses empty content and submits only the selected assignment with internal formatting intact', () => {
  const prepare = vi.fn();
  render(<AssistantAssignmentComposer targets={targets} selector="作業三" expanded pending={false} onPrepare={prepare} />);
  fireEvent.click(screen.getByRole('button', { name: '核對繳交內容' }));
  expect(document.activeElement).toBe(screen.getByLabelText('繳交內容'));
  const content = screen.getByLabelText('繳交內容');
  fireEvent.change(content, { target: { value: '\n  第一行\n\n  第二段縮排  \n' } });
  fireEvent.click(screen.getByRole('button', { name: '核對繳交內容' }));
  expect(prepare).toHaveBeenCalledExactlyOnceWith(targets[1], '第一行\n\n  第二段縮排');
  expect(content.getAttribute('maxlength')).toBe('8000');
  expect(screen.getByRole('link', { name: '繳交課程作業權限' }).getAttribute('href')).toBe('/settings?section=assistant');
});

it('retains a long draft while busy and cannot dispatch by submitting the form directly', () => {
  const prepare = vi.fn();
  const draft = '這段原文不能遺失。'.repeat(400);
  render(<AssistantAssignmentComposer targets={targets} selector="作業三" initialBody={draft} expanded pending onPrepare={prepare} />);
  expect((screen.getByLabelText('繳交內容') as HTMLTextAreaElement).value).toBe(draft);
  expect(screen.getByRole('button', { name: '核對繳交內容' }).hasAttribute('disabled')).toBe(true);
  fireEvent.submit(screen.getByRole('form', { name: 'nuni 課程作業' }));
  expect(prepare).not.toHaveBeenCalled();
});
