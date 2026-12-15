import type { ReactNode } from 'react';
import { render, screen, within } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { GradesTabs } from './GradesTabs';

const navigation = vi.hoisted(() => ({ search: '' }));
vi.mock('next/navigation', () => ({
  usePathname: () => '/credit-planner',
  useSearchParams: () => new URLSearchParams(navigation.search),
}));
vi.mock('@/components/SiteShell', () => ({
  SiteShell: ({ title, children }: { title: string; children?: ReactNode }) => (
    <>
      <h1>{title}</h1>
      {children}
    </>
  ),
}));
vi.mock('@/components/AuthGuard', () => ({ useAuth: () => ({ user: null, loading: false, error: null }) }));
vi.mock('@/lib/useCampusBrowseContext', () => ({
  useCampusBrowseContext: () => ({ status: 'ready', schoolId: 'pu', schoolName: '靜宜大學', schoolSearch: '' }),
}));
vi.mock('@/components/academic/CreditPlannerWorkspace', () => ({ CreditPlannerWorkspace: () => null }));
vi.mock('@/components/academic/CreditPlannerTimetable', () => ({ CreditPlannerTimetable: () => null }));
vi.mock('@/components/academic/SchoolEnrollmentCredits', () => ({ SchoolEnrollmentCredits: () => null }));
vi.mock('@/components/academic/SchoolOfficialCreditAudit', () => ({ SchoolOfficialCreditAudit: () => null }));
vi.mock('@/components/imports/PersonalImportSummary', () => ({ PersonalImportSummary: () => null }));

beforeEach(() => {
  navigation.search = '';
});

it.each([
  ['semester', '本學期'],
  ['credits', '學分規劃'],
  ['feedback', '作業評分與回饋'],
] as const)('marks only the %s segment as the current page', (active, label) => {
  render(<GradesTabs active={active} />);
  const nav = screen.getByRole('navigation', { name: '成績分段' });
  const current = within(nav)
    .getAllByRole('link')
    .filter((link) => link.getAttribute('aria-current') === 'page');
  expect(current.map((link) => link.textContent)).toEqual([label]);
});

it('keeps the campus scope on every segment and drops the old tab', () => {
  navigation.search = 'tab=feedback&schoolId=pu&campus=pu';
  render(<GradesTabs active="credits" />);
  const nav = screen.getByRole('navigation', { name: '成績分段' });
  const targets = within(nav)
    .getAllByRole('link')
    .map((link) => new URL(link.getAttribute('href')!, 'https://campus.local'));
  expect(targets.map((url) => `${url.pathname}?${url.searchParams.get('tab') ?? ''}`)).toEqual([
    '/grades?semester',
    '/credit-planner?',
    '/grades?feedback',
  ]);
  for (const url of targets) expect(url.searchParams.get('schoolId')).toBe('pu');
});

it('keeps the 成績 segments on the credit planner so 學分規劃 does not drop them', async () => {
  const { default: CreditPlannerPage } = await import('@/app/credit-planner/page');
  render(<CreditPlannerPage />);
  const nav = screen.getByRole('navigation', { name: '成績分段' });
  expect(within(nav).getByRole('link', { name: '學分規劃' }).getAttribute('aria-current')).toBe('page');
  expect(within(nav).getByRole('link', { name: '本學期' }).getAttribute('href')).toBe('/grades?tab=semester');
});
