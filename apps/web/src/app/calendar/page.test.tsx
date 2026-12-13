import { fireEvent, render, screen, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, expect, it, vi } from 'vitest';
import CalendarPage from './page';

const context = vi.hoisted(() => ({
  search: 'schoolId=pu&campus=pu',
  schoolId: 'pu' as string | null,
  ready: true,
  error: '',
  user: null as { uid: string } | null,
}));

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(context.search),
}));

vi.mock('@/components/SelectedSchoolProvider', () => ({
  useOptionalSelectedSchool: () => ({
    selectedSchool: context.schoolId ? { id: context.schoolId } : null,
    loading: false,
    catalogStatus: 'ready',
  }),
}));

vi.mock('@/components/AuthGuard', () => ({
  useAuth: () => ({ user: context.user, loading: false }),
}));

vi.mock('@/features/nuni/Session', () => ({
  useOptionalNuniSession: () => null,
  browserRequest: vi.fn(),
}));

vi.mock('@/lib/homeOverview', () => ({
  loadHomeData: vi.fn(async () => ({ courses: [], tasks: [], unreadCount: 0 })),
}));

vi.mock('@/lib/calendarCourseDeadlines', async (actual) => ({
  ...(await actual<typeof import('@/lib/calendarCourseDeadlines')>()),
  loadNuniCalendarDeadlines: vi.fn(async () => ({ items: [], status: 'ready' })),
}));

vi.mock('@/components/SiteShell', () => ({
  SiteShell: ({
    children,
    title,
    subtitle,
  }: {
    children: ReactNode;
    title?: string;
    subtitle?: string;
  }) => (
    <main>
      <h1>{title}</h1>
      <p>{subtitle}</p>
      {children}
    </main>
  ),
}));

vi.mock('@/components/events/CampusEventsWorkspace', () => ({
  CampusEventsWorkspace: ({
    host,
    schoolId,
    initialFilters,
  }: {
    host?: string;
    schoolId: string;
    initialFilters?: { q: string; view: string; page?: number };
  }) => (
    <section
      aria-label="校園活動清單"
      data-host={host}
      data-school={schoolId}
      data-q={initialFilters?.q}
      data-page={initialFilters?.page ?? 1}
    />
  ),
}));

vi.mock('@/components/SchoolQuickPicker', () => ({
  SchoolQuickPicker: ({ label }: { label: string }) => <button type="button">{label}</button>,
}));

vi.mock('@/lib/usePersonalImports', () => ({
  usePersonalImportScope: () => ({
    scope: { owner: 'guest', schoolId: 'pu' },
    scopeKey: 'guest:pu',
    loading: false,
    schoolName: '靜宜大學',
  }),
  usePersonalImports: () => ({
    records: [],
    ready: context.ready,
    error: context.error,
    loading: false,
    syncEnabled: false,
  }),
}));

beforeEach(() => {
  context.search = 'schoolId=pu&campus=pu';
  context.schoolId = 'pu';
  context.ready = true;
  context.error = '';
  context.user = null;
});

function navigationLinks() {
  return within(screen.getByRole('navigation', { name: '行事曆類型' }));
}

it('只區分校園活動與個人行程，兩者都留在行事曆頁面', () => {
  render(<CalendarPage />);
  expect(screen.getByRole('heading', { name: '行事曆', level: 1 })).toBeTruthy();
  const links = navigationLinks().getAllByRole('link');
  expect(links.map((link) => link.textContent)).toEqual(['校園活動']);
  const current = navigationLinks().getByText('個人行程').parentElement!;
  expect(current.getAttribute('aria-current')).toBe('page');
  expect(current.textContent).toBe('個人行程');
  expect(navigationLinks().queryByRole('link', { name: /個人行程/ })).toBeNull();
  const destination = new URL(links[0].getAttribute('href')!, 'https://campus.local');
  expect(destination.pathname).toBe('/calendar');
  expect(destination.searchParams.get('scope')).toBe('campus');
  for (const link of links) {
    expect(link.getAttribute('target')).toBeNull();
  }
  expect(screen.queryByRole('region', { name: '校園活動清單' })).toBeNull();
});

it('校園活動在行事曆頁面裡顯示，隨時可以切回個人行程', () => {
  context.search = 'schoolId=pu&campus=pu&scope=campus&q=音樂&page=2';
  render(<CalendarPage />);
  const current = navigationLinks().getByText('校園活動').parentElement!;
  expect(current.getAttribute('aria-current')).toBe('page');
  const personal = navigationLinks().getByRole('link', { name: '個人行程' });
  const destination = new URL(personal.getAttribute('href')!, 'https://campus.local');
  expect(destination.pathname).toBe('/calendar');
  expect(destination.searchParams.has('scope')).toBe(false);
  expect(destination.searchParams.get('schoolId')).toBe('pu');
  const list = screen.getByRole('region', { name: '校園活動清單' });
  expect(list.getAttribute('data-host')).toBe('calendar');
  expect(list.getAttribute('data-school')).toBe('pu');
  expect(list.getAttribute('data-q')).toBe('音樂');
  expect(list.getAttribute('data-page')).toBe('2');
  expect(screen.queryByRole('button', { name: '新增行程' })).toBeNull();
});

it('從個人行程切回校園活動時帶回上次的搜尋與頁數', () => {
  context.search = 'schoolId=pu&campus=pu&scope=campus&q=音樂&page=2';
  const view = render(<CalendarPage />);
  context.search = 'schoolId=pu&campus=pu';
  view.rerender(<CalendarPage />);
  expect(screen.queryByRole('region', { name: '校園活動清單' })).toBeNull();
  const campus = navigationLinks().getByRole('link', { name: '校園活動' });
  const destination = new URL(campus.getAttribute('href')!, 'https://campus.local');
  expect(destination.pathname).toBe('/calendar');
  expect(destination.searchParams.get('scope')).toBe('campus');
  expect(destination.searchParams.get('q')).toBe('音樂');
  expect(destination.searchParams.get('page')).toBe('2');
  expect(destination.searchParams.get('schoolId')).toBe('pu');
});

it('尚未選校時校園活動提示先選學校，個人行程的切換仍在', () => {
  context.schoolId = null;
  context.search = 'campus=all&scope=campus';
  render(<CalendarPage />);
  expect(screen.getByRole('heading', { name: '先選擇一所學校' })).toBeTruthy();
  expect(screen.getByRole('button', { name: '選擇學校' })).toBeTruthy();
  expect(navigationLinks().getByRole('link', { name: '個人行程' })).toBeTruthy();
});

it('沿用目前所選校園，跳轉時不帶其他頁面的篩選條件', () => {
  context.schoolId = 'nthu';
  context.search = 'schoolId=pu&campus=pu&tab=month&date=2026-10-20';
  render(<CalendarPage />);
  for (const link of navigationLinks().getAllByRole('link')) {
    const destination = new URL(link.getAttribute('href')!, 'https://campus.local');
    expect(destination.searchParams.get('schoolId')).toBe('nthu');
    expect(destination.searchParams.get('campus')).toBe('nthu');
    expect(destination.searchParams.has('tab')).toBe(false);
    expect(destination.searchParams.has('date')).toBe(false);
  }
});

it('尚未選校時不把舊網址的學校帶入其他入口', () => {
  context.schoolId = null;
  render(<CalendarPage />);
  for (const link of navigationLinks().getAllByRole('link')) {
    const destination = new URL(link.getAttribute('href')!, 'https://campus.local');
    expect(destination.searchParams.get('campus')).toBe('all');
    expect(destination.searchParams.has('schoolId')).toBe(false);
  }
});

it('沒有個人行程時仍可新增或前往其他資料頁，並說明作業截止需登入', () => {
  render(<CalendarPage />);
  expect(screen.getByText(/這個月還沒有行程/)).toBeTruthy();
  expect((screen.getByRole('button', { name: '新增行程' }) as HTMLButtonElement).disabled).toBe(
    false,
  );
  expect(navigationLinks().getAllByRole('link')).toHaveLength(1);
  expect(screen.getByTestId('calendar-due').textContent).toContain('登入後');
  const login = within(screen.getByTestId('calendar-due')).getByRole('link', { name: '登入' });
  const destination = new URL(login.getAttribute('href')!, 'https://campus.local');
  expect(destination.pathname).toBe('/login');
  expect(destination.searchParams.get('returnUrl')).toMatch(/^\/calendar/);
  fireEvent.click(screen.getByRole('button', { name: '新增行程' }));
  expect(screen.getByRole('region', { name: '新增行程' })).toBeTruthy();
});

it('個人紀錄讀取失敗時仍保留其他入口與資料範圍說明', () => {
  context.ready = false;
  context.error = '無法讀取個人紀錄。';
  render(<CalendarPage />);
  expect(screen.getByRole('alert').textContent).toContain('無法讀取個人紀錄');
  expect(navigationLinks().getByRole('link', { name: /校園活動/ })).toBeTruthy();
  expect(navigationLinks().queryByRole('link', { name: /我的課表|今天/ })).toBeNull();
  expect(navigationLinks().getByText('個人行程').parentElement!.getAttribute('aria-current')).toBe(
    'page',
  );
});

it('在個人行程與校園活動之間切換時保留月份、檢視與日期選擇', () => {
  const view = render(<CalendarPage />);
  fireEvent.change(screen.getByLabelText('查看月份'), { target: { value: '2026-10' } });
  fireEvent.click(screen.getByRole('button', { name: '列表' }));
  context.search = 'schoolId=pu&campus=pu&scope=campus';
  view.rerender(<CalendarPage />);
  expect(screen.getByRole('region', { name: '校園活動清單' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: '列表' })).toBeNull();
  context.search = 'schoolId=pu&campus=pu';
  view.rerender(<CalendarPage />);
  expect((screen.getByLabelText('查看月份') as HTMLInputElement).value).toBe('2026-10');
  expect(screen.getByRole('button', { name: '列表' }).getAttribute('aria-pressed')).toBe('true');

  fireEvent.click(screen.getByRole('button', { name: '月格' }));
  fireEvent.click(screen.getByRole('button', { name: '2026-10-20' }));
  context.search = 'schoolId=pu&campus=pu&scope=campus';
  view.rerender(<CalendarPage />);
  context.search = 'schoolId=pu&campus=pu';
  view.rerender(<CalendarPage />);
  expect((screen.getByLabelText('查看月份') as HTMLInputElement).value).toBe('2026-10');
  expect(screen.getByRole('button', { name: '月格' }).getAttribute('aria-pressed')).toBe('true');
  expect(screen.getByRole('button', { name: '2026-10-20' }).getAttribute('aria-pressed')).toBe(
    'true',
  );
  expect(screen.getByText('2026-10-20 的行程')).toBeTruthy();
  expect(navigationLinks().getByText('個人行程').parentElement!.getAttribute('aria-current')).toBe(
    'page',
  );
});
