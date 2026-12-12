import { fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import type { TeacherOverview } from '@/lib/teacherOverview';
import TeacherOverviewPage from './page';

const auth = vi.hoisted(() => ({ user: { uid: 'teacher' } as { uid: string } | null, loading: false }));
const school = vi.hoisted(() => ({ selectedSchoolId: 'pu', selectedSchool: { name: '靜宜大學' }, loading: false, catalogStatus: 'ready' }));
const reader = vi.hoisted(() => ({ state: null as null | { status: string; data?: TeacherOverview; error?: string }, refresh: vi.fn() }));
vi.mock('@/components/AuthGuard', () => ({ useAuth: () => auth }));
vi.mock('@/components/SelectedSchoolProvider', () => ({ useSelectedSchool: () => school }));
vi.mock('@/lib/useTeacherOverview', () => ({ useTeacherOverview: () => reader }));
vi.mock('@/components/SiteShell', () => ({ SiteShell: ({ title, children }: { title: string; children: React.ReactNode }) => <main><h1>{title}</h1>{children}</main> }));
vi.mock('@/components/SchoolScopePlaceholder', () => ({ SchoolScopePlaceholder: () => <p>選擇校園</p> }));
vi.mock('@/components/SchoolAccountRequired', () => ({ SchoolAccountRequired: ({ returnUrl }: { returnUrl: string }) => <a href={returnUrl}>學校帳號登入</a> }));
const data: TeacherOverview = { partial: false, courses: [{ id: 'course-a', name: '資料庫管理', description: '', role: 'instructor', canStartAttendance: true,
  assignments: [{ id: 'work-a', title: '正規化練習', dueAt: '2026-12-14T10:00:00Z', pending: 3, partial: false }], sessions: [], partial: false }] };
beforeEach(() => {
  vi.clearAllMocks(); auth.user = { uid: 'teacher' }; auth.loading = false;
  school.selectedSchoolId = 'pu'; school.loading = false; school.catalogStatus = 'ready';
  reader.state = { status: 'ready', data: structuredClone(data) };
});
it('shows confirmed totals and opens the exact assignment review with current campus', () => {
  render(<TeacherOverviewPage />);
  expect(screen.getByRole('heading', { name: '今天的教學' })).toBeTruthy();
  const table = screen.getByRole('table', { name: '授課課程' });
  expect(within(table).getByText('正規化練習')).toBeTruthy();
  expect(within(table).getByRole('link', { name: '資料庫管理・正規化練習：開始批改' }).getAttribute('href'))
    .toBe('/teacher/course/course-a?campus=pu&assignmentId=work-a');
  expect(screen.getByRole('link', { name: '資料庫管理：開始點名' }).getAttribute('href')).toBe('/teacher/course/course-a/attendance?campus=pu');
  expect(screen.getByRole('link', { name: '課務申訴審核' }).getAttribute('href')).toBe('/teacher/appeals?campus=pu');
  expect(screen.queryByText('接下來的課')).toBeNull(); expect(screen.queryByText('首次待批')).toBeNull();
});
it.each(['admin', 'moderator'])('only allows %s to view an exact active session, without start controls', role => {
  reader.state!.data!.courses[0] = { ...data.courses[0], role, canStartAttendance: false,
    sessions: [{ id: 'live-exact', startedAt: '2026-12-12T01:00:00Z', attendeeCount: 0 }] };
  render(<TeacherOverviewPage />);
  expect(screen.queryByRole('link', { name: '開始點名', exact: true })).toBeNull();
  expect(screen.queryByRole('link', { name: '資料庫管理：開始點名' })).toBeNull();
  expect(screen.getByRole('link', { name: '資料庫管理：查看這次點名' }).getAttribute('href'))
    .toBe('/teacher/course/course-a/attendance?campus=pu&sessionId=live-exact');
  expect(screen.getByText('已簽到 0 人')).toBeTruthy();
});
it('reports truncated coverage and lower-bound totals instead of pretending they are complete', () => {
  reader.state!.data!.partial = true;
  render(<TeacherOverviewPage />);
  expect(screen.getByRole('status').textContent).toContain('尚未完整取得');
  expect(screen.getByText('至少 3')).toBeTruthy(); expect(screen.getByText('待確認')).toBeTruthy();
});
it('keeps loading, read error and successful empty states distinct with a real retry', () => {
  reader.state = null;
  const view = render(<TeacherOverviewPage />);
  expect(screen.queryByRole('table')).toBeNull(); expect(screen.getByRole('status').textContent).toContain('正在確認');
  reader.state = { status: 'error', error: '目前無法讀取授課總覽。' }; view.rerender(<TeacherOverviewPage />);
  expect(screen.queryByText('0')).toBeNull(); expect(screen.getByRole('alert').textContent).toContain('無法讀取');
  fireEvent.click(screen.getByRole('button', { name: '重新讀取' })); expect(reader.refresh).toHaveBeenCalledTimes(1);
  reader.state = { status: 'ready', data: { courses: [], partial: false } }; view.rerender(<TeacherOverviewPage />);
  expect(screen.getByText('目前沒有可確認的授課課程。')).toBeTruthy();
});
it('masks every protected action during school loading, logout or a platform-only identity', () => {
  const view = render(<TeacherOverviewPage />);
  school.loading = true; view.rerender(<TeacherOverviewPage />);
  expect(screen.queryByText('正規化練習')).toBeNull(); expect(screen.getByText('選擇校園')).toBeTruthy();
  school.loading = false; auth.user = null; view.rerender(<TeacherOverviewPage />);
  expect(screen.queryByText('正規化練習')).toBeNull(); expect(screen.getByText('學校帳號登入')).toBeTruthy();
  auth.user = { uid: 'cw_platform' }; view.rerender(<TeacherOverviewPage />);
  expect(screen.queryByRole('table')).toBeNull(); expect(screen.getByText('學校帳號登入')).toBeTruthy();
});
