import type { ReactNode } from 'react';
import { render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { SUPPORT_EMAIL } from '@/lib/legal';
import UnsubscribePage from './page';

vi.mock('@/components/SiteShell', () => ({ SiteShell: ({ children }: { children: ReactNode }) => <main>{children}</main> }));

it('offers a reviewable marketing draft and carries only the deletion intent into a data request', () => {
  render(<UnsubscribePage />);
  expect(screen.getByRole('textbox', { name: '可複製的行銷退訂信' })).toBeTruthy();
  expect(screen.getByRole('button', { name: '複製退訂信' })).toBeTruthy();
  expect(screen.getByRole('link', { name: SUPPORT_EMAIL }).getAttribute('href')).toBe(`mailto:${SUPPORT_EMAIL}`);
  expect(screen.getByRole('link', { name: '個人資料申請' }).getAttribute('href')).toBe('/privacy/requests?right=delete');
});
