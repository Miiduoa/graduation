import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { PageRecovery } from './PageRecovery';

const navigation = vi.hoisted(() => ({
  pathname: '/library/unavailable',
  search: 'schoolId=pu&campus=pu&session=private&q=personal&next=https://other.example',
  selection: null as null | {
    selectedSchool: { id: string; code: string } | null;
    loading: boolean;
    catalogStatus: string;
  },
}));
vi.mock('next/navigation', () => ({
  usePathname: () => navigation.pathname,
  useSearchParams: () => new URLSearchParams(navigation.search),
}));
vi.mock('./SelectedSchoolProvider', () => ({
  useOptionalSelectedSchool: () => navigation.selection,
}));

beforeEach(() => {
  navigation.pathname = '/library/unavailable';
  navigation.search = 'schoolId=pu&campus=pu&session=private&q=personal&next=https://other.example';
  navigation.selection = null;
});

it.each([
  ['/library/unavailable', '校園', '/life'],
  ['/classroom/course/missing', '課務', '/classroom'],
  ['/timetable', '課務', '/classroom'],
  ['/community/post/missing', '交流', '/connect'],
  ['/student-card/missing', '我的', '/profile'],
  ['/unknown', '今天', '/'],
])('offers a known destination after a missing link at %s', (path, label, href) => {
  navigation.pathname = path;
  render(<PageRecovery kind="missing" />);
  expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
  expect(screen.getByRole('link', { name: `返回${label}` }).getAttribute('href')).toBe(
    `${href}?schoolId=pu&campus=pu`,
  );
  expect(screen.getByRole('link', { name: '查看全部校園服務' }).getAttribute('href')).toBe(
    '/search?schoolId=pu&campus=pu',
  );
  expect(screen.queryByRole('button', { name: '重新讀取' })).toBeNull();
  expect(screen.queryByRole('link', { name: '聯絡支援' })).toBeNull();
  expect(screen.getByText('連結可能已變更或內容已移除。')).toBeTruthy();
  expect(screen.queryByText('連結無法使用')).toBeNull();
});

it.each([
  ['/explore', '今天', '/'],
  ['/life', '今天', '/'],
  ['/classroom', '今天', '/'],
])('retries only on request and keeps an alternative out of the failing route %s', (pathname, label, href) => {
  navigation.pathname = pathname;
  const retry = vi.fn();
  render(<PageRecovery kind="error" onRetry={retry} />);
  expect(retry).not.toHaveBeenCalled();
  expect(screen.getByRole('heading', { name: '頁面暫時無法載入' })).toBeTruthy();
  expect(screen.queryByText('頁面載入中斷')).toBeNull();
  expect(screen.getByRole('alert').textContent).toBe('這次讀取失敗，請再試一次。');
  expect(screen.getByRole('link', { name: '聯絡支援' }).getAttribute('href')).toBe(
    '/support?schoolId=pu&campus=pu',
  );
  fireEvent.click(screen.getByRole('button', { name: '重新讀取' }));
  expect(retry).toHaveBeenCalledOnce();
  expect(screen.getByRole('link', { name: `返回${label}` }).getAttribute('href')).toBe(
    `${href}?schoolId=pu&campus=pu`,
  );
});

it('uses the current campus when the selected school has changed since the broken link', () => {
  navigation.selection = {
    selectedSchool: { id: 'nchu', code: 'NCHU' },
    loading: false,
    catalogStatus: 'ready',
  };
  render(<PageRecovery kind="error" onRetry={() => {}} />);
  expect(screen.getByRole('link', { name: '返回校園' }).getAttribute('href')).toBe(
    '/life?schoolId=nchu&campus=nchu&school=NCHU',
  );
  expect(screen.getByRole('link', { name: '查看全部校園服務' }).getAttribute('href')).toBe(
    '/search?schoolId=nchu&campus=nchu&school=NCHU',
  );
});

it('preserves an explicit all-campus selection instead of reviving the broken URL campus', () => {
  navigation.selection = { selectedSchool: null, loading: false, catalogStatus: 'ready' };
  render(<PageRecovery kind="missing" />);
  expect(screen.getByRole('link', { name: '返回校園' }).getAttribute('href')).toBe(
    '/life?campus=all',
  );
});

it('offers a different destination even when the home page itself has failed', () => {
  navigation.pathname = '/';
  render(<PageRecovery kind="error" onRetry={() => {}} />);
  expect(screen.getByRole('link', { name: '返回校園服務' }).getAttribute('href')).toBe(
    '/search?schoolId=pu&campus=pu',
  );
  expect(screen.getAllByRole('link').map((link) => link.textContent)).toEqual([
    '返回校園服務',
    '聯絡支援',
  ]);
});

it.each(['missing', 'error'] as const)(
  'does not link back to a broken search root (%s)',
  (kind) => {
    navigation.pathname = '/search';
    render(
      kind === 'error' ? (
        <PageRecovery kind="error" onRetry={() => {}} />
      ) : (
        <PageRecovery kind="missing" />
      ),
    );
    expect(screen.getByRole('link', { name: '返回今天' }).getAttribute('href')).toBe(
      '/?schoolId=pu&campus=pu',
    );
    expect(screen.queryByRole('link', { name: '查看全部校園服務' })).toBeNull();
  },
);
