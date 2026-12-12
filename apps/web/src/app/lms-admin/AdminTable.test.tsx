import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';
import TeachingLayout from './layout';
import AdminHomePage from './page';
import AuditPage from './audit/page';
import MembersPage from './members/page';
import JobsPage from './export-jobs/page';
import NotificationsPage from './push-logs/page';
import { adminRow, tableCsv } from './adminRows';

const settings = vi.hoisted(() => ({
  allowed: false, enabled: true, uid: 'first', path: '/lms-admin', search: '',
  from: vi.fn(), eq: vi.fn(), order: vi.fn(), limit: vi.fn(), select: vi.fn(), rpc: vi.fn(),
}));
vi.mock('@/components/RequireAdmin', () => ({
  RequireAdmin: ({ children }: { children: ReactNode }) => settings.allowed ? children : <p>尚未開通</p>,
}));
vi.mock('@/components/SiteShell', () => ({
  SiteShell: ({ title, children }: { title: string; children: ReactNode }) => <main><h1>{title}</h1>{children}</main>,
}));
vi.mock('@/components/AuthGuard', () => ({
  useAuth: () => ({ user: settings.uid ? { uid: settings.uid } : null, loading: false }),
}));
vi.mock('@/components/SelectedSchoolProvider', () => ({ useOptionalSelectedSchool: () => null }));
vi.mock('next/navigation', () => ({
  usePathname: () => settings.path, useSearchParams: () => new URLSearchParams(settings.search),
}));
vi.mock('@/lib/lmsV2FeatureFlag', () => ({ isLmsV2Enabled: () => settings.enabled }));
vi.mock('@/lib/supabaseClient', () => ({ getSupabaseClient: () => settings }));

const id = '11111111-1111-4111-8111-111111111111';
beforeEach(() => {
  vi.clearAllMocks();
  Object.assign(settings, { allowed: true, enabled: true, uid: 'first', path: '/lms-admin', search: 'campus=pu&secret=token' });
  for (const step of [settings.from, settings.select, settings.order, settings.eq]) step.mockReturnValue(settings);
  settings.limit.mockResolvedValue({ data: [] });
});
afterEach(() => { vi.useRealTimers(); });

it.each(['disabled', 'denied', 'unsigned'])('cannot start a private read or expose links when %s', mode => {
  settings.enabled = mode !== 'disabled';
  settings.allowed = mode !== 'denied';
  if (mode === 'unsigned') settings.uid = '';
  render(<TeachingLayout><AdminHomePage /></TeachingLayout>);
  render(<AuditPage />);
  render(<JobsPage />);
  render(<NotificationsPage />);
  expect(settings.from).not.toHaveBeenCalled();
  expect(settings.rpc).not.toHaveBeenCalled();
  expect(screen.queryByRole('navigation')).toBeNull();
});

it('limits the overview to current terms and scopes management links to an actual course', async () => {
  settings.limit.mockResolvedValue({ data: [
    { id, title: '資料庫', profiles: { display_name: '教師甲' }, academic_terms: { display_name: '115-1' }, is_archived: false },
  ] });
  render(<TeachingLayout><AdminHomePage /></TeachingLayout>);
  expect(await screen.findByText('教師甲')).toBeTruthy();
  expect(settings.eq).toHaveBeenCalledWith('academic_terms.is_current', true);
  expect(screen.getByRole('link', { name: '資料庫：管理成員' }).getAttribute('href'))
    .toBe('/lms-admin/members?courseId=' + id + '&campus=pu');
});

it('reads the selected membership only and refuses malformed links', async () => {
  settings.search += '&courseId=' + id;
  const view = render(<MembersPage />);
  await screen.findByText('目前沒有紀錄。');
  expect(settings.eq).toHaveBeenCalledWith('course_id', id);
  settings.search = 'courseId=invalid';
  view.rerender(<MembersPage />);
  expect(screen.getByRole('alert')).toBeTruthy();
  expect(settings.from).toHaveBeenCalledOnce();
});

it('switches record views without forwarding unrelated queries and limits search and CSV to displayed columns', async () => {
  settings.path = '/lms-admin/audit';
  const row = { id, action: 'UPDATE', profiles: { display_name: '=x' }, entity_type: 'grade_scores', payload: { body: 'private' } };
  settings.limit.mockResolvedValue({ data: [row] });
  render(<TeachingLayout><AuditPage /></TeachingLayout>);
  await screen.findByText('更新');
  const nav = within(screen.getByRole('navigation', { name: '紀錄與匯出' }));
  expect(nav.getByRole('link', { name: '操作紀錄' }).getAttribute('aria-current')).toBe('page');
  expect(nav.getAllByRole('link').map(link => link.getAttribute('href'))).toEqual([
    '/lms-admin/audit?campus=pu', '/lms-admin/export-jobs?campus=pu', '/lms-admin/push-logs?campus=pu', '/lms-admin?campus=pu',
  ]);
  expect(settings.select.mock.calls[0][0]).not.toContain('payload');
  const csv = tableCsv('audit', [adminRow('audit', row)]);
  expect(csv).toContain("'=x");
  expect(csv).not.toContain('private');
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: '刪除' } });
  expect(screen.queryByRole('table')).toBeNull();
  expect(screen.getByRole('button', { name: '下載目前清單 CSV' }).hasAttribute('disabled')).toBe(true);
});

it('removes an old account immediately and ignores delayed data', async () => {
  let resolve!: (data: unknown) => void;
  settings.limit.mockImplementationOnce(() => new Promise(done => { resolve = done; }));
  const view = render(<AuditPage />);
  settings.uid = 'second';
  view.rerender(<AuditPage />);
  await screen.findByText('目前沒有紀錄。');
  await act(async () => resolve({ data: [{ id, action: 'private' }] }));
  expect(screen.queryByText('private')).toBeNull();
});

it('keeps job errors distinct from zero rows and stops polling after unmount', async () => {
  vi.useFakeTimers();
  settings.limit.mockResolvedValueOnce({ data: [{ id, status: 'ready', row_count: 0 }] })
    .mockRejectedValueOnce(new Error('private'));
  const view = render(<JobsPage />);
  await act(async () => {});
  expect(screen.getByText('已完成')).toBeTruthy();
  expect(screen.getByText('0')).toBeTruthy();
  await act(() => vi.advanceTimersByTimeAsync(8000));
  expect(screen.queryByText('已完成')).toBeNull();
  expect(screen.getByRole('alert').textContent).not.toContain('private');
  view.unmount();
  await act(() => vi.advanceTimersByTimeAsync(8000));
  expect(settings.limit).toHaveBeenCalledTimes(2);
});

it('filters notification IDs only when submitted and does not mount the dispatch queue automatically', async () => {
  render(<NotificationsPage />);
  await screen.findByText('目前沒有紀錄。');
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: id } });
  expect(settings.eq).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '查詢' }));
  await screen.findByText('找不到符合條件的紀錄。');
  expect(settings.eq).toHaveBeenCalledWith('notification_id', id);
  expect(settings.rpc).not.toHaveBeenCalled();
});
