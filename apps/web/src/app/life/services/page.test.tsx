import type { ReactNode } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import Page from './page';

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(window.location.search),
}));
vi.mock('@/components/SelectedSchoolProvider', () => ({ useOptionalSelectedSchool: () => null }));
vi.mock('@/features/nuni/Session', () => ({ useOptionalNuniSession: () => null }));
vi.mock('@/components/SiteShell', () => ({
  SiteShell: ({ title, children }: { title: string; children: ReactNode }) => (
    <main>
      <h1>{title}</h1>
      {children}
    </main>
  ),
}));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function open(search = '') {
  window.history.replaceState({ visit: 1 }, '', '/life/services' + search);
  render(<Page />);
}
function href(name: string) {
  return new URL(screen.getByRole('link', { name }).getAttribute('href')!, window.location.origin);
}

it('offers all three groups in design order and keeps the selected school', () => {
  open('?campus=pu');
  expect(screen.getAllByRole('link').map((link) => link.textContent)).toEqual([
    '餐飲與住宿',
    '校園資源',
    '出行與設施',
    '返回校園',
  ]);
  expect(href('餐飲與住宿').searchParams.get('group')).toBe('daily');
  expect(href('餐飲與住宿').searchParams.get('campus')).toBe('pu');
  expect(href('返回校園').pathname).toBe('/life');
});

it.each([
  ['daily', ['宿舍', '我的校園餐廳訂單', '站內點餐', '校園錢包']],
  ['resources', ['校方公告', '校園活動', '失物招領', '社團', '職涯', '學校資訊', '健康', '列印']],
  ['travel', ['路線規劃', '台中交通', '無障礙設施']],
] as const)('opens the %s group without applying stale search text', (group, names) => {
  open('?schoolId=pu&group=' + group + '&q=stale');
  expect(screen.getAllByRole('link').map((link) => link.textContent)).toEqual([
    ...names,
    '收合分類',
  ]);
  for (const name of names) expect(href(name).searchParams.get('schoolId')).toBe('pu');
  if (group === 'daily') expect(href('我的校園餐廳訂單').searchParams.get('source')).toBe('campus');
  if (group === 'travel') expect(href('路線規劃').searchParams.get('planner')).toBe('1');
});

it('keeps unrelated-campus transit out of search and sends a task request to pending work', () => {
  open('?schoolId=ntu&q=ＢＵＳ');
  expect(href('校園公車').pathname).toBe('/bus/registered');
  expect(screen.queryByText('台中交通')).toBeNull();
  const input = screen.getByRole('searchbox');
  fireEvent.change(input, { target: { value: '公車什麼時候來？' } });
  expect(href('校園公車').pathname).toBe('/bus/registered');
  expect(href('校園公車').searchParams.get('schoolId')).toBe('ntu');
  fireEvent.change(input, { target: { value: '我要交作業' } });
  expect(href('查看待交作業').pathname).toBe('/classroom');
  expect(href('查看待交作業').searchParams.get('workspace')).toBe('tasks');
  expect(href('查看待交作業').searchParams.get('task')).toBe('pending');
});

it('keeps all-campus browsing from showing city-specific transit for a stale school', () => {
  open('?campus=all&schoolId=pu&group=travel');
  expect(screen.queryByText('台中交通')).toBeNull();
  expect(href('路線規劃').pathname).toBe('/map');
});

it('restores an empty result to categories and keeps focus and history state', () => {
  open('?campus=pu&q=xyzzy123');
  expect(screen.getByRole('heading', { name: '找不到相關服務' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '查看所有服務' }));
  expect(document.activeElement).toBe(screen.getByRole('searchbox'));
  expect(window.location.search).toBe('?campus=pu');
  expect(window.history.state.visit).toBe(1);
  expect(href('校園資源').pathname).toBe('/life/services');
});
