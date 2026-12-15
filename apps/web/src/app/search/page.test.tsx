import { directoryStorageFailures, rejectDirectoryStorage } from '@/test/directoryStorageFailures';
import { SchoolLmsReadonlyProvider } from '@/components/SchoolLmsReadonlyProvider';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { interpretCampusRequest } from '@/lib/campusIntentClient';
import Link from 'next/link';
import { isCurrentTabNavigationClick } from '@/lib/currentTabNavigation';
import { onRouterTransitionStart } from '@/instrumentation-client';
import type { ComponentProps } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import SearchPage from './page';
import {
  APP_ROUTER_HISTORY_PUSH,
  APP_ROUTER_HISTORY_REPLACE,
  APP_ROUTER_SYNC_HISTORY_QUERY,
} from './searchResultNavigation';
import { DIRECTORY_SEARCH_STORAGE_KEY } from '@/lib/campusDirectorySearch';

const ROLE_ONLY_HREFS = ['/leave/review', '/teacher', '/teacher/appeals', '/admin', '/school/admin'] as const;

// jsdom exposes descendants of closed <details> in role queries; check native disclosure state.
function expandedLinks() {
  return screen.getAllByRole('link').filter((link) => {
    let parent = link.parentElement;
    while (parent) {
      if (parent instanceof HTMLDetailsElement && !parent.open) return false;
      parent = parent.parentElement;
    }
    return true;
  });
}

function expandDirectory() {
  for (const detail of document.querySelectorAll<HTMLDetailsElement>('main details')) {
    if (!detail.open) fireEvent.click(detail.querySelector('summary')!);
  }
}

const selection = vi.hoisted(() => ({
  current: null as null | {
    selectedSchool: { id: string; code?: string } | null;
    loading: boolean;
    catalogStatus: string;
  },
}));
vi.mock('@/components/SelectedSchoolProvider', () => ({
  useOptionalSelectedSchool: () => selection.current,
}));

const userState = vi.hoisted(() => ({
  uid: null as string | null,
  loading: false,
  error: null as Error | null,
  platform: false,
  accountId: 'platform-account',
  context: 'platform-context',
  platformLoading: false,
  platformError: '',
  pendingLogout: false,
}));
vi.mock('@/components/AuthGuard', () => ({
  useAuth: () => ({
    user: userState.uid ? { uid: userState.uid } : null,
    loading: userState.loading,
    error: userState.error,
  }),
}));
vi.mock('@/features/nuni/Session', () => ({
  useOptionalNuniSession: () =>
    userState.platform
      ? {
          session: { platformAccountId: userState.accountId, context: userState.context },
          loading: userState.platformLoading,
          error: userState.platformError,
          pendingLogout: userState.pendingLogout,
        }
      : null,
}));
vi.mock('@/lib/campusIntentClient', () => ({ interpretCampusRequest: vi.fn() }));
vi.mock('@/components/VoiceDictationButton', () => ({
  VoiceDictationButton: ({ onTranscript }: { onTranscript: (value: string) => void }) => (
    <button type="button" onClick={() => onTranscript('明天沒有課，我想讀書再吃飯')}>
      模擬語音輸入
    </button>
  ),
}));
const options = { studentId: false, loading: false, error: false, retry: vi.fn() };
vi.mock('@/lib/signInOptions', () => ({ useSignInOptions: () => options }));

const router = vi.hoisted(() => ({ search: null as string | null }));
// Simulate the App Router's synchronous dispatch separately from its delayed history commit.
vi.mock('next/link', () => ({
  useLinkStatus: () => ({ pending: false }),
  default: ({
    onNavigate,
    ...props
  }: ComponentProps<'a'> & { onNavigate?: () => void }) => (
    <a
      {...props}
      onClick={(event) => {
        if (!isCurrentTabNavigationClick(event, event.currentTarget)) return;
        onNavigate?.();
        onRouterTransitionStart(props.href!, 'push');
      }}
    />
  ),
}));
vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(router.search ?? window.location.search),
}));
beforeEach(() => {
  router.search = null;
  window.history.replaceState({}, '', '/search');
  sessionStorage.clear();
  selection.current = null;
  userState.uid = null;
  userState.loading = false;
  userState.error = null;
  userState.platform = false;
  userState.accountId = 'platform-account';
  userState.context = 'platform-context';
  userState.platformLoading = false;
  userState.platformError = '';
  userState.pendingLogout = false;
  vi.mocked(interpretCampusRequest).mockReset();
  options.studentId = false;
  options.loading = false;
  options.error = false;
  options.retry.mockClear();
});

vi.mock('@/components/SiteShell', () => ({
  SiteShell: ({ children }: { children: React.ReactNode }) => <main>{children}</main>,
}));

it('keeps every service discoverable without inventing a school selection', () => {
  render(<SearchPage />);
  expandDirectory();
  const search = screen.getByRole('searchbox', { name: '想找什麼？' });
  const searchHelp = document.getElementById(search.getAttribute('aria-describedby')!);
  expect(searchHelp?.textContent).toBe('輸入服務名稱或想做的事，按 Enter 查看結果。');
  expect(searchHelp?.className).toMatch(/srOnly/);
  expect(screen.getAllByRole('link')).toHaveLength(49);
  expect(screen.getByRole('link', { name: /^學校資訊/ }).getAttribute('href')).toBe('/school-info');
  expect(screen.getByRole('link', { name: /^校園活動/ }).getAttribute('href')).toBe('/events');
  expect(screen.getByRole('link', { name: /^宿舍$/ }).getAttribute('href')).toBe('/dormitory');
  expect(screen.getByRole('link', { name: /^課程與群組/ }).getAttribute('href')).toBe('/groups');
  expect(screen.getByRole('link', { name: /^成績回饋/ }).getAttribute('href')).toBe(
    '/grades?tab=feedback',
  );
  expect(screen.getByRole('link', { name: /^校方課程/ }).getAttribute('href')).toBe(
    '/school-courses',
  );
  expect(screen.getByRole('link', { name: /^餐廳/ }).getAttribute('href')).toBe('/cafeteria');
  const serviceRoutes = screen.getAllByRole('link').map((link) => link.getAttribute('href'));
  expect(serviceRoutes).toContain('/leave');
  for (const href of ROLE_ONLY_HREFS) {
    expect(serviceRoutes).not.toContain(href);
  }
  const profile = screen.getByRole('link', { name: /^個人資料$/ });
  const destination = new URL(profile.getAttribute('href')!, 'https://campus.example');
  expect(destination.pathname).toBe('/profile');
  expect(destination.searchParams.get('schoolId')).toBeNull();
  expect(screen.getByRole('button', { name: '全部' }).getAttribute('aria-pressed')).toBe('true');
  fireEvent.change(search, { target: { value: '核閱' } });
  expect(screen.getAllByRole('link').map((link) => link.getAttribute('href'))).toContain(
    '/leave/review',
  );
  fireEvent.change(search, { target: { value: '課務申訴審核' } });
  expect(screen.getByRole('link', { name: '課務申訴審核' }).getAttribute('href')).toBe(
    '/teacher/appeals',
  );
  expect(screen.getByRole('link', { name: '授課工作台' }).getAttribute('href')).toBe('/teacher');
  fireEvent.change(search, { target: { value: '管理員' } });
  expect(screen.getAllByRole('link').map((link) => link.getAttribute('href'))).toContain('/admin');
  fireEvent.change(search, { target: { value: '校方管理' } });
  expect(screen.getAllByRole('link').map((link) => link.getAttribute('href'))).toContain(
    '/school/admin',
  );
});

it('combines category filters with keyword search and restores all services after clearing', () => {
  render(<SearchPage />);
  fireEvent.click(screen.getByRole('button', { name: '校園生活' }));
  expect(screen.queryByRole('link', { name: /^課表/ })).toBeNull();
  expandDirectory();
  expect(screen.getAllByRole('link')).toHaveLength(12);
  expect(screen.queryByRole('link', { name: /^數位學生證/ })).toBeNull();
  fireEvent.change(screen.getByRole('searchbox', { name: '想找什麼？' }), {
    target: { value: '借書' },
  });
  expect(screen.getAllByRole('link')).toHaveLength(1);
  expect(screen.getByRole('link', { name: /^圖書館/ })).toBeTruthy();
  expect(screen.getByRole('status').textContent).toBe('找到 1 項服務');
  fireEvent.click(screen.getByRole('button', { name: '清除篩選' }));
  expandDirectory();
  expect(screen.getAllByRole('link')).toHaveLength(49);
  const restoredRoutes = screen.getAllByRole('link').map((link) => link.getAttribute('href'));
  for (const href of ROLE_ONLY_HREFS) {
    expect(restoredRoutes).not.toContain(href);
  }
  expect((screen.getByRole('searchbox') as HTMLInputElement).value).toBe('');
  fireEvent.click(screen.getByRole('button', { name: '帳號與協助' }));
  expect(screen.getByRole('link', { name: /^數位學生證/ }).getAttribute('href')).toBe(
    '/student-card',
  );
});

it('offers a recovery action when a query has no matching service', () => {
  render(<SearchPage />);
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: '無此服务' } });
  // No service matches, so the only way onward is to ask the question itself.
  expect(screen.getAllByRole('link')).toHaveLength(1);
  expect(screen.getByRole('link', { name: '問 nuni' }).getAttribute('href')).toBe(
    `/ai-assistant?q=${encodeURIComponent('無此服务')}`,
  );
  expect(screen.getByRole('heading', { name: '沒有符合的服務' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '查看所有服務' }));
  expandDirectory();
  expect(screen.getAllByRole('link')).toHaveLength(49);
  const recoveredRoutes = screen.getAllByRole('link').map((link) => link.getAttribute('href'));
  for (const href of ROLE_ONLY_HREFS) {
    expect(recoveredRoutes).not.toContain(href);
  }
});

it('matches search aliases without case or surrounding-space sensitivity', () => {
  render(<SearchPage />);
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: '  BUS  ' } });
  expect(screen.getAllByRole('link')).toHaveLength(1);
  expect(within(screen.getByRole('link')).getByRole('heading', { name: '公車' })).toBeTruthy();
});

it('keeps the existing course directory alongside the added Nuni classroom', () => {
  render(<SearchPage />);
  expandDirectory();
  const paths = screen.getAllByRole('link').map((link) => link.getAttribute('href')?.split('?')[0]);
  expect(paths).toContain('/groups');
  expect(paths).toContain('/cafeteria');
  expect(paths).toContain('/food');
  expect(paths).toContain('/classroom');
  expect(paths).toContain('/grades');
  expect(paths).toContain('/timetable');
  expect(paths).toContain('/grades');
  expect(paths).toContain('/import');
  expect(paths).toContain('/calendar');
});

it('lists /food by name only while keeping bus and announcements', () => {
  render(<SearchPage />);
  const food = screen.getByRole('link', { name: /點餐與取餐/ });
  expect(food.querySelector('h3')?.textContent).toBe('點餐與取餐');
  const foodAccess = document.getElementById(food.getAttribute('aria-describedby')!);
  expect(foodAccess?.textContent).toContain('目前還不能線上點餐');
  expect(foodAccess?.className).toMatch(/srOnly/);
  expect(screen.queryByText('選餐點、查訂單、出示取餐憑證')).toBeNull();
  expect(screen.getByRole('link', { name: /^公車/ })).toBeTruthy();
  expect(screen.getByRole('link', { name: /^公告/ }).getAttribute('href')).toBe('/announcements');
  expect(screen.queryByText('Nuni 不處理這筆的付款與退款')).toBeNull();
});

it('restores a shareable search and preserves only browsing context in service links', () => {
  window.history.replaceState(
    {},
    '',
    '/search?q=%E5%80%9F%E6%9B%B8&category=campus&campus=school-b&schoolId=school-b&session=private',
  );
  render(<SearchPage />);
  expect((screen.getByRole('searchbox') as HTMLInputElement).value).toBe('借書');
  const target = new URL(
    screen.getByRole('link', { name: /^圖書館/ }).getAttribute('href')!,
    'https://campus.example',
  );
  expect(target.searchParams.get('campus')).toBe('school-b');
  expect(target.searchParams.get('schoolId')).toBe('school-b');
  expect(target.searchParams.has('session')).toBe(false);
  expect(target.searchParams.has('q')).toBe(false);
  fireEvent.click(screen.getByRole('button', { name: '清除篩選' }));
  expect(new URL(window.location.href).searchParams.get('campus')).toBe('school-b');
  expect(new URL(window.location.href).searchParams.has('q')).toBe(false);
});

it('opens the feedback tab with the selected campus and without copying the search query', () => {
  window.history.replaceState({}, '', '/search?q=回饋&campus=nthu&token=private');
  render(<SearchPage />);
  const destination = new URL(
    screen.getByRole('link', { name: /^成績回饋/ }).getAttribute('href')!,
    'https://campus.example',
  );
  expect(destination.pathname).toBe('/grades');
  expect(destination.searchParams.get('tab')).toBe('feedback');
  expect(destination.searchParams.get('campus')).toBe('nthu');
  expect(destination.searchParams.has('q')).toBe(false);
  expect(destination.searchParams.has('token')).toBe(false);
});

it('restores focus when clearing filters and leaves a composing search untouched', () => {
  render(<SearchPage />);
  const search = screen.getByRole('searchbox', { name: '想找什麼？' });
  fireEvent.click(screen.getByRole('button', { name: '校園生活' }));
  fireEvent.change(search, { target: { value: '借書' } });
  fireEvent.keyDown(search, { key: 'Escape', isComposing: true });
  expect((search as HTMLInputElement).value).toBe('借書');
  fireEvent.keyDown(search, { key: 'Escape' });
  expect((search as HTMLInputElement).value).toBe('');
  expect(screen.getByRole('button', { name: '校園生活' }).getAttribute('aria-pressed')).toBe(
    'true',
  );
  fireEvent.click(screen.getByRole('button', { name: '清除篩選' }));
  expect(document.activeElement).toBe(search);
  expect(screen.getByRole('button', { name: '全部' }).getAttribute('aria-pressed')).toBe('true');
});

it('uses the current school for feedback when the address still has an earlier campus', () => {
  selection.current = {
    selectedSchool: { id: 'nthu' },
    loading: false,
    catalogStatus: 'ready',
  };
  window.history.replaceState({}, '', '/search?campus=pu&schoolId=pu&school=PU&session=private');
  render(<SearchPage />);
  expandDirectory();
  const target = new URL(
    screen.getByRole('link', { name: /^成績回饋/ }).getAttribute('href')!,
    'https://campus.example',
  );
  expect(target.pathname).toBe('/grades');
  expect(target.searchParams.get('tab')).toBe('feedback');
  expect(target.searchParams.get('campus')).toBe('nthu');
  expect(target.searchParams.get('schoolId')).toBe('nthu');
  expect(target.searchParams.get('school')).toBe('NTHU');
  expect(target.searchParams.has('session')).toBe(false);
});

it.each(['職涯', '實習', '校內工讀'])(
  'finds the public career workspace when searching for %s',
  (query) => {
    window.history.replaceState({}, '', `/search?campus=nthu&q=${encodeURIComponent(query)}`);
    render(<SearchPage />);
    const target = new URL(
      screen.getByRole('link', { name: /^職涯/ }).getAttribute('href')!,
      'https://campus.example',
    );
    expect(target.pathname).toBe('/career');
    expect(target.searchParams.get('campus')).toBe('nthu');
    expect(target.searchParams.has('q')).toBe(false);
    const career = screen.getByRole('link', { name: /^職涯/ });
    expect(career.getAttribute('href')).toBe('/career?campus=nthu');
    const access = document.getElementById(career.getAttribute('aria-describedby')!);
    expect(access?.textContent).toContain('可直接瀏覽');
    expect(access?.className).toMatch(/srOnly/);
    expect(career.querySelector('h3')?.textContent).toBe('職涯');
    // A matching catalog result already provides the destination; do not
    // repeat the same career entry as an additional quick action.
    expect(screen.getAllByRole('link')).toHaveLength(1);
  },
);

it('finds tasks using separated words and full-width Latin characters', () => {
  render(<SearchPage />);
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: '繳交 作業' } });
  expect(screen.getByRole('link', { name: /^課程與作業/ })).toBeTruthy();
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'ＢＵＳ' } });
  expect(screen.getAllByRole('link')).toHaveLength(1);
  expect(screen.getByRole('link', { name: /^公車/ })).toBeTruthy();
  expect(new URL(window.location.href).searchParams.get('q')).toBe('ＢＵＳ');
});
it('makes management and school qualifications discoverable without implying authorization', () => {
  render(<SearchPage />);
  expandDirectory();
  const defaultRoutes = screen.getAllByRole('link').map((link) => link.getAttribute('href'));
  for (const href of ROLE_ONLY_HREFS) {
    expect(defaultRoutes).not.toContain(href);
  }
  expect(screen.queryByRole('link', { name: /^平台管理/ })).toBeNull();
  const schoolAccount = screen.getByRole('link', { name: /^學校資格/ });
  expect(schoolAccount.getAttribute('href')).toBe('/classroom/account');
  expect(
    document.getElementById(schoolAccount.getAttribute('aria-describedby')!)?.textContent,
  ).toMatch(/nuni 帳號/);
  fireEvent.change(screen.getByRole('searchbox', { name: '想找什麼？' }), {
    target: { value: '管理員' },
  });
  const admin = screen.getByRole('link', { name: /^平台管理/ });
  expect(admin.getAttribute('href')).toBe('/admin');
  expect(document.getElementById(admin.getAttribute('aria-describedby')!)?.textContent).toMatch(
    /需平台管理權限/,
  );
});
it('restores directory filters after returning from a service without the query in the address', () => {
  const view = render(<SearchPage />);
  fireEvent.click(screen.getByRole('button', { name: '校園生活' }));
  fireEvent.change(screen.getByRole('searchbox', { name: '想找什麼？' }), {
    target: { value: '借書' },
  });
  fireEvent.click(screen.getByRole('link', { name: /^圖書館/ }));
  view.unmount();
  window.history.replaceState({}, '', '/library');
  window.history.replaceState({}, '', '/search');
  render(<SearchPage />);
  expect((screen.getByRole('searchbox', { name: '想找什麼？' }) as HTMLInputElement).value).toBe(
    '借書',
  );
  expect(screen.getByRole('button', { name: '校園生活' }).getAttribute('aria-pressed')).toBe(
    'true',
  );
  expect(screen.getByRole('link', { name: /^圖書館/ })).toBeTruthy();
});

it('does not restore directory filters after they have been cleared', () => {
  const view = render(<SearchPage />);
  fireEvent.change(screen.getByRole('searchbox', { name: '想找什麼？' }), {
    target: { value: '借書' },
  });
  fireEvent.click(screen.getByRole('button', { name: '清除篩選' }));
  view.unmount();
  window.history.replaceState({}, '', '/search');
  render(<SearchPage />);
  expect((screen.getByRole('searchbox', { name: '想找什麼？' }) as HTMLInputElement).value).toBe(
    '',
  );
});

it('restores filters after navigation and ignores unsupported categories', () => {
  const view = render(<SearchPage />);
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: '公車' } });
  window.history.replaceState({}, '', '/search?q=%E5%80%9F%E6%9B%B8&category=missing');
  view.rerender(<SearchPage />);
  expect((screen.getByRole('searchbox') as HTMLInputElement).value).toBe('借書');
  expect(screen.getByRole('button', { name: '全部' }).getAttribute('aria-pressed')).toBe('true');
  expect(screen.getByRole('link', { name: /^圖書館/ })).toBeTruthy();
});

it('keeps a sign-in-only service listed by name without a per-row login caption', () => {
  const view = render(<SearchPage />);
  expandDirectory();
  const grades = screen.getByRole('link', { name: /^成績$/ });
  expect(grades.querySelector('h3')?.textContent).toBe('成績');
  expect(document.getElementById(grades.getAttribute('aria-describedby')!)?.textContent).toContain(
    'TronClass 帳號',
  );
  options.studentId = true;
  view.rerender(<SearchPage />);
  const signedIn = screen.getByRole('link', { name: /^成績$/ });
  expect(document.getElementById(signedIn.getAttribute('aria-describedby')!)?.textContent).toBe(
    'TronClass 帳號',
  );
  expect(document.getElementById(signedIn.getAttribute('aria-describedby')!)?.textContent).not.toContain(
    '尚未開放登入',
  );
});

it('retains a search and public destinations when login availability fails, and offers retry', () => {
  window.history.replaceState({}, '', '/search?schoolId=pu&q=公車');
  options.error = true;
  render(<SearchPage />);
  expect(screen.queryByText(/尚未開放登入/)).toBeNull();
  expect(screen.getByRole('link', { name: /^公車/ }).getAttribute('href')).toContain('schoolId=pu');
  fireEvent.click(screen.getByRole('button', { name: '重新確認登入方式' }));
  expect(options.retry).toHaveBeenCalledOnce();
  expect((screen.getByRole('searchbox') as HTMLInputElement).value).toBe('公車');
});

it('recognizes a complex signed-in campus request using AI instead of only keyword results', async () => {
  userState.uid = 'alice';
  vi.mocked(interpretCampusRequest).mockResolvedValue({
    status: 'understood',
    source: 'model',
    summary: '想先確認課表，再找讀書和吃飯的地點。',
    destinations: ['/timetable', '/library', '/cafeteria'],
    clarifyingQuestion: null,
  });
  render(<SearchPage />);
  fireEvent.change(screen.getByRole('searchbox'), {
    target: { value: '明天沒有課的話我想去讀書再吃個飯' },
  });
  expect(interpretCampusRequest).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '找相關服務' }));
  expect(await screen.findByText('想先確認課表，再找讀書和吃飯的地點。')).toBeTruthy();
  expect(screen.getByText('你可能想做')).toBeTruthy();
  expect(screen.queryByText('AI 建議先開啟')).toBeNull();
  expect(interpretCampusRequest).toHaveBeenCalledTimes(1);
});

it('preserves analysis and an IME draft when an explicit write only reencodes the query', async () => {
  userState.uid = 'alice';
  vi.mocked(interpretCampusRequest).mockResolvedValue({
    status: 'understood',
    source: 'model',
    summary: '想確認圖書館的借書時間。',
    destinations: ['/library'],
    clarifyingQuestion: null,
  });
  const url = '/search?q=借書%20時間';
  window.history.replaceState({ __NA: true }, '', url);
  router.search = window.location.search;
  render(<SearchPage />);
  const field = screen.getByRole<HTMLInputElement>('searchbox');
  expect(field.value).toBe('借書 時間');
  fireEvent.click(screen.getByRole('button', { name: '找相關服務' }));
  expect(await screen.findByText('想確認圖書館的借書時間。')).toBeTruthy();

  const state = { __NA: true, [APP_ROUTER_SYNC_HISTORY_QUERY]: true };
  act(() => window.history.replaceState(state, '', url.replaceAll('%20', '+')));
  expect(window.location.search).toContain('+');
  expect(screen.getByText('想確認圖書館的借書時間。')).toBeTruthy();

  fireEvent.compositionStart(field);
  fireEvent.change(field, { target: { value: '公' } });
  act(() => window.history.replaceState(state, '', url));
  expect(window.location.search).toContain('%20');
  expect(field.value).toBe('公');
  fireEvent.compositionEnd(field);
  expect(new URLSearchParams(window.location.search).get('q')).toBe('公');
});

it('hides readonly homework by default and restores it when enabled', () => {
  const view = render(<SearchPage />);
  expect(screen.queryByRole('link', { name: /^校方作業與教材/ })).toBeNull();
  view.rerender(
    <SchoolLmsReadonlyProvider enabled={true}>
      <SearchPage />
    </SchoolLmsReadonlyProvider>,
  );
  expandDirectory();
  expect(screen.getByRole('link', { name: /^校方作業與教材/ }).getAttribute('href')).toContain(
    '/school-lms',
  );
});

it('opens the selected campus semester grades and keeps feedback previews on their own tab', async () => {
  userState.uid = 'alice';
  window.history.replaceState({}, '', '/search?schoolId=nthu');
  vi.mocked(interpretCampusRequest).mockResolvedValue({
    status: 'understood',
    source: 'model',
    summary: '查看成績與回饋',
    destinations: ['/grades', '/grades?tab=feedback'],
    clarifyingQuestion: null,
    previews: [
      {
        destination: '/grades',
        status: 'available',
        source: 'campus-platform',
        message: '學期資料已匯入',
        items: [],
      },
      {
        destination: '/grades?tab=feedback',
        status: 'empty',
        source: 'campus-platform',
        message: '尚無回饋紀錄',
        items: [],
      },
    ],
  });
  render(<SearchPage />);
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: '這學期表現怎樣' } });
  fireEvent.click(screen.getByRole('button', { name: '找相關服務' }));
  const semester = await screen.findByRole('link', { name: /學期資料已匯入/ });
  expect(semester.getAttribute('href')).toBe('/grades?tab=semester&schoolId=nthu');
  expect(screen.getByRole('link', { name: /尚無回饋紀錄/ }).getAttribute('href')).toBe(
    '/grades?tab=feedback&schoolId=nthu',
  );
});

it('opens device bookmarks in the selected campus classroom and describes the account requirement', () => {
  window.history.replaceState({}, '', '/search?campus=nthu&q=' + encodeURIComponent('書籤'));
  render(<SearchPage />);
  const bookmarks = screen.getByRole('link', { name: /^教材收藏/ });
  expect(document.getElementById(bookmarks.getAttribute('aria-describedby')!)?.textContent).toMatch(
    /這台裝置/,
  );
  expect(document.getElementById(bookmarks.getAttribute('aria-describedby')!)?.textContent).toMatch(
    /nuni 帳號/,
  );
  expect(bookmarks.getAttribute('href')).toBe('/classroom/material-bookmarks?campus=nthu');
});

it.each([false, true])(
  'shows App restaurant orders only when ordering is enabled (%s)',
  (enabled) => {
    vi.stubEnv('NEXT_PUBLIC_ONLINE_ORDERING', String(enabled));
    try {
      window.history.replaceState({}, '', '/search?campus=nthu&q=' + encodeURIComponent('訂單'));
      render(<SearchPage />);
      const orders = screen.queryByRole('link', { name: /App 餐廳訂單/ });
      expect(orders?.getAttribute('href')).toBe(enabled ? '/orders?campus=nthu' : undefined);
      expect(screen.getByRole('link', { name: /^點餐與取餐/ }).getAttribute('href')).toBe(
        '/food?campus=nthu',
      );
    } finally {
      vi.unstubAllEnvs();
    }
  },
);

it.each([
  ['打開我的訂單', '我的訂單', '/food'],
  ['打開 App 餐廳訂單', 'App 餐廳訂單', '/orders'],
])(
  'resolves a named order service for a platform account before building search links: %s',
  (query, label, path) => {
    userState.platform = true;
    vi.stubEnv('NEXT_PUBLIC_ONLINE_ORDERING', 'true');
    try {
      window.history.replaceState({}, '', '/search?campus=nthu&q=' + encodeURIComponent(query));
      render(<SearchPage />);
      expect(
        screen.getByRole('link', { name: (name) => name.startsWith(label) }).getAttribute('href'),
      ).toBe(`${path}?campus=nthu`);
      expect(interpretCampusRequest).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllEnvs();
    }
  },
);

it('shows disabled ordering copy after resolving platform search shortcuts to food', () => {
  userState.platform = true;
  vi.stubEnv('NEXT_PUBLIC_ONLINE_ORDERING', 'false');
  try {
    window.history.replaceState(
      {},
      '',
      '/search?campus=nthu&q=' + encodeURIComponent('打開我的訂單'),
    );
    render(<SearchPage />);
    const orders = screen.getByRole('link', { name: /^我的訂單$/ });
    expect(orders.getAttribute('href')).toBe('/food?campus=nthu');
    expect(orders.querySelector('strong')?.textContent).toBe('我的訂單');
    expect(document.getElementById(orders.getAttribute('aria-describedby')!)?.textContent).toContain(
      '目前還不能線上點餐',
    );
    expect(screen.queryByRole('link', { name: /^App 餐廳訂單/ })).toBeNull();
  } finally {
    vi.unstubAllEnvs();
  }
});

it('sends a Google account search to the full assistant with its original request and campus', () => {
  userState.platform = true;
  window.history.replaceState({}, '', '/search?campus=pu&schoolId=pu&token=private');
  render(<SearchPage />);
  fireEvent.click(screen.getByRole('button', { name: '模擬語音輸入' }));
  expect(interpretCampusRequest).not.toHaveBeenCalled();
  expect(screen.queryByRole('button', { name: '找相關服務' })).toBeNull();
  expect(screen.queryByText(/登入者會自動使用 AI/)).toBeNull();
  const url = new URL(
    screen.getByRole('link', { name: '交給 nuni' }).getAttribute('href')!,
    'https://campus.example',
  );
  expect(url.pathname).toBe('/ai-assistant');
  expect(url.searchParams.get('q')).toBe('明天沒有課，我想讀書再吃飯');
  expect(url.searchParams.get('campus')).toBe('pu');
  expect(url.searchParams.get('schoolId')).toBe('pu');
  expect(url.searchParams.has('token')).toBe(false);
  expect(screen.queryByText(/帶入校園助理，檢查後再送出/)).toBeNull();
});

it('describes guest voice input as service search and does not run school analysis', () => {
  window.history.replaceState({}, '', '/search?campus=pu&schoolId=pu&token=private');
  render(<SearchPage />);
  fireEvent.click(screen.getByRole('button', { name: '模擬語音輸入' }));
  expect(interpretCampusRequest).not.toHaveBeenCalled();
  expect(screen.queryByRole('link', { name: '交給 nuni' })).toBeNull();
  expect(screen.queryByRole('button', { name: '找相關服務' })).toBeNull();
  expect(screen.queryByRole('button', { name: '用 AI 理解需求' })).toBeNull();
  expect(screen.queryByText(/登入 Google 或 TronClass 帳號後，可使用校園助理/)).toBeNull();
  expect(screen.getByText(/找不到時可以把整句問題交給 nuni，不用登入/)).toBeTruthy();
  // A spoken sentence matches no service name; the visitor can still ask it as a question.
  const url = new URL(
    screen.getByRole('link', { name: '問 nuni' }).getAttribute('href')!,
    'https://campus.example',
  );
  expect(url.pathname).toBe('/ai-assistant');
  expect(url.searchParams.get('q')).toBe('明天沒有課，我想讀書再吃飯');
  expect(url.searchParams.get('campus')).toBe('pu');
  expect(url.searchParams.get('schoolId')).toBe('pu');
  expect(url.searchParams.has('token')).toBe(false);
});

it('keeps a visitor keyword search to its results and offers the assistant only when nothing matches', () => {
  render(<SearchPage />);
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: '公車' } });
  expect(screen.getByRole('link', { name: /^公車/ })).toBeTruthy();
  expect(screen.queryByRole('link', { name: '問 nuni' })).toBeNull();
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: '公車幾點來' } });
  expect(screen.getByRole('link', { name: '問 nuni' }).getAttribute('href')).toBe(
    `/ai-assistant?q=${encodeURIComponent('公車幾點來')}`,
  );
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: '' } });
  // The full list includes the 問 nuni row itself; the question hand-off is gone.
  expect(document.querySelector('[data-search-return-kind="assistant"]')).toBeNull();
});

it.each(['school-loading', 'school-error', 'platform-loading', 'platform-error', 'signing-out'])(
  'retains keyword search without account AI claims when %s',
  (status) => {
    userState.uid = 'alice';
    if (status === 'school-loading') userState.loading = true;
    if (status === 'school-error') userState.error = new Error('expired');
    if (status.startsWith('platform') || status === 'signing-out') {
      userState.uid = null;
      userState.platform = true;
      userState.platformLoading = status === 'platform-loading';
      userState.platformError = status === 'platform-error' ? 'expired' : '';
      userState.pendingLogout = status === 'signing-out';
    }
    render(<SearchPage />);
    fireEvent.click(screen.getByRole('button', { name: '模擬語音輸入' }));
    expect(screen.queryByRole('button', { name: '找相關服務' })).toBeNull();
    expect(screen.queryByRole('link', { name: '交給 nuni' })).toBeNull();
    expect(interpretCampusRequest).not.toHaveBeenCalled();
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: '公車' } });
    expect(screen.getByRole('link', { name: /^公車/ })).toBeTruthy();
  },
);

it('preserves an explicitly shared search while the initial account is being confirmed', () => {
  userState.platform = true;
  userState.platformLoading = true;
  window.history.replaceState({}, '', '/search?schoolId=pu&q=' + encodeURIComponent('借書'));
  const view = render(<SearchPage />);
  expect((screen.getByRole('searchbox') as HTMLInputElement).value).toBe('借書');
  userState.platformLoading = false;
  view.rerender(<SearchPage />);
  expect((screen.getByRole('searchbox') as HTMLInputElement).value).toBe('借書');
  expect(screen.getByRole('link', { name: /^圖書館/ })).toBeTruthy();
  expect(interpretCampusRequest).not.toHaveBeenCalled();
});

it.each(['account', 'session', 'campus'])(
  'clears the earlier query and rejects late interpretation after changing %s',
  async (change) => {
    userState.uid = 'alice';
    userState.platform = true;
    let resolve!: (result: Awaited<ReturnType<typeof interpretCampusRequest>>) => void;
    vi.mocked(interpretCampusRequest).mockReturnValue(
      new Promise((done) => {
        resolve = done;
      }),
    );
    const view = render(<SearchPage />);
    fireEvent.click(screen.getByRole('button', { name: '模擬語音輸入' }));
    if (change === 'account') userState.accountId = 'second-account';
    if (change === 'session') userState.context = 'second-session';
    if (change === 'campus')
      selection.current = {
        selectedSchool: { id: 'nthu' },
        loading: false,
        catalogStatus: 'ready',
      };
    view.rerender(<SearchPage />);
    expect((screen.getByRole('searchbox') as HTMLInputElement).value).toBe('');
    expect(new URL(window.location.href).searchParams.has('q')).toBe(false);
    await act(async () =>
      resolve({
        status: 'understood',
        source: 'model',
        summary: '之前帳號的搜尋結果',
        destinations: ['/map'],
        clarifyingQuestion: null,
      }),
    );
    expect(screen.queryByText('之前帳號的搜尋結果')).toBeNull();
    userState.accountId = 'platform-account';
    userState.context = 'platform-context';
    selection.current = null;
    view.rerender(<SearchPage />);
    expect(screen.queryByText('之前帳號的搜尋結果')).toBeNull();
    expect((screen.getByRole('searchbox') as HTMLInputElement).value).toBe('');
  },
);

it('does not restore a search saved by a different platform account after returning', () => {
  userState.platform = true;
  const view = render(<SearchPage />);
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: '借書' } });
  fireEvent.click(screen.getByRole('link', { name: /^圖書館/ }));
  view.unmount();
  userState.accountId = 'second-account';
  window.history.replaceState({}, '', '/search');
  render(<SearchPage />);
  expect((screen.getByRole('searchbox') as HTMLInputElement).value).toBe('');
});

it('keeps a same-account draft during refresh and does not revive a previously accepted result', async () => {
  userState.uid = 'alice';
  userState.platform = true;
  vi.mocked(interpretCampusRequest).mockResolvedValue({
    status: 'understood',
    source: 'model',
    summary: '刷新前的建議',
    destinations: ['/map'],
    clarifyingQuestion: null,
  });
  const view = render(<SearchPage />);
  fireEvent.click(screen.getByRole('button', { name: '模擬語音輸入' }));
  await screen.findByText('刷新前的建議');
  userState.platformLoading = true;
  view.rerender(<SearchPage />);
  expect((screen.getByRole('searchbox') as HTMLInputElement).value).toBe(
    '明天沒有課，我想讀書再吃飯',
  );
  expect(screen.queryByText('刷新前的建議')).toBeNull();
  userState.platformLoading = false;
  view.rerender(<SearchPage />);
  expect((screen.getByRole('searchbox') as HTMLInputElement).value).toBe(
    '明天沒有課，我想讀書再吃飯',
  );
  expect(screen.queryByText('刷新前的建議')).toBeNull();
  expect(interpretCampusRequest).toHaveBeenCalledTimes(1);
});

it.each(['profile-default', 'schoolId-alias', 'all', 'personal'])(
  'preserves a shared search through initial campus resolution: %s',
  (source) => {
    userState.uid = 'alice';
    selection.current = { selectedSchool: null, loading: true, catalogStatus: 'ready' };
    const campusQuery =
      source === 'profile-default'
        ? ''
        : source === 'schoolId-alias'
          ? '&schoolId=pu'
          : `&campus=${source}`;
    window.history.replaceState(
      {},
      '',
      `/search?q=${encodeURIComponent('借書')}&category=campus${campusQuery}`,
    );
    const view = render(<SearchPage />);
    expect((screen.getByRole('searchbox') as HTMLInputElement).value).toBe('借書');
    selection.current = {
      selectedSchool: source === 'all' || source === 'personal' ? null : { id: 'pu', code: 'PU' },
      loading: false,
      catalogStatus: 'ready',
    };
    view.rerender(<SearchPage />);
    expect((screen.getByRole('searchbox') as HTMLInputElement).value).toBe('借書');
    expect(screen.getByRole('button', { name: '校園生活' }).getAttribute('aria-pressed')).toBe(
      'true',
    );
    expect(new URL(window.location.href).searchParams.get('q')).toBe('借書');
    expect(new URL(window.location.href).searchParams.get('category')).toBe('campus');
    expect(interpretCampusRequest).not.toHaveBeenCalled();

    selection.current.selectedSchool = { id: 'nthu', code: 'NTHU' };
    view.rerender(<SearchPage />);
    expect((screen.getByRole('searchbox') as HTMLInputElement).value).toBe('');
    expect(new URL(window.location.href).searchParams.has('q')).toBe(false);
    expect(new URL(window.location.href).searchParams.has('category')).toBe(false);
  },
);

it('keeps pending-campus edits in the URL without saving an unconfirmed scope', () => {
  userState.uid = 'alice';
  selection.current = { selectedSchool: null, loading: true, catalogStatus: 'ready' };
  const view = render(<SearchPage />);
  fireEvent.click(screen.getByRole('button', { name: '校園生活' }));
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: '借書' } });
  fireEvent.click(screen.getByRole('link', { name: /^圖書館/ }));
  expect(sessionStorage.getItem(DIRECTORY_SEARCH_STORAGE_KEY)).toBeNull();
  selection.current = {
    selectedSchool: { id: 'pu', code: 'PU' },
    loading: false,
    catalogStatus: 'ready',
  };
  view.rerender(<SearchPage />);
  expect((screen.getByRole('searchbox') as HTMLInputElement).value).toBe('借書');
  expect(screen.getByRole('button', { name: '校園生活' }).getAttribute('aria-pressed')).toBe(
    'true',
  );
  expect(new URL(window.location.href).searchParams.get('q')).toBe('借書');
  fireEvent.click(screen.getByRole('link', { name: /^圖書館/ }));
  expect(sessionStorage.getItem(DIRECTORY_SEARCH_STORAGE_KEY)).toContain('pu');
});

it.each(['loading', 'error'])('keeps voice input local while the campus is %s', (status) => {
  userState.uid = 'alice';
  selection.current = {
    selectedSchool: null,
    loading: status === 'loading',
    catalogStatus: status,
  };
  const view = render(<SearchPage />);
  fireEvent.click(screen.getByRole('button', { name: '模擬語音輸入' }));
  expect(interpretCampusRequest).not.toHaveBeenCalled();
  expect(screen.queryByRole('button', { name: '找相關服務' })).toBeNull();
  selection.current = { selectedSchool: { id: 'pu' }, loading: false, catalogStatus: 'ready' };
  view.rerender(<SearchPage />);
  expect((screen.getByRole('searchbox') as HTMLInputElement).value).toBe(
    '明天沒有課，我想讀書再吃飯',
  );
  expect(interpretCampusRequest).not.toHaveBeenCalled();
});

it.each(['account', 'session'])(
  'clears pending-campus search filters across a real %s switch',
  (change) => {
    userState.platform = true;
    selection.current = { selectedSchool: null, loading: true, catalogStatus: 'ready' };
    const view = render(<SearchPage />);
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: '私人讀書安排' } });
    if (change === 'account') userState.accountId = 'second-account';
    else userState.context = 'second-session';
    view.rerender(<SearchPage />);
    expect((screen.getByRole('searchbox') as HTMLInputElement).value).toBe('');
    selection.current = { selectedSchool: { id: 'pu' }, loading: false, catalogStatus: 'ready' };
    view.rerender(<SearchPage />);
    expect((screen.getByRole('searchbox') as HTMLInputElement).value).toBe('');
    expect(new URL(window.location.href).searchParams.has('q')).toBe(false);
  },
);

it.each([
  ['pu', 'loading'],
  ['all', 'loading'],
  ['all', 'error'],
] as const)(
  'keeps %s filters through campus %s but rejects an earlier analysis',
  async (campus, status) => {
    userState.uid = 'alice';
    selection.current = {
      selectedSchool: campus === 'pu' ? { id: 'pu', code: 'PU' } : null,
      loading: false,
      catalogStatus: 'ready',
    };
    window.history.replaceState(
      {},
      '',
      campus === 'pu' ? '/search?schoolId=pu&campus=pu&school=PU' : '/search?campus=all',
    );
    let finish!: (result: Awaited<ReturnType<typeof interpretCampusRequest>>) => void;
    vi.mocked(interpretCampusRequest).mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    const view = render(<SearchPage />);
    fireEvent.click(screen.getByRole('button', { name: '模擬語音輸入' }));
    selection.current.loading = status === 'loading';
    selection.current.catalogStatus = status;
    view.rerender(<SearchPage />);
    expect(screen.queryByRole('button', { name: '找相關服務' })).toBeNull();
    await act(async () =>
      finish({
        status: 'understood',
        source: 'model',
        summary: '重查校園前的結果',
        destinations: ['/map'],
        clarifyingQuestion: null,
      }),
    );
    expect(screen.queryByText('重查校園前的結果')).toBeNull();
    selection.current.loading = false;
    selection.current.catalogStatus = 'ready';
    view.rerender(<SearchPage />);
    expect((screen.getByRole('searchbox') as HTMLInputElement).value).toBe(
      '明天沒有課，我想讀書再吃飯',
    );
    expect(screen.queryByText('重查校園前的結果')).toBeNull();
    expect(interpretCampusRequest).toHaveBeenCalledTimes(1);
  },
);

it.each([false, true])(
  'does not overwrite pending-campus edits when History writes fail (initial account pending: %s)',
  (initialAccountPending) => {
    userState.uid = 'alice';
    selection.current = { selectedSchool: { id: 'pu' }, loading: false, catalogStatus: 'ready' };
    const first = render(<SearchPage />);
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: '借書' } });
    fireEvent.click(screen.getByRole('link', { name: /^圖書館/ }));
    first.unmount();
    window.history.replaceState({}, '', '/search');
    if (initialAccountPending) {
      userState.uid = null;
      userState.loading = true;
    }
    selection.current = { selectedSchool: null, loading: true, catalogStatus: 'ready' };
    const view = render(<SearchPage />);
    expect((screen.getByRole('searchbox') as HTMLInputElement).value).toBe('');
    const history = vi.spyOn(window.history, 'replaceState').mockImplementation(() => {
      throw new Error('denied');
    });
    try {
      fireEvent.change(screen.getByRole('searchbox'), { target: { value: '公車' } });
      if (initialAccountPending) {
        userState.uid = 'alice';
        userState.loading = false;
        view.rerender(<SearchPage />);
        expect((screen.getByRole('searchbox') as HTMLInputElement).value).toBe('公車');
      }
      selection.current = { selectedSchool: { id: 'pu' }, loading: false, catalogStatus: 'ready' };
      view.rerender(<SearchPage />);
      expect((screen.getByRole('searchbox') as HTMLInputElement).value).toBe('公車');
      expect(screen.getByRole('link', { name: /^公車/ })).toBeTruthy();
    } finally {
      history.mockRestore();
    }
  },
);

it('shows everyday services first while searchable secondary entries remain reachable', () => {
  render(<SearchPage />);
  expect(expandedLinks()).toHaveLength(16);
  expect(screen.getByRole('link', { name: /^刪除帳號/ }).closest('details')!.open).toBe(false);
  expect(screen.getByRole('link', { name: /^教材收藏/ }).closest('details')!.open).toBe(false);
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: '書籤' } });
  expect(screen.getByRole('link', { name: /^教材收藏/ })).toBeTruthy();
  expect(screen.getByRole('status').textContent).toBe('找到 1 項服務');
});

it('returns to the expanded family after opening a secondary service', () => {
  const view = render(<SearchPage />);
  fireEvent.click(screen.getByText(/更多學習與課務服務/));
  fireEvent.click(screen.getByLabelText('成績的相關服務'));
  fireEvent.click(screen.getByRole('link', { name: /^成績回饋/ }));
  view.unmount();
  render(<SearchPage />);
  const feedback = screen.getByRole('link', { name: /^成績回饋/ });
  const family = feedback.closest('details')!;
  expect(family.open).toBe(true);
  expect(family.parentElement!.closest('details')!.open).toBe(true);
  expect(feedback.getAttribute('href')).toBe('/grades?tab=feedback');
});

it('keeps the newest draft while earlier Router URL updates arrive after typing', () => {
  router.search = '';
  const view = render(<SearchPage />);
  const search = screen.getByRole('searchbox') as HTMLInputElement;
  fireEvent.change(search, { target: { value: '借' } });
  const earlier = window.location.search;
  fireEvent.change(search, { target: { value: '借書' } });
  const latest = window.location.search;
  expect(new URLSearchParams(latest).get('q')).toBe('借書');

  router.search = earlier;
  view.rerender(<SearchPage />);
  expect(search.value).toBe('借書');
  expect(screen.getByRole('link', { name: /^圖書館/ })).toBeTruthy();
  router.search = latest;
  view.rerender(<SearchPage />);
  expect(search.value).toBe('借書');
});

it('keeps the latest search after more than 32 edits when the first Router update arrives late', () => {
  router.search = '';
  const view = render(<SearchPage />);
  const search = screen.getByRole('searchbox') as HTMLInputElement;
  fireEvent.change(search, { target: { value: '借書1' } });
  const earliest = window.location.search;
  for (let index = 2; index <= 40; index += 1) {
    fireEvent.change(search, { target: { value: `借書${index}` } });
  }
  const latest = window.location.search;
  router.search = earliest;
  view.rerender(<SearchPage />);
  expect(window.location.search).toBe(latest);
  expect(search.value).toBe('借書40');
  router.search = latest;
  view.rerender(<SearchPage />);
  expect(search.value).toBe('借書40');
});

it('publishes a completed composition without losing its draft to an earlier Router update', () => {
  router.search = '';
  const view = render(<SearchPage />);
  const search = screen.getByRole('searchbox') as HTMLInputElement;
  search.focus();
  fireEvent.change(search, { target: { value: '借' } });
  const earlier = window.location.search;
  const saved = sessionStorage.getItem(DIRECTORY_SEARCH_STORAGE_KEY);

  fireEvent.compositionStart(search);
  fireEvent.change(search, { target: { value: '借書' } });
  expect(window.location.search).toBe(earlier);
  expect(sessionStorage.getItem(DIRECTORY_SEARCH_STORAGE_KEY)).toBe(saved);
  router.search = earlier;
  view.rerender(<SearchPage />);
  expect(search.value).toBe('借書');
  fireEvent.keyDown(search, { key: 'Escape' });
  fireEvent.keyDown(search, { key: 'Enter', isComposing: true });
  fireEvent.submit(screen.getByRole('search', { name: '尋找服務' }));
  expect(search.value).toBe('借書');
  expect(document.activeElement).toBe(search);
  expect(interpretCampusRequest).not.toHaveBeenCalled();

  fireEvent.compositionEnd(search);
  expect(new URL(window.location.href).searchParams.get('q')).toBe('借書');
  expect(sessionStorage.getItem(DIRECTORY_SEARCH_STORAGE_KEY)).toContain('借書');
});

it('lets a real Back traversal to an empty directory override queued drafts and session restore', () => {
  router.search = '';
  const view = render(<SearchPage />);
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: '公車' } });
  const pending = window.location.search;
  expect(sessionStorage.getItem(DIRECTORY_SEARCH_STORAGE_KEY)).toContain('公車');
  window.history.replaceState(null, '', '/search');
  act(() => window.dispatchEvent(new PopStateEvent('popstate')));
  expect((screen.getByRole('searchbox') as HTMLInputElement).value).toBe('');

  router.search = pending;
  view.rerender(<SearchPage />);
  expect((screen.getByRole('searchbox') as HTMLInputElement).value).toBe('');
  router.search = '';
  view.rerender(<SearchPage />);
  expect(screen.getByRole('heading', { name: '服務目錄' })).toBeTruthy();
  expect(screen.getByRole('status').className).toMatch(/srOnly/);
  view.unmount();
  render(<SearchPage />);
  expect((screen.getByRole('searchbox') as HTMLInputElement).value).toBe('');
});

it.each([true, false])(
  'applies an explicit empty query without a result snapshot (router already caught up: %s)',
  (caughtUp) => {
    window.history.pushState({}, '', '/search');
    router.search = '';
    const view = render(<SearchPage />);
    const field = screen.getByRole<HTMLInputElement>('searchbox');
    fireEvent.change(field, { target: { value: '借書' } });
    expect(sessionStorage.getItem(DIRECTORY_SEARCH_STORAGE_KEY)).toContain('借書');
    if (!caughtUp) {
      router.search = window.location.search;
      view.rerender(<SearchPage />);
    }

    const state = { __NA: true };
    act(() => window.history.replaceState(state, '', '/search'));
    expect(field.value).toBe('借書');
    expect(window.history.state).not.toHaveProperty('__campusSearchResultReturn');
    Object.defineProperty(state, APP_ROUTER_SYNC_HISTORY_QUERY, { value: true });
    act(() => window.history.replaceState(state, '', '/search'));
    if (!caughtUp) {
      expect(field.value).toBe('借書');
      router.search = '';
      view.rerender(<SearchPage />);
    }

    expect(field.value).toBe('');
    expect(screen.getByRole('heading', { name: '服務目錄' })).toBeTruthy();
    expect(screen.getByRole('status').className).toMatch(/srOnly/);
    view.unmount();
    render(<SearchPage />);
    expect(screen.getByRole<HTMLInputElement>('searchbox').value).toBe('');
  },
);

it('lets a history traversal to an earlier pending query win over newer typing', () => {
  router.search = '';
  const view = render(<SearchPage />);
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: '公車' } });
  const earlier = window.location.search;
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: '借書' } });
  window.history.replaceState(null, '', '/search' + earlier);
  act(() => window.dispatchEvent(new PopStateEvent('popstate')));
  router.search = earlier;
  view.rerender(<SearchPage />);
  expect((screen.getByRole('searchbox') as HTMLInputElement).value).toBe('公車');
  expect(screen.getByRole('link', { name: /^公車/ })).toBeTruthy();
});

it('publishes filters through the Router without echoing its private history state', () => {
  const original = window.history.replaceState.bind(window.history);
  original({ __NA: true, __PRIVATE_NEXTJS_INTERNALS_TREE: ['search'] }, '', '/search');
  router.search = '';
  const history = vi
    .spyOn(window.history, 'replaceState')
    .mockImplementation((data, title, url) => {
      original(data, title, url);
      // Next skips its URL notification when a caller supplies one of its own internal entries.
      if (!data?.__NA) router.search = window.location.search;
    });
  try {
    const view = render(<SearchPage />);
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: '借書' } });
    view.rerender(<SearchPage />);
    expect(new URLSearchParams(router.search!).get('q')).toBe('借書');
    expect((screen.getByRole('searchbox') as HTMLInputElement).value).toBe('借書');
  } finally {
    history.mockRestore();
  }
});

it.each(['submit', 'button'] as const)(
  'moves to results on %s without sending typed text to AI or opening a service',
  (action) => {
    userState.uid = 'alice';
    render(<SearchPage />);
    const search = screen.getByRole('searchbox');
    fireEvent.change(search, { target: { value: '借書' } });
    search.focus();
    const address = window.location.href;
    if (action === 'submit') fireEvent.submit(screen.getByRole('search', { name: '尋找服務' }));
    else fireEvent.click(screen.getByRole('button', { name: '查看結果' }));
    expect(document.activeElement).toBe(screen.getByRole('heading', { name: '搜尋結果' }));
    expect(interpretCampusRequest).not.toHaveBeenCalled();
    expect(window.location.href).toBe(address);
  },
);

it('clears only the search phrase and returns focus to the input while keeping its category', () => {
  render(<SearchPage />);
  fireEvent.click(screen.getByRole('button', { name: '校園生活' }));
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: '借書' } });
  fireEvent.click(screen.getByRole('button', { name: '清除搜尋' }));
  expect(document.activeElement).toBe(screen.getByRole('searchbox'));
  expect((screen.getByRole('searchbox') as HTMLInputElement).value).toBe('');
  expect(screen.getByRole('button', { name: '校園生活' }).getAttribute('aria-pressed')).toBe(
    'true',
  );
  expect(new URL(window.location.href).searchParams.get('category')).toBe('campus');
  expect(new URL(window.location.href).searchParams.has('q')).toBe(false);
});

describe.each(directoryStorageFailures)('search navigation with storage %s', (failure) => {
  it.each([
    [/^圖書館/, '/library'],
    ['交給 nuni', '/ai-assistant'],
  ] as const)('follows %s', (name, path) => {
    userState.uid = 'alice';
    render(<SearchPage />);
    const storage = rejectDirectoryStorage(failure);
    try {
      fireEvent.change(screen.getByRole('searchbox', { name: '想找什麼？' }), {
        target: { value: '借書' },
      });
      const link = screen.getByRole<HTMLAnchorElement>('link', { name });
      expect(fireEvent.click(link)).toBe(true);
      expect(new URL(link.href).pathname).toBe(path);
    } finally {
      storage.mockRestore();
    }
  });
});

const replaceHistoryForTraversal = window.history.replaceState.bind(window.history);

describe('continuing a search after opening a service', () => {
  const nextState = {
    __NA: true,
    __PRIVATE_NEXTJS_INTERNALS_TREE: { tree: ['search'], renderedSearch: '' },
    unrelated: 7,
  };
  const librarySearch = '/search?campus=pu&q=%E5%80%9F%E6%9B%B8&category=campus';
  const scroll = vi.fn();
  const stopScroll = vi.fn();
  const frames = new Map<number, FrameRequestCallback>();
  let frameSequence = 0;
  let originalScroll: PropertyDescriptor | undefined;
  let originalWindowMethods: Record<string, PropertyDescriptor | undefined>;

  function nextFrame() {
    act(() => {
      const callbacks = [...frames.values()];
      frames.clear();
      callbacks.forEach((callback) => callback(performance.now()));
    });
  }

  function renderAfterFrame() {
    const view = render(<SearchPage />);
    nextFrame();
    return {
      ...view,
      rerender(ui: Parameters<typeof view.rerender>[0]) {
        view.rerender(ui);
        nextFrame();
      },
    };
  }

  function move(url: string, state: unknown = nextState) {
    window.history.replaceState(state, '', url);
  }

  function commitNavigation(url: string) {
    const entry = structuredClone(nextState);
    Object.defineProperty(entry, APP_ROUTER_HISTORY_PUSH, { value: true });
    window.history.pushState(entry, '', url);
  }

  function traverse(url: string, state: unknown) {
    replaceHistoryForTraversal(state, '', url);
    act(() => window.dispatchEvent(new PopStateEvent('popstate', { state })));
  }

  async function go(delta: number) {
    await act(async () => {
      await new Promise<void>((resolve) => {
        window.addEventListener('popstate', () => resolve(), { once: true });
        window.history.go(delta);
      });
    });
  }

  function leaveLibrary(url = librarySearch) {
    move(url);
    const view = renderAfterFrame();
    const link = screen.getByRole('link', { name: /^圖書館/ });
    fireEvent.click(link);
    const entry = window.history.state;
    view.unmount();
    commitNavigation(link.getAttribute('href')!);
    return entry;
  }

  beforeEach(() => {
    originalScroll = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollIntoView');
    Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {
      configurable: true,
      value: scroll,
    });
    scroll.mockClear();
    stopScroll.mockClear();
    frames.clear();
    frameSequence = 0;
    originalWindowMethods = Object.fromEntries(
      ['requestAnimationFrame', 'cancelAnimationFrame', 'scrollTo'].map((name) => [
        name,
        Object.getOwnPropertyDescriptor(window, name),
      ]),
    );
    Object.defineProperties(window, {
      requestAnimationFrame: {
        configurable: true,
        value: (callback: FrameRequestCallback) => {
          const id = ++frameSequence;
          frames.set(id, callback);
          return id;
        },
      },
      cancelAnimationFrame: {
        configurable: true,
        value: (id: number) => frames.delete(id),
      },
      scrollTo: { configurable: true, value: stopScroll },
    });
    traverse('/search', nextState);
  });

  afterEach(() => {
    if (originalScroll)
      Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', originalScroll);
    else Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView');
    for (const [name, descriptor] of Object.entries(originalWindowMethods)) {
      if (descriptor) Object.defineProperty(window, name, descriptor);
      else Reflect.deleteProperty(window, name);
    }
  });

  it('Back restores the original result and search filters, once, even when received while unmounted', () => {
    const entry = leaveLibrary();
    expect(entry).toMatchObject(nextState);
    replaceHistoryForTraversal(entry, '', librarySearch);
    // The Router can replace the arriving state before our popstate listener runs.
    const routerEntry = structuredClone(entry);
    Object.defineProperty(routerEntry, APP_ROUTER_HISTORY_REPLACE, { value: true });
    move(librarySearch, routerEntry);
    act(() => window.dispatchEvent(new PopStateEvent('popstate', { state: window.history.state })));
    const view = renderAfterFrame();
    const library = screen.getByRole('link', { name: /^圖書館/ });
    expect(document.activeElement).toBe(library);
    expect(scroll).toHaveBeenCalledWith({
      block: 'nearest',
      inline: 'nearest',
      behavior: 'instant',
    });
    expect((screen.getByRole('searchbox') as HTMLInputElement).value).toBe('借書');
    expect(screen.getByRole('button', { name: '校園生活' }).getAttribute('aria-pressed')).toBe(
      'true',
    );

    const search = screen.getByRole('searchbox');
    search.focus();
    view.rerender(<SearchPage />);
    expect(document.activeElement).toBe(search);
    expect(scroll).toHaveBeenCalledTimes(1);
    expect(window.history.state).toEqual(entry);
  });

  it.each([
    ['#results', true],
    ['#unrelated', false],
  ])('restores focus only for the inherited source fragment on a commit with %s', (hash, restoresFocus) => {
    const source = `${librarySearch}#results`;
    move(source);
    const view = renderAfterFrame();
    const link = screen.getByRole<HTMLAnchorElement>('link', { name: /^圖書館/ });
    const target = new URL(link.href);
    expect(target.hash).toBe('');
    fireEvent.click(link);
    const entry = window.history.state;
    view.unmount();

    expect(window.location.hash).toBe('#results');
    target.hash = hash;
    commitNavigation(target.href);
    expect(window.location.hash).toBe(hash);
    expect(window.history.state.__campusSearchHistoryEntry).toEqual(expect.any(String));
    expect(window.history.state.__campusSearchHistoryEntry).not.toBe(entry.__campusSearchHistoryEntry);

    traverse(source, entry);
    expect(window.location.hash).toBe('#results');
    expect(window.history.state).toEqual(entry);
    renderAfterFrame();
    expect((screen.getByRole('searchbox') as HTMLInputElement).value).toBe('借書');
    expect(document.activeElement === screen.getByRole('link', { name: /^圖書館/ })).toBe(restoresFocus);
  });

  it.each([
    ['#results', true],
    ['#other', false],
  ])('pairs a commit with %s against the fragment at navigation start after a copied array push', (hash, restoresFocus) => {
    move(`${librarySearch}#results`);
    const view = renderAfterFrame();
    const result = screen.getByRole<HTMLAnchorElement>('link', { name: /^圖書館/ });
    const target = new URL(result.href);
    expect(target.hash).toBe('');
    fireEvent.click(result);
    const original = window.history.state;

    window.history.pushState(Object.assign([], original), '', '#other');
    const intervening = window.history.state;
    expect(Array.isArray(intervening)).toBe(true);
    expect(intervening.__campusSearchHistoryEntry).toEqual(expect.any(String));
    expect(intervening.__campusSearchHistoryEntry).not.toBe(original.__campusSearchHistoryEntry);
    expect(intervening.__campusSearchResultReturn).toEqual(original.__campusSearchResultReturn);
    const pushedUrl = window.location.href;
    expect(window.location.hash).toBe('#other');

    target.hash = hash;
    commitNavigation(target.pathname + target.search + target.hash);
    expect(window.location.href).toBe(target.href);
    expect(window.history.state.__campusSearchHistoryEntry).toEqual(expect.any(String));
    expect(window.history.state.__campusSearchHistoryEntry).not.toBe(
      intervening.__campusSearchHistoryEntry,
    );
    view.unmount();

    traverse(pushedUrl, intervening);
    expect(window.location.href).toBe(pushedUrl);
    expect(window.history.state).toEqual(intervening);
    renderAfterFrame();
    expect(screen.getByRole<HTMLInputElement>('searchbox').value).toBe('借書');
    expect(screen.getByRole('button', { name: '校園生活' }).getAttribute('aria-pressed')).toBe(
      'true',
    );
    expect(document.activeElement === screen.getByRole('link', { name: /^圖書館/ })).toBe(restoresFocus);
  });

  it('Forward and Back can resume the same entry again without replaying it on a fresh visit', async () => {
    const entry = leaveLibrary();
    await go(-1);
    const view = renderAfterFrame();
    expect(document.activeElement).toBe(screen.getByRole('link', { name: /^圖書館/ }));
    view.unmount();
    await go(1);
    move('/library?campus=pu#information');
    await go(-1);
    const returned = renderAfterFrame();
    expect(document.activeElement).toBe(screen.getByRole('link', { name: /^圖書館/ }));
    returned.unmount();

    // Reusing the URL/history data without a traversal must not opt into restoration.
    move(librarySearch, entry);
    renderAfterFrame();
    expect(document.activeElement).not.toBe(screen.getByRole('link', { name: /^圖書館/ }));
    expect(scroll).toHaveBeenCalledTimes(2);
  });

  it('uses a same-page URL edit after restoring focus and saves the snapshot for the next Back', async () => {
    const entry = leaveLibrary();
    await go(-1);
    const view = renderAfterFrame();
    expect(document.activeElement).toBe(screen.getByRole('link', { name: /^圖書館/ }));

    router.search = window.location.search;
    const url = new URL(window.location.href);
    url.searchParams.set('q', '公車');
    act(() => window.history.replaceState(null, '', url));
    expect(window.history.state).toMatchObject({
      __campusSearchHistoryEntry: entry.__campusSearchHistoryEntry,
      __campusSearchResultReturn: entry.__campusSearchResultReturn,
    });
    view.rerender(<SearchPage />);
    expect((screen.getByRole('searchbox') as HTMLInputElement).value).toBe('借書');

    router.search = null;
    view.rerender(<SearchPage />);
    expect(new URL(window.location.href).searchParams.get('q')).toBe('公車');
    expect((screen.getByRole('searchbox') as HTMLInputElement).value).toBe('公車');
    expect(screen.getByRole('link', { name: /^公車/ })).toBeTruthy();
    expect(screen.queryByRole('link', { name: /^圖書館/ })).toBeNull();
    view.unmount();

    await go(1);
    await go(-1);
    renderAfterFrame();
    expect(window.location.href).toBe(url.href);
    expect((screen.getByRole('searchbox') as HTMLInputElement).value).toBe('借書');
    expect(document.activeElement).toBe(screen.getByRole('link', { name: /^圖書館/ }));
  });

  it('does not restore a previous result after an unrelated later visit from the same search entry', () => {
    const entry = leaveLibrary();
    traverse(librarySearch, entry);
    const view = renderAfterFrame();
    expect(document.activeElement).toBe(screen.getByRole('link', { name: /^圖書館/ }));
    view.unmount();
    // Bottom navigation away from search, then Back to the same history item.
    commitNavigation('/life');
    traverse(librarySearch, entry);
    renderAfterFrame();
    expect(document.activeElement).not.toBe(screen.getByRole('link', { name: /^圖書館/ }));
    expect(scroll).toHaveBeenCalledTimes(1);
  });

  it('uses the edited URL filters when returning from bottom navigation', async () => {
    leaveLibrary();
    await go(-1);
    const view = renderAfterFrame();
    expect(document.activeElement).toBe(screen.getByRole('link', { name: /^圖書館/ }));

    fireEvent.change(screen.getByRole('searchbox'), { target: { value: '公車' } });
    view.unmount();
    commitNavigation('/life');
    await go(-1);
    renderAfterFrame();

    expect(new URLSearchParams(window.location.search).get('q')).toBe('公車');
    expect(screen.getByRole<HTMLInputElement>('searchbox').value).toBe('公車');
    const bus = screen.getByRole('link', { name: /^公車/ });
    expect(document.activeElement).not.toBe(bus);
    expect(screen.queryByRole('link', { name: /^圖書館/ })).toBeNull();
    expect(scroll).toHaveBeenCalledTimes(1);
  });

  it('does not restore after a later departure that shares the remembered result path', () => {
    const entry = leaveLibrary();
    traverse(librarySearch, entry);
    const view = renderAfterFrame();
    const library = screen.getByRole('link', { name: /^圖書館/ });
    expect(document.activeElement).toBe(library);
    const href = library.getAttribute('href')!;
    view.unmount();
    // Bottom navigation can land on the same path as the remembered result.
    commitNavigation(href);
    traverse(librarySearch, entry);
    renderAfterFrame();
    expect(document.activeElement).not.toBe(screen.getByRole('link', { name: /^圖書館/ }));
    expect(scroll).toHaveBeenCalledTimes(1);
  });

  it('does not let bottom navigation claim an uncommitted result with the same destination', async () => {
    move('/search?q=課表');
    const view = render(
      <>
        <SearchPage />
        <nav aria-label="主要導覽">
          <Link href="/timetable">課務</Link>
        </nav>
      </>,
    );
    nextFrame();
    const result = screen.getByRole('link', { name: /^課表/ });
    expect(result.getAttribute('href')).toBe('/timetable');
    fireEvent.click(result);
    expect(window.location.pathname).toBe('/search');
    expect(window.history.state).toHaveProperty('__campusSearchResultReturn.href', '/timetable');
    const bottomLink = screen.getByRole('link', { name: '課務' });
    expect(bottomLink.getAttribute('href')).toBe(result.getAttribute('href'));
    fireEvent.click(bottomLink);
    commitNavigation('/timetable');
    view.unmount();

    await go(-1);
    renderAfterFrame();
    expect(document.activeElement).not.toBe(screen.getByRole('link', { name: /^課表/ }));
    expect(scroll).not.toHaveBeenCalled();
  });

  it.each(['router wrapper', 'deep clone'] as const)(
    'does not pair a result with an application push using router metadata from %s',
    async (source) => {
      move(librarySearch);
      const view = renderAfterFrame();
      const trackedPush = window.history.pushState.bind(window.history);
      const appRouterPush = vi
        .spyOn(window.history, 'pushState')
        .mockImplementation((data, unused, url) => {
          // On direct load the router can wrap the tracker and fill in its metadata first.
          const nextData = data ?? {
            __NA: window.history.state.__NA,
            __PRIVATE_NEXTJS_INTERNALS_TREE: window.history.state.__PRIVATE_NEXTJS_INTERNALS_TREE,
          };
          trackedPush(nextData, unused, url);
        });
      try {
        const result = screen.getByRole('link', { name: /^圖書館/ });
        fireEvent.click(result);
        expect(window.history.state).toHaveProperty('__campusSearchResultReturn');
        const href = result.getAttribute('href')!;
        const data =
          source === 'deep clone'
            ? {
                __NA: true,
                __PRIVATE_NEXTJS_INTERNALS_TREE: structuredClone(
                  window.history.state.__PRIVATE_NEXTJS_INTERNALS_TREE,
                ),
              }
            : null;
        window.history.pushState(data, '', href);
        expect(window.location.pathname).toBe('/library');
      } finally {
        appRouterPush.mockRestore();
      }
      view.unmount();

      await go(-1);
      expect(window.location.pathname).toBe('/search');
      renderAfterFrame();
      expect(document.activeElement).not.toBe(screen.getByRole('link', { name: /^圖書館/ }));
      expect(scroll).not.toHaveBeenCalled();
    },
  );

  it.each([
    ['?campus=pu&q=公車', 'record'],
    ['#results', 'record'],
    ['?campus=pu&q=公車', 'array'],
    ['?campus=pu&q=公車', 'copied array'],
  ])(
    'restores the clicked result when a same-page application push (%s, %s) precedes the Router commit',
    async (url, shape) => {
      move(librarySearch);
      const view = renderAfterFrame();
      const result = screen.getByRole('link', { name: /^圖書館/ });
      const href = result.getAttribute('href')!;
      fireEvent.click(result);
      const original = window.history.state;

      const isArray = shape !== 'record';
      const data = shape === 'copied array'
        ? Object.assign([], original)
        : Object.assign(isArray ? ['compact'] : {}, {
            __NA: true,
            __PRIVATE_NEXTJS_INTERNALS_TREE: structuredClone(original.__PRIVATE_NEXTJS_INTERNALS_TREE),
          });
      window.history.pushState(data, '', url);
      const intervening = window.history.state;
      expect(intervening.__campusSearchHistoryEntry).toEqual(expect.any(String));
      expect(intervening.__campusSearchHistoryEntry).not.toBe(original.__campusSearchHistoryEntry);
      expect(intervening.__campusSearchResultReturn).toEqual(original.__campusSearchResultReturn);
      if (isArray) {
        expect(Array.isArray(intervening)).toBe(true);
        expect(intervening).toHaveLength(shape === 'copied array' ? 0 : 1);
        if (shape === 'array') expect(intervening[0]).toBe('compact');
      }
      expect(scroll).not.toHaveBeenCalled();
      const pushedUrl = window.location.href;
      commitNavigation(href);
      expect(window.location.pathname).toBe('/library');
      view.unmount();

      await go(-1);
      expect(window.location.href).toBe(pushedUrl);
      expect(window.history.state.__campusSearchHistoryEntry).toBe(
        intervening.__campusSearchHistoryEntry,
      );
      const returned = renderAfterFrame();
      expect((screen.getByRole('searchbox') as HTMLInputElement).value).toBe('借書');
      expect(document.activeElement).toBe(screen.getByRole('link', { name: /^圖書館/ }));
      expect(scroll).toHaveBeenCalledTimes(1);
      if (isArray) {
        router.search = window.location.search;
        const routerEntry = structuredClone(nextState);
        Object.defineProperty(routerEntry, APP_ROUTER_HISTORY_REPLACE, { value: true });
        act(() => move(pushedUrl, routerEntry));
        const search = screen.getByRole<HTMLInputElement>('searchbox');
        expect(search.value).toBe('借書');
        if (shape === 'copied array') {
          // The restored filters already differ from the URL before composition.
          fireEvent.compositionStart(search);
          fireEvent.change(search, { target: { value: '圖' } });
          expect(search.value).toBe('圖');
        }
        act(() => window.history.replaceState(null, '', pushedUrl));
        expect(window.location.href).toBe(pushedUrl);
        expect(window.history.state).toMatchObject({
          __campusSearchHistoryEntry: intervening.__campusSearchHistoryEntry,
          __campusSearchResultReturn: intervening.__campusSearchResultReturn,
        });
        expect(search.value).toBe('公車');
        if (shape === 'copied array') {
          fireEvent.compositionEnd(search, { data: '圖' });
          expect(search.value).toBe('公車');
          expect(window.location.href).toBe(pushedUrl);
        }
        expect(screen.getByRole('link', { name: /^公車/ })).toBeTruthy();
        expect(screen.queryByRole('link', { name: /^圖書館/ })).toBeNull();
        router.search = null;
      }
      returned.unmount();

      if (isArray) {
        await go(1);
        expect(window.location.pathname).toBe('/library');
        await go(-1);
        const restored = renderAfterFrame();
        expect(screen.getByRole<HTMLInputElement>('searchbox').value).toBe('借書');
        expect(document.activeElement).toBe(screen.getByRole('link', { name: /^圖書館/ }));
        restored.unmount();
      }

      await go(-1);
      expect(window.location.pathname + window.location.search).toBe(librarySearch);
      expect(window.history.state).toEqual(original);
      renderAfterFrame();
      expect((screen.getByRole('searchbox') as HTMLInputElement).value).toBe('借書');
      expect(document.activeElement).not.toBe(screen.getByRole('link', { name: /^圖書館/ }));
      expect(scroll).toHaveBeenCalledTimes(isArray ? 2 : 1);
    },
  );

  it('applies an opted-in fragment replacement once Next catches up with the search query', async () => {
    const entry = leaveLibrary();
    await go(-1);
    router.search = window.location.search;
    const view = renderAfterFrame();
    const field = screen.getByRole<HTMLInputElement>('searchbox');

    act(() => move('?campus=pu&q=公車', window.history.state));
    expect(field.value).toBe('借書');
    const state = { ...window.history.state };
    Object.defineProperty(state, APP_ROUTER_SYNC_HISTORY_QUERY, { value: true });
    act(() => move('#results', state));
    expect(field.value).toBe('借書');

    router.search = window.location.search;
    view.rerender(<SearchPage />);
    expect(field.value).toBe('公車');
    expect(screen.getByRole('link', { name: /^公車/ })).toBeTruthy();
    expect(sessionStorage.getItem(DIRECTORY_SEARCH_STORAGE_KEY)).toContain('公車');
    expect(window.history.state).toMatchObject({
      __campusSearchHistoryEntry: entry.__campusSearchHistoryEntry,
      __campusSearchResultReturn: entry.__campusSearchResultReturn,
    });
  });

  it('keeps an IME draft through a fragment replacement and restores the saved search on the next Back', async () => {
    const entry = leaveLibrary();
    await go(-1);
    const returned = renderAfterFrame();
    const search = screen.getByRole<HTMLInputElement>('searchbox');
    expect(search.value).toBe('借書');
    expect(document.activeElement).toBe(screen.getByRole('link', { name: /^圖書館/ }));

    fireEvent.compositionStart(search);
    fireEvent.change(search, { target: { value: '公' } });
    act(() => move('#results', new Map([['view', 'compact']])));
    expect(window.location.hash).toBe('#results');
    expect(new URLSearchParams(window.location.search).get('q')).toBe('借書');
    expect(search.value).toBe('公');
    expect(window.history.state).toMatchObject({
      __campusSearchHistoryEntry: entry.__campusSearchHistoryEntry,
      __campusSearchResultReturn: entry.__campusSearchResultReturn,
    });

    fireEvent.compositionEnd(search);
    expect(new URLSearchParams(window.location.search).get('q')).toBe('公');
    expect(window.location.hash).toBe('#results');
    returned.unmount();

    await go(1);
    expect(window.location.pathname).toBe('/library');
    await go(-1);
    renderAfterFrame();
    expect(screen.getByRole<HTMLInputElement>('searchbox').value).toBe('借書');
    expect(document.activeElement).toBe(screen.getByRole('link', { name: /^圖書館/ }));
  });

  it('keeps an IME draft through native Next replacements of the current URL, fragment, and equivalent query', async () => {
    const entry = leaveLibrary();
    await go(-1);
    renderAfterFrame();
    act(() => move('?campus=pu&q=借書%20時間#results'));
    const href = window.location.href;
    const queryString = new URLSearchParams(window.location.search).toString();
    const search = screen.getByRole<HTMLInputElement>('searchbox');
    expect(search.value).toBe('借書 時間');

    fireEvent.compositionStart(search);
    fireEvent.change(search, { target: { value: '公' } });
    expect(window.history.state.__NA).toBe(true);
    act(() => window.history.replaceState(window.history.state, '', '#results'));
    expect(window.location.href).toBe(href);
    expect(search.value).toBe('公');

    act(() => window.history.replaceState(window.history.state, '', href));
    expect(window.location.href).toBe(href);
    expect(search.value).toBe('公');

    const reencodedHref = href.replaceAll('%20', '+');
    expect(reencodedHref).not.toBe(href);
    act(() => window.history.replaceState(window.history.state, '', reencodedHref));
    expect(window.location.href).toBe(reencodedHref);
    expect(new URLSearchParams(window.location.search).toString()).toBe(queryString);
    expect(search.value).toBe('公');

    act(() => window.history.replaceState(null, '', reencodedHref));
    expect(window.location.href).toBe(reencodedHref);
    expect(search.value).toBe('公');
    expect(window.history.state).toMatchObject({
      __campusSearchHistoryEntry: entry.__campusSearchHistoryEntry,
      __campusSearchResultReturn: entry.__campusSearchResultReturn,
    });
    fireEvent.compositionEnd(search);
    expect(new URLSearchParams(window.location.search).get('q')).toBe('公');
  });

  it('assigns a history key when replacing a keyless initial search with another page', () => {
    renderAfterFrame();
    expect(window.location.pathname).toBe('/search');
    expect(window.history.state).not.toHaveProperty('__campusSearchHistoryEntry');
    expect(window.history.state).not.toHaveProperty('__campusSearchResultReturn');

    act(() => window.history.replaceState(null, '', '/library'));
    expect(window.location.pathname).toBe('/library');
    expect(window.history.state).toHaveProperty('__campusSearchHistoryEntry', expect.any(String));
    expect(window.history.state).not.toHaveProperty('__campusSearchResultReturn');
  });

  it.each(['map', 'array'] as const)(
    'restores focus after a same-page replace with a fresh %s',
    async (shape) => {
      leaveLibrary();
      const destinationKey = window.history.state.__campusSearchHistoryEntry;
      expect(destinationKey).toEqual(expect.any(String));
      const state = shape === 'map' ? new Map([['view', 'compact']]) : ['compact'];
      move('?view=compact#results', state);
      expect(window.location.search).toBe('?view=compact');
      expect(window.location.hash).toBe('#results');
      expect(window.history.state.__campusSearchHistoryEntry).toBe(destinationKey);
      if (shape === 'map') {
        expect(window.history.state.__campusSearchHistoryPayload).toEqual(state);
      } else {
        expect(Array.isArray(window.history.state)).toBe(true);
        expect(window.history.state[0]).toBe('compact');
      }

      await go(-1);
      expect(window.location.pathname).toBe('/search');
      renderAfterFrame();
      expect(document.activeElement).toBe(screen.getByRole('link', { name: /^圖書館/ }));
      expect(scroll).toHaveBeenCalledTimes(1);
    },
  );

  it.each([
    ['map', '?campus=pu&view=compact#results'],
    ['array', '?campus=pu&view=compact'],
    ['map', '#results'],
    ['array', '#results'],
  ] as const)(
    'restores focus and saved filters after replacing the search entry with a fresh %s (%s)',
    async (shape, url) => {
      move('/search?campus=pu');
      const draft = renderAfterFrame();
      fireEvent.change(screen.getByRole('searchbox'), { target: { value: '公車' } });
      expect(sessionStorage.getItem(DIRECTORY_SEARCH_STORAGE_KEY)).toContain('公車');
      draft.unmount();

      const entry = leaveLibrary();
      await go(-1);
      const firstReturn = renderAfterFrame();
      expect(document.activeElement).toBe(screen.getByRole('link', { name: /^圖書館/ }));
      firstReturn.unmount();

      const state = shape === 'map' ? new Map([['view', 'compact']]) : ['compact'];
      move(url, state);
      expect(window.history.state.__campusSearchHistoryEntry).toBe(
        entry.__campusSearchHistoryEntry,
      );
      expect(window.history.state.__campusSearchResultReturn).toEqual(
        entry.__campusSearchResultReturn,
      );

      await go(1);
      expect(window.location.pathname).toBe('/library');
      await go(-1);
      expect(window.location.href).toBe(
        new URL(url, new URL(librarySearch, window.location.origin)).href,
      );
      const returned = renderAfterFrame();
      expect((screen.getByRole('searchbox') as HTMLInputElement).value).toBe('借書');
      expect(screen.getByRole('button', { name: '校園生活' }).getAttribute('aria-pressed')).toBe(
        'true',
      );
      expect(document.activeElement).toBe(screen.getByRole('link', { name: /^圖書館/ }));
      expect(scroll).toHaveBeenCalledTimes(2);
      returned.unmount();

      await go(1);
      await go(-1);
      fireEvent.wheel(window);
      renderAfterFrame();
      expect((screen.getByRole('searchbox') as HTMLInputElement).value).toBe('借書');
      expect(scroll).toHaveBeenCalledTimes(2);
    },
  );

  it('does not restore from a destination entry replaced with an unrelated page', async () => {
    leaveLibrary();
    const destinationKey = window.history.state.__campusSearchHistoryEntry;
    expect(destinationKey).toEqual(expect.any(String));
    move('/life', window.history.state);
    expect(window.location.pathname).toBe('/life');
    expect(window.history.state.__campusSearchHistoryEntry).not.toBe(destinationKey);

    await go(-1);
    expect(window.location.pathname).toBe('/search');
    renderAfterFrame();
    expect(document.activeElement).not.toBe(screen.getByRole('link', { name: /^圖書館/ }));
    expect(scroll).not.toHaveBeenCalled();
  });

  it('invalidates the search entry when replacing it with another page and back', async () => {
    const entry = leaveLibrary();
    await go(-1);
    move('/life', window.history.state);
    expect(window.history.state.__campusSearchHistoryEntry).not.toBe(entry.__campusSearchHistoryEntry);
    expect(window.history.state).not.toHaveProperty('__campusSearchResultReturn');
    move(librarySearch, window.history.state);
    expect(window.history.state.__campusSearchHistoryEntry).not.toBe(entry.__campusSearchHistoryEntry);
    expect(window.history.state).not.toHaveProperty('__campusSearchResultReturn');

    await go(1);
    expect(window.location.pathname).toBe('/library');
    await go(-1);
    renderAfterFrame();
    expect(document.activeElement).not.toBe(screen.getByRole('link', { name: /^圖書館/ }));
    expect(scroll).not.toHaveBeenCalled();
  });

  it.each(['object', 'array', 'map'] as const)(
    'removes the original search identity from a subclass of %s on Back/Forward',
    async (shape) => {
      class CopiedHistoryState {}
      class CopiedArrayHistoryState extends Array<string> {}
      class CopiedMapHistoryState extends Map<string, number> {}
      const entry = leaveLibrary();
      const destination = window.history.state;
      const payload = {
        object: new CopiedHistoryState(),
        array: new CopiedArrayHistoryState('payload'),
        map: new CopiedMapHistoryState([['payload', 1]]),
      };
      const copy = Object.assign(payload[shape], entry);
      window.history.pushState(copy, '', librarySearch);
      await go(-1);
      expect(window.location.pathname).toBe('/library');
      expect(window.history.state).toEqual(destination);
      await go(1);

      renderAfterFrame();
      expect(document.activeElement).not.toBe(screen.getByRole('link', { name: /^圖書館/ }));
      expect(scroll).not.toHaveBeenCalled();
      if (shape === 'map') {
        expect(window.history.state.__campusSearchHistoryPayload).toEqual(new Map([['payload', 1]]));
        expect(window.history.state.__PRIVATE_NEXTJS_INTERNALS_TREE).toEqual(
          entry.__PRIVATE_NEXTJS_INTERNALS_TREE,
        );
      } else {
        expect(window.history.state.unrelated).toBe(7);
      }
      expect(window.history.state.__campusSearchHistoryEntry).toEqual(expect.any(String));
      expect(window.history.state.__campusSearchHistoryEntry).not.toBe(
        entry.__campusSearchHistoryEntry,
      );
      expect(window.history.state).not.toHaveProperty('__campusSearchResultReturn');
      if (shape === 'array') {
        expect(Array.isArray(window.history.state)).toBe(true);
        expect(window.history.state[0]).toBe('payload');
      }
    },
  );

  it('preserves an unkeyed Map when writing the first return snapshot', async () => {
    move(librarySearch);
    const view = renderAfterFrame();
    const payload = new Map([['view', { mode: 'compact' }]]);
    act(() => window.history.replaceState(payload, '', librarySearch));
    expect(window.history.state).toEqual(payload);
    expect(window.history.state).not.toHaveProperty('__campusSearchHistoryEntry');

    const link = screen.getByRole('link', { name: /^圖書館/ });
    fireEvent.click(link);
    const entry = window.history.state;
    expect(entry.__campusSearchHistoryEntry).toEqual(expect.any(String));
    expect(entry.__campusSearchHistoryPayload).toEqual(payload);
    view.unmount();
    commitNavigation(link.getAttribute('href')!);

    await go(-1);
    renderAfterFrame();
    expect(window.history.state).toMatchObject(entry);
    expect(window.history.state.__campusSearchHistoryPayload.get('view')).toEqual({
      mode: 'compact',
    });
    expect(screen.getByRole<HTMLInputElement>('searchbox').value).toBe('借書');
    expect(document.activeElement).toBe(screen.getByRole('link', { name: /^圖書館/ }));
  });

  it('does not pass cached Next fields from a native Map to an application push', () => {
    renderAfterFrame();
    const payload = new Map([['view', 'compact']]);
    act(() => window.history.replaceState(payload, ''));
    expect(window.history.state).toBe(payload);

    act(() => window.history.pushState({}, '', '?q=公車'));
    expect(new URLSearchParams(window.location.search).get('q')).toBe('公車');
    // The real Next wrapper uses __NA to bypass URL synchronization.
    expect(window.history.state).toEqual({
      __campusSearchHistoryEntry: expect.any(String),
    });
  });

  it.each(['map', 'array'] as const)(
    'preserves the same entry’s return through mounted campus replacements with a fresh %s',
    async (shape) => {
      selection.current = {
        selectedSchool: { id: 'pu', code: 'PU' },
        loading: false,
        catalogStatus: 'ready',
      };
      const entry = leaveLibrary();
      await go(-1);
      const view = renderAfterFrame();
      expect(screen.getByRole<HTMLInputElement>('searchbox').value).toBe('借書');
      expect(document.activeElement).toBe(screen.getByRole('link', { name: /^圖書館/ }));

      for (const campus of ['nthu', 'pu']) {
        selection.current.loading = true;
        const state = shape === 'map' ? new Map([['campus', campus]]) : [campus];
        act(() => move(`?campus=${campus}&q=公車&category=campus`, state));
        view.rerender(<SearchPage />);
        selection.current.selectedSchool = { id: campus, code: campus.toUpperCase() };
        selection.current.loading = false;
        view.rerender(<SearchPage />);
        expect(screen.getByRole<HTMLInputElement>('searchbox').value).toBe('');
        expect(window.location.search).toBe(`?campus=${campus}`);
        expect(window.history.state).toMatchObject({
          __campusSearchHistoryEntry: entry.__campusSearchHistoryEntry,
          __campusSearchResultReturn: entry.__campusSearchResultReturn,
        });
        expect(scroll).toHaveBeenCalledTimes(1);
      }
      view.unmount();

      await go(1);
      expect(window.location.pathname).toBe('/library');
      await go(-1);
      expect(window.location.search).toBe('?campus=pu');
      renderAfterFrame();
      expect(screen.getByRole<HTMLInputElement>('searchbox').value).toBe('借書');
      expect(screen.getByRole('button', { name: '校園生活' }).getAttribute('aria-pressed')).toBe(
        'true',
      );
      expect(document.activeElement).toBe(screen.getByRole('link', { name: /^圖書館/ }));
      expect(scroll).toHaveBeenCalledTimes(2);
    },
  );

  it('keeps an earlier campus return armed after an unrelated cross-campus traversal', async () => {
    const entry = leaveLibrary();
    commitNavigation('/search?campus=nthu&q=公車');
    router.search = window.location.search;
    const later = renderAfterFrame();
    expect((screen.getByRole('searchbox') as HTMLInputElement).value).toBe('公車');

    await go(-2);
    expect(scroll).not.toHaveBeenCalled();
    router.search = null;
    later.rerender(<SearchPage />);
    expect(window.location.search).toBe(new URL(librarySearch, window.location.origin).search);
    expect((screen.getByRole('searchbox') as HTMLInputElement).value).toBe('借書');
    expect(document.activeElement).not.toBe(screen.getByRole('link', { name: /^圖書館/ }));
    expect(scroll).not.toHaveBeenCalled();
    expect(window.history.state).toEqual(entry);
    later.unmount();

    await go(1);
    expect(window.location.pathname).toBe('/library');
    await go(-1);
    renderAfterFrame();
    expect(document.activeElement).toBe(screen.getByRole('link', { name: /^圖書館/ }));
    expect(scroll).toHaveBeenCalledTimes(1);
  });

  it('still restores an earlier search entry after a later search has been resumed', () => {
    const first = leaveLibrary();
    const firstDestination = window.history.state;
    const laterSearch = '/search?campus=pu&q=%E5%9C%96%E6%9B%B8%E9%A4%A8';
    commitNavigation(laterSearch);
    const laterView = renderAfterFrame();
    fireEvent.click(screen.getByRole('link', { name: /^圖書館/ }));
    const second = window.history.state;
    laterView.unmount();
    commitNavigation('/library?campus=pu');
    traverse(laterSearch, second);
    const resumed = renderAfterFrame();
    expect(document.activeElement).toBe(screen.getByRole('link', { name: /^圖書館/ }));
    resumed.unmount();
    traverse('/library?campus=pu', firstDestination);
    traverse(librarySearch, first);
    renderAfterFrame();
    expect(document.activeElement).toBe(screen.getByRole('link', { name: /^圖書館/ }));
    expect(scroll).toHaveBeenCalledTimes(2);
  });

  it('does not restore onto a copied history state while a return is still pending', () => {
    const entry = leaveLibrary();
    userState.loading = true;
    traverse(librarySearch, entry);
    const view = renderAfterFrame();
    expect(scroll).not.toHaveBeenCalled();
    window.history.pushState(entry, '', librarySearch);
    userState.loading = false;
    view.rerender(<SearchPage />);
    expect(document.activeElement).not.toBe(screen.getByRole('link', { name: /^圖書館/ }));
    expect(scroll).not.toHaveBeenCalled();
  });

  it('does not restore when Back and Forward revisit copies of the pending search entry', async () => {
    const entry = leaveLibrary();
    await go(-1);
    userState.loading = true;
    const view = renderAfterFrame();
    expect(scroll).not.toHaveBeenCalled();
    window.history.pushState(entry, '', librarySearch);
    window.history.pushState(entry, '', librarySearch);
    view.unmount();

    userState.loading = false;
    await go(-1);
    const copied = renderAfterFrame();
    expect(document.activeElement).not.toBe(screen.getByRole('link', { name: /^圖書館/ }));
    expect(scroll).not.toHaveBeenCalled();
    copied.unmount();
    await go(1);
    renderAfterFrame();
    expect(document.activeElement).not.toBe(screen.getByRole('link', { name: /^圖書館/ }));
    expect(scroll).not.toHaveBeenCalled();
  });

  it.each(['home', 'bottom navigation', 'same destination URL'] as const)(
    'rejects a traversal from %s into the armed search entry',
    async (origin) => {
      move('/');
      commitNavigation(librarySearch);
      leaveLibrary();
      if (origin === 'home') {
        await go(-2);
        expect(window.location.pathname).toBe('/');
        await go(1);
      } else {
        const url = origin === 'bottom navigation' ? '/life' : '/library?campus=pu';
        window.history.pushState(window.history.state, '', url);
        await go(-2);
      }
      expect(window.location.pathname).toBe('/search');
      const unrelated = renderAfterFrame();
      expect(document.activeElement).not.toBe(screen.getByRole('link', { name: /^圖書館/ }));
      expect(scroll).not.toHaveBeenCalled();
      unrelated.unmount();

      await go(1);
      await go(-1);
      renderAfterFrame();
      expect(document.activeElement).toBe(screen.getByRole('link', { name: /^圖書館/ }));
      expect(scroll).toHaveBeenCalledTimes(1);
    },
  );

  it('restores an earlier unfiltered entry over the later search draft after remounting', async () => {
    move('/');
    commitNavigation('/search');
    const earlier = renderAfterFrame();
    const library = screen.getByRole('link', { name: /^圖書館/ });
    const destination = library.getAttribute('href')!;
    fireEvent.click(library);
    earlier.unmount();
    commitNavigation(destination);

    commitNavigation('/search');
    const later = renderAfterFrame();
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: '公車' } });
    expect(sessionStorage.getItem(DIRECTORY_SEARCH_STORAGE_KEY)).toContain('公車');
    later.unmount();

    await go(-1);
    expect(window.location.pathname).toBe('/library');
    await go(-1);
    expect(window.location.search).toBe('');
    renderAfterFrame();
    expect((screen.getByRole('searchbox') as HTMLInputElement).value).toBe('');
    expect(document.activeElement).toBe(screen.getByRole('link', { name: /^圖書館/ }));
    expect(scroll).toHaveBeenCalledTimes(1);
  });

  it('restores the earlier entry filters when jumping back from a different service', async () => {
    move('/');
    commitNavigation('/search');
    leaveLibrary('/search');

    commitNavigation('/search');
    const later = renderAfterFrame();
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: '公車' } });
    const bus = screen.getByRole('link', { name: /^公車/ });
    const destination = bus.getAttribute('href')!;
    fireEvent.click(bus);
    expect(sessionStorage.getItem(DIRECTORY_SEARCH_STORAGE_KEY)).toContain('公車');
    later.unmount();
    commitNavigation(destination);

    await go(-3);
    expect(window.location.pathname).toBe('/search');
    expect(window.location.search).toBe('');
    renderAfterFrame();
    expect((screen.getByRole('searchbox') as HTMLInputElement).value).toBe('');
    expect(document.activeElement).not.toBe(screen.getByRole('link', { name: /^圖書館/ }));
    expect(scroll).not.toHaveBeenCalled();
  });

  it('opens both enclosing disclosures and resumes the exact secondary service', () => {
    move('/search?campus=pu');
    const view = renderAfterFrame();
    fireEvent.click(screen.getByText(/更多學習與課務服務/));
    fireEvent.click(screen.getByLabelText('成績的相關服務'));
    fireEvent.click(screen.getByLabelText('課程與作業的相關服務'));
    fireEvent.click(screen.getByRole('link', { name: /^成績回饋/ }));
    const entry = window.history.state;
    view.unmount();
    commitNavigation('/grades?tab=feedback&campus=pu');
    traverse('/search?campus=pu', entry);
    renderAfterFrame();
    const feedback = screen.getByRole('link', { name: /^成績回饋/ });
    const family = feedback.closest('details')!;
    expect(family.open).toBe(true);
    expect(family.parentElement!.closest('details')!.open).toBe(true);
    expect(
      screen.getByLabelText('課程與作業的相關服務').parentElement!.getAttribute('open'),
    ).not.toBeNull();
    expect(document.activeElement).toBe(feedback);
  });

  it('restores an available recommendation without resending the request to AI', () => {
    userState.uid = 'alice';
    const url = '/search?campus=pu&q=' + encodeURIComponent('今天要上什麼課？');
    move(url);
    const view = renderAfterFrame();
    const recommendations = screen.getByRole('region', { name: '根據需求推薦的服務' });
    const link = within(recommendations).getAllByRole('link')[0];
    const href = link.getAttribute('href')!;
    fireEvent.click(link);
    const entry = window.history.state;
    view.unmount();
    commitNavigation(href);
    traverse(url, entry);
    renderAfterFrame();
    const resumed = within(screen.getByRole('region', { name: '根據需求推薦的服務' }))
      .getAllByRole('link')
      .find((item) => item.getAttribute('href') === href);
    expect(document.activeElement).toBe(resumed);
    expect(interpretCampusRequest).not.toHaveBeenCalled();
  });

  it('resumes at results when a request-only AI recommendation is gone, without retaining its private preview', async () => {
    userState.uid = 'alice';
    vi.mocked(interpretCampusRequest).mockResolvedValue({
      status: 'understood',
      source: 'model',
      summary: '查看本學期',
      destinations: ['/grades'],
      clarifyingQuestion: null,
      previews: [
        {
          destination: '/grades',
          status: 'available',
          source: 'campus-platform',
          message: '個人成績摘要',
          items: [],
        },
      ],
    });
    const url = '/search?campus=pu&q=' + encodeURIComponent('這學期表現怎樣');
    move(url);
    const view = renderAfterFrame();
    fireEvent.click(screen.getByRole('button', { name: '找相關服務' }));
    fireEvent.click(await screen.findByRole('link', { name: /個人成績摘要/ }));
    const entry = window.history.state;
    expect(JSON.stringify(entry)).not.toContain('個人成績摘要');
    expect(sessionStorage.getItem(DIRECTORY_SEARCH_STORAGE_KEY)).not.toContain('個人成績摘要');
    view.unmount();
    commitNavigation('/grades?tab=semester&campus=pu');
    traverse(url, entry);
    renderAfterFrame();
    expect(document.activeElement).toBe(screen.getByRole('heading', { name: '搜尋結果' }));
    expect(screen.queryByText('個人成績摘要')).toBeNull();
    expect(interpretCampusRequest).toHaveBeenCalledTimes(1);
  });

  it('returns to the assistant handoff without sending the preserved question', () => {
    userState.uid = 'alice';
    move(librarySearch);
    const view = renderAfterFrame();
    const link = screen.getByRole('link', { name: '交給 nuni' });
    const destination = link.getAttribute('href')!;
    fireEvent.click(link);
    const entry = window.history.state;
    view.unmount();
    commitNavigation(destination);
    traverse(librarySearch, entry);
    renderAfterFrame();
    expect(document.activeElement).toBe(screen.getByRole('link', { name: '交給 nuni' }));
    expect(interpretCampusRequest).not.toHaveBeenCalled();
  });

  it('waits for the Router URL and rendered results to agree before restoring', () => {
    const entry = leaveLibrary();
    traverse(librarySearch, entry);
    router.search = '?campus=pu&q=%E5%85%AC%E8%BB%8A';
    const view = renderAfterFrame();
    expect(scroll).not.toHaveBeenCalled();
    router.search = new URL(librarySearch, window.location.origin).search;
    view.rerender(<SearchPage />);
    expect(document.activeElement).toBe(screen.getByRole('link', { name: /^圖書館/ }));
    expect(scroll).toHaveBeenCalledTimes(1);
  });

  it.each(['pointer', 'keyboard', 'scroll', 'focus'] as const)(
    'does not take focus after a person continues by %s while the Router catches up',
    (interaction) => {
      const entry = leaveLibrary();
      traverse(librarySearch, entry);
      router.search = '?campus=pu';
      const view = renderAfterFrame();
      const search = screen.getByRole('searchbox');
      if (interaction === 'pointer') fireEvent.pointerDown(search);
      if (interaction === 'keyboard') fireEvent.keyDown(search, { key: 'Tab' });
      if (interaction === 'scroll') fireEvent.wheel(window);
      if (interaction === 'focus') search.focus();
      router.search = new URL(librarySearch, window.location.origin).search;
      view.rerender(<SearchPage />);
      expect(document.activeElement).not.toBe(screen.getByRole('link', { name: /^圖書館/ }));
      expect(scroll).not.toHaveBeenCalled();
    },
  );

  it('respects interaction before the search page remounts', () => {
    const entry = leaveLibrary();
    traverse(librarySearch, entry);
    fireEvent.touchStart(window);
    renderAfterFrame();
    expect(scroll).not.toHaveBeenCalled();
  });

  it('waits for the same account to resolve and discards a return into a different account', () => {
    userState.uid = 'alice';
    const entry = leaveLibrary();
    const destination = window.history.state;
    traverse(librarySearch, entry);
    userState.loading = true;
    const view = renderAfterFrame();
    expect(scroll).not.toHaveBeenCalled();
    userState.loading = false;
    view.rerender(<SearchPage />);
    expect(document.activeElement).toBe(screen.getByRole('link', { name: /^圖書館/ }));
    view.unmount();

    traverse('/library?campus=pu', destination);
    traverse(librarySearch, entry);
    userState.uid = 'bob';
    renderAfterFrame();
    expect(document.activeElement).not.toBe(screen.getByRole('link', { name: /^圖書館/ }));
    expect(scroll).toHaveBeenCalledTimes(1);
  });

  it('does not restore after the resolved campus changes even when the search URL is unchanged', () => {
    selection.current = {
      selectedSchool: { id: 'pu', code: 'PU' },
      loading: false,
      catalogStatus: 'ready',
    };
    move('/search?q=%E5%80%9F%E6%9B%B8');
    const view = renderAfterFrame();
    fireEvent.click(screen.getByRole('link', { name: /^圖書館/ }));
    const entry = window.history.state;
    view.unmount();
    commitNavigation('/library?campus=pu');
    selection.current = {
      selectedSchool: { id: 'nthu', code: 'NTHU' },
      loading: false,
      catalogStatus: 'ready',
    };
    traverse('/search?q=%E5%80%9F%E6%9B%B8', entry);
    renderAfterFrame();
    expect(screen.getByRole('link', { name: /^圖書館/ }).getAttribute('href')).toContain(
      'campus=nthu',
    );
    expect(scroll).not.toHaveBeenCalled();
  });

  it('waits for the same campus to finish resolving before moving focus', () => {
    selection.current = {
      selectedSchool: { id: 'pu', code: 'PU' },
      loading: false,
      catalogStatus: 'ready',
    };
    const entry = leaveLibrary();
    traverse(librarySearch, entry);
    selection.current.loading = true;
    const view = renderAfterFrame();
    expect(scroll).not.toHaveBeenCalled();
    selection.current.loading = false;
    view.rerender(<SearchPage />);
    expect(document.activeElement).toBe(screen.getByRole('link', { name: /^圖書館/ }));
  });

  it.each(['error', 'signing-out', 'different session'] as const)(
    'does not restore across an unavailable or replaced platform session: %s',
    (state) => {
      userState.platform = true;
      const entry = leaveLibrary();
      traverse(librarySearch, entry);
      userState.platformLoading = true;
      const view = renderAfterFrame();
      expect(scroll).not.toHaveBeenCalled();
      userState.platformLoading = false;
      if (state === 'error') userState.platformError = 'Session unavailable';
      if (state === 'signing-out') userState.pendingLogout = true;
      if (state === 'different session') userState.context = 'different-context';
      view.rerender(<SearchPage />);
      expect(scroll).not.toHaveBeenCalled();
      userState.platformError = '';
      userState.pendingLogout = false;
      userState.context = 'platform-context';
      view.rerender(<SearchPage />);
      expect(scroll).not.toHaveBeenCalled();
    },
  );

  it.each([
    '/search?campus=nthu&q=%E5%80%9F%E6%9B%B8&category=campus',
    '/search?campus=pu&q=%E5%80%9F%E6%9B%B8',
    librarySearch + '#another-position',
  ])('does not use a saved return in another URL: %s', (url) => {
    const entry = leaveLibrary();
    traverse(url, entry);
    renderAfterFrame();
    expect(scroll).not.toHaveBeenCalled();
  });

  it.each([
    { ctrlKey: true },
    { metaKey: true },
    { shiftKey: true },
    { altKey: true },
    { button: 1 },
  ])('does not mark the original entry when opening with %j', (modifier) => {
    move(librarySearch);
    renderAfterFrame();
    const entry = window.history.state;
    fireEvent.click(screen.getByRole('link', { name: /^圖書館/ }), modifier);
    expect(window.history.state).toEqual(entry);
  });

  it('editing during composition cancels an uncommitted focus pairing and keeps the snapshot', () => {
    move(librarySearch);
    const view = renderAfterFrame();
    fireEvent.click(screen.getByRole('link', { name: /^圖書館/ }));
    const entry = window.history.state;
    const search = screen.getByRole('searchbox');
    fireEvent.compositionStart(search);
    fireEvent.change(search, { target: { value: '借書館' } });
    expect(window.history.state).toEqual(entry);
    view.unmount();
    commitNavigation('/library?campus=pu');
    traverse(librarySearch, entry);
    renderAfterFrame();
    expect(scroll).not.toHaveBeenCalled();
  });

  it('keeps service navigation available when History access is denied', () => {
    move(librarySearch);
    renderAfterFrame();
    const history = vi.spyOn(window.history, 'replaceState').mockImplementation(() => {
      throw new DOMException('History unavailable', 'SecurityError');
    });
    try {
      const link = screen.getByRole('link', { name: /^圖書館/ });
      expect(fireEvent.click(link)).toBe(true);
      expect(link.getAttribute('href')).toBe('/library?campus=pu');
    } finally {
      history.mockRestore();
    }
  });

  it('waits until the traversal finishes, stops native smooth scrolling, then reveals the result once', () => {
    const entry = leaveLibrary();
    traverse(librarySearch, entry);
    render(<SearchPage />);
    expect(scroll).not.toHaveBeenCalled();
    expect(stopScroll).not.toHaveBeenCalled();
    expect(document.activeElement).not.toBe(screen.getByRole('link', { name: /^圖書館/ }));
    nextFrame();
    expect(document.activeElement).toBe(screen.getByRole('link', { name: /^圖書館/ }));
    expect(stopScroll).toHaveBeenCalledWith({
      top: window.scrollY,
      left: window.scrollX,
      behavior: 'instant',
    });
    expect(stopScroll.mock.invocationCallOrder[0]).toBeLessThan(scroll.mock.invocationCallOrder[0]);
    nextFrame();
    expect(scroll).toHaveBeenCalledTimes(1);
  });

  it.each(['pointer', 'keyboard', 'wheel', 'touch', 'focus'] as const)(
    'abandons a ready return when the person chooses a new %s interaction before the next frame',
    (interaction) => {
      const entry = leaveLibrary();
      traverse(librarySearch, entry);
      render(<SearchPage />);
      const search = screen.getByRole('searchbox');
      if (interaction === 'pointer') fireEvent.pointerDown(search);
      if (interaction === 'keyboard') fireEvent.keyDown(search, { key: 'Tab' });
      if (interaction === 'wheel') fireEvent.wheel(window);
      if (interaction === 'touch') fireEvent.touchStart(window);
      if (interaction === 'focus') screen.getByRole('heading', { name: '搜尋結果' }).focus();
      nextFrame();
      expect(document.activeElement).not.toBe(screen.getByRole('link', { name: /^圖書館/ }));
      expect(scroll).not.toHaveBeenCalled();
      expect(stopScroll).not.toHaveBeenCalled();
    },
  );

  it.each(['account', 'campus', 'entry', 'url', 'unmount'] as const)(
    'rechecks the %s boundary before applying a scheduled return',
    (change) => {
      userState.uid = 'alice';
      const entry = leaveLibrary();
      traverse(librarySearch, entry);
      const view = render(<SearchPage />);
      if (change === 'account') {
        userState.uid = 'bob';
        view.rerender(<SearchPage />);
      }
      if (change === 'campus') {
        selection.current = {
          selectedSchool: { id: 'nthu', code: 'NTHU' },
          loading: false,
          catalogStatus: 'ready',
        };
        view.rerender(<SearchPage />);
      }
      // Bypass tracking to model an entry or URL change that never went through the wrapper.
      if (change === 'entry') replaceHistoryForTraversal(nextState, '', librarySearch);
      if (change === 'url') replaceHistoryForTraversal(entry, '', librarySearch + '#changed');
      if (change === 'unmount') view.unmount();
      nextFrame();
      expect(scroll).not.toHaveBeenCalled();
      expect(stopScroll).not.toHaveBeenCalled();
    },
  );
});
