import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { NuniError, type NuniWorkspace } from '@campus/shared/src/nuni';
import { WorkspaceList } from './WorkspaceList';

const state = vi.hoisted(() => ({
  request: vi.fn(),
  refresh: vi.fn(),
  push: vi.fn(),
  /** 設為固定參數時，模擬 replaceState 不會更新 useSearchParams 的真實行為 */
  fixedSearchParams: null as string | null,
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: state.push }),
  useSearchParams: () => new URLSearchParams(state.fixedSearchParams ?? window.location.search),
}));
vi.mock('./Session', () => ({
  browserRequest: state.request,
  useNuniSession: () => ({
    session: {
      context: 'session-a',
      platformAccountId: 'pa_11111111-1111-4111-8111-111111111111',
    },
    refresh: state.refresh,
    pendingLogout: false,
  }),
}));
vi.mock('./StudyAgenda', () => ({
  StudyAgenda: ({ filter }: { filter: string }) => (
    <section aria-label="課業待辦測試" data-filter={filter} />
  ),
}));
vi.mock('./CourseMaterialSearch', () => ({
  CourseMaterialSearch: () => (
    <label>
      教材關鍵字
      <input type="search" defaultValue="" />
    </label>
  ),
}));

const memberships: NuniWorkspace[] = [
  {
    id: 'cw_11111111-1111-4111-8111-111111111111',
    title: 'Data 資料庫系統',
    state: 'active',
    memberRole: 'student',
  },
  {
    id: 'cw_22222222-2222-4222-8222-222222222222',
    title: '互動設計',
    state: 'active',
    memberRole: 'owner-teacher',
  },
  {
    id: 'cw_33333333-3333-4333-8333-333333333333',
    title: '研究方法',
    state: 'active',
    memberRole: 'co-teacher',
  },
  {
    id: 'cw_44444444-4444-4444-8444-444444444444',
    title: '資料庫入門',
    state: 'archived',
    memberRole: 'student',
  },
];

beforeEach(() => {
  state.fixedSearchParams = null;
  window.history.replaceState({}, '', '/classroom');
  state.push.mockReset();
  state.refresh.mockReset();
  state.request.mockReset().mockImplementation(async (path: string) => {
    if (path === 'class-workspaces') return { workspaces: memberships };
    throw new Error(`Unexpected request: ${path}`);
  });
});

it('opens teacher feedback from the directory and does not show student empty copy for a teacher-only account', async () => {
  window.history.replaceState({}, '', '/classroom?campus=pu&workspace=tasks');
  state.request.mockResolvedValue({ workspaces: [memberships[1]] });
  render(<WorkspaceList />);
  expect(await screen.findByRole('heading', { name: '授課待辦' })).toBeTruthy();
  expect(screen.queryByText('尚未取得修課待辦')).toBeNull();
  expect(screen.getByRole('link', { name: '個人學習分析' }).getAttribute('href')).toMatch(
    /^\/learning-analytics(?:\?|$)/,
  );
  const nav = screen.getByRole('navigation', { name: '課務工作區' });
  expect(
    within(screen.getByRole('list', { name: '常用課務' })).getByRole('link', {
      name: '批閱工作台',
    }),
  ).toBeTruthy();
  expect(within(nav).getByRole('button', { name: '待辦' }).getAttribute('aria-pressed')).toBe(
    'true',
  );
  const links = screen.getAllByRole('link', { name: /批閱工作台/ });
  expect(
    links.every(
      (link) => link.getAttribute('href') === '/classroom/review?campus=pu&courses=teaching',
    ),
  ).toBe(true);
});

it('does not expose the teacher review entry solely from a student membership', async () => {
  state.request.mockResolvedValue({ workspaces: [memberships[0]] });
  render(<WorkspaceList />);
  await screen.findByRole('link', { name: /Data 資料庫系統/ });
  expect(screen.queryByRole('link', { name: /批閱工作台/ })).toBeNull();
});

it('keeps the device bookmark list reachable even with no current courses', async () => {
  state.request.mockResolvedValue({ workspaces: [] });
  render(<WorkspaceList />);
  expect(screen.getByRole('link', { name: '收藏的教材' }).getAttribute('href')).toBe(
    '/classroom/material-bookmarks',
  );
  await waitFor(() => expect(state.request).toHaveBeenCalledTimes(1));
});

it('carries the current course search and filters into device bookmarks without unrelated parameters', async () => {
  window.history.replaceState(
    {},
    '',
    '/classroom?campus=tw-pu&q=Data&courses=studying&task=feedback&taskCourse=course-a&view=members&returnTo=https%3A%2F%2Fexample.test',
  );
  render(<WorkspaceList />);
  await screen.findByRole('link', { name: /Data 資料庫系統/ });
  fireEvent.change(screen.getByRole('searchbox', { name: '搜尋課程名稱' }), {
    target: { value: '資料庫' },
  });
  const href = screen.getByRole('link', { name: '收藏的教材' }).getAttribute('href')!;
  const destination = new URL(href, window.location.origin);
  expect(destination.pathname).toBe('/classroom/material-bookmarks');
  expect(Object.fromEntries(destination.searchParams)).toEqual({
    campus: 'tw-pu',
    q: '資料庫',
    courses: 'studying',
    task: 'feedback',
    taskCourse: 'course-a',
  });
});

it('combines role, archive and normalized name search, then clears an empty result back to active courses', async () => {
  render(<WorkspaceList />);
  await screen.findByRole('link', { name: 'Data 資料庫系統，nuni 課程，修課學生' });
  expect(screen.queryByRole('link', { name: /資料庫入門/ })).toBeNull();
  const filters = within(screen.getByRole('group', { name: '篩選課程' }));
  fireEvent.click(filters.getByRole('button', { name: /我教的課/ }));
  expect(screen.getByRole('link', { name: /互動設計/ })).toBeTruthy();
  expect(screen.getByRole('link', { name: /研究方法/ })).toBeTruthy();
  expect(screen.queryByRole('link', { name: /Data 資料庫系統/ })).toBeNull();
  fireEvent.click(filters.getByRole('button', { name: /已封存/ }));
  expect(screen.getByRole('link', { name: /資料庫入門/ })).toBeTruthy();
  expect(screen.queryByRole('link', { name: /互動設計/ })).toBeNull();
  fireEvent.click(filters.getByRole('button', { name: /我修的課/ }));
  fireEvent.change(screen.getByRole('searchbox', { name: '搜尋課程名稱' }), {
    target: { value: 'ｄａｔａ' },
  });
  expect(screen.getByRole('link', { name: /Data 資料庫系統/ })).toBeTruthy();
  fireEvent.change(screen.getByRole('searchbox', { name: '搜尋課程名稱' }), {
    target: { value: '不存在的課程' },
  });
  expect(screen.getByRole('heading', { name: '找不到「不存在的課程」' })).toBeTruthy();
  const reset = screen.getByRole('button', { name: '全部課程' });
  reset.focus();
  fireEvent.click(reset);
  expect((screen.getByRole('searchbox') as HTMLInputElement).value).toBe('');
  expect(document.activeElement).toBe(screen.getByRole('searchbox'));
  expect(screen.getByRole('link', { name: /Data 資料庫系統/ })).toBeTruthy();
  expect(screen.getByRole('link', { name: /互動設計/ })).toBeTruthy();
  expect(screen.getByRole('link', { name: /研究方法/ })).toBeTruthy();
  expect(screen.queryByRole('link', { name: /資料庫入門/ })).toBeNull();
  expect(new URLSearchParams(window.location.search).has('courses')).toBe(false);
  expect(new URLSearchParams(window.location.search).has('q')).toBe(false);
  expect(state.request).toHaveBeenCalledTimes(1);
});

it.each([
  { name: 'composition session', startComposition: true, isComposing: false, keyCode: 27 },
  { name: 'native composition flag', startComposition: false, isComposing: true, keyCode: 27 },
  { name: 'IME key code', startComposition: false, isComposing: false, keyCode: 229 },
])(
  'keeps the search and timetable context when Escape belongs to $name',
  async ({ startComposition, isComposing, keyCode }) => {
    const initialParams = new URLSearchParams({
      campus: 'tw-pu',
      q: '互動設計',
      from: 'timetable',
      code: 'ID201',
      courses: 'teaching',
      task: 'feedback',
      taskCourse: 'course-a',
    });
    state.fixedSearchParams = initialParams.toString();
    window.history.replaceState(
      { courseDirectory: 'retained' },
      '',
      `/classroom?${initialParams}#course-list`,
    );
    render(<WorkspaceList />);
    const course = await screen.findByTestId('classroom-query-unique');
    const input = screen.getByRole('searchbox', { name: '搜尋課程名稱' }) as HTMLInputElement;
    const currentUrl = window.location.href;
    const courseHref = course.getAttribute('href');
    input.focus();
    if (startComposition) fireEvent.compositionStart(input);

    expect(fireEvent.keyDown(input, { key: 'Escape', keyCode, isComposing })).toBe(true);

    expect(input.value).toBe('互動設計');
    expect(window.location.href).toBe(currentUrl);
    expect(screen.getByTestId('classroom-query-unique').getAttribute('href')).toBe(courseHref);
    expect(screen.queryByText(/· 課表對應/)).toBeNull();
    expect(screen.getByTestId('classroom-query-unique').getAttribute('aria-current')).toBe('page');
    expect(document.activeElement).toBe(input);

    if (startComposition) fireEvent.compositionEnd(input);
    fireEvent.keyDown(input, { key: 'Escape', keyCode: 27, isComposing: false });

    expect(input.value).toBe('');
    expect(Object.fromEntries(new URLSearchParams(window.location.search))).toEqual({
      campus: 'tw-pu',
      courses: 'teaching',
      task: 'feedback',
      taskCourse: 'course-a',
    });
    expect(window.location.hash).toBe('#course-list');
    expect(window.history.state).toEqual({ courseDirectory: 'retained' });
    expect(screen.queryByText(/· 課表對應/)).toBeNull();
    expect(screen.getByRole('link', { name: /互動設計/ })).toBeTruthy();
    expect(screen.getByRole('link', { name: /研究方法/ })).toBeTruthy();
    expect(document.activeElement).toBe(input);
    expect(state.request).toHaveBeenCalledTimes(1);
  },
);

it('returns focus to course search after clearing without dropping the campus or task filter', async () => {
  window.history.replaceState({}, '', '/classroom?campus=tw-pu&q=Data&task=feedback');
  render(<WorkspaceList />);
  await screen.findByRole('link', { name: /Data 資料庫系統/ });
  const input = screen.getByRole('searchbox', { name: '搜尋課程名稱' }) as HTMLInputElement;
  const clear = screen.getByRole('button', { name: '清除搜尋' });
  clear.focus();

  fireEvent.click(clear);

  expect(document.activeElement).toBe(input);
  expect(input.value).toBe('');
  expect(screen.queryByRole('button', { name: '清除搜尋' })).toBeNull();
  expect(Object.fromEntries(new URLSearchParams(window.location.search))).toEqual({
    campus: 'tw-pu',
    task: 'feedback',
  });
  fireEvent.change(input, { target: { value: '互動' } });
  expect(screen.getByRole('link', { name: /互動設計/ })).toBeTruthy();
  expect(screen.queryByRole('link', { name: /Data 資料庫系統/ })).toBeNull();
  expect(state.request).toHaveBeenCalledTimes(1);
});

it('prefilters from /classroom?q=&from=timetable with unique, multi and zero match states', async () => {
  window.history.replaceState(
    {},
    '',
    '/classroom?q=%E4%BA%92%E5%8B%95%E8%A8%AD%E8%A8%88&from=timetable',
  );
  const unique = render(<WorkspaceList />);
  expect((await screen.findByTestId('classroom-query-status-unique')).textContent).toBe(
    '剛好找到「互動設計」這門課',
  );
  expect(screen.getByTestId('classroom-query-unique').getAttribute('aria-current')).toBe('page');
  expect(screen.queryByText(/· 課表對應/)).toBeNull();
  expect(screen.getByTestId('classroom-query-unique').getAttribute('aria-current')).toBe('page');
  expect(screen.queryByRole('link', { name: /Data 資料庫系統/ })).toBeNull();
  unique.unmount();

  state.request.mockResolvedValue({
    workspaces: [
      ...memberships,
      {
        id: 'cw_55555555-5555-4555-8555-555555555555',
        title: '進階資料庫',
        state: 'active',
        memberRole: 'student',
      },
    ],
  });
  window.history.replaceState({}, '', '/classroom?q=%E8%B3%87%E6%96%99%E5%BA%AB&from=timetable');
  const multi = render(<WorkspaceList />);
  expect((await screen.findByTestId('classroom-query-status-multi')).textContent).toBe(
    '「資料庫」找到 2 門課程',
  );
  expect(screen.getByRole('link', { name: /Data 資料庫系統/ })).toBeTruthy();
  expect(screen.getByRole('link', { name: /進階資料庫/ })).toBeTruthy();
  expect(screen.queryByRole('link', { name: /互動設計/ })).toBeNull();
  multi.unmount();

  window.history.replaceState({}, '', '/classroom?q=%E4%B8%8D%E5%AD%98%E5%9C%A8&from=timetable');
  render(<WorkspaceList />);
  const empty = await screen.findByTestId('classroom-query-none');
  expect(within(empty).getByRole('heading', { name: '找不到「不存在」' })).toBeTruthy();
  expect(within(empty).getByText(/課表上的這門課尚未對應到課程空間/)).toBeTruthy();
  expect(within(empty).getByRole('button', { name: '全部課程' })).toBeTruthy();
  expect(within(empty).getByRole('button', { name: '加入課程' })).toBeTruthy();
});

it('keeps manual search as substring and omits timetable attribution copy', async () => {
  render(<WorkspaceList />);
  await screen.findByRole('link', { name: /Data 資料庫系統/ });
  fireEvent.change(screen.getByRole('searchbox', { name: '搜尋課程名稱' }), {
    target: { value: 'Data 資料' },
  });
  expect(screen.getByRole('link', { name: /Data 資料庫系統/ })).toBeTruthy();
  expect(screen.queryByText(/· 課表對應/)).toBeNull();
  expect(screen.queryByText(/剛好找到/)).toBeNull();

  fireEvent.change(screen.getByRole('searchbox', { name: '搜尋課程名稱' }), {
    target: { value: '不存在的課程' },
  });
  const empty = await screen.findByTestId('classroom-query-none');
  expect(within(empty).getByText('換個課程關鍵字，或清除篩選再找一次。')).toBeTruthy();
  expect(within(empty).queryByText(/課表上的這門課/)).toBeNull();
  expect(within(empty).queryByRole('button', { name: '加入課程' })).toBeNull();
});

it('hits a unique course when timetable q carries name plus course code', async () => {
  state.request.mockResolvedValue({
    workspaces: [
      {
        id: 'cw_55555555-5555-4555-8555-555555555555',
        title: '資料庫系統',
        state: 'active',
        memberRole: 'student',
      },
      {
        id: 'cw_66666666-6666-4666-8666-666666666666',
        title: '互動設計',
        state: 'active',
        memberRole: 'student',
      },
    ],
  });
  window.history.replaceState(
    {},
    '',
    '/classroom?q=%E8%B3%87%E6%96%99%E5%BA%AB%E7%B3%BB%E7%B5%B1&from=timetable&code=CS301',
  );
  render(<WorkspaceList />);
  expect(await screen.findByTestId('classroom-query-unique')).toBeTruthy();
  expect(screen.getByRole('link', { name: /資料庫系統/ })).toBeTruthy();
  expect(screen.queryByRole('link', { name: /互動設計/ })).toBeNull();
  expect(screen.queryByText(/· 課表對應/)).toBeNull();
  expect(screen.getByTestId('classroom-query-unique').getAttribute('aria-current')).toBe('page');
});

it('clears timetable attribution copy after the user edits search from from=timetable', async () => {
  window.history.replaceState(
    {},
    '',
    '/classroom?q=%E4%BA%92%E5%8B%95%E8%A8%AD%E8%A8%88&from=timetable',
  );
  render(<WorkspaceList />);
  expect(await screen.findByTestId('classroom-query-unique')).toBeTruthy();
  expect(screen.queryByText(/· 課表對應/)).toBeNull();
  expect(screen.getByTestId('classroom-query-unique').getAttribute('aria-current')).toBe('page');

  fireEvent.change(screen.getByRole('searchbox', { name: '搜尋課程名稱' }), {
    target: { value: '不存在的課程' },
  });
  const empty = await screen.findByTestId('classroom-query-none');
  expect(within(empty).getByText('換個課程關鍵字，或清除篩選再找一次。')).toBeTruthy();
  expect(within(empty).queryByText(/課表上的這門課/)).toBeNull();
  expect(screen.queryByText(/· 課表對應/)).toBeNull();
  expect(new URLSearchParams(window.location.search).get('from')).toBeNull();
  expect(new URLSearchParams(window.location.search).get('code')).toBeNull();
});

it('keeps from/code in course return context while attributed, and drops them after search clear', async () => {
  window.history.replaceState(
    {},
    '',
    '/classroom?q=%E4%BA%92%E5%8B%95%E8%A8%AD%E8%A8%88&from=timetable&code=ID201',
  );
  render(<WorkspaceList />);
  const attributed = await screen.findByRole('link', { name: /互動設計/ });
  expect(
    Object.fromEntries(
      new URL(attributed.getAttribute('href')!, window.location.origin).searchParams,
    ),
  ).toMatchObject({
    q: '互動設計',
    from: 'timetable',
    code: 'ID201',
  });

  fireEvent.change(screen.getByRole('searchbox', { name: '搜尋課程名稱' }), {
    target: { value: 'Data' },
  });
  const afterClear = await screen.findByRole('link', { name: /Data 資料庫系統/ });
  const clearedParams = Object.fromEntries(
    new URL(afterClear.getAttribute('href')!, window.location.origin).searchParams,
  );
  expect(clearedParams).toMatchObject({ q: 'Data' });
  expect(clearedParams.from).toBeUndefined();
  expect(clearedParams.code).toBeUndefined();
});

it('clears timetable attribution when the user changes course filter, and restores after a new timetable entry', async () => {
  window.history.replaceState(
    {},
    '',
    '/classroom?q=%E4%BA%92%E5%8B%95%E8%A8%AD%E8%A8%88&from=timetable&code=ID201',
  );
  const view = render(<WorkspaceList />);
  expect(await screen.findByTestId('classroom-query-unique')).toBeTruthy();
  expect(screen.queryByText(/· 課表對應/)).toBeNull();
  expect(screen.getByTestId('classroom-query-unique').getAttribute('aria-current')).toBe('page');

  const filters = within(screen.getByRole('group', { name: '篩選課程' }));
  // 互動設計仍在「我教的課」，但手動改篩選即離開課表歸因語意
  fireEvent.click(filters.getByRole('button', { name: /我教的課/ }));
  expect(screen.queryByText(/· 課表對應/)).toBeNull();
  expect(screen.queryByText(/剛好找到/)).toBeNull();
  expect(new URLSearchParams(window.location.search).get('from')).toBeNull();
  expect(new URLSearchParams(window.location.search).get('code')).toBeNull();
  const course = await screen.findByRole('link', { name: /互動設計/ });
  const hrefParams = Object.fromEntries(
    new URL(course.getAttribute('href')!, window.location.origin).searchParams,
  );
  expect(hrefParams).toMatchObject({ q: '互動設計', courses: 'teaching' });
  expect(hrefParams.from).toBeUndefined();
  expect(hrefParams.code).toBeUndefined();

  act(() => {
    window.history.replaceState(
      {},
      '',
      '/classroom?q=%E4%BA%92%E5%8B%95%E8%A8%AD%E8%A8%88&from=timetable&code=ID202',
    );
    view.rerender(<WorkspaceList />);
  });
  expect(await screen.findByTestId('classroom-query-unique')).toBeTruthy();
  expect(screen.queryByText(/· 課表對應/)).toBeNull();
  expect(screen.getByTestId('classroom-query-unique').getAttribute('aria-current')).toBe('page');
});

it('drops timetable attribution after search edit when useSearchParams stays stale after replaceState', async () => {
  const stale = 'q=%E5%B9%BD%E9%9D%88%E8%AA%B2%E8%A1%A8%E8%AA%B2&from=timetable&code=ZZ999';
  state.fixedSearchParams = stale;
  window.history.replaceState({}, '', `/classroom?${stale}`);
  const view = render(<WorkspaceList />);
  const attributed = await screen.findByTestId('classroom-query-none');
  expect(within(attributed).getByText(/課表上的這門課尚未對應到課程空間/)).toBeTruthy();
  expect(within(attributed).getByRole('button', { name: '加入課程' })).toBeTruthy();

  fireEvent.change(screen.getByRole('searchbox', { name: '搜尋課程名稱' }), {
    target: { value: '另一個關鍵字' },
  });
  const empty = await screen.findByTestId('classroom-query-none');
  expect(within(empty).getByRole('heading', { name: '找不到「另一個關鍵字」' })).toBeTruthy();
  expect(within(empty).getByText('換個課程關鍵字，或清除篩選再找一次。')).toBeTruthy();
  expect(within(empty).queryByText(/課表上的這門課/)).toBeNull();
  expect(within(empty).queryByRole('button', { name: '加入課程' })).toBeNull();
  expect(new URLSearchParams(window.location.search).get('from')).toBeNull();
  expect(new URLSearchParams(window.location.search).get('code')).toBeNull();
  // 固定 mock 仍帶 from／code，確認畫面已不依賴它
  expect(state.fixedSearchParams).toContain('from=timetable');

  act(() => {
    state.fixedSearchParams = 'q=%E4%BA%92%E5%8B%95%E8%A8%AD%E8%A8%88&from=timetable&code=ID201';
    window.history.replaceState(
      {},
      '',
      '/classroom?q=%E4%BA%92%E5%8B%95%E8%A8%AD%E8%A8%88&from=timetable&code=ID201',
    );
    view.rerender(<WorkspaceList />);
  });
  expect(await screen.findByTestId('classroom-query-unique')).toBeTruthy();
  expect(screen.queryByText(/· 課表對應/)).toBeNull();
  expect(screen.getByTestId('classroom-query-unique').getAttribute('aria-current')).toBe('page');
});

it('restores URL filters and keeps campus, search and task context in course navigation', async () => {
  window.history.replaceState(
    {},
    '',
    '/classroom?campus=tw-pu&q=Data&courses=studying&task=feedback',
  );
  const view = render(<WorkspaceList />);
  const course = await screen.findByRole('link', { name: /Data 資料庫系統/ });
  const destination = new URL(course.getAttribute('href')!, window.location.origin);
  expect(destination.pathname).toBe(`/classroom/course/${memberships[0].id}`);
  expect(Object.fromEntries(destination.searchParams)).toMatchObject({
    campus: 'tw-pu',
    q: 'Data',
    courses: 'studying',
    task: 'feedback',
  });
  expect((screen.getByRole('searchbox') as HTMLInputElement).value).toBe('Data');
  act(() => {
    window.history.replaceState({}, '', '/classroom?campus=tw-pu&q=互動&courses=teaching');
    view.rerender(<WorkspaceList />);
  });
  expect(await screen.findByRole('link', { name: /互動設計/ })).toBeTruthy();
  expect(screen.queryByRole('link', { name: /Data 資料庫系統/ })).toBeNull();
  expect((screen.getByRole('searchbox') as HTMLInputElement).value).toBe('互動');
  expect(state.request).toHaveBeenCalledTimes(1);
});

it.each([
  { status: 503, retains: true },
  { status: 403, retains: false },
])(
  'handles refresh status $status without showing unverified course access',
  async ({ status, retains }) => {
    render(<WorkspaceList />);
    await screen.findByRole('link', { name: /Data 資料庫系統/ });
    // Open once, then leave it mounted while refreshing the directory.
    fireEvent.click(screen.getByRole('button', { name: '待辦' }));
    await screen.findByRole('region', { name: '課業待辦測試' });
    fireEvent.click(screen.getByRole('button', { name: /^課程$/ }));
    state.request.mockRejectedValue(new NuniError(status, 'ACCESS_FAILURE'));
    fireEvent.click(screen.getByRole('button', { name: '更新課程' }));
    const alert = await screen.findByRole('alert');
    await waitFor(() => expect(screen.getByRole('button', { name: '更新課程' })).toBeTruthy());
    expect(Boolean(screen.queryByRole('link', { name: /Data 資料庫系統/ }))).toBe(retains);
    expect(Boolean(screen.queryByRole('region', { name: '課業待辦測試', hidden: true }))).toBe(
      retains,
    );
    expect(alert.textContent?.includes('已保留目前的課程清單')).toBe(retains);
  },
);

it('retains both form drafts across toggles and normalizes only the submitted invitation code', async () => {
  render(<WorkspaceList />);
  await screen.findByRole('link', { name: /Data 資料庫系統/ });
  fireEvent.click(screen.getByRole('button', { name: '加入課程' }));
  fireEvent.change(screen.getByLabelText('邀請碼'), { target: { value: 'ab-cd ef' } });
  fireEvent.click(screen.getByRole('button', { name: '我要開課' }));
  fireEvent.change(screen.getByLabelText('課程名稱'), { target: { value: '尚未建立的專題' } });
  fireEvent.click(screen.getByRole('button', { name: '加入課程' }));
  expect((screen.getByLabelText('邀請碼') as HTMLInputElement).value).toBe('ab-cd ef');
  fireEvent.click(screen.getByRole('button', { name: '我要開課' }));
  expect((screen.getByLabelText('課程名稱') as HTMLInputElement).value).toBe('尚未建立的專題');
  fireEvent.click(screen.getByRole('button', { name: '加入課程' }));
  state.request.mockResolvedValueOnce(memberships[0]);
  fireEvent.submit(screen.getByRole('button', { name: '確認加入' }).closest('form')!);
  await waitFor(() => expect(state.push).toHaveBeenCalledTimes(1));
  expect(state.request).toHaveBeenLastCalledWith(
    'class-workspaces/join',
    'session-a',
    expect.objectContaining({ code: 'ABCDEF', idempotencyKey: expect.any(String) }),
  );
  expect((screen.getByLabelText('課程名稱') as HTMLInputElement).value).toBe('尚未建立的專題');
});

it('keeps course, to-do and timetable destinations in the Figma order and preserves the campus', async () => {
  state.request.mockResolvedValue({ workspaces: [memberships[0]] });
  window.history.replaceState({}, '', '/classroom?campus=tw-pu&workspace=tasks&task=submitted');
  render(<WorkspaceList />);
  await screen.findByRole('region', { name: '課業待辦測試' });
  const nav = screen.getByRole('navigation', { name: '課務工作區' });
  expect(Array.from(nav.children, (entry) => entry.textContent)).toEqual(['課程', '待辦', '課表']);
  expect(within(nav).getByRole('link', { name: '課表' }).getAttribute('href')).toContain(
    'campus=tw-pu',
  );
  fireEvent.click(within(nav).getByRole('button', { name: '課程' }));
  expect(new URLSearchParams(window.location.search).has('workspace')).toBe(false);
  expect(screen.queryByRole('region', { name: '課業待辦測試' })).toBeNull();
  fireEvent.click(within(nav).getByRole('button', { name: '待辦' }));
  expect(Object.fromEntries(new URLSearchParams(window.location.search))).toEqual({
    campus: 'tw-pu',
    workspace: 'tasks',
    task: 'submitted',
  });
});

it('opens material search beside its trigger, preserves its draft and restores focus when closed', async () => {
  render(<WorkspaceList />);
  await screen.findByRole('link', { name: /Data 資料庫系統/ });
  const trigger = screen.getByRole('button', { name: '找教材' });
  expect(trigger.getAttribute('aria-expanded')).toBe('false');
  expect(screen.queryByRole('searchbox', { name: '教材關鍵字' })).toBeNull();
  fireEvent.click(trigger);
  const input = screen.getByRole('searchbox', { name: '教材關鍵字' });
  expect(document.activeElement).toBe(input);
  fireEvent.change(input, { target: { value: '第三週講義' } });
  fireEvent.click(screen.getByRole('button', { name: '關閉教材搜尋' }));
  expect(document.activeElement).toBe(trigger);
  expect(screen.queryByRole('searchbox', { name: '教材關鍵字' })).toBeNull();
  fireEvent.click(trigger);
  expect((screen.getByRole('searchbox', { name: '教材關鍵字' }) as HTMLInputElement).value).toBe(
    '第三週講義',
  );
  fireEvent.keyDown(input, { key: 'Escape', isComposing: true });
  expect(trigger.getAttribute('aria-expanded')).toBe('true');
  fireEvent.keyDown(input, { key: 'Escape' });
  expect(trigger.getAttribute('aria-expanded')).toBe('false');
  expect(document.activeElement).toBe(trigger);
});

it('reveals the material panel when returning to a recorded material result', async () => {
  window.history.replaceState({ nuniMaterialReturn: 'existing-result' }, '', '/classroom');
  render(<WorkspaceList />);
  await screen.findByRole('link', { name: /Data 資料庫系統/ });
  expect(screen.getByRole('button', { name: '找教材' }).getAttribute('aria-expanded')).toBe('true');
  expect(screen.getByRole('searchbox', { name: '教材關鍵字' })).toBeTruthy();
});

it('returns focus to the actual course-action button even when pointer clicks do not focus it', async () => {
  render(<WorkspaceList />);
  const join = screen.getByRole('button', { name: '加入課程' });
  fireEvent.click(join);
  const code = screen.getByLabelText('邀請碼');
  expect(document.activeElement).toBe(code);
  fireEvent.change(code, { target: { value: 'ABCDEF' } });
  const create = screen.getByRole('button', { name: '我要開課' });
  // fireEvent keeps focus on the old input, matching Safari pointer activation.
  fireEvent.click(create);
  expect(document.activeElement).toBe(screen.getByLabelText('課程名稱'));
  fireEvent.click(screen.getByRole('button', { name: '關閉課程操作' }));
  expect(document.activeElement).toBe(create);
  fireEvent.click(join);
  expect((code as HTMLInputElement).value).toBe('ABCDEF');
  fireEvent.keyDown(code, { key: 'Escape', keyCode: 229 });
  expect(join.getAttribute('aria-expanded')).toBe('true');
  fireEvent.keyDown(code, { key: 'Escape' });
  expect(join.getAttribute('aria-expanded')).toBe('false');
  expect(document.activeElement).toBe(join);
  await screen.findByRole('link', { name: /Data 資料庫系統/ });
});

it('moves directly from the empty-state invitation action to its input and back', async () => {
  state.request.mockResolvedValue({ workspaces: [] });
  render(<WorkspaceList />);
  const invitation = await screen.findByRole('button', { name: '輸入邀請碼' });
  fireEvent.click(invitation);
  expect(document.activeElement).toBe(screen.getByLabelText('邀請碼'));
  fireEvent.click(screen.getByRole('button', { name: '關閉課程操作' }));
  expect(document.activeElement).toBe(invitation);
});

it('keeps frequent tools visible and places the remaining destinations in one disclosure', async () => {
  render(<WorkspaceList />);
  await screen.findByRole('link', { name: /Data 資料庫系統/ });
  const featured = within(screen.getByRole('list', { name: '常用課務' }));
  expect(featured.getByRole('link', { name: '成績與學分' })).toBeTruthy();
  expect(featured.getByRole('link', { name: '行事曆' })).toBeTruthy();
  expect(featured.getByRole('link', { name: '收藏的教材' })).toBeTruthy();
  const disclosure = screen.getByText('更多課務').closest('details')!;
  expect(disclosure.open).toBe(false);
  fireEvent.click(screen.getByText('更多課務'));
  expect(disclosure.open).toBe(true);
  expect(within(disclosure).getByRole('link', { name: '學分規劃' }).getAttribute('href')).toBe(
    '/credit-planner',
  );
});

it('opens the assignments redirect in the student agenda with all statuses selected', async () => {
  state.request.mockResolvedValue({ workspaces: [memberships[0]] });
  window.history.replaceState({}, '', '/classroom?workspace=tasks&task=all');
  render(<WorkspaceList />);
  const agenda = await screen.findByRole('region', { name: '課業待辦測試' });
  expect(agenda.getAttribute('data-filter')).toBe('all');
  const nav = screen.getByRole('navigation', { name: '課務工作區' });
  expect(within(nav).getByRole('button', { name: '待辦' }).getAttribute('aria-pressed')).toBe('true');
});
