import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { SUPPORT_EMAIL } from '@/lib/legal';
import { MarketingUnsubscribeDraft } from './MarketingUnsubscribeDraft';

const originalClipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  if (originalClipboard) Object.defineProperty(navigator, 'clipboard', originalClipboard);
  else Reflect.deleteProperty(navigator, 'clipboard');
});

it('shows the complete read-only draft with the same recipient, subject and body as the mail link', () => {
  render(<MarketingUnsubscribeDraft />);
  const visibleDraft = screen.getByRole('textbox', {
    name: '可複製的行銷退訂信',
  }) as HTMLTextAreaElement;
  const opened = new URL(screen.getByRole('link', { name: '開啟退訂信' }).getAttribute('href')!);
  const prepared = new URL(
    screen.getByRole('link', { name: '準備行銷退訂信' }).getAttribute('href')!,
  );
  expect(opened.protocol).toBe('mailto:');
  expect(opened.pathname).toBe(SUPPORT_EMAIL);
  expect(opened.searchParams.get('subject')).toBe('nuni 行銷訊息退訂');
  expect(prepared.href).toBe(opened.href);
  expect(visibleDraft.readOnly).toBe(true);
  expect(visibleDraft.value).toBe(
    `收件人：${SUPPORT_EMAIL}\n主旨：${opened.searchParams.get('subject')}\n\n${opened.searchParams.get('body')}`,
  );
  expect(screen.getByText(/請使用收到訊息的原信箱自行寄出/)).toBeTruthy();
  expect(screen.getByText(/沒有設定預設郵件程式時/)).toBeTruthy();
});

it('copies the visible draft without uploading, persisting or claiming the user is unsubscribed', async () => {
  const writeText = vi.fn(async () => {});
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
  const fetch = vi.fn();
  vi.stubGlobal('fetch', fetch);
  const save = vi.spyOn(window.localStorage, 'setItem');
  render(<MarketingUnsubscribeDraft />);
  fireEvent.click(screen.getByRole('button', { name: '複製退訂信' }));
  await waitFor(() => expect(screen.getByRole('status').textContent).toContain('退訂信已複製'));
  const visibleDraft = screen.getByRole('textbox', {
    name: '可複製的行銷退訂信',
  }) as HTMLTextAreaElement;
  expect(writeText).toHaveBeenCalledWith(visibleDraft.value);
  expect(screen.getByRole('status').textContent).toContain('退訂在寄出後才提出');
  expect(fetch).not.toHaveBeenCalled();
  expect(save).not.toHaveBeenCalled();
});

it.each(['denied', 'unavailable'] as const)(
  'keeps a manually copyable draft when clipboard access is %s',
  async (failure) => {
    const clipboard =
      failure === 'denied'
        ? {
            writeText: vi.fn(async () => {
              throw new Error('denied');
            }),
          }
        : undefined;
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: clipboard });
    render(<MarketingUnsubscribeDraft />);
    fireEvent.click(screen.getByRole('button', { name: '複製退訂信' }));
    await waitFor(() => expect(screen.getByRole('status').textContent).toContain('無法自動複製'));
    const visibleDraft = screen.getByRole('textbox', {
      name: '可複製的行銷退訂信',
    }) as HTMLTextAreaElement;
    expect(document.activeElement).toBe(visibleDraft);
    expect(visibleDraft.selectionStart).toBe(0);
    expect(visibleDraft.selectionEnd).toBe(visibleDraft.value.length);
    expect(screen.getByRole('status').textContent).toContain('自行寄出');
    expect(screen.getByRole('link', { name: '開啟退訂信' })).toBeTruthy();
    expect(screen.getByRole('link', { name: '準備行銷退訂信' })).toBeTruthy();
  },
);

it('keeps the copy route available after trying to open a mail app without claiming completion', () => {
  render(<MarketingUnsubscribeDraft />);
  const opened = screen.getByRole('link', { name: '開啟退訂信' });
  const prepared = screen.getByRole('link', { name: '準備行銷退訂信' });
  // jsdom cannot hand a mailto URL to the user's email application.
  opened.addEventListener('click', (event) => event.preventDefault());
  prepared.addEventListener('click', (event) => event.preventDefault());
  fireEvent.click(opened);
  expect(screen.getByRole('status').textContent).toContain('已嘗試開啟郵件程式');
  expect(screen.getByRole('status').textContent).toContain('退訂在寄出後才提出');
  expect(screen.getByRole('button', { name: '複製退訂信' })).toBeTruthy();
  fireEvent.click(prepared);
  expect(screen.getByRole('status').textContent).toContain('已嘗試開啟郵件程式');
  expect(screen.getByRole('status').textContent).toContain('退訂在寄出後才提出');
  expect(screen.getByRole('button', { name: '複製退訂信' })).toBeTruthy();
});
