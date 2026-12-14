import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ExploreExperiences } from './ExploreExperiences';

const navigation = vi.hoisted(() => ({ search: 'campus=pu', english: false }));
vi.mock('@/lib/useWebLanguage', () => ({
  useWebLanguage: () => (chinese: string, english: string) => navigation.english ? english : chinese,
}));
vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(navigation.search),
}));
vi.mock('./SelectedSchoolProvider', () => ({ useOptionalSelectedSchool: () => null }));
vi.mock('next/link', () => ({
  default: (props: React.AnchorHTMLAttributes<HTMLAnchorElement>) => <a {...props} />,
}));

beforeEach(() => {
  navigation.search = 'campus=pu';
  navigation.english = false;
  window.history.replaceState({ preserved: true }, '', '/explore?campus=pu');
});
afterEach(() => cleanup());

it('opens a supported question as a draft while keeping the campus and direct service available', () => {
  render(<ExploreExperiences />);
  const card = screen.getByRole('article', { name: '下一堂課的教室與時間' });
  const roleTag = document.getElementById(card.getAttribute('aria-describedby')!);
  expect(roleTag?.textContent).toBe('學生與個人');
  expect(roleTag?.className).toMatch(/srOnly/);
  const teacherCard = screen.getByRole('article', { name: '查看授課進度' });
  expect(document.getElementById(teacherCard.getAttribute('aria-describedby')!)?.textContent).toBe(
    '教師',
  );
  const ask = within(card).getByRole('link', { name: '下一堂課的教室與時間' });
  // The link says what happens: the question is only placed in the box, never sent.
  expect(ask.getAttribute('aria-describedby')).toBeTruthy();
  expect(document.getElementById(ask.getAttribute('aria-describedby')!)?.textContent).toMatch(
    /放進問題欄，送出前可以修改/,
  );
  const url = new URL(ask.getAttribute('href')!, 'https://nuni.tw');
  expect(url.pathname).toBe('/ai-assistant');
  expect(url.searchParams.get('q')).toBe('下一堂課在哪，幾點');
  expect(url.searchParams.get('taskProfile')).toBe('student');
  expect(url.searchParams.get('campus')).toBe('pu');
  expect([...url.searchParams.keys()].sort()).toEqual(['campus', 'q', 'taskProfile']);
  expect(within(card).queryByRole('link', { name: /開啟相關服務/ })).toBeNull();
  expect(within(card).queryByText('可直接瀏覽')).toBeNull();
});

it('keeps public experiences available for a chosen role and carries that role into its question', () => {
  render(<ExploreExperiences />);
  const roles = screen.getByRole('group', { name: '身分' });
  expect(within(roles).getByRole('button', { name: '所有身分' }).getAttribute('aria-pressed')).toBe('true');
  fireEvent.click(within(roles).getByRole('button', { name: '老師' }));
  expect(within(roles).getByRole('button', { name: '老師' }).getAttribute('aria-pressed')).toBe('true');
  expect(within(roles).getByRole('button', { name: '所有身分' }).getAttribute('aria-pressed')).toBe('false');
  expect(screen.queryByRole('article', { name: '下一堂課的教室與時間' })).toBeNull();
  expect(screen.queryByRole('article', { name: '查看門市營運' })).toBeNull();
  expect(screen.getByRole('article', { name: '查看授課進度' }).getAttribute('aria-describedby')).toBeNull();
  const publicCard = screen.getByRole('article', { name: '找校園地點' });
  const url = new URL(
    within(publicCard)
      .getByRole('link', { name: '找校園地點' })
      .getAttribute('href')!,
    'https://nuni.tw',
  );
  expect(url.searchParams.get('taskProfile')).toBe('teacher');
  expect(url.searchParams.get('campus')).toBe('pu');
  expect(window.history.state).toEqual({ preserved: true });
  expect(new URL(window.location.href).searchParams.get('workContext')).toBe('teacher');
});

it('finds a service without an assistant example and keeps the current campus', () => {
  render(<ExploreExperiences />);
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: '失物招領' } });
  const result = within(screen.getByRole('region', { name: '服務' })).getByRole('link', {
    name: '失物招領',
  });
  expect(document.getElementById(result.getAttribute('aria-describedby')!)?.textContent).toMatch(
    /可直接瀏覽/,
  );
  expect(result.getAttribute('href')).toBe('/lost-found?campus=pu');
  expect(screen.queryByRole('heading', { name: '換個關鍵字試試看' })).toBeNull();
  const directory = screen.getByRole('link', { name: '在服務目錄搜尋' });
  const url = new URL(directory.getAttribute('href')!, 'https://nuni.tw');
  expect(url.pathname).toBe('/search');
  expect(Object.fromEntries(url.searchParams)).toEqual({ q: '失物招領', campus: 'pu' });
  fireEvent.click(screen.getByRole('button', { name: '處理課業' }));
  expect(screen.getByRole('region', { name: '服務' }).contains(result)).toBe(true);
  expect(screen.getByRole('button', { name: '全部' })).toBeTruthy();
});

it('lists a matching map destination only once and safely forwards an unmatched query', () => {
  render(<ExploreExperiences />);
  const field = screen.getByRole('searchbox');
  fireEvent.change(field, { target: { value: '地圖' } });
  expect(document.querySelectorAll('a[href="/map?campus=pu"]')).toHaveLength(1);
  fireEvent.change(field, { target: { value: 'C++ & R#' } });
  expect(screen.getByRole('heading', { name: '換個關鍵字試試看' })).toBeTruthy();
  const href = screen.getByRole('link', { name: '在服務目錄搜尋' }).getAttribute('href')!;
  expect(Object.fromEntries(new URL(href, 'https://nuni.tw').searchParams)).toEqual({
    q: 'C++ & R#', campus: 'pu',
  });
});

it('finds a task across categories and resets an empty result without losing campus or focus', () => {
  render(<ExploreExperiences />);
  const search = screen.getByRole<HTMLInputElement>('searchbox', { name: '尋找想做的事' });
  fireEvent.change(search, { target: { value: '午餐' } });
  expect(screen.getAllByRole('article')).toHaveLength(1);
  expect(screen.getByRole('article', { name: '看午餐菜單' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '處理課業' }));
  expect(screen.queryAllByRole('article')).toHaveLength(0);
  fireEvent.click(screen.getByRole('button', { name: '清除篩選' }));
  expect(search.value).toBe('');
  expect(screen.getAllByRole('article').length).toBeGreaterThan(1);
  expect(document.activeElement).toBe(search);
  expect(window.location.search).toBe('?campus=pu');
});

it('restores URL filters on a history return and maps staff and operator to actual task profiles', () => {
  render(<ExploreExperiences />);
  window.history.replaceState({}, '', '/explore?campus=ncku&category=work&workContext=staff');
  act(() => window.dispatchEvent(new PopStateEvent('popstate')));
  const roles = screen.getByRole('group', { name: '身分' });
  expect(within(roles).getByRole('button', { name: '職員' }).getAttribute('aria-pressed')).toBe('true');
  const staff = screen.getByRole('article', { name: '查校務公告與聯絡電話' });
  expect(
    new URL(
      within(staff)
        .getByRole('link', { name: '查校務公告與聯絡電話' })
        .getAttribute('href')!,
      'https://nuni.tw',
    ).searchParams.get('taskProfile'),
  ).toBe('school');
  // Less common roles stay one tap away.
  expect(within(roles).queryByRole('button', { name: '平台管理' })).toBeNull();
  fireEvent.click(within(roles).getByRole('button', { name: '更多身分' }));
  fireEvent.click(within(roles).getByRole('button', { name: '平台管理' }));
  expect(new URL(window.location.href).searchParams.get('workContext')).toBe('operator');
  const operator = screen.getByRole('article', { name: '查看平台公開服務' });
  expect(
    new URL(
      within(operator)
        .getByRole('link', { name: '查看平台公開服務' })
        .getAttribute('href')!,
      'https://nuni.tw',
    ).searchParams.get('taskProfile'),
  ).toBe('platform');
});

it('shows a role chosen in the address even when it is not one of the everyday roles', () => {
  navigation.search = 'campus=pu&workContext=merchant';
  window.history.replaceState({}, '', '/explore?campus=pu&workContext=merchant');
  render(<ExploreExperiences />);
  const roles = screen.getByRole('group', { name: '身分' });
  expect(within(roles).getByRole('button', { name: '店家' }).getAttribute('aria-pressed')).toBe('true');
  expect(within(roles).queryByRole('button', { name: '更多身分' })).toBeNull();
});

it('lists service categories before searching and waits for an input method to finish', () => {
  render(<ExploreExperiences />);
  const services = screen.getByRole('region', { name: '服務' });
  const study = within(services).getByRole('link', { name: /學習與課務/ });
  expect(Object.fromEntries(new URL(study.getAttribute('href')!, 'https://nuni.tw').searchParams)).toEqual({
    category: 'study', campus: 'pu',
  });
  const search = screen.getByRole<HTMLInputElement>('searchbox', { name: '尋找想做的事' });
  const before = screen.getAllByRole('article').length;
  fireEvent.compositionStart(search);
  fireEvent.change(search, { target: { value: 'ㄨ' } });
  // Still composing: the text shows, but the results and address stay put.
  expect(search.value).toBe('ㄨ');
  expect(screen.getAllByRole('article')).toHaveLength(before);
  expect(new URL(window.location.href).searchParams.get('q')).toBeNull();
  fireEvent.change(search, { target: { value: '午餐' } });
  fireEvent.compositionEnd(search);
  expect(search.value).toBe('午餐');
  expect(screen.getAllByRole('article')).toHaveLength(1);
  expect(new URL(window.location.href).searchParams.get('q')).toBe('午餐');
});

it('focuses the search with / unless the reader is typing elsewhere', () => {
  render(
    <>
      <input aria-label="其他欄位" />
      <ExploreExperiences />
    </>,
  );
  const search = screen.getByRole('searchbox', { name: '尋找想做的事' });
  // The shortcut stays, but no lone '/' badge sits in the field unexplained.
  expect(document.querySelector('kbd')).toBeNull();
  fireEvent.keyDown(document.body, { key: '/' });
  expect(document.activeElement).toBe(search);
  const other = screen.getByRole('textbox', { name: '其他欄位' });
  other.focus();
  fireEvent.keyDown(other, { key: '/' });
  expect(document.activeElement).toBe(other);
  // An open dialog keeps its focus.
  const dialog = document.createElement('div');
  dialog.setAttribute('role', 'dialog');
  dialog.setAttribute('aria-modal', 'true');
  const close = document.createElement('button');
  dialog.append(close);
  document.body.append(dialog);
  close.focus();
  fireEvent.keyDown(close, { key: '/' });
  expect(document.activeElement).toBe(close);
  dialog.remove();
});

it('keeps the category and role chips when a combination has no examples, and says so honestly', () => {
  render(<ExploreExperiences />);
  fireEvent.click(screen.getByRole('button', { name: '進入工作' }));
  fireEvent.click(within(screen.getByRole('group', { name: '身分' })).getByRole('button', { name: '學生' }));
  expect(screen.queryAllByRole('article')).toHaveLength(0);
  // Nothing was typed, so the page must not ask for another keyword.
  expect(screen.queryByRole('heading', { name: '換個關鍵字試試看' })).toBeNull();
  expect(screen.getByRole('heading', { name: '這個分類沒有符合的範例' })).toBeTruthy();
  // The chips stay, so the reader can widen the choice without clearing everything.
  fireEvent.click(screen.getByRole('button', { name: '全部' }));
  expect(screen.getAllByRole('article').length).toBeGreaterThan(0);

  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'C++ & R#' } });
  expect(screen.getByRole('heading', { name: '換個關鍵字試試看' })).toBeTruthy();
  expect(screen.queryByRole('heading', { name: '這個分類沒有符合的範例' })).toBeNull();
  expect(screen.getByRole('group', { name: '助理範例分類' })).toBeTruthy();
  expect(screen.getByRole('group', { name: '身分' })).toBeTruthy();
});

it('moves focus to the first revealed role when more roles are shown', () => {
  render(<ExploreExperiences />);
  const roles = screen.getByRole('group', { name: '身分' });
  const more = within(roles).getByRole('button', { name: '更多身分' });
  more.focus();
  fireEvent.click(more);
  expect(within(roles).queryByRole('button', { name: '更多身分' })).toBeNull();
  expect(document.activeElement).toBe(within(roles).getByRole('button', { name: '店家' }));
});

it('finds localized example titles and related services without changing campus or draft content', () => {
  navigation.english = true;
  render(<ExploreExperiences />);
  const search = screen.getByRole('searchbox');
  fireEvent.change(search, { target: { value: 'Search the library' } });
  const example = screen.getByRole('article', { name: 'Search the library' });
  const task = within(example).getByRole('link', { name: 'Search the library' });
  const taskUrl = new URL(task.getAttribute('href')!, 'https://nuni.tw');
  expect(taskUrl.searchParams.get('q')).toBe('查圖書館館藏入口');
  expect(taskUrl.searchParams.get('campus')).toBe('pu');
  const library = within(screen.getByRole('region', { name: 'Services' })).getByRole('link', { name: 'Library' });
  expect(library.getAttribute('href')).toBe('/library?campus=pu');
  fireEvent.change(search, { target: { value: 'Timetable' } });
  expect(within(screen.getByRole('region', { name: 'Services' })).getByRole('link', { name: 'Timetable' })).toBeTruthy();
  fireEvent.change(search, { target: { value: '圖書館' } });
  expect(screen.getByRole('article', { name: 'Search the library' })).toBeTruthy();
  fireEvent.change(search, { target: { value: 'Search the library' } });
  fireEvent.click(screen.getByRole('button', { name: 'Coursework' }));
  expect(screen.getByRole('article', { name: 'Search the library' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Workspaces' }));
  expect(screen.queryByRole('article', { name: 'Search the library' })).toBeNull();
  expect(within(screen.getByRole('region', { name: 'Services' })).getByRole('link', { name: 'Library' })).toBeTruthy();
});
