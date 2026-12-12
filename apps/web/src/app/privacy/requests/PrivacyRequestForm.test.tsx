import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { PrivacyRequestForm } from './PrivacyRequestForm';
import { SUPPORT_EMAIL } from '@/lib/legal';

const originalClipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  if (originalClipboard) Object.defineProperty(navigator, 'clipboard', originalClipboard);
  else Reflect.deleteProperty(navigator, 'clipboard');
});

function prepare() {
  fireEvent.change(screen.getByLabelText('申請事項'), { target: { value: 'delete' } });
  fireEvent.change(screen.getByLabelText('資料範圍'), { target: { value: 'account' } });
  for (const checkbox of screen.getAllByRole('checkbox')) fireEvent.click(checkbox);
  fireEvent.submit(screen.getByRole('form', { name: '準備個人資料申請信' }));
}

function expectReviewHeadingsAbsent() {
  expect(screen.queryByRole('heading', { name: '核對申請信件' })).toBeNull();
  expect(screen.queryByRole('heading', { name: '核對你的申請信' })).toBeNull();
}

function expectReviewHeadingsPresent() {
  expect(screen.getByRole('heading', { name: '核對申請信件' })).toBeTruthy();
  expect(screen.getByRole('heading', { name: '核對你的申請信' })).toBeTruthy();
}

it('leaves both acknowledgments unchecked and does not prepare an incomplete request', () => {
  render(<PrivacyRequestForm />);
  expect(screen.getAllByRole('checkbox')).toHaveLength(2);
  for (const checkbox of screen.getAllByRole('checkbox'))
    expect((checkbox as HTMLInputElement).checked).toBe(false);
  const submit = screen.getByRole('button', { name: '準備申請信件' });
  submit.focus();
  fireEvent.submit(screen.getByRole('form', { name: '準備個人資料申請信' }));
  expect(screen.getByRole('alert').textContent).toContain('請選擇');
  expect(document.activeElement).toBe(submit);
  expectReviewHeadingsAbsent();
  expect(screen.queryByRole('link', { name: '開啟郵件草稿' })).toBeNull();
  expect(screen.getByRole('link', { name: SUPPORT_EMAIL }).getAttribute('href')).toBe(
    `mailto:${SUPPORT_EMAIL}`,
  );
});

it('prefills only the requested matter and scope without importing details or acknowledgments', () => {
  const initialRequest = {
    right: 'delete',
    scope: 'account',
    detail: 'must not be imported',
    noticeAcknowledged: true,
    draftUnderstood: true,
  };
  render(<PrivacyRequestForm initialRequest={initialRequest} />);
  expect((screen.getByLabelText('申請事項') as HTMLSelectElement).value).toBe('delete');
  expect((screen.getByLabelText('資料範圍') as HTMLSelectElement).value).toBe('account');
  expect((screen.getByLabelText('補充說明（選填）') as HTMLTextAreaElement).value).toBe('');
  for (const checkbox of screen.getAllByRole('checkbox'))
    expect((checkbox as HTMLInputElement).checked).toBe(false);
  fireEvent.submit(screen.getByRole('form', { name: '準備個人資料申請信' }));
  expect(screen.getByRole('alert').textContent).toContain('資料使用告知');
  expect(screen.queryByRole('link', { name: '開啟郵件草稿' })).toBeNull();
});

it('clears a prefilled request completely instead of restoring its entry preset', () => {
  render(<PrivacyRequestForm initialRequest={{ right: 'delete', scope: 'account' }} />);
  fireEvent.change(screen.getByLabelText('補充說明（選填）'), {
    target: { value: '一筆需要更正的內容' },
  });
  prepare();
  fireEvent.click(screen.getByRole('button', { name: '返回修改' }));
  fireEvent.click(screen.getByRole('button', { name: '清空內容' }));
  expect((screen.getByLabelText('申請事項') as HTMLSelectElement).value).toBe('');
  expect((screen.getByLabelText('資料範圍') as HTMLSelectElement).value).toBe('');
  expect((screen.getByLabelText('補充說明（選填）') as HTMLTextAreaElement).value).toBe('');
  for (const checkbox of screen.getAllByRole('checkbox'))
    expect((checkbox as HTMLInputElement).checked).toBe(false);
  expectReviewHeadingsAbsent();
  expect(screen.queryByRole('link', { name: '開啟郵件草稿' })).toBeNull();
});

it('guides review and return-to-edit focus while preserving input and rebuilding the revised draft', () => {
  render(<PrivacyRequestForm />);
  const matter = screen.getByLabelText('申請事項') as HTMLSelectElement;
  const scope = screen.getByLabelText('資料範圍') as HTMLSelectElement;
  const detail = screen.getByLabelText('補充說明（選填）') as HTMLTextAreaElement;
  fireEvent.change(detail, { target: { value: '只處理我指定的資料' } });
  prepare();
  const steps = screen.getByRole('list', { name: '申請步驟' });
  expect(within(steps).getByText('核對申請信').getAttribute('aria-current')).toBe('step');
  expect(within(steps).getByText('到郵件程式自行寄出').hasAttribute('aria-current')).toBe(false);
  expectReviewHeadingsPresent();
  expect(document.activeElement).toBe(screen.getByRole('heading', { name: '核對申請信件' }));
  fireEvent.click(screen.getByRole('button', { name: '返回修改' }));
  expect(document.activeElement).toBe(matter);
  expect(matter.value).toBe('delete');
  expect(scope.value).toBe('account');
  expect(detail.value).toBe('只處理我指定的資料');
  for (const checkbox of screen.getAllByRole('checkbox'))
    expect((checkbox as HTMLInputElement).checked).toBe(true);
  expect(screen.queryByRole('link', { name: '開啟郵件草稿' })).toBeNull();
  expect(within(steps).getByText('填寫申請內容').getAttribute('aria-current')).toBe('step');
  fireEvent.change(scope, { target: { value: 'school' } });
  fireEvent.submit(screen.getByRole('form', { name: '準備個人資料申請信' }));
  expect(document.activeElement).toBe(screen.getByRole('heading', { name: '核對申請信件' }));
  expectReviewHeadingsPresent();
  const mail = new URL(screen.getByRole('link', { name: '開啟郵件草稿' }).getAttribute('href')!);
  expect(mail.searchParams.get('body')).toContain('學校連線與匯入課務');
  expect(mail.searchParams.get('body')).toContain('只處理我指定的資料');
  expect(screen.getByRole('status').textContent).toContain('申請尚未送出');
});

it('prepares a reviewable mail draft without uploading, persisting or claiming to have sent a request', () => {
  const fetch = vi.fn();
  vi.stubGlobal('fetch', fetch);
  const save = vi.spyOn(window.localStorage, 'setItem');
  render(<PrivacyRequestForm />);
  prepare();
  expect(fetch).not.toHaveBeenCalled();
  expect(save).not.toHaveBeenCalled();
  expect(screen.getByRole('status').textContent).toContain('申請尚未送出');
  const mail = new URL(screen.getByRole('link', { name: '開啟郵件草稿' }).getAttribute('href')!);
  expect(mail.protocol).toBe('mailto:');
  expect(mail.searchParams.get('body')).toContain('刪除個人資料或帳號');
  expect(screen.getByRole('textbox', { name: '可複製的申請草稿' })).toBeTruthy();
});

it('removes the old mail link when the user revises the request or withdraws acknowledgment', () => {
  render(<PrivacyRequestForm />);
  prepare();
  fireEvent.change(screen.getByLabelText('補充說明（選填）'), {
    target: { value: '只刪除一筆資料' },
  });
  expect(screen.queryByRole('link', { name: '開啟郵件草稿' })).toBeNull();
  fireEvent.submit(screen.getByRole('form', { name: '準備個人資料申請信' }));
  expect(screen.getByRole('link', { name: '開啟郵件草稿' }).getAttribute('href')).toContain(
    encodeURIComponent('只刪除一筆資料'),
  );
  fireEvent.click(screen.getByRole('button', { name: '返回修改' }));
  fireEvent.click(screen.getAllByRole('checkbox')[0]);
  expect(screen.queryByRole('link', { name: '開啟郵件草稿' })).toBeNull();
  fireEvent.submit(screen.getByRole('form', { name: '準備個人資料申請信' }));
  expect(screen.getByRole('alert').textContent).toContain('資料使用告知');
});

it('copies the exact reviewable draft when a clipboard is available', async () => {
  const writeText = vi.fn(async () => {});
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
  render(<PrivacyRequestForm />);
  prepare();
  const draft = screen.getByRole('textbox', { name: '可複製的申請草稿' }) as HTMLTextAreaElement;
  fireEvent.click(screen.getByRole('button', { name: '複製申請草稿' }));
  await waitFor(() => expect(screen.getByRole('status').textContent).toContain('草稿已複製'));
  expect(writeText).toHaveBeenCalledWith(draft.value);
  expect(screen.getByRole('status').textContent).toContain('尚未送出');
});

it('selects the visible draft for manual copying if the clipboard is denied', async () => {
  const writeText = vi.fn(async () => {
    throw new Error('denied');
  });
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
  render(<PrivacyRequestForm />);
  prepare();
  fireEvent.click(screen.getByRole('button', { name: '複製申請草稿' }));
  await waitFor(() => expect(screen.getByRole('status').textContent).toContain('無法自動複製'));
  const draft = screen.getByRole('textbox', { name: '可複製的申請草稿' }) as HTMLTextAreaElement;
  expect(document.activeElement).toBe(draft);
  expect(draft.selectionStart).toBe(0);
  expect(draft.selectionEnd).toBe(draft.value.length);
});

it('does not let an old clipboard promise replace a later cleared state', async () => {
  let finish!: () => void;
  const writeText = vi.fn(
    () =>
      new Promise<void>((resolve) => {
        finish = resolve;
      }),
  );
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
  render(<PrivacyRequestForm />);
  prepare();
  fireEvent.click(screen.getByRole('button', { name: '複製申請草稿' }));
  fireEvent.click(screen.getByRole('button', { name: '返回修改' }));
  fireEvent.click(screen.getByRole('button', { name: '清空內容' }));
  await act(async () => finish());
  expect(screen.getByRole('status').textContent).toBe('已清空這個頁面的內容。');
  expect(screen.queryByRole('link', { name: '開啟郵件草稿' })).toBeNull();
});
