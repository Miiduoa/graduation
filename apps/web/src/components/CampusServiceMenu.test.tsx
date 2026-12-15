import { directoryStorageFailures, rejectDirectoryStorage } from '@/test/directoryStorageFailures';
import { SchoolLmsReadonlyProvider } from '@/components/SchoolLmsReadonlyProvider';
import { TronClassConnectProvider } from '@/components/TronClassConnectProvider';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CampusServiceMenu } from './CampusServiceMenu';
import { AppHeader } from './AppHeader';
import { AssistantWorkspaceContext } from './AssistantWorkspaceContext';

const ROLE_ONLY_HREFS = ['/leave/review', '/teacher', '/admin', '/school/admin'] as const;

const navigation = vi.hoisted(() => ({ pathname: '/map', search: '' }));
const auth = vi.hoisted(() => ({
  session: null as null | { platformAccountId: string; isPlatformOperator: boolean },
  loading: false,
  pendingLogout: false,
  logout: vi.fn(),
}));
const firebase = vi.hoisted(() => ({
  user: null as { uid: string } | null,
}));
vi.mock('./SchoolSelector', () => ({ SchoolSelector: () => null }));
vi.mock('@/features/nuni/Session', () => ({
  useNuniSession: () => auth,
  useOptionalNuniSession: () => auth,
}));
vi.mock('next/navigation', () => ({
  usePathname: () => navigation.pathname,
  useSearchParams: () => new URLSearchParams(navigation.search),
}));
vi.mock('./AuthGuard', () => ({
  useAuth: () => ({ user: firebase.user, signOutUser: vi.fn() }),
}));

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

function expandAllServices() {
  const menu = screen.getByText('搜尋與所有服務').closest('details')!;
  for (const detail of menu.querySelectorAll('details')) {
    if (!detail.open) fireEvent.click(detail.querySelector('summary')!);
  }
}

it('provides one search entry and one assistant entry in the shared header', () => {
  const { container } = render(<AppHeader />);
  expect(container.querySelectorAll('summary[aria-label="搜尋服務、搜尋與所有服務"]')).toHaveLength(1);
  expect(screen.getAllByRole('button', { name: '問 nuni' })).toHaveLength(1);
  expect(screen.queryByRole('link', { name: '搜尋服務與語音輸入' })).toBeNull();
  expect(screen.getByRole('link', { name: '支援與回饋' }).getAttribute('href')).toBe('/support');
});

it('moves through visible results with arrows and returns from the first result to search', () => {
  render(<CampusServiceMenu />);
  const menu = screen.getByLabelText('搜尋服務、搜尋與所有服務').closest('details')!;
  fireEvent.click(screen.getByLabelText('搜尋服務、搜尋與所有服務'));
  fireEvent(menu, new Event('toggle'));
  const field = screen.getByRole('searchbox', { name: '搜尋服務' });
  expect(document.activeElement).toBe(field);
  const links = expandedLinks().filter((link) => link.hasAttribute('data-service-link'));
  fireEvent.keyDown(field, { key: 'ArrowDown' });
  expect(document.activeElement).toBe(links[0]);
  for (const [index, link] of links.entries()) {
    expect(document.activeElement).toBe(link);
    if (index < links.length - 1) fireEvent.keyDown(link, { key: 'ArrowDown' });
  }
  fireEvent.keyDown(links.at(-1)!, { key: 'Home' });
  expect(document.activeElement).toBe(links[0]);
  fireEvent.keyDown(links[0], { key: 'End' });
  expect(document.activeElement).toBe(links.at(-1));
  fireEvent.keyDown(links.at(-1)!, { key: 'Home' });
  fireEvent.keyDown(links[0], { key: 'ArrowUp' });
  expect(document.activeElement).toBe(field);
});

it.each(['touch', 'pen'])('lets a %s opening browse services before activating the software keyboard', (pointerType) => {
  render(<CampusServiceMenu />);
  const trigger = screen.getByLabelText('搜尋服務、搜尋與所有服務');
  const menu = trigger.closest('details')!;
  trigger.focus();
  const pointer = new Event('pointerdown', { bubbles: true });
  Object.defineProperty(pointer, 'pointerType', { value: pointerType });
  fireEvent(trigger, pointer);
  fireEvent.click(trigger);
  fireEvent(menu, new Event('toggle'));
  expect(menu.open).toBe(true);
  expect(document.activeElement).toBe(trigger);
  const input = screen.getByRole('searchbox', { name: '搜尋服務' });
  expect(document.activeElement).not.toBe(input);
  input.focus();
  fireEvent.change(input, { target: { value: '借書' } });
  expect(input).toHaveProperty('value', '借書');
  expect(screen.getByRole('link', { name: '圖書館' })).toBeTruthy();
});

it('keeps keyboard opening and the search shortcut available after touch browsing', () => {
  render(<CampusServiceMenu />);
  const trigger = screen.getByLabelText('搜尋服務、搜尋與所有服務');
  const menu = trigger.closest('details')!;
  const pointer = new Event('pointerdown', { bubbles: true });
  Object.defineProperty(pointer, 'pointerType', { value: 'touch' });
  fireEvent(trigger, pointer);
  fireEvent.keyDown(trigger, { key: 'Enter' });
  fireEvent.click(trigger);
  fireEvent(menu, new Event('toggle'));
  const field = screen.getByRole('searchbox', { name: '搜尋服務' });
  expect(document.activeElement).toBe(field);
  fireEvent.keyDown(field, { key: 'Escape' });
  expect(menu.open).toBe(false);
  fireEvent.keyDown(trigger, { key: 'k', ctrlKey: true });
  expect(menu.open).toBe(true);
  expect(document.activeElement).toBe(field);
});

it('does not consume modified or composing result-navigation keys', () => {
  render(<CampusServiceMenu />);
  screen.getByLabelText('搜尋服務、搜尋與所有服務').closest('details')!.open = true;
  const link = screen.getByRole('link', { name: '課表' });
  link.focus();
  for (const options of [
    { ctrlKey: true },
    { metaKey: true },
    { shiftKey: true },
    { altKey: true },
    { isComposing: true },
    { keyCode: 229 },
  ]) {
    expect(fireEvent.keyDown(link, { key: 'ArrowDown', ...options })).toBe(true);
    expect(document.activeElement).toBe(link);
  }
});

it('keeps modified and composing arrow keys in the search field', () => {
  render(<CampusServiceMenu />);
  screen.getByLabelText('搜尋服務、搜尋與所有服務').closest('details')!.open = true;
  const field = screen.getByRole('searchbox', { name: '搜尋服務' });
  field.focus();
  for (const options of [
    { ctrlKey: true },
    { metaKey: true },
    { shiftKey: true },
    { altKey: true },
    { isComposing: true },
    { keyCode: 229 },
  ]) {
    expect(fireEvent.keyDown(field, { key: 'ArrowDown', ...options })).toBe(true);
    expect(document.activeElement).toBe(field);
  }
});

const originalServices = [
  ['/announcements', '公告'],
  ['/timetable', '課表'],
  ['/appeals', '課務申訴'],
  ['/grades?tab=semester', '成績'],
  ['/credit-planner', '學分規劃'],
  ['/groups', '課程與群組'],
  ['/events', '校園活動'],
  ['/clubs', '社團活動'],
  ['/community', '校園交流'],
  ['/friends', '找人'],
  ['/messages?inbox=school', '校內通知'],
  ['/dms?inbox=school', '校內私訊'],
  ['/map', '校園地圖'],
  ['/bus', '公車'],
  ['/cafeteria', '餐廳'],
  ['/lost-found', '失物招領'],
  ['/dormitory', '宿舍'],
  ['/library', '圖書館'],
  ['/ai-assistant', '問 nuni'],
  ['/support', '支援'],
  ['/account-deletion', '刪除帳號'],
  ['/profile', '個人資料'],
  ['/settings', '設定'],
];

beforeEach(() => {
  navigation.pathname = '/map';
  navigation.search = '';
  window.history.replaceState({}, '', '/map');
  sessionStorage.clear();
  auth.session = null;
  auth.loading = false;
  auth.pendingLogout = false;
  firebase.user = null;
});

it('retains all existing services and search while adding a separate classroom entry', () => {
  render(<CampusServiceMenu />);
  fireEvent.click(screen.getByText('搜尋與所有服務'));
  expandAllServices();
  for (const [href, label] of originalServices) {
    expect(
      screen.getByRole('link', { name: label === '成績' ? /^成績$/ : label }).getAttribute('href'),
    ).toBe(href);
  }
  expect(screen.getByRole('link', { name: /尋找校園服務/ }).getAttribute('href')).toBe('/search');
  expect(screen.getByRole('link', { name: '課程與作業' }).getAttribute('href')).toBe('/classroom');
  expect(screen.getByRole('link', { name: '成績回饋' }).getAttribute('href')).toBe(
    '/grades?tab=feedback',
  );
  expect(screen.queryByRole('link', { name: '玩課雲課程' })).toBeNull();
  expect(screen.getByRole('link', { name: '校方課程' }).getAttribute('href')).toBe(
    '/school-courses',
  );
  expect(screen.getByRole('link', { name: '餐廳' }).getAttribute('href')).toBe('/cafeteria');
  expect(screen.queryByRole('link', { name: '跨校交流' })).toBeNull();
  expect(screen.getByRole('link', { name: '職涯' }).getAttribute('href')).toBe('/career');
  expect(screen.getByRole('link', { name: '在 nuni 開店' }).getAttribute('href')).toBe('/merchant/start');
  expect(screen.getByRole('link', { name: '點餐與取餐' }).getAttribute('href')).toBe('/food');
  expect(screen.getByRole('link', { name: '學校資訊' }).getAttribute('href')).toBe('/school-info');
  const food = screen.getByRole('link', { name: '點餐與取餐' });
  const foodStatus = document.getElementById(food.getAttribute('aria-describedby')!);
  expect(foodStatus?.textContent).toBe('目前還不能線上點餐');
  expect(foodStatus?.className).toMatch(/srOnly/);
  expect(screen.queryByText('選餐點、查訂單、出示取餐憑證')).toBeNull();
  const search = screen.getByRole('searchbox', { name: '搜尋服務' });
  expect(document.getElementById(search.getAttribute('aria-describedby')!)?.textContent).toBe(
    '輸入服務名稱或想做的事，按 Enter 查看結果。',
  );
  const routes = screen.getAllByRole('link').map((link) => link.getAttribute('href'));
  expect(routes).toContain('/leave');
  for (const href of ROLE_ONLY_HREFS) {
    expect(routes).not.toContain(href);
  }
  expect(screen.getAllByRole('link')).toHaveLength(50);
  fireEvent.change(search, { target: { value: '核閱' } });
  expect(screen.getAllByRole('link').map((link) => link.getAttribute('href'))).toContain(
    '/leave/review',
  );
  fireEvent.change(search, { target: { value: '課務申訴審核' } });
  expect(screen.getAllByRole('link').map((link) => link.getAttribute('href'))).toContain('/teacher');
  fireEvent.change(search, { target: { value: '管理員' } });
  expect(screen.getAllByRole('link').map((link) => link.getAttribute('href'))).toContain('/admin');
  fireEvent.change(search, { target: { value: '校方管理' } });
  expect(screen.getAllByRole('link').map((link) => link.getAttribute('href'))).toContain(
    '/school/admin',
  );
});

it('hides the TronClass connect entry when the workspace is off', () => {
  render(
    <TronClassConnectProvider enabled={false}>
      <CampusServiceMenu />
    </TronClassConnectProvider>,
  );
  fireEvent.click(screen.getByText('搜尋與所有服務'));
  expandAllServices();
  expect(screen.queryByRole('link', { name: '玩課雲課程' })).toBeNull();
});

it('shows the TronClass connect entry for an eligible student', () => {
  render(
    <TronClassConnectProvider enabled={true}>
      <CampusServiceMenu />
    </TronClassConnectProvider>,
  );
  fireEvent.click(screen.getByText('搜尋與所有服務'));
  expandAllServices();
  expect(screen.getByRole('link', { name: '玩課雲課程' }).getAttribute('href')).toBe(
    '/tronclass',
  );
  const routes = screen.getAllByRole('link').map((link) => link.getAttribute('href'));
  for (const href of ROLE_ONLY_HREFS) {
    expect(routes).not.toContain(href);
  }
  expect(screen.getAllByRole('link')).toHaveLength(52);
});

it('preserves school context without copying unrelated session or return parameters', () => {
  navigation.search =
    'school=pu&schoolId=tw-pu&campus=other-campus&returnUrl=%2Fsettings&session=other';
  render(<CampusServiceMenu />);
  fireEvent.click(screen.getByText('搜尋與所有服務'));
  expandAllServices();
  for (const link of screen.getAllByRole('link')) {
    const target = new URL(link.getAttribute('href')!, 'https://campus.example');
    expect(target.searchParams.get('school')).toBe('pu');
    expect(target.searchParams.get('schoolId')).toBe('tw-pu');
    expect(target.searchParams.get('campus')).toBe('other-campus');
    expect(target.searchParams.has('returnUrl')).toBe(false);
    expect(target.searchParams.has('session')).toBe(false);
  }
  const feedback = new URL(
    screen.getByRole('link', { name: '成績回饋' }).getAttribute('href')!,
    'https://campus.example',
  );
  expect(feedback.pathname).toBe('/grades');
  expect(feedback.searchParams.get('tab')).toBe('feedback');
});

it('sends a signed-in firebase user to profile from 我', () => {
  firebase.user = { uid: 'u1' };
  render(<AppHeader />);
  expect(screen.getByRole('link', { name: '我的' }).getAttribute('href')).toBe('/profile');
});

it('sends a signed-in nuni student to profile from 我 instead of login', () => {
  auth.session = { platformAccountId: 'a', isPlatformOperator: false };
  render(<AppHeader />);
  expect(screen.getByRole('link', { name: '我的' }).getAttribute('href')).toBe('/profile');
});

it('keeps the account destination stable for a guest who can choose how to sign in', () => {
  render(<AppHeader />);
  expect(screen.getByRole('link', { name: '我的' }).getAttribute('href')).toBe('/profile');
});

it('routes the Nuni account to its courses and hides operator links during revalidation', () => {
  auth.session = { platformAccountId: 'a', isPlatformOperator: true };
  const view = render(<AppHeader />);
  expect(screen.getByRole('link', { name: '課務' }).getAttribute('href')).toBe('/classroom');
  expect(screen.getByRole('link', { name: '我的' }).getAttribute('href')).toBe('/profile');
  fireEvent.click(screen.getByLabelText('帳號'));
  expect(screen.getByRole('link', { name: '我的帳號' }).getAttribute('href')).toBe('/profile');
  // 帳號選單與服務目錄用同一個名稱指向同一個平台管理入口；
  // 服務目錄對所有人列出並註明權限，帳號選單只在確認是平台管理員時出現。
  // The workspace switcher also offers 平台管理; count only the account menu's own link.
  const accountMenu = screen.getByLabelText('帳號').closest('details');
  const accountAdminLinks = () =>
    screen
      .queryAllByRole('link', { name: '平台管理' })
      .filter((link) => !link.hasAttribute('data-service-link') && link.closest('details') === accountMenu);
  expect(accountAdminLinks().map((link) => link.getAttribute('href'))).toEqual(['/admin']);
  expect(
    screen
      .getAllByRole('link', { name: '平台管理' })
      .every((link) => link.getAttribute('href') === '/admin'),
  ).toBe(true);
  expect(screen.queryByRole('link', { name: '登入' })).toBeNull();
  auth.loading = true;
  view.rerender(<AppHeader />);
  expect(accountAdminLinks()).toEqual([]);
  // Neither the account menu nor the workspace switcher offers 平台管理 while revalidating.
  expect(
    screen
      .queryAllByRole('link', { name: '平台管理' })
      .filter((link) => !link.hasAttribute('data-service-link')),
  ).toEqual([]);
  expect(screen.queryByRole('link', { name: '我的帳號' })).toBeNull();
});

it('marks classroom children as part of the added service without selecting existing groups', () => {
  navigation.pathname = '/classroom/course/cw_11111111-1111-4111-8111-111111111111';
  render(<CampusServiceMenu />);
  fireEvent.click(screen.getByText('搜尋與所有服務'));
  expandAllServices();
  expect(screen.getByRole('link', { name: '課程與作業' }).getAttribute('aria-current')).toBe(
    'page',
  );
  expect(screen.getByRole('link', { name: '課程與群組' }).getAttribute('aria-current')).toBeNull();
});

it('marks the feedback tab instead of the general grade service and keeps campus context', () => {
  navigation.pathname = '/grades';
  navigation.search = 'tab=feedback&campus=nthu';
  const view = render(<CampusServiceMenu />);
  screen.getByText('搜尋與所有服務').closest('details')!.open = true;
  const feedback = screen.getByRole('link', { name: '成績回饋' });
  expect(feedback.getAttribute('aria-current')).toBe('page');
  expect(screen.getByRole('link', { name: /^成績$/ }).getAttribute('aria-current')).toBeNull();
  const destination = new URL(feedback.getAttribute('href')!, 'https://campus.example');
  expect(destination.searchParams.get('tab')).toBe('feedback');
  expect(destination.searchParams.get('campus')).toBe('nthu');
  navigation.search = 'tab=semester&campus=nthu';
  view.rerender(<CampusServiceMenu />);
  expect(screen.getByRole('link', { name: /^成績$/ }).getAttribute('aria-current')).toBe('page');
  expect(feedback.getAttribute('aria-current')).toBeNull();
  const semester = new URL(
    screen.getByRole('link', { name: /^成績$/ }).getAttribute('href')!,
    'https://campus.example',
  );
  expect(semester.searchParams.get('tab')).toBe('semester');
  expect(semester.searchParams.get('campus')).toBe('nthu');
  navigation.search = 'campus=nthu';
  view.rerender(<CampusServiceMenu />);
  expect(screen.getByRole('link', { name: /^成績$/ }).getAttribute('aria-current')).toBeNull();
  expect(feedback.getAttribute('aria-current')).toBeNull();
});

it('keeps the nuni header and original school login around the complete shared menu', () => {
  navigation.search = 'schoolId=tw-pu';
  render(<AppHeader />);
  fireEvent.click(screen.getByText('搜尋與所有服務'));
  expandAllServices();
  const menu = within(screen.getByText('搜尋與所有服務').closest('details')!);
  for (const [, label] of originalServices)
    expect(menu.getByRole('link', { name: label === '成績' ? /^成績$/ : label })).toBeTruthy();
  expect(screen.getByRole('link', { name: '課程與作業' })).toBeTruthy();
  expect(screen.getByRole('link', { name: '登入' }).getAttribute('href')).toBe(
    '/login?returnUrl=%2Fmap%3FschoolId%3Dtw-pu&schoolId=tw-pu',
  );
  expect(screen.getByRole('link', { name: '今天' }).getAttribute('href')).toBe('/?schoolId=tw-pu');
  expect(
    screen.getAllByRole('link', { name: '設定' }).map((link) => link.getAttribute('href')),
  ).toContain('/settings?schoolId=tw-pu');
});

it.each(['/login', '/classroom/login', '/admin/login'])(
  'does not offer a second guest login from %s that would replace the existing destination',
  (pathname) => {
    navigation.pathname = pathname;
    navigation.search = 'returnUrl=%2Fadmin&issue=cancelled';
    render(<AppHeader />);
    expect(screen.queryByRole('link', { name: '登入' })).toBeNull();
    expect(screen.getByRole('navigation', { name: '主要導覽' })).toBeTruthy();
  },
);

it('keeps the linked course assignment and query when using the header login', () => {
  navigation.pathname = '/classroom/course/cw_11111111-1111-4111-8111-111111111111';
  navigation.search = 'view=assignments';
  const destination = `${navigation.pathname}?${navigation.search}#assignment-cwa_22222222-2222-4222-8222-222222222222`;
  window.history.replaceState({}, '', destination);
  render(<AppHeader />);
  const login = screen.getByRole('link', { name: '登入' }) as HTMLAnchorElement;
  expect(new URL(login.href).pathname).toBe('/login');
  expect(new URL(login.href).searchParams.get('returnUrl')).toBe(destination);

  const nextDestination = `${navigation.pathname}?${navigation.search}#assignment-cwa_33333333-3333-4333-8333-333333333333`;
  act(() => {
    window.history.replaceState({}, '', nextDestination);
    window.dispatchEvent(new HashChangeEvent('hashchange'));
  });
  expect(new URL(login.href).searchParams.get('returnUrl')).toBe(nextDestination);
});

it('does not stack the school course hash when the header 登入 link is used', () => {
  navigation.pathname = '/course/cs101';
  window.history.replaceState({}, '', '/course/cs101#assignment-hw-3#assignment-hw-3');
  render(<AppHeader />);
  const login = screen.getByRole('link', { name: '登入' });
  expect(login.getAttribute('href')).toBe('/login?returnUrl=%2Fcourse%2Fcs101%23assignment-hw-3#');
  const assign = vi.fn();
  vi.stubGlobal('location', {
    ...window.location,
    pathname: '/course/cs101',
    search: '',
    hash: '#assignment-hw-3#assignment-hw-3',
    assign,
  });
  try {
    fireEvent.click(login);
    expect(assign).toHaveBeenCalledOnce();
    expect(assign).toHaveBeenCalledWith('/login?returnUrl=%2Fcourse%2Fcs101%23assignment-hw-3#');
    expect(String(assign.mock.calls[0][0]).includes('#assignment-hw-3#assignment-hw-3')).toBe(
      false,
    );
  } finally {
    vi.unstubAllGlobals();
  }
});

it('closes on Escape and returns keyboard focus to the service control', () => {
  render(<CampusServiceMenu />);
  const summary = screen.getByText('搜尋與所有服務').closest('summary')!;
  const menu = summary.closest('details')!;
  menu.open = true;
  const link = screen.getByRole('link', { name: '課表' });
  link.focus();
  fireEvent.keyDown(link, { key: 'Escape' });
  expect(menu.open).toBe(false);
  expect(document.activeElement).toBe(summary);
});

it('closes on outside interaction without dismissing interactions within the menu', () => {
  render(<CampusServiceMenu />);
  const menu = screen.getByText('搜尋與所有服務').closest('details')!;
  menu.open = true;
  fireEvent.pointerDown(screen.getByRole('heading', { name: '學習與課務' }));
  expect(menu.open).toBe(true);
  fireEvent.pointerDown(document.body);
  expect(menu.open).toBe(false);
});

it('closes after choosing the current service and when keyboard focus leaves', () => {
  render(
    <>
      <CampusServiceMenu />
      <button type="button">下一個控制項</button>
    </>,
  );
  const menu = screen.getByText('搜尋與所有服務').closest('details')!;
  menu.open = true;
  fireEvent.click(screen.getByRole('link', { name: '校園地圖' }));
  expect(menu.open).toBe(false);
  menu.open = true;
  fireEvent.blur(menu, { relatedTarget: screen.getByRole('button', { name: '下一個控制項' }) });
  expect(menu.open).toBe(false);
});

it('identifies a nested service without selecting a route with only a matching prefix', () => {
  navigation.pathname = '/announcements/a1';
  const { rerender } = render(<CampusServiceMenu />);
  screen.getByText('搜尋與所有服務').closest('details')!.open = true;
  expect(screen.getByRole('link', { name: '公告' }).getAttribute('aria-current')).toBe('page');
  navigation.pathname = '/announcements-old';
  rerender(<CampusServiceMenu />);
  screen.getByText('搜尋與所有服務').closest('details')!.open = true;
  expect(screen.getByRole('link', { name: '公告' }).getAttribute('aria-current')).toBeNull();
});

it('marks 校園 active for campus event list and detail without replacing 社團活動', () => {
  navigation.pathname = '/events';
  const { rerender } = render(<AppHeader />);
  expect(screen.getByRole('link', { name: '校園' }).getAttribute('aria-current')).toBe('page');
  fireEvent.click(screen.getByText('搜尋與所有服務'));
  expect(screen.getByRole('link', { name: '校園活動' }).getAttribute('href')).toBe('/events');
  expect(screen.getByRole('link', { name: '社團活動' }).getAttribute('href')).toBe('/clubs');
  navigation.pathname = '/events/talk-1';
  navigation.search = 'schoolId=nthu&source=school-club-events';
  rerender(<AppHeader />);
  expect(screen.getByRole('link', { name: '校園' }).getAttribute('aria-current')).toBe('page');
});

it('selects only the specific account service and closes its overview link on the current page', () => {
  navigation.pathname = '/classroom/account';
  const view = render(<CampusServiceMenu />);
  screen.getByText('搜尋與所有服務').closest('details')!.open = true;
  expect(screen.getByRole('link', { name: '學校資格' }).getAttribute('aria-current')).toBe('page');
  expect(screen.getByRole('link', { name: '課程與作業' }).getAttribute('aria-current')).toBeNull();
  navigation.pathname = '/search';
  view.rerender(<CampusServiceMenu />);
  const menu = screen.getByText('搜尋與所有服務').closest('details')!;
  menu.open = true;
  fireEvent.click(screen.getByRole('link', { name: /尋找校園服務/ }));
  expect(menu.open).toBe(false);
});

it('closes from the touch control and restores focus to the service disclosure', () => {
  render(<CampusServiceMenu />);
  const summary = screen.getByText('搜尋與所有服務').closest('summary')!;
  const menu = summary.closest('details')!;
  menu.open = true;
  expect(summary.getAttribute('aria-label')).toBe('搜尋服務、搜尋與所有服務');
  fireEvent.click(screen.getByRole('button', { name: '關閉所有服務' }));
  expect(menu.open).toBe(false);
  expect(document.activeElement).toBe(summary);
});

it('finds a service in place, keeps its school context, and resets an empty filtered result', () => {
  navigation.search = 'schoolId=nthu&campus=nthu&returnUrl=%2Fsettings';
  render(<CampusServiceMenu />);
  screen.getByText('搜尋與所有服務').closest('details')!.open = true;
  const search = screen.getByRole('searchbox', { name: '搜尋服務' });
  fireEvent.change(search, { target: { value: '借書' } });
  expect(screen.getByRole('link', { name: '圖書館' }).getAttribute('href')).toBe(
    '/library?schoolId=nthu&campus=nthu',
  );
  expect(screen.getByRole('status').textContent).toBe('找到 1 項服務');
  expect(screen.queryByRole('link', { name: '課表' })).toBeNull();
  fireEvent.keyDown(search, { key: 'ArrowDown' });
  expect(document.activeElement).toBe(screen.getByRole('link', { name: '圖書館' }));
  fireEvent.click(screen.getByRole('button', { name: '篩選學習與課務' }));
  expect(screen.getByRole('heading', { name: '沒有符合的服務' })).toBeTruthy();
  expect(screen.queryByRole('region', { name: '搜尋結果' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '查看全部服務' }));
  expect((search as HTMLInputElement).value).toBe('');
  expect(document.activeElement).toBe(search);
  expect(screen.getByRole('link', { name: '課表' })).toBeTruthy();
  expect(screen.getByRole('link', { name: '圖書館' }).closest('details')!.open).toBe(false);
  fireEvent.click(screen.getByText(/更多生活服務/));
  expect(screen.getByRole('link', { name: '圖書館' })).toBeTruthy();
});

it('offers the named result before description matches and keeps keyboard selection in that order', () => {
  navigation.search = 'campus=nthu&session=private';
  render(<CampusServiceMenu />);
  fireEvent.click(screen.getByLabelText('搜尋服務、搜尋與所有服務'));
  const search = screen.getByRole('searchbox', { name: '搜尋服務' });
  fireEvent.change(search, { target: { value: '作業' } });
  const results = within(screen.getByRole('region', { name: '搜尋結果' }));
  const links = results.getAllByRole('link');
  expect(links[0]).toBe(results.getByRole('link', { name: /^作業$/ }));
  expect(links[0].getAttribute('href')).toBe('/classroom?workspace=tasks&task=all&campus=nthu');
  fireEvent.keyDown(search, { key: 'ArrowDown' });
  expect(document.activeElement).toBe(links[0]);
  fireEvent.keyDown(links[0], { key: 'ArrowDown' });
  expect(document.activeElement).toBe(links[1]);
  fireEvent.change(search, { target: { value: '設定' } });
  expect(within(screen.getByRole('region', { name: '搜尋結果' })).getAllByRole('link')[0].getAttribute('href')).toBe('/settings?campus=nthu');
});

it('opens service search with the keyboard shortcut without taking over text editing or a dialog', () => {
  render(
    <>
      <CampusServiceMenu />
      <textarea aria-label="作業草稿" />
      <dialog open aria-label="正在編輯的視窗">
        <button>儲存</button>
      </dialog>
    </>,
  );
  const menu = screen.getByText('搜尋與所有服務').closest('details')!;
  fireEvent.keyDown(document.body, { key: 'k', metaKey: true });
  expect(menu.open).toBe(false);
  screen.getByRole('dialog').removeAttribute('open');
  fireEvent.keyDown(screen.getByRole('textbox', { name: '作業草稿' }), { key: 'k', ctrlKey: true });
  expect(menu.open).toBe(false);
  fireEvent.keyDown(document.body, { key: 'k', metaKey: true });
  expect(menu.open).toBe(true);
  expect(document.activeElement).toBe(screen.getByRole('searchbox', { name: '搜尋服務' }));
});

it.each([
  ['/cafeteria/restaurant-1', '校園'],
  ['/bus/registered', '校園'],
  ['/library', '校園'],
  ['/grades', '課務'],
  ['/credit-planner', '課務'],
  ['/classroom/grades', '課務'],
  ['/classroom/account', '我的'],
  ['/orders/order-1', '校園'],
  ['/school-info', '校園'],
  ['/community/post/topic-1', '交流'],
  ['/social', '交流'],
  ['/dms/chat-1', '交流'],
  ['/student-card', '我的'],
])('shows the parent section for %s', (pathname, label) => {
  navigation.pathname = pathname;
  render(<AppHeader />);
  expect(screen.getByRole('link', { name: label }).getAttribute('aria-current')).toBe('page');
  const main = screen.getByRole('navigation', { name: '主要導覽' });
  expect(main.querySelectorAll(':scope > a[aria-current="page"]')).toHaveLength(1);
});

it('marks settings in the work tools without selecting the search trigger or 我的', () => {
  navigation.pathname = '/settings';
  render(<AppHeader />);
  const settings = within(screen.getByRole('navigation', { name: '工作工具' })).getByRole('link', { name: '設定' });
  expect(settings?.getAttribute('aria-current')).toBe('page');
  expect(screen.getByLabelText('搜尋服務、搜尋與所有服務').getAttribute('aria-current')).toBeNull();
  expect(screen.getByRole('link', { name: '我的' }).getAttribute('aria-current')).toBeNull();
  expect(
    screen
      .getByRole('navigation', { name: '主要導覽' })
      .querySelectorAll(':scope > a[aria-current="page"]'),
  ).toHaveLength(0);
});

it('marks the service directory as 更多 without assigning it to another section', () => {
  navigation.pathname = '/search';
  render(<AppHeader />);
  expect(screen.getByText('搜尋與所有服務').closest('summary')!.getAttribute('aria-current')).toBe(
    'page',
  );
  expect(
    screen
      .getByRole('navigation', { name: '主要導覽' })
      .querySelectorAll(':scope > a[aria-current="page"]'),
  ).toHaveLength(0);
});

it('clears a completed search immediately before a route change can remove the disclosure', () => {
  const view = render(<CampusServiceMenu />);
  screen.getByText('搜尋與所有服務').closest('details')!.open = true;
  fireEvent.change(screen.getByRole('searchbox', { name: '搜尋服務' }), {
    target: { value: '借書' },
  });
  fireEvent.click(screen.getByRole('link', { name: '圖書館' }));
  navigation.pathname = '/library';
  window.history.replaceState({}, '', '/library');
  view.rerender(<CampusServiceMenu />);
  screen.getByText('搜尋與所有服務').closest('details')!.open = true;
  expect((screen.getByRole('searchbox', { name: '搜尋服務' }) as HTMLInputElement).value).toBe('');
  expect(screen.getByRole('link', { name: '課表' })).toBeTruthy();
});

it('reopens the directory with the same query and category after returning from a service', () => {
  const view = render(<CampusServiceMenu />);
  fireEvent.click(screen.getByText('搜尋與所有服務'));
  fireEvent.click(screen.getByRole('button', { name: '篩選校園生活' }));
  fireEvent.change(screen.getByRole('searchbox', { name: '搜尋服務' }), {
    target: { value: '借書' },
  });
  fireEvent.click(screen.getByRole('link', { name: '圖書館' }));
  navigation.pathname = '/library';
  window.history.replaceState({}, '', '/library');
  view.rerender(<CampusServiceMenu />);
  expect(screen.getByText('搜尋與所有服務').closest('details')!.open).toBe(false);
  navigation.pathname = '/map';
  window.history.replaceState({}, '', '/map');
  view.rerender(<CampusServiceMenu />);
  expect(screen.getByText('搜尋與所有服務').closest('details')!.open).toBe(true);
  expect((screen.getByRole('searchbox', { name: '搜尋服務' }) as HTMLInputElement).value).toBe(
    '借書',
  );
  expect(screen.getByRole('button', { name: '篩選校園生活' }).getAttribute('aria-pressed')).toBe(
    'true',
  );
  expect(screen.getByRole('link', { name: '圖書館' })).toBeTruthy();
});

it('does not reopen the directory from an off-site stored destination', () => {
  sessionStorage.setItem(
    'campus.directory.search.v1',
    JSON.stringify({
      menu: {
        path: '/map',
        destination: 'https://evil.test/library',
        query: '借書',
        category: 'campus',
        open: true,
      },
    }),
  );
  render(<CampusServiceMenu />);
  expect(screen.getByText('搜尋與所有服務').closest('details')!.open).toBe(false);
  fireEvent.click(screen.getByText('搜尋與所有服務'));
  expect((screen.getByRole('searchbox', { name: '搜尋服務' }) as HTMLInputElement).value).toBe('');
});

async function dispatchToggleAfterTask(menu: HTMLDetailsElement) {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
    menu.dispatchEvent(new Event('toggle'));
  });
}

function restoreOpenDirectory(view: ReturnType<typeof render>) {
  fireEvent.click(screen.getByText('搜尋與所有服務'));
  fireEvent.change(screen.getByRole('searchbox', { name: '搜尋服務' }), {
    target: { value: '借書' },
  });
  fireEvent.click(screen.getByRole('link', { name: '圖書館' }));
  navigation.pathname = '/library';
  window.history.replaceState({}, '', '/library');
  view.rerender(<CampusServiceMenu />);
  navigation.pathname = '/map';
  window.history.replaceState({}, '', '/map');
  view.rerender(<CampusServiceMenu />);
}

function expectDirectoryNotRestored() {
  const next = render(<CampusServiceMenu />);
  expect(screen.getByText('搜尋與所有服務').closest('details')!.open).toBe(false);
  fireEvent.click(screen.getByText('搜尋與所有服務'));
  expect((screen.getByRole('searchbox', { name: '搜尋服務' }) as HTMLInputElement).value).toBe('');
  next.unmount();
}

it('keeps the snapshot when a delayed close toggle arrives after opening a service', async () => {
  const view = render(<CampusServiceMenu />);
  fireEvent.click(screen.getByText('搜尋與所有服務'));
  fireEvent.click(screen.getByRole('button', { name: '篩選校園生活' }));
  fireEvent.change(screen.getByRole('searchbox', { name: '搜尋服務' }), {
    target: { value: '借書' },
  });
  fireEvent.click(screen.getByRole('link', { name: '圖書館' }));
  const menu = screen.getByText('搜尋與所有服務').closest('details')!;
  expect(menu.open).toBe(false);
  await dispatchToggleAfterTask(menu);
  navigation.pathname = '/library';
  window.history.replaceState({}, '', '/library');
  view.rerender(<CampusServiceMenu />);
  expect(screen.getByText('搜尋與所有服務').closest('details')!.open).toBe(false);
  navigation.pathname = '/map';
  window.history.replaceState({}, '', '/map');
  view.rerender(<CampusServiceMenu />);
  expect(screen.getByText('搜尋與所有服務').closest('details')!.open).toBe(true);
  expect((screen.getByRole('searchbox', { name: '搜尋服務' }) as HTMLInputElement).value).toBe(
    '借書',
  );
  expect(screen.getByRole('button', { name: '篩選校園生活' }).getAttribute('aria-pressed')).toBe(
    'true',
  );
  expect(screen.getByRole('link', { name: '圖書館' })).toBeTruthy();
});

it('does not forget the snapshot when a delayed toggle arrives after restoring open', async () => {
  const view = render(<CampusServiceMenu />);
  restoreOpenDirectory(view);
  const menu = screen.getByText('搜尋與所有服務').closest('details')!;
  expect(menu.open).toBe(true);
  await dispatchToggleAfterTask(menu);
  expect(menu.open).toBe(true);
  expect((screen.getByRole('searchbox', { name: '搜尋服務' }) as HTMLInputElement).value).toBe(
    '借書',
  );
  view.unmount();
  render(<CampusServiceMenu />);
  expect(screen.getByText('搜尋與所有服務').closest('details')!.open).toBe(true);
  expect((screen.getByRole('searchbox', { name: '搜尋服務' }) as HTMLInputElement).value).toBe(
    '借書',
  );
});

it('does not close or forget when restoring open moves focus back to the page', () => {
  const view = render(
    <>
      <button type="button">頁面內容</button>
      <CampusServiceMenu />
    </>,
  );
  fireEvent.click(screen.getByText('搜尋與所有服務'));
  fireEvent.change(screen.getByRole('searchbox', { name: '搜尋服務' }), {
    target: { value: '借書' },
  });
  fireEvent.click(screen.getByRole('link', { name: '圖書館' }));
  navigation.pathname = '/library';
  window.history.replaceState({}, '', '/library');
  view.rerender(
    <>
      <button type="button">頁面內容</button>
      <CampusServiceMenu />
    </>,
  );
  const page = screen.getByRole('button', { name: '頁面內容' });
  page.focus();
  navigation.pathname = '/map';
  window.history.replaceState({}, '', '/map');
  view.rerender(
    <>
      <button type="button">頁面內容</button>
      <CampusServiceMenu />
    </>,
  );
  const menu = screen.getByText('搜尋與所有服務').closest('details')!;
  expect(menu.open).toBe(true);
  fireEvent.blur(menu, { relatedTarget: page });
  expect(menu.open).toBe(true);
  expect((screen.getByRole('searchbox', { name: '搜尋服務' }) as HTMLInputElement).value).toBe(
    '借書',
  );
  view.unmount();
  render(<CampusServiceMenu />);
  expect(screen.getByText('搜尋與所有服務').closest('details')!.open).toBe(true);
  expect((screen.getByRole('searchbox', { name: '搜尋服務' }) as HTMLInputElement).value).toBe(
    '借書',
  );
});

it('does not restore after clearing filters, viewing all services, or collapsing the summary', () => {
  const cleared = render(<CampusServiceMenu />);
  restoreOpenDirectory(cleared);
  fireEvent.click(screen.getByRole('button', { name: '清除篩選' }));
  cleared.unmount();
  expectDirectoryNotRestored();

  const emptied = render(<CampusServiceMenu />);
  restoreOpenDirectory(emptied);
  fireEvent.click(screen.getByRole('button', { name: '篩選學習與課務' }));
  fireEvent.click(screen.getByRole('button', { name: '查看全部服務' }));
  emptied.unmount();
  expectDirectoryNotRestored();

  const collapsed = render(<CampusServiceMenu />);
  restoreOpenDirectory(collapsed);
  const menu = screen.getByText('搜尋與所有服務').closest('details')!;
  expect(menu.open).toBe(true);
  fireEvent.click(screen.getByText('搜尋與所有服務'));
  expect(menu.open).toBe(false);
  collapsed.unmount();
  expectDirectoryNotRestored();
});

it('keeps the directory usable when sessionStorage throws', () => {
  vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
    throw new Error('blocked');
  });
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new Error('quota');
  });
  vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => {
    throw new Error('blocked');
  });
  try {
    render(<CampusServiceMenu />);
    fireEvent.click(screen.getByText('搜尋與所有服務'));
    fireEvent.change(screen.getByRole('searchbox', { name: '搜尋服務' }), {
      target: { value: '借書' },
    });
    expect(screen.getByRole('link', { name: '圖書館' })).toBeTruthy();
    fireEvent.click(screen.getByRole('link', { name: '圖書館' }));
    expect(screen.getByText('搜尋與所有服務').closest('details')!.open).toBe(false);
  } finally {
    vi.restoreAllMocks();
  }
});

it('does not steal focus when restoring an open directory', () => {
  const view = render(
    <>
      <button type="button">頁面內容</button>
      <CampusServiceMenu />
    </>,
  );
  fireEvent.click(screen.getByText('搜尋與所有服務'));
  fireEvent.change(screen.getByRole('searchbox', { name: '搜尋服務' }), {
    target: { value: '借書' },
  });
  fireEvent.click(screen.getByRole('link', { name: '圖書館' }));
  navigation.pathname = '/library';
  window.history.replaceState({}, '', '/library');
  view.rerender(
    <>
      <button type="button">頁面內容</button>
      <CampusServiceMenu />
    </>,
  );
  const page = screen.getByRole('button', { name: '頁面內容' });
  page.focus();
  expect(document.activeElement).toBe(page);
  navigation.pathname = '/map';
  window.history.replaceState({}, '', '/map');
  view.rerender(
    <>
      <button type="button">頁面內容</button>
      <CampusServiceMenu />
    </>,
  );
  expect(screen.getByText('搜尋與所有服務').closest('details')!.open).toBe(true);
  expect((screen.getByRole('searchbox', { name: '搜尋服務' }) as HTMLInputElement).value).toBe(
    '借書',
  );
  expect(document.activeElement).toBe(page);
});

it('uses the existing Today conversation when its header assistant shortcut is pressed', () => {
  navigation.pathname = '/';
  const openTodayAssistant = vi.fn();
  render(<AppHeader onOpenAssistant={openTodayAssistant} />);
  fireEvent.click(screen.getByRole('button', { name: '問 nuni' }));
  expect(openTodayAssistant).toHaveBeenCalledOnce();
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('opens a keyboard-dismissible assistant on the current service with a login return for guests', async () => {
  const view = render(<AppHeader />);
  const trigger = view.getByRole('button', { name: '問 nuni' });
  fireEvent.click(trigger);
  await act(async () => {
    // Wait for the real lazy entry and the visitor conversation it renders to load,
    // including cold transforms under CI coverage.
    await import('./TodayCampusEntry');
    await import('@/features/guide/GuideConversation');
  });
  const dialog = view.getByRole('dialog', { name: '問 nuni' });
  expect(dialog).toBeTruthy();
  const login = await view.findByRole('link', { name: '登入帳號' });
  expect(
    new URL(login.getAttribute('href')!, window.location.origin).searchParams.get('returnUrl'),
  ).toBe('/map#campus-assistant-entry');
  fireEvent.keyDown(dialog, { key: 'Escape' });
  expect(view.queryByRole('dialog')).toBeNull();
  expect(document.activeElement).toBe(trigger);
});

it('hides readonly homework by default and restores it when enabled', () => {
  const view = render(<CampusServiceMenu />);
  fireEvent.click(screen.getByText('搜尋與所有服務'));
  expect(screen.queryByRole('link', { name: /^校方作業與教材$/ })).toBeNull();
  view.rerender(
    <SchoolLmsReadonlyProvider enabled={true}>
      <CampusServiceMenu />
    </SchoolLmsReadonlyProvider>,
  );
  fireEvent.click(screen.getByText('搜尋與所有服務'));
  expect(screen.getByRole('link', { name: /^校方作業與教材$/ }).getAttribute('href')).toContain(
    '/school-lms',
  );
});

it('continues a filtered menu search in the directory while keeping only the campus context', () => {
  navigation.search = 'schoolId=nthu&session=old&q=old&category=account';
  render(<CampusServiceMenu />);
  fireEvent.click(screen.getByText('搜尋與所有服務'));
  fireEvent.click(screen.getByRole('button', { name: '篩選校園生活' }));
  const links = screen.getAllByRole('link').length - 1;
  expect(screen.getByRole('status').textContent).toBe(`找到 ${links} 項服務`);
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: '借書 & 續借' } });
  const directory = new URL(
    screen.getByRole('link', { name: /尋找校園服務/ }).getAttribute('href')!,
    window.location.origin,
  );
  expect(directory.pathname).toBe('/search');
  expect(Object.fromEntries(directory.searchParams)).toEqual({
    schoolId: 'nthu',
    q: '借書 & 續借',
    category: 'campus',
  });
});

it('keeps five primary destinations and retains exploration, the assistant and service search separately', () => {
  navigation.search = 'schoolId=nthu&session=private';
  render(<AppHeader />);
  const nav = screen.getByRole('navigation', { name: '主要導覽' });
  const links = Array.from(nav.querySelectorAll('a'));
  expect(links.map((link) => link.textContent)).toEqual(['今天', '課務', '校園', '交流', '我的']);
  expect(links.map((link) => new URL(link.href).pathname)).toEqual([
    '/',
    '/classroom',
    '/life',
    '/connect',
    '/profile',
  ]);
  expect(new URL(screen.getByRole<HTMLAnchorElement>('link', { name: '探索' }).href).pathname).toBe('/explore');
  expect(new URL(screen.getByRole<HTMLAnchorElement>('link', { name: '交流' }).href).pathname).toBe('/connect');
  for (const link of links) {
    const destination = new URL(link.href);
    expect(destination.searchParams.get('schoolId')).toBe('nthu');
    expect(destination.searchParams.has('session')).toBe(false);
  }
  const menu = screen.getByText('搜尋與所有服務').closest('details')!;
  expect(nav.contains(menu)).toBe(false);
  fireEvent.keyDown(document, { key: 'k', ctrlKey: true });
  expect(menu.open).toBe(true);
  expect(document.activeElement).toBe(screen.getByRole('searchbox', { name: '搜尋服務' }));
});

it.each(['/map', '/library', '/calendar', '/assignments'])('starts with a compact menu on %s and exposes secondary services on request', (pathname) => {
  navigation.pathname = pathname;
  render(<CampusServiceMenu />);
  fireEvent.click(screen.getByText('搜尋與所有服務'));
  expect(expandedLinks()).toHaveLength(9);
  expect(screen.getByRole('link', { name: '刪除帳號' }).closest('details')!.open).toBe(false);
  expect(screen.getByRole('link', { name: '教材收藏' }).closest('details')!.open).toBe(false);
  fireEvent.click(screen.getByLabelText('課程與作業的相關服務'));
  expect(screen.getByRole('link', { name: '教材收藏' }).closest('details')!.open).toBe(true);
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: '學分' } });
  expect(screen.getByRole('link', { name: '學分規劃' })).toBeTruthy();
});

it('does not reset a category when a nested disclosure toggles', async () => {
  render(<CampusServiceMenu />);
  fireEvent.click(screen.getByText('搜尋與所有服務'));
  fireEvent.click(screen.getByRole('button', { name: '篩選學習與課務' }));
  const summary = screen.getByLabelText('課程與作業的相關服務');
  fireEvent.click(summary);
  fireEvent.click(summary);
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  expect(screen.getByRole('button', { name: '篩選學習與課務' }).getAttribute('aria-pressed')).toBe(
    'true',
  );
  expect(screen.getByText('搜尋與所有服務').closest('details')!.open).toBe(true);
});

it('restores the expanded service family when returning to the menu origin', () => {
  const view = render(<CampusServiceMenu />);
  fireEvent.click(screen.getByText('搜尋與所有服務'));
  fireEvent.click(screen.getByLabelText('課程與作業的相關服務'));
  fireEvent.click(screen.getByRole('link', { name: '教材收藏' }));
  navigation.pathname = '/classroom/material-bookmarks';
  view.rerender(<CampusServiceMenu />);
  navigation.pathname = '/map';
  view.rerender(<CampusServiceMenu />);
  expect(screen.getByText('搜尋與所有服務').closest('details')!.open).toBe(true);
  expect(screen.getByRole('link', { name: '教材收藏' }).closest('details')!.open).toBe(true);
  expect(screen.getByRole('link', { name: '校園地圖' }).getAttribute('aria-current')).toBe('page');
  expect(screen.getByRole('link', { name: '教材收藏' }).getAttribute('aria-current')).toBeNull();
});

describe.each(directoryStorageFailures)('menu navigation with storage %s', (failure) => {
  it.each(['service link', 'directory link', 'submit'] as const)('follows the %s', (entry) => {
    render(<CampusServiceMenu />);
    const menu = screen.getByText('搜尋與所有服務').closest('details')!;
    fireEvent.click(screen.getByText('搜尋與所有服務'));
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: '借書' } });
    const link =
      entry === 'service link'
        ? screen.getByRole('link', { name: '圖書館' })
        : screen.getByRole('link', { name: /尋找校園服務/ });
    const expectedPath = entry === 'service link' ? '/library' : '/search';
    const click = vi.fn();
    document.addEventListener('click', click);
    const previousState = window.history.state;
    const storage = rejectDirectoryStorage(failure);
    try {
      fireEvent.click(entry === 'submit' ? screen.getByRole('button', { name: '查看結果' }) : link);
      const linkClicks = click.mock.calls
        .map(([event]) => event as MouseEvent)
        .filter((event) => event.target === link);
      expect(linkClicks).toHaveLength(1);
      expect(linkClicks[0].defaultPrevented).toBe(false);
      expect(new URL((link as HTMLAnchorElement).href).pathname).toBe(expectedPath);
      expect(menu.open).toBe(false);
      expect(screen.queryByText('搜尋草稿暫時無法儲存，請稍後再試。')).toBeNull();
    } finally {
      document.removeEventListener('click', click);
      storage.mockRestore();
    }
    expect(window.history.state).toEqual(previousState);
  });
});

it.each([{ metaKey: true }, { ctrlKey: true }, { shiftKey: true }, { altKey: true }])(
  'keeps the open search and current history intact for modified service clicks %j',
  (modifiers) => {
    render(<CampusServiceMenu />);
    fireEvent.click(screen.getByText('搜尋與所有服務'));
    fireEvent.click(screen.getByRole('button', { name: '篩選校園生活' }));
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: '借書' } });
    const original = window.history.state;
    fireEvent.click(screen.getByRole('link', { name: '圖書館' }), modifiers);
    expect(screen.getByText('搜尋與所有服務').closest('details')!.open).toBe(true);
    expect((screen.getByRole('searchbox') as HTMLInputElement).value).toBe('借書');
    expect(screen.getByRole('button', { name: '篩選校園生活' }).getAttribute('aria-pressed')).toBe(
      'true',
    );
    expect(window.history.state).toEqual(original);
    expect(sessionStorage.getItem('campus.directory.search.v1')).toBeNull();
  },
);

it.each(['cancelled', 'new-tab', 'download'])(
  'does not discard the search for a %s service link',
  (kind) => {
    render(<CampusServiceMenu />);
    fireEvent.click(screen.getByText('搜尋與所有服務'));
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: '借書' } });
    const link = screen.getByRole('link', { name: '圖書館' });
    if (kind === 'cancelled')
      link.addEventListener('click', (event) => event.preventDefault(), { once: true });
    if (kind === 'new-tab') link.setAttribute('target', '_blank');
    if (kind === 'download') link.setAttribute('download', 'service.txt');
    fireEvent.click(link);
    expect(screen.getByText('搜尋與所有服務').closest('details')!.open).toBe(true);
    expect((screen.getByRole('searchbox') as HTMLInputElement).value).toBe('借書');
    expect(sessionStorage.getItem('campus.directory.search.v1')).toBeNull();
  },
);

it('keeps the search open when the full directory is opened in another tab', () => {
  render(<CampusServiceMenu />);
  fireEvent.click(screen.getByText('搜尋與所有服務'));
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: '借書' } });
  fireEvent.click(screen.getByRole('link', { name: /尋找校園服務/ }), { metaKey: true });
  expect(screen.getByText('搜尋與所有服務').closest('details')!.open).toBe(true);
  expect((screen.getByRole('searchbox') as HTMLInputElement).value).toBe('借書');
  expect(sessionStorage.getItem('campus.directory.search.v1')).toBeNull();
});

it('submits the explicit search with the same filters and campus, without forwarding unrelated parameters', () => {
  navigation.search = 'schoolId=pu&campus=pu&session=private&q=old';
  window.history.replaceState({}, '', `/map?${navigation.search}`);
  render(<CampusServiceMenu />);
  fireEvent.click(screen.getByText('搜尋與所有服務'));
  fireEvent.click(screen.getByRole('button', { name: '篩選校園生活' }));
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: '借書 & 續借' } });
  const directory = screen.getByRole('link', { name: /尋找校園服務/ });
  const follow = vi.fn(() => directory.getAttribute('href'));
  directory.addEventListener('click', follow);
  fireEvent.click(screen.getByRole('button', { name: '查看結果' }));
  expect(follow).toHaveBeenCalledTimes(1);
  const destination = new URL(follow.mock.results[0].value!, window.location.origin);
  expect(destination.pathname).toBe('/search');
  expect(Object.fromEntries(destination.searchParams)).toEqual({
    schoolId: 'pu',
    campus: 'pu',
    q: '借書 & 續借',
    category: 'campus',
  });
  expect(screen.getByText('搜尋與所有服務').closest('details')!.open).toBe(false);
});

it('lets Enter choose Chinese characters before allowing an explicit full-search submission', () => {
  render(<CampusServiceMenu />);
  fireEvent.click(screen.getByText('搜尋與所有服務'));
  const input = screen.getByRole('searchbox');
  const form = screen.getByRole('search', { name: '搜尋校園服務' });
  const directory = screen.getByRole('link', { name: /尋找校園服務/ });
  const follow = vi.fn(() => directory.getAttribute('href'));
  directory.addEventListener('click', follow);
  input.focus();
  fireEvent.compositionStart(input);
  fireEvent.change(input, { target: { value: '圖書' } });
  fireEvent.keyDown(input, { key: 'ArrowDown', isComposing: false });
  expect(document.activeElement).toBe(input);
  fireEvent.keyDown(input, { key: 'Escape', isComposing: false });
  expect(screen.getByText('搜尋與所有服務').closest('details')!.open).toBe(true);
  expect(fireEvent.keyDown(input, { key: 'Enter', isComposing: true })).toBe(false);
  fireEvent.submit(form);
  expect(follow).not.toHaveBeenCalled();
  expect(screen.getByText('搜尋與所有服務').closest('details')!.open).toBe(true);
  fireEvent.compositionEnd(input);
  expect(fireEvent.keyDown(input, { key: 'Enter', keyCode: 229 })).toBe(false);
  expect(follow).not.toHaveBeenCalled();
  fireEvent.change(input, { target: { value: '圖書館' } });
  expect(fireEvent.keyDown(input, { key: 'Enter' })).toBe(true);
  fireEvent.submit(form);
  expect(follow).toHaveBeenCalledTimes(1);
  expect(follow.mock.results[0].value).toBe('/search?q=%E5%9C%96%E6%9B%B8%E9%A4%A8');
  expect(screen.getByText('搜尋與所有服務').closest('details')!.open).toBe(false);
});

it('retains page focus when a delayed open toggle arrives after restoring the directory', async () => {
  const view = render(
    <>
      <button type="button">頁面內容</button>
      <CampusServiceMenu />
    </>,
  );
  fireEvent.click(screen.getByText('搜尋與所有服務'));
  fireEvent.change(screen.getByRole('searchbox', { name: '搜尋服務' }), {
    target: { value: '借書' },
  });
  fireEvent.click(screen.getByRole('link', { name: '圖書館' }));
  navigation.pathname = '/library';
  window.history.replaceState({}, '', '/library');
  view.rerender(
    <>
      <button type="button">頁面內容</button>
      <CampusServiceMenu />
    </>,
  );
  const page = screen.getByRole('button', { name: '頁面內容' });
  page.focus();
  navigation.pathname = '/map';
  window.history.replaceState({}, '', '/map');
  view.rerender(
    <>
      <button type="button">頁面內容</button>
      <CampusServiceMenu />
    </>,
  );
  const menu = screen.getByText('搜尋與所有服務').closest('details')!;
  expect(document.activeElement).toBe(page);

  await dispatchToggleAfterTask(menu);

  expect(menu.open).toBe(true);
  expect((screen.getByRole('searchbox', { name: '搜尋服務' }) as HTMLInputElement).value).toBe(
    '借書',
  );
  expect(document.activeElement).toBe(page);
});

describe('asking nuni from the service search', () => {
  function workspaceWith(requestEntry: (entry: { prompt: string; schoolId?: string | null }) => boolean) {
    return {
      open: false,
      hasStarted: false,
      paused: false,
      draft: '',
      setDraft: vi.fn(),
      openWorkspace: vi.fn(),
      requestEntry: vi.fn(requestEntry),
      minimize: vi.fn(),
      scopeKey: 'guest',
      identityKey: 'guest',
    };
  }

  it('offers the typed words as a draft question after the services, never as a sent one', () => {
    navigation.search = 'schoolId=nthu&campus=nthu';
    const workspace = workspaceWith(() => true);
    render(
      <AssistantWorkspaceContext.Provider value={workspace}>
        <CampusServiceMenu />
      </AssistantWorkspaceContext.Provider>,
    );
    const menu = screen.getByText('搜尋與所有服務').closest('details')!;
    menu.open = true;
    const search = screen.getByRole('searchbox', { name: '搜尋服務' });
    expect(screen.queryByRole('link', { name: /^問 nuni「/ })).toBeNull();
    fireEvent.change(search, { target: { value: ' 借書 ' } });
    // The services stay first; the count only covers services.
    fireEvent.keyDown(search, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(screen.getByRole('link', { name: '圖書館' }));
    expect(screen.getByRole('status').textContent).toBe('找到 1 項服務');
    const ask = screen.getByRole('link', { name: '問 nuni「借書」' });
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(ask);
    expect(document.getElementById(ask.getAttribute('aria-describedby')!)?.textContent).toBe(
      '會放進助理的問題欄，不會自動送出。',
    );
    const fallback = new URL(ask.getAttribute('href')!, 'https://campus.example');
    expect(fallback.pathname).toBe('/ai-assistant');
    expect(Object.fromEntries(fallback.searchParams)).toEqual({
      q: '借書',
      schoolId: 'nthu',
      campus: 'nthu',
    });

    const click = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 });
    act(() => {
      ask.dispatchEvent(click);
    });
    expect(workspace.requestEntry).toHaveBeenCalledTimes(1);
    expect(workspace.requestEntry).toHaveBeenCalledWith({ prompt: '借書', schoolId: 'nthu' });
    expect(click.defaultPrevented).toBe(true);
    expect(menu.open).toBe(false);
    expect((search as HTMLInputElement).value).toBe('');
    // The row is gone; focus waits on the menu trigger, where closing the assistant returns.
    expect(document.activeElement).toBe(menu.querySelector('summary'));
  });

  it('falls back to the assistant page, which also only fills in the question', () => {
    const workspace = workspaceWith(() => false);
    render(
      <AssistantWorkspaceContext.Provider value={workspace}>
        <CampusServiceMenu />
      </AssistantWorkspaceContext.Provider>,
    );
    const menu = screen.getByText('搜尋與所有服務').closest('details')!;
    menu.open = true;
    fireEvent.change(screen.getByRole('searchbox', { name: '搜尋服務' }), {
      target: { value: '找不到的服務也可以問' },
    });
    expect(screen.getByRole('heading', { name: '沒有符合的服務' })).toBeTruthy();
    const ask = screen.getByRole('link', { name: '問 nuni「找不到的服務也可以問」' });
    const click = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 });
    act(() => {
      ask.dispatchEvent(click);
    });
    expect(workspace.requestEntry).toHaveBeenCalledTimes(1);
    // Not handled in place: the link navigates to the prefilled assistant page.
    expect(click.defaultPrevented).toBe(false);
  });

  it('writes the shortcut the way this device does', () => {
    const platform = vi.spyOn(navigator, 'platform', 'get').mockReturnValue('MacIntel');
    const view = render(<CampusServiceMenu />);
    const summary = screen.getByText('搜尋與所有服務').closest('summary')!;
    expect(summary.querySelector('kbd')?.textContent).toBe('⌘K');
    expect(summary.getAttribute('aria-keyshortcuts')).toBe('Control+k Meta+k');
    view.unmount();
    platform.mockReturnValue('Win32');
    render(<CampusServiceMenu />);
    expect(
      screen.getByText('搜尋與所有服務').closest('summary')!.querySelector('kbd')?.textContent,
    ).toBe('Ctrl K');
    platform.mockRestore();
  });
});

it('measures the sticky title row into the sheet scroll padding as its height changes', () => {
  // jsdom has no layout or ResizeObserver, so stub both and drive each measurement by hand.
  const callbacks: ResizeObserverCallback[] = [];
  const observe = vi.fn();
  const disconnect = vi.fn();
  class ResizeObserverStub {
    constructor(callback: ResizeObserverCallback) {
      callbacks.push(callback);
    }
    observe = observe;
    unobserve = vi.fn();
    disconnect = disconnect;
  }
  vi.stubGlobal('ResizeObserver', ResizeObserverStub);
  try {
    const { unmount } = render(<CampusServiceMenu />);
    const head = screen.getByRole('heading', { name: '找服務' }).parentElement!;
    const sheet = head.parentElement!;
    const notify = () => callbacks[callbacks.length - 1]?.([], {} as ResizeObserver);

    head.getBoundingClientRect = () => ({ height: 75.39 }) as DOMRect;
    act(() => notify());
    expect(sheet.style.getPropertyValue('--menu-head-height')).toBe('76px');
    expect(observe).toHaveBeenCalledWith(head, { box: 'border-box' });

    head.getBoundingClientRect = () => ({ height: 118.2 }) as DOMRect;
    act(() => notify());
    expect(sheet.style.getPropertyValue('--menu-head-height')).toBe('119px');

    unmount();
    expect(disconnect).toHaveBeenCalled();
  } finally {
    vi.unstubAllGlobals();
  }
});

it('re-measures the title row after navigation remounts the sheet', () => {
  // The root <details> is keyed by pathname, so a navigation replaces the sheet and head nodes.
  const callbacks: ResizeObserverCallback[] = [];
  const observe = vi.fn();
  class ResizeObserverStub {
    constructor(callback: ResizeObserverCallback) {
      callbacks.push(callback);
    }
    observe = observe;
    unobserve = vi.fn();
    disconnect = vi.fn();
  }
  vi.stubGlobal('ResizeObserver', ResizeObserverStub);
  try {
    const { rerender } = render(<CampusServiceMenu />);
    navigation.pathname = '/lms-admin/members';
    rerender(<CampusServiceMenu />);
    const head = screen.getByRole('heading', { name: '找服務' }).parentElement!;
    const sheet = head.parentElement!;
    head.getBoundingClientRect = () => ({ height: 57.2 }) as DOMRect;

    act(() => callbacks[callbacks.length - 1]?.([], {} as ResizeObserver));

    expect(observe).toHaveBeenLastCalledWith(head, { box: 'border-box' });
    expect(sheet.style.getPropertyValue('--menu-head-height')).toBe('58px');
  } finally {
    vi.unstubAllGlobals();
  }
});
