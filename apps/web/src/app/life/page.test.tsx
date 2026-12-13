import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import LifePage from './page';

const selectedSchool = vi.hoisted(() => vi.fn());
const navigation = vi.hoisted(() => ({ search: '', suspend: false }));

vi.mock('@/components/SiteShell', () => ({
  SiteShell: ({ children }: { children: ReactNode }) => <main>{children}</main>,
}));
vi.mock('@/components/SelectedSchoolProvider', () => ({
  useOptionalSelectedSchool: selectedSchool,
}));
vi.mock('next/navigation', () => ({
  useSearchParams: () => {
    if (navigation.suspend) throw new Promise(() => {});
    return new URLSearchParams(navigation.search);
  },
}));

beforeEach(() => {
  selectedSchool.mockReturnValue(null);
  window.history.replaceState({}, '', '/life');
});
afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  selectedSchool.mockReset();
  navigation.search = '';
  navigation.suspend = false;
});

it('校園照 Figma 分成生活和校務兩組，一個搜尋，沒有分類按鈕', () => {
  render(<LifePage />);
  expect(screen.queryByRole('group', { name: '服務分類' })).toBeNull();
  for (const name of ['出門與交通', '吃飯與住宿', '校園資源']) {
    expect(screen.queryByRole('button', { name })).toBeNull();
  }
  expect(screen.queryByRole('link', { name: '搜尋校園服務' })).toBeNull();
  expect(screen.queryByRole('link', { name: '跨校公開交流' })).toBeNull();
  expect(screen.queryByRole('link', { name: '校園交流' })).toBeNull();
  expect(screen.queryByRole('link', { name: '課程與作業' })).toBeNull();
  expect(screen.queryByRole('link', { name: '數位學生證' })).toBeNull();
  expect(screen.getByRole('link', { name: '宿舍' }).getAttribute('href')).toBe('/dormitory');
  expect(screen.getByRole('link', { name: '活動' }).getAttribute('href')).toBe('/events');
  expect(screen.getByRole('heading', { name: '服務目錄', level: 2 })).toBeTruthy();
  const idleCount = screen.getByRole('status');
  expect(idleCount.textContent).toBe('共 12 項服務');
  expect(idleCount.className).toMatch(/srOnly/);
  expect(screen.queryByText(/找到 \d+ 項服務/)).toBeNull();
  const nav = screen.getByRole('navigation', { name: '校園服務' });
  const sections = within(nav).getAllByRole('heading', { level: 3 });
  expect(sections.map((heading) => heading.textContent)).toEqual(['生活', '校務']);
  const rows = (name: string) =>
    within(screen.getByRole('region', { name })).getAllByRole('link');
  expect(rows('生活').map((row) => [row.textContent, row.getAttribute('href')])).toEqual([
    ['校園餐飲', '/cafeteria'],
    ['圖書館', '/library'],
    ['校園地圖', '/map'],
    ['公車', '/bus'],
    ['宿舍', '/dormitory'],
    ['失物招領', '/lost-found'],
  ]);
  expect(rows('校務').map((row) => [row.textContent, row.getAttribute('href')])).toEqual([
    ['活動', '/events'],
    ['請假', '/leave'],
    ['社團', '/clubs'],
    ['職涯與實習', '/career'],
    ['學校資訊', '/school-info'],
    ['全部服務', '/life/services'],
  ]);
  expect(screen.getByPlaceholderText('找服務、地點或店家')).toBeTruthy();
});

it('一個搜尋也找得到只在完整目錄裡的入口', () => {
  render(<LifePage />);
  const search = screen.getByRole('searchbox', { name: '快速找服務' });
  fireEvent.change(search, { target: { value: '列印' } });
  expect(screen.getAllByRole('link').map((link) => link.getAttribute('href'))).toEqual(['/print']);
  expect(screen.getByRole('status').textContent).toBe('找到 1 項服務');
  fireEvent.change(search, { target: { value: '輪椅' } });
  expect(screen.getByRole('link', { name: '無障礙設施' }).getAttribute('href')).toBe('/map/accessibility');
  // A catalog entry that the shared directory already lists is shown once.
  fireEvent.change(search, { target: { value: '宿舍' } });
  expect(screen.getAllByRole('link', { name: '宿舍' })).toHaveLength(1);
});

it.each([
  ['請假', '/leave'],
  ['全部服務', '/life/services'],
  ['校園餐飲', '/cafeteria'],
  ['職涯與實習', '/career'],
] as const)('這一頁看得到的「%s」用完整名稱也搜得到，連結保留已選校園', (name, path) => {
  selectedSchool.mockReturnValue({ selectedSchool: { id: 'pu' }, loading: false, catalogStatus: 'ready' });
  navigation.search = 'campus=pu';
  render(<LifePage />);
  fireEvent.change(screen.getByRole('searchbox', { name: '快速找服務' }), { target: { value: name } });
  const link = screen.getByRole('link', { name });
  expect(link.querySelector('h3, h4')?.textContent).toBe(name);
  const href = new URL(link.getAttribute('href')!, 'https://nuni.tw');
  expect(href.pathname).toBe(path);
  expect(href.searchParams.get('campus')).toBe('pu');
  expect(href.searchParams.has('q')).toBe(false);
  expect(screen.getAllByRole('link', { name })).toHaveLength(1);
});

it('舊名稱也找得到同一列，結果用這一頁的名稱', () => {
  render(<LifePage />);
  const search = screen.getByRole('searchbox', { name: '快速找服務' });
  for (const [old, name, path] of [
    ['附近餐廳', '校園餐飲', '/cafeteria'],
    ['地圖', '校園地圖', '/map'],
    ['校園活動', '活動', '/events'],
    ['查看所有服務', '全部服務', '/life/services'],
    ['搜尋校園服務', '全部服務', '/life/services'],
  ] as const) {
    fireEvent.change(search, { target: { value: old } });
    expect(screen.getByRole('link', { name }).getAttribute('href')).toBe(path);
  }
});

it('補充的搜尋結果保留原本的帳號需求，免登入篩選只留不必登入的入口', () => {
  const view = render(<LifePage />);
  const search = screen.getByRole('searchbox', { name: '快速找服務' });
  fireEvent.change(search, { target: { value: '請假' } });
  const leave = screen.getByRole('link', { name: '請假' });
  const leaveAccess = document.getElementById(leave.getAttribute('aria-describedby')!);
  expect(leaveAccess?.textContent).toBe('TronClass 帳號');
  expect(leaveAccess?.className).toMatch(/srOnly/);
  fireEvent.change(search, { target: { value: '全部服務' } });
  const all = screen.getByRole('link', { name: '全部服務' });
  expect(document.getElementById(all.getAttribute('aria-describedby')!)?.textContent).toBe('可直接瀏覽');
  view.unmount();

  // An older link with the visitor-only filter keeps signed-in services out of the extra rows.
  navigation.search = 'access=public';
  render(<LifePage />);
  const publicSearch = screen.getByRole('searchbox', { name: '快速找服務' });
  fireEvent.change(publicSearch, { target: { value: '請假' } });
  expect(screen.queryByRole('link', { name: '請假' })).toBeNull();
  fireEvent.change(publicSearch, { target: { value: '取餐號碼' } });
  expect(document.querySelector('a[data-service-href="/orders?source=campus"]')).toBeNull();
  fireEvent.change(publicSearch, { target: { value: '全部服務' } });
  expect(screen.getByRole('link', { name: '全部服務' }).getAttribute('href')).toBe('/life/services');
});

it('校園餐飲可直接瀏覽，點餐與取餐保留原限制', () => {
  const idle = render(<LifePage />);
  expect(screen.getByRole('link', { name: '校園餐飲' }).getAttribute('href')).toBe('/cafeteria');
  idle.unmount();
  // A category link from an older page still filters the directory.
  navigation.search = 'group=daily';
  render(<LifePage />);
  const food = screen.getByRole('link', { name: '點餐與取餐' });
  expect(food.getAttribute('href')).toBe('/food');
  expect(food.querySelector('h3, h4')?.textContent).toBe('點餐與取餐');
  const foodAccess = document.getElementById(food.getAttribute('aria-describedby')!);
  expect(foodAccess?.textContent).toContain('目前還不能線上點餐');
  expect(foodAccess?.textContent).toContain('nuni 帳號');
  expect(foodAccess?.className).toMatch(/srOnly/);
  expect(document.querySelector('a[href="/orders"]')).toBeNull();
  fireEvent.click(screen.getByLabelText('點餐與取餐的其他入口'));
  expect(screen.getByRole('link', { name: '校園餐飲' }).getAttribute('href')).toBe('/cafeteria');
});

it('點餐開啟後可由同一主入口展開餐廳訂單，搜尋也能直達', () => {
  vi.stubEnv('NEXT_PUBLIC_ONLINE_ORDERING', 'true');
  navigation.search = 'group=daily';
  render(<LifePage />);
  const secondary = screen.getByRole('link', { name: 'App 餐廳訂單' }).closest('details');
  expect(secondary?.open).toBe(false);
  fireEvent.click(screen.getByLabelText('點餐與取餐的其他入口'));
  expect(secondary?.open).toBe(true);
  expect(screen.getByRole('link', { name: 'App 餐廳訂單' }).getAttribute('href')).toBe('/orders');
  fireEvent.change(screen.getByRole('searchbox', { name: '快速找服務' }), {
    target: { value: '訂單紀錄' },
  });
  expect(screen.getAllByRole('link')).toHaveLength(1);
  expect(screen.getByRole('link', { name: 'App 餐廳訂單' }).getAttribute('href')).toBe('/orders');
  cleanup();
  // Without a category, the full catalog's campus order row is found too and
  // keeps the order list's account need.
  navigation.search = '';
  render(<LifePage />);
  fireEvent.change(screen.getByRole('searchbox', { name: '快速找服務' }), {
    target: { value: '取餐號碼' },
  });
  const campusOrders = screen.getByRole('link', { name: '我的校園餐廳訂單' });
  expect(campusOrders.getAttribute('href')).toBe('/orders?source=campus');
  expect(document.getElementById(campusOrders.getAttribute('aria-describedby')!)?.textContent).toBe(
    'TronClass 帳號',
  );
});

it('可以用需求找服務，並接受全形英文與前後空白', () => {
  render(<LifePage />);
  const search = screen.getByRole('searchbox', { name: '快速找服務' });
  fireEvent.change(search, { target: { value: '借書' } });
  expect(screen.getAllByRole('link')).toHaveLength(1);
  expect(screen.getByRole('link', { name: '圖書館' }).getAttribute('href')).toBe('/library');
  expect(screen.getByRole('status').textContent).toBe('找到 1 項服務');
  fireEvent.change(search, { target: { value: '  ＢＵＳ  ' } });
  expect(screen.getAllByRole('link').map((link) => link.getAttribute('href'))).toEqual([
    '/bus',
    '/bus/registered',
  ]);
  expect(screen.getByRole('link', { name: '公車' }).getAttribute('href')).toBe('/bus');
});

it('網址帶分類時與搜尋共同篩選，清除搜尋保留分類及輸入焦點', () => {
  navigation.search = 'group=travel';
  render(<LifePage />);
  const search = screen.getByRole('searchbox', { name: '快速找服務' });
  expect(screen.getAllByRole('link')).toHaveLength(2);
  fireEvent.change(search, { target: { value: '地點' } });
  expect(screen.getAllByRole('link')).toHaveLength(1);
  expect(screen.getByRole('link', { name: '校園地圖' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '清除搜尋' }));
  expect(document.activeElement).toBe(search);
  expect(screen.getAllByRole('link')).toHaveLength(2);
  expect(screen.getByRole('button', { name: '移除分類「出門與交通」' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '移除分類「出門與交通」' }));
  expect(document.activeElement).toBe(search);
  expect(screen.getAllByRole('link')).toHaveLength(12);
});

it('空結果可回完整目錄；中文輸入組字時 Escape 不清掉搜尋', () => {
  render(<LifePage />);
  const search = screen.getByRole('searchbox', { name: '快速找服務' });
  fireEvent.change(search, { target: { value: '無此服務xyz' } });
  expect(screen.getByRole('heading', { name: '找不到相關服務' })).toBeTruthy();
  expect(screen.getByText('試試「圖書館」、「公車」或「公告」。')).toBeTruthy();
  expect(screen.queryAllByRole('link')).toHaveLength(0);
  fireEvent.click(screen.getByRole('button', { name: '查看所有服務' }));
  expect(screen.getByRole('heading', { name: '服務目錄', level: 2 })).toBeTruthy();
  expect(screen.getByRole('status').className).toMatch(/srOnly/);
  expect(document.activeElement).toBe(search);
  fireEvent.change(search, { target: { value: '借書' } });
  fireEvent.keyDown(search, { key: 'Escape', isComposing: true });
  expect(screen.getAllByRole('link')).toHaveLength(1);
  fireEvent.keyDown(search, { key: 'Escape' });
  expect(screen.getByRole('heading', { name: '服務目錄', level: 2 })).toBeTruthy();
  expect(screen.getByRole('status').className).toMatch(/srOnly/);
});

it('搜尋不繞過點餐開關，仍可找到菜單與個人宿舍備忘', () => {
  render(<LifePage />);
  const search = screen.getByRole('searchbox', { name: '快速找服務' });
  fireEvent.change(search, { target: { value: '訂單紀錄' } });
  expect(document.querySelector('a[href="/orders"]')).toBeNull();
  // The full catalog's order history row stays out too while ordering is off.
  fireEvent.change(search, { target: { value: '取餐號碼' } });
  expect(document.querySelector('a[data-service-href="/orders?source=campus"]')).toBeNull();
  fireEvent.change(search, { target: { value: '菜單' } });
  expect(screen.getByRole('link', { name: '校園餐飲' }).getAttribute('href')).toBe('/cafeteria');
  fireEvent.change(search, { target: { value: '維修' } });
  expect(screen.getAllByRole('link')).toHaveLength(1);
  const dorm = screen.getByRole('link', { name: '宿舍' });
  expect(dorm.getAttribute('href')).toBe('/dormitory');
  const dormAccess = document.getElementById(dorm.getAttribute('aria-describedby')!);
  expect(dormAccess?.textContent).toContain('儲存在此裝置');
  expect(dormAccess?.className).toMatch(/srOnly/);
});

it('失物招領只顯示名稱，帳號需求交給服務頁處理', () => {
  render(<LifePage />);
  fireEvent.change(screen.getByRole('searchbox', { name: '快速找服務' }), {
    target: { value: '失物' },
  });
  const link = screen.getByRole('link', { name: '失物招領' });
  expect(link.getAttribute('href')).toBe('/lost-found');
  expect(link.querySelector('h3, h4')?.textContent).toBe('失物招領');
  const access = document.getElementById(link.getAttribute('aria-describedby')!);
  expect(access?.textContent).toContain('nuni 帳號');
  expect(access?.textContent).toContain('用 nuni 帳號查看、刊登與管理失物');
  expect(access?.className).toMatch(/srOnly/);
});

it('搜尋連結保留已選校園，篩選字詞不會傳到目的地', () => {
  selectedSchool.mockReturnValue({
    selectedSchool: { id: 'nthu' },
    loading: false,
    catalogStatus: 'ready',
  });
  render(<LifePage />);
  fireEvent.change(screen.getByRole('searchbox', { name: '快速找服務' }), {
    target: { value: '講座' },
  });
  const href = new URL(
    screen.getByRole('link', { name: '活動' }).getAttribute('href')!,
    'https://campus.example',
  );
  expect(href.pathname).toBe('/events');
  expect([...href.searchParams.entries()]).toEqual([
    ['schoolId', 'nthu'],
    ['campus', 'nthu'],
    ['school', 'NTHU'],
  ]);
  expect(href.searchParams.has('q')).toBe(false);
  expect(href.searchParams.has('group')).toBe(false);
});

it('目錄未就緒時沿用 URL 校園，不採用過期選校', () => {
  navigation.search = 'campus=nthu&school=PU&schoolId=pu';
  selectedSchool.mockReturnValue({
    selectedSchool: { id: 'pu', code: 'PU' },
    loading: true,
    catalogStatus: 'loading',
  });
  render(<LifePage />);
  for (const name of ['校園地圖', '圖書館', '學校資訊', '失物招領', '活動']) {
    const href = new URL(
      screen.getByRole('link', { name }).getAttribute('href')!,
      'https://campus.example',
    );
    expect([...href.searchParams.entries()]).toEqual([
      ['school', 'PU'],
      ['schoolId', 'pu'],
      ['campus', 'nthu'],
    ]);
  }
});

it('未就緒時只帶校園參數且保留編碼，不傳播 token 或 returnUrl', () => {
  navigation.search =
    'school=PU%20Main&schoolId=nthu%2Fmain&campus=north%2Bgate&token=secret&returnUrl=%2Fadmin';
  selectedSchool.mockReturnValue({
    selectedSchool: { id: 'pu' },
    loading: false,
    catalogStatus: 'loading',
  });
  render(<LifePage />);
  const href = new URL(
    screen.getByRole('link', { name: '圖書館' }).getAttribute('href')!,
    'https://campus.example',
  );
  expect(href.search).toBe('?school=PU+Main&schoolId=nthu%2Fmain&campus=north%2Bgate');
});

it('全校與未知校園查詢不被改寫成舊學校', () => {
  navigation.search = 'campus=all';
  selectedSchool.mockReturnValue({
    selectedSchool: { id: 'pu', code: 'PU' },
    loading: true,
    catalogStatus: 'loading',
  });
  const view = render(<LifePage />);
  expect(screen.getByRole('link', { name: '校園地圖' }).getAttribute('href')).toBe(
    '/map?campus=all',
  );
  navigation.search = 'campus=not-a-real-school&school=???';
  view.rerender(<LifePage />);
  const href = new URL(
    screen.getByRole('link', { name: '圖書館' }).getAttribute('href')!,
    'https://campus.example',
  );
  expect([...href.searchParams.entries()]).toEqual([
    ['school', '???'],
    ['campus', 'not-a-real-school'],
  ]);
});

it('目錄就緒後採用 provider；清除選校使用 campus=all', () => {
  navigation.search = 'campus=nthu&school=PU&schoolId=pu&token=x';
  selectedSchool.mockReturnValue({
    selectedSchool: { id: 'nthu' },
    loading: false,
    catalogStatus: 'ready',
  });
  const view = render(<LifePage />);
  let href = new URL(
    screen.getByRole('link', { name: '學校資訊' }).getAttribute('href')!,
    'https://campus.example',
  );
  expect([...href.searchParams.entries()]).toEqual([
    ['schoolId', 'nthu'],
    ['campus', 'nthu'],
    ['school', 'NTHU'],
  ]);
  selectedSchool.mockReturnValue({ selectedSchool: null, loading: false, catalogStatus: 'ready' });
  view.rerender(<LifePage />);
  href = new URL(
    screen.getByRole('link', { name: '校園地圖' }).getAttribute('href')!,
    'https://campus.example',
  );
  expect([...href.searchParams.entries()]).toEqual([['campus', 'all']]);
});

it('搜尋寫進目前網址，保留校園、分類與錨點', () => {
  window.history.replaceState({ keep: true }, '', '/life?campus=nthu&group=travel#services');
  navigation.search = 'campus=nthu&group=travel';
  render(<LifePage />);
  fireEvent.change(screen.getByRole('searchbox', { name: '快速找服務' }), {
    target: { value: '公車' },
  });
  const url = new URL(window.location.href);
  expect(url.pathname).toBe('/life');
  expect(url.searchParams.get('campus')).toBe('nthu');
  expect(url.searchParams.get('q')).toBe('公車');
  expect(url.searchParams.get('group')).toBe('travel');
  expect(url.hash).toBe('#services');
  expect(window.history.state).toEqual({ keep: true });
});

it('重新開啟或瀏覽器返回時從網址恢復搜尋，不殘留另一個條件', () => {
  navigation.search = 'campus=nthu&q=公車&group=travel';
  const view = render(<LifePage />);
  expect((screen.getByRole('searchbox') as HTMLInputElement).value).toBe('公車');
  expect(screen.getAllByRole('link')).toHaveLength(1);
  expect(screen.getByRole('button', { name: '移除分類「出門與交通」' })).toBeTruthy();
  navigation.search = 'campus=nthu&q=借書&group=resources';
  view.rerender(<LifePage />);
  expect((screen.getByRole('searchbox') as HTMLInputElement).value).toBe('借書');
  expect(screen.getByRole('link', { name: '圖書館' })).toBeTruthy();
  expect(screen.queryByRole('link', { name: '公車' })).toBeNull();
});

it('無法改寫 history 時，搜尋仍可操作', () => {
  render(<LifePage />);
  vi.spyOn(window.history, 'replaceState').mockImplementation(() => {
    throw new DOMException('blocked');
  });
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: '借書' } });
  expect(screen.getByRole('link', { name: '圖書館' })).toBeTruthy();
  expect(screen.getAllByRole('link')).toHaveLength(1);
});

it('無校園網址的載入路徑不發明預設學校', () => {
  selectedSchool.mockReturnValue({
    selectedSchool: { id: 'pu' },
    loading: true,
    catalogStatus: 'loading',
  });
  render(<LifePage />);
  for (const link of screen.getAllByRole('link'))
    expect(link.getAttribute('href')).toMatch(/^\/[a-z-]+(?:\/[a-z-]+)*$/);
});

it('Suspense 備援沒有錯誤範圍的可互動連結', () => {
  navigation.suspend = true;
  navigation.search = 'campus=nthu';
  render(<LifePage />);
  expect(screen.getByRole('status').textContent).toBe('正在載入校園服務…');
  expect(screen.queryAllByRole('link')).toHaveLength(0);
});

it('校園資源可以找到免登入職涯頁，搜尋保留學校且不轉送無關參數', () => {
  selectedSchool.mockReturnValue({
    selectedSchool: { id: 'pu' },
    loading: false,
    catalogStatus: 'ready',
  });
  navigation.search = 'campus=pu&token=private&group=resources';
  render(<LifePage />);
  fireEvent.change(screen.getByRole('searchbox', { name: '快速找服務' }), {
    target: { value: '校內工讀' },
  });
  const link = screen.getByRole('link', { name: '職涯與實習' });
  expect(link.querySelector('h3, h4')?.textContent).toBe('職涯與實習');
  const href = new URL(link.getAttribute('href')!, 'https://nuni.tw');
  expect(href.pathname).toBe('/career');
  expect(href.searchParams.get('schoolId')).toBe('pu');
  expect(href.searchParams.get('campus')).toBe('pu');
  expect(href.searchParams.has('token')).toBe(false);
  expect(href.searchParams.has('q')).toBe(false);
  expect(screen.getAllByRole('link')).toHaveLength(1);
});
