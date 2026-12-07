import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ExploreExperiences } from './ExploreExperiences';

const navigation = vi.hoisted(() => ({ search: 'campus=pu' }));
vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(navigation.search),
}));
vi.mock('./SelectedSchoolProvider', () => ({ useOptionalSelectedSchool: () => null }));
vi.mock('next/link', () => ({
  default: (props: React.AnchorHTMLAttributes<HTMLAnchorElement>) => <a {...props} />,
}));

beforeEach(() => {
  navigation.search = 'campus=pu';
  window.history.replaceState({ preserved: true }, '', '/explore?campus=pu');
});
afterEach(() => cleanup());

it('opens a supported question as a draft while keeping the campus and direct service available', () => {
  render(<ExploreExperiences />);
  const card = screen.getByRole('article', { name: '下一堂課的教室與時間' });
  const ask = within(card).getByRole('link', { name: '試著問 nuni：下一堂課的教室與時間' });
  const url = new URL(ask.getAttribute('href')!, 'https://nuni.tw');
  expect(url.pathname).toBe('/ai-assistant');
  expect(url.searchParams.get('q')).toBe('下一堂課在哪，幾點');
  expect(url.searchParams.get('taskProfile')).toBe('student');
  expect(url.searchParams.get('campus')).toBe('pu');
  expect([...url.searchParams.keys()].sort()).toEqual(['campus', 'q', 'taskProfile']);
  expect(
    within(card)
      .getByRole('link', { name: /開啟相關服務/ })
      .getAttribute('href'),
  ).toBe('/timetable?campus=pu');
});

it('keeps public experiences available for a chosen role and carries that role into its question', () => {
  render(<ExploreExperiences />);
  fireEvent.change(screen.getByRole('combobox', { name: '工作情境' }), {
    target: { value: 'teacher' },
  });
  expect(screen.queryByRole('article', { name: '下一堂課的教室與時間' })).toBeNull();
  expect(screen.queryByRole('article', { name: '查看門市營運' })).toBeNull();
  expect(screen.getByRole('article', { name: '查看授課進度' })).toBeTruthy();
  const publicCard = screen.getByRole('article', { name: '找校園地點' });
  const url = new URL(
    within(publicCard)
      .getByRole('link', { name: /試著問 nuni/ })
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
  const result = within(screen.getByRole('region', { name: '相關服務' })).getByRole('link', {
    name: /失物招領.*Google 帳號/,
  });
  expect(result.getAttribute('href')).toBe('/lost-found?campus=pu');
  expect(screen.queryByRole('heading', { name: '換個關鍵字試試看' })).toBeNull();
  const directory = screen.getByRole('link', { name: '在服務目錄搜尋' });
  const url = new URL(directory.getAttribute('href')!, 'https://nuni.tw');
  expect(url.pathname).toBe('/search');
  expect(Object.fromEntries(url.searchParams)).toEqual({ q: '失物招領', campus: 'pu' });
  fireEvent.click(screen.getByRole('button', { name: '處理課業' }));
  expect(screen.getByRole('region', { name: '相關服務' }).contains(result)).toBe(true);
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
  expect(screen.getByRole<HTMLSelectElement>('combobox', { name: '工作情境' }).value).toBe('staff');
  const staff = screen.getByRole('article', { name: '查校務公告與聯絡電話' });
  expect(
    new URL(
      within(staff)
        .getByRole('link', { name: /試著問 nuni/ })
        .getAttribute('href')!,
      'https://nuni.tw',
    ).searchParams.get('taskProfile'),
  ).toBe('school');
  fireEvent.change(screen.getByRole('combobox'), { target: { value: 'operator' } });
  const operator = screen.getByRole('article', { name: '查看平台公開服務' });
  expect(
    new URL(
      within(operator)
        .getByRole('link', { name: /試著問 nuni/ })
        .getAttribute('href')!,
      'https://nuni.tw',
    ).searchParams.get('taskProfile'),
  ).toBe('platform');
});

it('starts with campus services like the app and hands searching over to related results', () => {
  render(<ExploreExperiences />);
  const services = screen.getByRole('navigation', { name: '常用校園服務' });
  const firstExample = screen.getByRole('article', { name: '下一堂課的教室與時間' });
  expect(
    services.compareDocumentPosition(firstExample) & Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy();
  expect(screen.getByRole('link', { name: '全部校園服務' }).getAttribute('href')).toBe(
    '/life?campus=pu',
  );
  expect(within(services).getByRole('link', { name: '找教室，校園地圖' }).getAttribute('href')).toBe(
    '/map?campus=pu',
  );
  // Without a query the header's 「所有服務」 and this list are the directory entrances.
  expect(screen.queryByRole('link', { name: '查看所有服務' })).toBeNull();

  fireEvent.change(screen.getByRole('searchbox'), { target: { value: '失物招領' } });
  expect(screen.queryByRole('navigation', { name: '常用校園服務' })).toBeNull();
  expect(screen.queryByRole('link', { name: '全部校園服務' })).toBeNull();
  expect(screen.getByRole('region', { name: '相關服務' })).toBeTruthy();
});
