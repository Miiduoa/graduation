import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import CampusHealthPage from './page';
import { isPublicCampusPath } from '@/lib/publicCampusServices';
import { CAMPUS_SERVICES } from '@/lib/campusServices';

const context = vi.hoisted(() => ({
  status: 'ready' as 'ready' | 'loading' | 'error' | 'unselected',
  schoolId: 'pu' as string | null,
  schoolName: '靜宜大學',
  schoolSearch: '?schoolId=pu&campus=pu',
}));

vi.mock('@/lib/useCampusBrowseContext', () => ({ useCampusBrowseContext: () => context }));
vi.mock('@/components/SchoolQuickPicker', () => ({
  SchoolQuickPicker: ({ label }: { label: string }) => <button type="button">{label}</button>,
}));
vi.mock('@/components/SiteShell', () => ({
  SiteShell: ({ children, title }: { children: React.ReactNode; title: string }) => (
    <main>
      <h1>{title}</h1>
      {children}
    </main>
  ),
}));

beforeEach(() => {
  context.status = 'ready';
  context.schoolId = 'pu';
  context.schoolName = '靜宜大學';
  context.schoolSearch = '?schoolId=pu&campus=pu';
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it('is a public campus service reachable from the service directory', () => {
  expect(isPublicCampusPath('/campus-health')).toBe(true);
  expect(CAMPUS_SERVICES.some((service) => service.href === '/campus-health')).toBe(true);
});

it('lists PU health services as name-only rows', () => {
  render(<CampusHealthPage />);
  for (const name of ['諮商申請', '特約醫院', '學生健康檢查', '校園 AED 位置', '諮商暨健康中心']) {
    expect(screen.getByRole('button', { name: new RegExp(name) })).toBeTruthy();
  }
  // Conditions live in the screen-reader hint, not in a visible caption.
  const aed = screen.getByRole('button', { name: /校園 AED 位置/ });
  expect(aed.getAttribute('aria-describedby')).toBeTruthy();
  expect(screen.queryByText(/來源：/)).toBeNull();
});

it('opens the official page in a new tab without claiming a booking', () => {
  const tab = { opener: {} as unknown };
  const openSpy = vi.spyOn(window, 'open').mockReturnValue(tab as Window);
  render(<CampusHealthPage />);
  fireEvent.click(screen.getByRole('button', { name: /諮商申請/ }));
  expect(screen.getByText('osachc.pu.edu.tw')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '開啟校方服務' }));
  expect(openSpy).toHaveBeenCalledWith('https://osachc.pu.edu.tw/p/412-1067-1754.php?Lang=zh-tw', '_blank');
  expect(tab.opener).toBeNull();
  expect(screen.queryByText(/預約成功|已開啟/)).toBeNull();
});

it('shows a recoverable failure when the browser blocks the new tab', () => {
  const openSpy = vi.spyOn(window, 'open').mockReturnValue(null);
  render(<CampusHealthPage />);
  fireEvent.click(screen.getByRole('button', { name: /特約醫院/ }));
  fireEvent.click(screen.getByRole('button', { name: '開啟校方服務' }));
  expect(screen.getByText('校方網頁無法開啟')).toBeTruthy();
  openSpy.mockReturnValue({ opener: null } as Window);
  fireEvent.click(screen.getByRole('button', { name: '重試' }));
  expect(openSpy).toHaveBeenCalledTimes(2);
  expect(screen.queryByText('校方網頁無法開啟')).toBeNull();
});

it('opens other schools straight into their single verified entry', () => {
  context.schoolId = 'ncku';
  context.schoolName = '國立成功大學';
  render(<CampusHealthPage />);
  expect(screen.getByText('學校健康服務')).toBeTruthy();
  expect(screen.getByText('成大心理健康與諮商輔導組')).toBeTruthy();
});

it('says the school has no health entry instead of inventing one', () => {
  context.schoolId = 'some-other-school';
  render(<CampusHealthPage />);
  expect(screen.getByText('學校健康服務尚未提供')).toBeTruthy();
  expect(screen.getByRole('link', { name: '查看學校資訊' }).getAttribute('href')).toBe(
    '/school-info?schoolId=pu&campus=pu',
  );
});
