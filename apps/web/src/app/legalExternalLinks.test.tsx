import type { ReactNode } from 'react';
import { render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import AboutPage from './about/page';
import LicensesPage from './licenses/page';
import PrivacyPage from './privacy/page';
import RefundsPage from './refunds/page';

vi.mock('@/components/SiteShell', () => ({
  SiteShell: ({ children, title }: { children: ReactNode; title: string }) => (
    <main>
      <h1>{title}</h1>
      {children}
    </main>
  ),
}));

it.each([
  ['隱私權政策', PrivacyPage, 7],
  ['退款政策', RefundsPage, 2],
  ['授權', LicensesPage, 1],
  ['營運資訊', AboutPage, 1],
] as const)('opens every outside link of %s in a new tab and says so', (_, Page, count) => {
  render(<Page />);
  const outside = screen
    .getAllByRole('link')
    .filter((link) => link.getAttribute('href')?.startsWith('https://'));
  expect(outside).toHaveLength(count);
  for (const link of outside) {
    expect(link.getAttribute('target')).toBe('_blank');
    expect(link.getAttribute('rel')).toBe('noopener noreferrer');
    expect(link.querySelector('[role="img"]')?.getAttribute('aria-label')).toBe('（另開分頁）');
  }
});
