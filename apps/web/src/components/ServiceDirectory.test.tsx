import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { AnchorHTMLAttributes, MouseEvent } from 'react';
import { afterAll, afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ServiceDirectory } from './ServiceDirectory';
import { CampusServiceList } from './campus/CampusServiceList';

const navigation = vi.hoisted(() => ({ search: '' }));
const selectedSchool = vi.hoisted(() => vi.fn());
vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(navigation.search),
}));
vi.mock('./SelectedSchoolProvider', () => ({ useOptionalSelectedSchool: selectedSchool }));
vi.mock('next/link', () => ({
  useLinkStatus: () => ({ pending: false }),
  default: ({ onClick, ...props }: AnchorHTMLAttributes<HTMLAnchorElement>) => (
    <a
      {...props}
      onClick={(event: MouseEvent<HTMLAnchorElement>) => {
        onClick?.(event);
        event.preventDefault();
      }}
    />
  ),
}));

const nextHistoryState = {
  __NA: true,
  __PRIVATE_NEXTJS_INTERNALS_TREE: ['root', { children: ['life', {}] }],
  unrelated: { retained: true },
};
const lifeUrl = '/life?campus=pu&group=resources&q=%E5%80%9F%E6%9B%B8#services';
const originalScroll = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollIntoView');

function location(url: string, state: unknown = nextHistoryState) {
  window.history.replaceState(state, '', url);
  navigation.search = window.location.search.slice(1);
}

function pop(url: string, state: unknown) {
  location(url, state);
  act(() => window.dispatchEvent(new PopStateEvent('popstate', { state })));
}

function leaveLibrary() {
  location(lifeUrl);
  const view = render(<ServiceDirectory journey="life" />);
  fireEvent.click(screen.getByRole('link', { name: '圖書館' }));
  const entry = window.history.state;
  view.unmount();
  location('/library?campus=pu', { __NA: true });
  return entry;
}

beforeEach(() => {
  selectedSchool.mockReturnValue(null);
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {
    configurable: true,
    value: vi.fn(),
  });
  pop('/life?campus=pu', nextHistoryState);
});

afterEach(() => {
  cleanup();
  pop('/life', null);
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  selectedSchool.mockReset();
});

afterAll(() => {
  if (originalScroll)
    Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', originalScroll);
  else Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView');
});

it('Back arrives while the directory is unmounted and restores its original result once', () => {
  const entry = leaveLibrary();
  pop(lifeUrl, entry);
  const view = render(<ServiceDirectory journey="life" />);
  expect(document.activeElement).toBe(screen.getByRole('link', { name: '圖書館' }));
  expect(screen.getByRole('searchbox').getAttribute('value')).toBe('借書');
  expect(screen.getByRole('button', { name: '移除分類「校園資源」' })).toBeTruthy();

  const search = screen.getByRole('searchbox');
  search.focus();
  view.rerender(<ServiceDirectory journey="life" />);
  expect(document.activeElement).toBe(search);
  expect(window.history.state).toEqual(entry);
});

it('idle heading keeps 服務目錄 without a visible item-count label', () => {
  render(<ServiceDirectory journey="life" />);
  const heading = screen.getByRole('heading', { name: '服務目錄', level: 2 });
  expect(heading.textContent).toBe('服務目錄');
  const count = document.getElementById(heading.getAttribute('aria-describedby')!);
  expect(count?.textContent).toMatch(/共 \d+ 項服務/);
  expect(count?.className).toMatch(/srOnly/);
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: '借書' } });
  expect(screen.getByRole('heading', { name: '搜尋結果', level: 2 })).toBe(heading);
  expect(screen.getByRole('status').textContent).toBe('找到 1 項服務');
  expect(screen.getByRole('status').className).toMatch(/resultCount/);
});

it('service rows show only the service name, without per-row access captions', () => {
  render(<ServiceDirectory journey="life" />);
  fireEvent.click(screen.getByLabelText('附近餐廳的其他入口'));
  const order = screen.getByRole('link', { name: '點餐與取餐' });
  expect(order.getAttribute('aria-description')).toBeNull();
  const orderAccess = document.getElementById(order.getAttribute('aria-describedby')!);
  expect(orderAccess?.textContent).toMatch(/nuni 帳號|目前還不能線上點餐/);
  expect(orderAccess?.className).toMatch(/srOnly/);
  const library = screen.getByRole('link', { name: '圖書館' });
  const libraryAccess = document.getElementById(library.getAttribute('aria-describedby')!);
  expect(libraryAccess?.textContent).toContain('可直接瀏覽');
  expect(libraryAccess?.className).toMatch(/srOnly/);
  for (const caption of ['可直接瀏覽', 'nuni 帳號', 'TronClass 帳號', '儲存在此裝置']) {
    for (const node of screen.queryAllByText(caption, { exact: false })) {
      expect(node.className).toMatch(/srOnly/);
    }
  }
  expect(screen.queryByText('從這裡開始', { exact: false })).toBeNull();
  expect(screen.queryByRole('checkbox')).toBeNull();
  expect(screen.queryByRole('button', { name: '查看結果' })).toBeNull();
});

it('a shared visitor-only link can be cleared without losing the campus or input focus', () => {
  location('/life?campus=pu&access=public');
  render(<ServiceDirectory journey="life" />);
  expect(screen.getByRole('heading', { name: '免登入服務' })).toBeTruthy();
  expect(screen.getByRole('link', { name: '餐廳' }).getAttribute('href')).toBe(
    '/cafeteria?campus=pu',
  );
  expect(screen.queryByRole('link', { name: '點餐與取餐' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '移除免登入限制' }));
  expect(new URL(window.location.href).searchParams.get('campus')).toBe('pu');
  expect(new URL(window.location.href).searchParams.has('access')).toBe(false);
  expect(screen.getByRole('link', { name: '點餐與取餐' })).toBeTruthy();
  expect(document.activeElement).toBe(screen.getByRole('searchbox'));
});

it.each([
  ['移除關鍵字「借書」', 'q', 'searchbox'],
  ['移除免登入限制', 'access', 'searchbox'],
] as const)('removes one filter through %s while keeping the other choices and campus', (label, removed, focusRole) => {
  location('/life?campus=pu&group=resources&q=%E5%80%9F%E6%9B%B8&access=public#services');
  render(<ServiceDirectory journey="life" />);
  const button = screen.getByRole('button', { name: label });
  button.focus();
  fireEvent.click(button);
  const params = new URL(window.location.href).searchParams;
  expect(params.get('campus')).toBe('pu');
  expect(window.location.hash).toBe('#services');
  expect(params.has(removed)).toBe(false);
  for (const [key, value] of [['q', '借書'], ['group', 'resources'], ['access', 'public']]) {
    if (key !== removed) expect(params.get(key)).toBe(value);
  }
  expect(screen.queryByRole('button', { name: label })).toBeNull();
  expect(document.activeElement).toBe(screen.getByRole(focusRole));
});

it('recovers a sign-in-only result without discarding the keyword or category', () => {
  location('/connect?campus=pu&group=people&q=%E5%A5%BD%E5%8F%8B&access=public');
  render(<ServiceDirectory journey="connect" />);
  expect(screen.getByRole('heading', { name: '沒有找到符合的服務' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '不限登入狀態' }));
  const params = new URL(window.location.href).searchParams;
  expect(params.get('q')).toBe('好友');
  expect(params.get('group')).toBe('people');
  expect(params.get('campus')).toBe('pu');
  expect(params.has('access')).toBe(false);
  expect(screen.getByRole('link', { name: '找人' }).getAttribute('href')).toBe('/friends?campus=pu');
  expect(document.activeElement).toBe(screen.getByRole('searchbox'));
});

it('Forward to the service and Back again can restore the same history entry again', () => {
  const entry = leaveLibrary();
  pop(lifeUrl, entry);
  const view = render(<ServiceDirectory journey="life" />);
  expect(document.activeElement).toBe(screen.getByRole('link', { name: '圖書館' }));
  view.unmount();
  pop('/library?campus=pu', { __NA: true });
  pop(lifeUrl, entry);
  render(<ServiceDirectory journey="life" />);
  expect(document.activeElement).toBe(screen.getByRole('link', { name: '圖書館' }));
});

it('a first render or fresh main-navigation entry does not restore a saved history record', () => {
  const entry = leaveLibrary();
  location(lifeUrl, entry);
  const first = render(<ServiceDirectory journey="life" />);
  expect(document.activeElement).not.toBe(screen.getByRole('link', { name: '圖書館' }));
  first.unmount();
  location('/life?campus=pu', { __NA: true });
  render(<ServiceDirectory journey="life" />);
  expect(document.activeElement).not.toBe(screen.getByRole('link', { name: '圖書館' }));
});

it.each([
  '/life?campus=nthu&group=resources&q=%E5%80%9F%E6%9B%B8#services',
  '/life?campus=pu&group=resources#services',
  '/life?campus=pu&group=resources&q=%E5%80%9F%E6%9B%B8#different',
])('does not restore an old service into a different campus, filter or fragment: %s', (url) => {
  const entry = leaveLibrary();
  pop(url, entry);
  render(<ServiceDirectory journey="life" />);
  expect(document.activeElement).not.toBe(screen.getByRole('link', { name: '圖書館' }));
});

it('does not restore a query-free directory after its resolved campus preference changes', () => {
  selectedSchool.mockReturnValue({
    selectedSchool: { id: 'pu', code: 'PU' },
    loading: false,
    catalogStatus: 'ready',
  });
  location('/life');
  const view = render(<ServiceDirectory journey="life" />);
  fireEvent.click(screen.getByRole('link', { name: '圖書館' }));
  const entry = window.history.state;
  view.unmount();
  location('/library?campus=pu', { __NA: true });
  selectedSchool.mockReturnValue({
    selectedSchool: { id: 'nthu', code: 'NTHU' },
    loading: false,
    catalogStatus: 'ready',
  });
  pop('/life', entry);
  render(<ServiceDirectory journey="life" />);
  const library = screen.getByRole('link', { name: '圖書館' });
  expect(library.getAttribute('href')).toContain('campus=nthu');
  expect(document.activeElement).not.toBe(library);
});

it('opens only the parent disclosure needed to restore a child entry', () => {
  const url = '/life?campus=pu&group=daily';
  location(url);
  const view = render(<ServiceDirectory journey="life" />);
  const child = screen.getByRole('link', { name: '餐廳' });
  const parent = child.closest('details')!;
  parent.open = true;
  fireEvent.click(child);
  const entry = window.history.state;
  view.unmount();
  location('/cafeteria?campus=pu', { __NA: true });
  pop(url, entry);
  render(<ServiceDirectory journey="life" />);
  const restored = screen.getByRole('link', { name: '餐廳' });
  expect(restored.closest('details')!.open).toBe(true);
  expect(document.activeElement).toBe(restored);
});

it('does not restore a service that the current catalog no longer exposes', () => {
  vi.stubEnv('NEXT_PUBLIC_ONLINE_ORDERING', 'true');
  const url = '/life?campus=pu&group=daily';
  location(url);
  const view = render(<ServiceDirectory journey="life" />);
  const order = screen.getByRole('link', { name: 'App 餐廳訂單' });
  order.closest('details')!.open = true;
  fireEvent.click(order);
  const entry = window.history.state;
  view.unmount();
  location('/orders?campus=pu', { __NA: true });
  vi.stubEnv('NEXT_PUBLIC_ONLINE_ORDERING', 'false');
  pop(url, entry);
  render(<ServiceDirectory journey="life" />);
  expect(screen.queryByRole('link', { name: 'App 餐廳訂單' })).toBeNull();
  expect(screen.getByRole('link', { name: '餐廳' }).closest('details')!.open).toBe(false);
  expect(document.activeElement?.tagName).toBe('BODY');
});

it('restores the selected conversation entry without crossing into the life directory', () => {
  const url = '/connect?campus=pu&group=people&q=%E5%A5%BD%E5%8F%8B';
  location(url);
  const view = render(<ServiceDirectory journey="connect" />);
  fireEvent.click(screen.getByRole('link', { name: '找人' }));
  const entry = window.history.state;
  view.unmount();
  location('/friends?campus=pu', { __NA: true });
  pop(url, entry);
  render(<ServiceDirectory journey="connect" />);
  expect(document.activeElement).toBe(screen.getByRole('link', { name: '找人' }));
});

it('keeps Next history data and unrelated fields, but filter edits remove the old return', () => {
  location('/life?campus=pu');
  render(<ServiceDirectory journey="life" />);
  fireEvent.click(screen.getByRole('link', { name: '圖書館' }));
  expect(window.history.state).toMatchObject(nextHistoryState);
  expect(Object.keys(window.history.state)).toHaveLength(Object.keys(nextHistoryState).length + 1);
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: '公車' } });
  expect(window.history.state).toEqual({ ...nextHistoryState, __NA: undefined });
  expect(window.location.search).toBe('?campus=pu&q=%E5%85%AC%E8%BB%8A');
});

it.each([
  { ctrlKey: true },
  { metaKey: true },
  { shiftKey: true },
  { altKey: true },
  { button: 1 },
])('opening another tab/window does not mark the current entry: %j', (modifier) => {
  location('/life?campus=pu');
  render(<ServiceDirectory journey="life" />);
  fireEvent.click(screen.getByRole('link', { name: '圖書館' }), modifier);
  expect(window.history.state).toEqual(nextHistoryState);
});

it.each([
  { journey: 'life', query: '', heading: '服務目錄' },
  { journey: 'connect', query: '', heading: '服務目錄' },
  { journey: 'life', query: '&q=借書', heading: '搜尋結果' },
  { journey: 'connect', query: '&q=好友', heading: '搜尋結果' },
  { journey: 'life', query: '&q=找不到的服務xyz', heading: '搜尋結果' },
  { journey: 'connect', query: '&q=找不到的服務xyz', heading: '搜尋結果' },
  { journey: 'life', query: '&group=travel', heading: '出門與交通' },
  { journey: 'connect', query: '&group=people', heading: '找人與聊天' },
  { journey: 'life', query: '&access=public', heading: '免登入服務' },
  { journey: 'connect', query: '&access=public', heading: '免登入服務' },
] as const)(
  'explicit search in $journey focuses its $heading result, including empty and filter-only states ($query)',
  ({ journey, query, heading }) => {
    location(`/${journey}?campus=pu${query}#services`);
    render(<ServiceDirectory journey={journey} />);
    const input = screen.getByRole('searchbox');
    input.focus();
    const previousUrl = window.location.href;
    const previousState = window.history.state;

    fireEvent.submit(screen.getByRole('search'));

    const resultHeading = screen.getByRole('heading', { name: heading, level: 2 });
    const region = screen.getByRole('region', { name: '服務搜尋結果' });
    expect(document.activeElement).toBe(resultHeading);
    expect(resultHeading.getAttribute('tabindex')).toBe('-1');
    expect(region.id).toBe(input.getAttribute('aria-controls'));
    expect(region.contains(resultHeading)).toBe(true);
    expect(resultHeading.getAttribute('aria-describedby')).toBe(screen.getByRole('status').id);
    expect(screen.getByRole('status').className).toMatch(query ? /resultCount/ : /srOnly/);
    expect(window.location.href).toBe(previousUrl);
    expect(window.history.state).toEqual(previousState);
  },
);

it.each(['life', 'connect'] as const)(
  'Enter submits to the result heading without a separate search button in %s',
  (journey) => {
    location(`/${journey}?campus=pu`);
    render(<ServiceDirectory journey={journey} />);
    expect(screen.queryByRole('button', { name: '查看結果' })).toBeNull();
    const input = screen.getByRole('searchbox');
    input.focus();
    expect(fireEvent.keyDown(input, { key: 'Enter' })).toBe(true);
    fireEvent.submit(screen.getByRole('search'));
    expect(document.activeElement).toBe(screen.getByRole('heading', { name: '服務目錄', level: 2 }));
  },
);

it('live filtering keeps the current control focused and preserves the result heading across result states', () => {
  render(<ServiceDirectory journey="life" />);
  const input = screen.getByRole('searchbox');
  const heading = screen.getByRole('heading', { name: '服務目錄', level: 2 });
  input.focus();
  fireEvent.change(input, { target: { value: '借書' } });
  expect(document.activeElement).toBe(input);
  expect(screen.getByRole('heading', { name: '搜尋結果', level: 2 })).toBe(heading);
  expect(screen.getByRole('link', { name: '圖書館' })).toBeTruthy();

  fireEvent.change(input, { target: { value: '借書無此服務' } });
  expect(document.activeElement).toBe(input);
  expect(screen.getByRole('heading', { name: '找不到相關服務' })).toBeTruthy();
  expect(screen.getByRole('heading', { name: '搜尋結果', level: 2 })).toBe(heading);
  fireEvent.submit(screen.getByRole('search'));
  expect(document.activeElement).toBe(heading);

  fireEvent.click(screen.getByRole('button', { name: '移除關鍵字「借書無此服務」' }));
  expect(document.activeElement).toBe(input);
  expect(screen.getByRole('heading', { name: '服務目錄', level: 2 })).toBe(heading);
});

it('composition keeps Enter and Escape with the input method and does not submit unfinished text', () => {
  render(<ServiceDirectory journey="life" />);
  const input = screen.getByRole('searchbox') as HTMLInputElement;
  const form = screen.getByRole('search');
  input.focus();
  fireEvent.compositionStart(input);
  fireEvent.change(input, { target: { value: '借' } });
  expect(fireEvent.keyDown(input, { key: 'Enter' })).toBe(false);
  fireEvent.keyDown(input, { key: 'Escape' });
  fireEvent.submit(form);
  expect(document.activeElement).toBe(input);
  expect(input.value).toBe('借');
  expect(new URL(window.location.href).searchParams.has('q')).toBe(false);

  fireEvent.compositionEnd(input, { data: '借書', target: { value: '借書' } });
  expect(new URL(window.location.href).searchParams.get('q')).toBe('借書');
  // Safari can report compositionend before the confirming Enter keydown.
  expect(fireEvent.keyDown(input, { key: 'Enter', keyCode: 229 })).toBe(false);
  fireEvent.keyDown(input, { key: 'Escape', keyCode: 229 });
  expect(document.activeElement).toBe(input);
  expect(input.value).toBe('借書');
  expect(fireEvent.keyDown(input, { key: 'Enter', isComposing: true })).toBe(false);
  fireEvent.keyDown(input, { key: 'Escape', isComposing: true });
  expect(input.value).toBe('借書');

  expect(fireEvent.keyDown(input, { key: 'Enter' })).toBe(true);
  fireEvent.submit(form);
  expect(document.activeElement).toBe(screen.getByRole('heading', { name: '搜尋結果', level: 2 }));
});

it('a search in the wrong category can expand without discarding the query, visitor filter or campus', () => {
  location('/life?school=PU&schoolId=pu&campus=pu&group=travel&access=public&q=借書#services');
  render(<ServiceDirectory journey="life" />);
  expect(screen.getByRole('heading', { name: '找不到相關服務' })).toBeTruthy();
  expect(screen.queryByRole('link', { name: '圖書館' })).toBeNull();

  fireEvent.click(screen.getByRole('button', { name: '搜尋所有分類' }));

  const url = new URL(window.location.href);
  expect(url.searchParams.get('q')).toBe('借書');
  expect(url.searchParams.has('group')).toBe(false);
  expect(url.searchParams.get('access')).toBe('public');
  expect(url.searchParams.get('school')).toBe('PU');
  expect(url.searchParams.get('schoolId')).toBe('pu');
  expect(url.searchParams.get('campus')).toBe('pu');
  expect(url.hash).toBe('#services');
  expect(screen.getByRole('link', { name: '圖書館' }).getAttribute('href')).toBe(
    '/library?school=PU&schoolId=pu&campus=pu',
  );
  expect(document.activeElement).toBe(screen.getByRole('searchbox'));
});

it('empty-query recovery clears only the search term and keeps account-required services filtered out', () => {
  location('/life?campus=pu&access=public&q=沒有這個服務xyz');
  render(<ServiceDirectory journey="life" />);

  fireEvent.click(screen.getByRole('button', { name: '清除關鍵字' }));

  const url = new URL(window.location.href);
  expect(url.searchParams.has('q')).toBe(false);
  expect(url.searchParams.get('access')).toBe('public');
  expect(url.searchParams.get('campus')).toBe('pu');
  expect(screen.getByRole('button', { name: '移除免登入限制' })).toBeTruthy();
  expect(screen.queryByRole('link', { name: '點餐與取餐' })).toBeNull();
  expect(screen.getByRole('link', { name: '餐廳' })).toBeTruthy();
  expect(document.activeElement).toBe(screen.getByRole('searchbox'));
});

it('categories show only their names and stay keyboard accessible while filtering', () => {
  const life = render(<ServiceDirectory journey="life" />);
  // 校園 (Figma M20) has one search and no category chips.
  expect(screen.queryByRole('group', { name: '服務分類' })).toBeNull();
  life.unmount();

  render(<ServiceDirectory journey="connect" />);
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: '好友' } });

  const updates = screen.getByRole('button', { name: '公告與通知' });
  const people = screen.getByRole('button', { name: '找人與聊天' });
  expect(updates.textContent).toBe('公告與通知');
  expect(people.textContent).toBe('找人與聊天');
  expect(screen.getByRole('button', { name: '全部' }).textContent).toBe('全部');
  updates.focus();
  expect(document.activeElement).toBe(updates);
  fireEvent.click(updates);
  expect(document.activeElement).toBe(updates);
  fireEvent.click(people);
  expect(screen.getByRole('link', { name: '找人' })).toBeTruthy();
});

it('the all-services journey preserves its filter, campus and exact return focus', () => {
  const url = '/services?campus=pu&group=account&q=個人資料申請';
  location(url);
  const view = render(<ServiceDirectory journey="all" />);
  const row = screen.getByRole('link', { name: '個人資料申請' });
  expect(row.getAttribute('href')).toBe('/privacy/requests?campus=pu');
  fireEvent.click(row);
  const state = window.history.state;
  expect(JSON.stringify(state)).toContain('"journey":"all"');
  view.unmount();
  location('/privacy/requests?campus=pu');
  pop(url, state);
  render(<ServiceDirectory journey="all" />);
  expect(document.activeElement).toBe(screen.getByRole('link', { name: '個人資料申請' }));
  expect((screen.getByRole('searchbox') as HTMLInputElement).value).toBe('個人資料申請');
  expect(screen.getByRole('button', { name: '帳號與協助' }).getAttribute('aria-pressed')).toBe('true');
});

it('an extra search row keeps the campus, its access note, the visitor filter and exact return focus', () => {
  const extras = () => [
    { name: '請假', href: '/leave' },
    { name: '全部服務', href: '/life/services', access: 'public' as const },
  ];
  const names = { '/leave': '請假', '/life/services': '全部服務' };
  const url = '/life?campus=pu&q=請假';
  location(url);
  const view = render(<ServiceDirectory journey="life" supplementalResults={extras} serviceNames={names} />);
  const row = screen.getByRole('link', { name: '請假' });
  expect(row.getAttribute('href')).toBe('/leave?campus=pu');
  expect(document.getElementById(row.getAttribute('aria-describedby')!)?.textContent).toBe('TronClass 帳號');
  fireEvent.click(row);
  const state = window.history.state;
  view.unmount();
  location('/leave?campus=pu');
  pop(url, state);
  const back = render(<ServiceDirectory journey="life" supplementalResults={extras} serviceNames={names} />);
  expect(document.activeElement).toBe(screen.getByRole('link', { name: '請假' }));
  back.unmount();

  location('/life?campus=pu&access=public&q=請假');
  render(<ServiceDirectory journey="life" supplementalResults={extras} serviceNames={names} />);
  expect(screen.queryByRole('link', { name: '請假' })).toBeNull();
  expect(screen.getByRole('link', { name: '全部服務' }).getAttribute('href')).toBe('/life/services?campus=pu');
});

it('the 校園 home lists keep the Back-to-row return, ignore modified clicks and do not steal focus on a fresh visit', () => {
  const campusHome = () => (
    <ServiceDirectory
      journey="life"
      idleContent={(onVisit) => <CampusServiceList scope="campus=pu" onVisit={onVisit} />}
    />
  );
  const url = '/life?campus=pu';
  location(url);
  const view = render(campusHome());
  const before = window.history.state;
  fireEvent.click(screen.getByRole('link', { name: '校園地圖' }), { ctrlKey: true });
  expect(window.history.state).toBe(before);

  fireEvent.click(screen.getByRole('link', { name: '校園地圖' }));
  const entry = window.history.state;
  expect(entry).not.toBe(before);
  view.unmount();
  location('/map?campus=pu', { __NA: true });

  location(url, entry);
  const fresh = render(campusHome());
  expect(document.activeElement).not.toBe(screen.getByRole('link', { name: '校園地圖' }));
  fresh.unmount();

  location('/map?campus=pu', { __NA: true });
  pop(url, entry);
  render(campusHome());
  expect(document.activeElement).toBe(screen.getByRole('link', { name: '校園地圖' }));
});
