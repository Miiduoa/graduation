import type { ReactNode } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import AccountDeletionPage from '@/app/account-deletion/page';
import PrivacyRequestsPage from './page';

vi.mock('@/components/SiteShell', () => ({
  SiteShell: ({
    children,
    title,
    subtitle,
  }: {
    children: ReactNode;
    title: string;
    subtitle: string;
  }) => (
    <main>
      <h1>{title}</h1>
      <p>{subtitle}</p>
      {children}
    </main>
  ),
}));

it('continues from account deletion with the task selected and the user still choosing scope and confirmation', async () => {
  const entry = render(<AccountDeletionPage />);
  const link = screen.getByRole('link', { name: '準備刪除資料申請' });
  const target = new URL(link.getAttribute('href')!, 'https://nuni.tw');
  expect(target.pathname).toBe('/privacy/requests');
  entry.unmount();
  render(
    await PrivacyRequestsPage({
      searchParams: Promise.resolve(Object.fromEntries(target.searchParams)),
    }),
  );
  expect((screen.getByLabelText('申請事項') as HTMLSelectElement).value).toBe('delete');
  expect((screen.getByLabelText('資料範圍') as HTMLSelectElement).value).toBe('');
  expect(screen.getAllByRole('checkbox').every((box) => !(box as HTMLInputElement).checked)).toBe(
    true,
  );
  expect(screen.queryByRole('link', { name: '開啟郵件草稿' })).toBeNull();
});

it('starts a new request when the entry task changes without carrying a previous draft or confirmation', async () => {
  const view = render(
    await PrivacyRequestsPage({ searchParams: Promise.resolve({ right: 'delete' }) }),
  );
  fireEvent.change(screen.getByLabelText('資料範圍'), { target: { value: 'account' } });
  fireEvent.change(screen.getByLabelText('補充說明（選填）'), {
    target: { value: '前一份申請的內容' },
  });
  for (const box of screen.getAllByRole('checkbox')) fireEvent.click(box);
  fireEvent.click(screen.getByRole('button', { name: '準備申請信件' }));
  expect(screen.getByRole('link', { name: '開啟郵件草稿' })).toBeTruthy();

  view.rerender(await PrivacyRequestsPage({ searchParams: Promise.resolve({ right: 'copy' }) }));
  expect((screen.getByLabelText('申請事項') as HTMLSelectElement).value).toBe('copy');
  expect((screen.getByLabelText('資料範圍') as HTMLSelectElement).value).toBe('');
  expect((screen.getByLabelText('補充說明（選填）') as HTMLTextAreaElement).value).toBe('');
  expect(screen.getAllByRole('checkbox').every((box) => !(box as HTMLInputElement).checked)).toBe(
    true,
  );
  expect(screen.queryByRole('link', { name: '開啟郵件草稿' })).toBeNull();
});

it('ignores attempts to prefill identity or confirmation through the URL', async () => {
  render(
    await PrivacyRequestsPage({
      searchParams: Promise.resolve({
        right: ['copy', 'delete'],
        scope: 'unknown',
        detail: 'private-query',
        noticeAcknowledged: 'true',
        draftUnderstood: 'true',
      }),
    }),
  );
  expect((screen.getByLabelText('申請事項') as HTMLSelectElement).value).toBe('');
  expect((screen.getByLabelText('資料範圍') as HTMLSelectElement).value).toBe('');
  expect((screen.getByLabelText('補充說明（選填）') as HTMLTextAreaElement).value).toBe('');
  expect(screen.getAllByRole('checkbox').every((box) => !(box as HTMLInputElement).checked)).toBe(
    true,
  );
  expect(screen.queryByRole('link', { name: '開啟郵件草稿' })).toBeNull();
});
