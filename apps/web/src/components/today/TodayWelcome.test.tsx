import { fireEvent, render, screen, within } from '@testing-library/react';
import { expect, it } from 'vitest';
import { TodayWelcome } from './TodayWelcome';
import { TronClassConnectProvider } from '@/components/TronClassConnectProvider';

const importHref = '/import?kind=timetable&campus=ntu';
const timetableHref = '/timetable?campus=ntu';

it('opens a guest campus overview with public services first and the timetable as an option', () => {
  const { container } = render(
    <TodayWelcome importHref={importHref} timetableHref={timetableHref} />,
  );
  // Without a selected school record the overview falls back to a plain title.
  const overview = screen.getByRole('region', { name: '校園服務' });
  expect(within(overview).getAllByRole('heading', { level: 2 })[0].textContent).toBe('校園服務');
  expect(screen.queryByRole('heading', { name: '建立第一份課表' })).toBeNull();
  expect(screen.queryByText('你的校園日常')).toBeNull();
  expect(screen.queryByText('免登入')).toBeNull();
  expect(screen.queryByText('公開的校園服務可以直接使用。')).toBeNull();
  expect(
    within(overview).getByRole('link', { name: '查看所有校園服務' }).getAttribute('href'),
  ).toBe('/explore?campus=ntu');
  expect(within(overview).getByRole('link', { name: '匯入我的課表' }).getAttribute('href')).toBe(
    importHref,
  );
  expect(within(overview).getAllByRole('link', { name: '登入查看作業與通知' })).toHaveLength(1);
  const shortcuts = within(overview).getByRole('navigation', { name: '常用校園服務' });
  const anchors = within(shortcuts).getAllByRole('link');
  expect(anchors.map((anchor) => anchor.getAttribute('aria-label'))).toEqual([
    '找教室，校園地圖',
    '查公車，路線與到站時間',
    '找餐廳，菜單與營業資訊',
    '查館藏，借閱與續借入口',
  ]);
  expect(anchors.map((anchor) => anchor.getAttribute('href'))).toEqual([
    '/map?campus=ntu',
    '/bus?campus=ntu',
    '/cafeteria?campus=ntu',
    '/library?campus=ntu',
  ]);
  expect(container.querySelectorAll('a a').length).toBe(0);
  anchors[0]?.focus();
  expect(document.activeElement).toBe(anchors[0]);
});

it('starts a signed-in account with the actual timetable task', () => {
  render(<TodayWelcome unsigned={false} importHref={importHref} timetableHref={timetableHref} />);
  const setup = screen.getByRole('region', { name: '建立第一份課表' });
  expect(within(setup).getByRole('link', { name: '匯入我的課表' }).getAttribute('href')).toBe(
    importHref,
  );
  expect(within(setup).getByRole('link', { name: '手動建立課表' }).getAttribute('href')).toBe(
    timetableHref,
  );
  expect(screen.queryByRole('link', { name: /登入/ })).toBeNull();
});

it('opens an existing timetable instead of starting setup again', () => {
  render(<TodayWelcome hasTimetable importHref={importHref} timetableHref={timetableHref} />);
  expect(screen.getByRole('heading', { name: '本週課表' })).toBeTruthy();
  expect(screen.getByRole('link', { name: '查看這週課表' }).getAttribute('href')).toBe(
    timetableHref,
  );
  expect(screen.getByRole('link', { name: '更新匯入紀錄' }).getAttribute('href')).toBe(importHref);
  expect(screen.queryByRole('link', { name: '匯入我的課表' })).toBeNull();
});

it('guides an unselected guest to choose a campus while keeping public services available', () => {
  render(
    <TodayWelcome
      needsSchool
      importHref="/import?kind=timetable&campus=all"
      timetableHref="/timetable?campus=all"
    />,
  );
  // A guest's first visit is a single step: choose the school.
  expect(screen.getByRole('heading', { name: '選擇你的學校' })).toBeTruthy();
  expect(screen.getByRole('link', { name: '選校園、整理課表' }).getAttribute('href')).toBe(
    '/timetable?campus=all',
  );
  expect(screen.getByRole('link', { name: '先看生活服務' }).getAttribute('href')).toBe(
    '/life?campus=all',
  );
  expect(screen.queryByRole('link', { name: '匯入我的課表' })).toBeNull();
  expect(screen.queryByRole('link', { name: /登入/ })).toBeNull();
});

it('preserves explicit school context in guest shortcuts and login return URL', () => {
  render(
    <TodayWelcome
      importHref="/import?kind=timetable&school=NTU&schoolId=ntu&campus=ntu"
      timetableHref="/timetable?school=NTU&schoolId=ntu&campus=ntu"
    />,
  );
  const nav = screen.getByRole('navigation', { name: '常用校園服務' });
  for (const anchor of within(nav).getAllByRole('link')) {
    const target = new URL(anchor.getAttribute('href')!, 'https://fixture.invalid');
    expect(target.searchParams.get('school')).toBe('NTU');
    expect(target.searchParams.get('schoolId')).toBe('ntu');
    expect(target.searchParams.get('campus')).toBe('ntu');
  }
  const login = screen.getByRole('link', { name: '登入查看作業與通知' });
  const url = new URL(login.getAttribute('href')!, 'https://fixture.invalid');
  expect(url.pathname).toBe('/login');
  expect(url.searchParams.get('returnUrl')).toBe('/?school=NTU&schoolId=ntu&campus=ntu');
});

it('submits service searches to the shared directory with only the browsing campus fields', () => {
  const { rerender } = render(
    <TodayWelcome
      importHref={importHref}
      timetableHref={timetableHref}
      campusSearch="campus=pu&schoolId=pu&school=PU&category=old&q=previous"
    />,
  );
  const form = screen.getByRole<HTMLFormElement>('search', { name: '搜尋校園服務' });
  const search = within(form).getByRole<HTMLInputElement>('searchbox', { name: '搜尋校園服務' });
  expect(form.action).toBe(new URL('/search', window.location.href).href);
  expect(form.method).toBe('get');
  expect(search.checkValidity()).toBe(false);
  fireEvent.change(search, { target: { value: '失物招領' } });
  expect(search.checkValidity()).toBe(true);
  expect(fireEvent.keyDown(search, { key: 'Enter', isComposing: true })).toBe(false);
  expect(Object.fromEntries(new FormData(form))).toEqual({
    q: '失物招領',
    campus: 'pu',
    schoolId: 'pu',
    school: 'PU',
  });

  rerender(
    <TodayWelcome
      importHref={importHref}
      timetableHref={timetableHref}
      campusSearch="campus=all"
    />,
  );
  const newForm = screen.getByRole<HTMLFormElement>('search', { name: '搜尋校園服務' });
  expect(Object.fromEntries(new FormData(newForm))).toEqual({ q: '', campus: 'all' });
});

it('gives a signed-in account a course entry without asking it to sign in again', () => {
  const { rerender } = render(
    <TodayWelcome
      unsigned={false}
      needsCourse
      importHref={importHref}
      timetableHref={timetableHref}
    />,
  );
  expect(screen.queryByRole('link', { name: /登入/ })).toBeNull();
  expect(screen.getByRole('link', { name: '加入 nuni 課程' }).getAttribute('href')).toBe(
    '/classroom?campus=ntu',
  );
  expect(screen.queryByRole('link', { name: '查看玩課雲課程' })).toBeNull();
  rerender(<TodayWelcome unsigned={false} importHref={importHref} timetableHref={timetableHref} />);
  expect(screen.queryByRole('link', { name: '加入 nuni 課程' })).toBeNull();
  expect(screen.getByRole('link', { name: '查看行事曆' }).getAttribute('href')).toBe('/calendar?campus=ntu');
});

it('hides the TronClass connect entry when the workspace is off', () => {
  render(
    <TronClassConnectProvider enabled={false}>
      <TodayWelcome unsigned={false} needsCourse importHref={importHref} timetableHref={timetableHref} />
    </TronClassConnectProvider>,
  );
  expect(screen.queryByRole('link', { name: '查看玩課雲課程' })).toBeNull();
});

it('shows the TronClass connect entry for an eligible student', () => {
  render(
    <TronClassConnectProvider enabled={true}>
      <TodayWelcome unsigned={false} needsCourse importHref={importHref} timetableHref={timetableHref} />
    </TronClassConnectProvider>,
  );
  expect(screen.getByRole('link', { name: '查看玩課雲課程' }).getAttribute('href')).toBe(
    '/tronclass?campus=ntu',
  );
});

it('keeps timetable destinations separate from the browsing campus used by public services', () => {
  render(
    <TodayWelcome
      unsigned={false}
      needsCourse
      importHref={importHref}
      timetableHref={timetableHref}
      campusSearch="school=NCHU&schoolId=nchu&campus=nchu"
    />,
  );
  expect(screen.getByRole('link', { name: '匯入我的課表' }).getAttribute('href')).toBe(importHref);
  for (const link of [
    screen.getByRole('link', { name: '查看行事曆' }),
    screen.getByRole('link', { name: '加入 nuni 課程' }),
  ]) {
    const destination = new URL(link.getAttribute('href')!, 'https://fixture.invalid');
    expect(destination.searchParams.get('campus')).toBe('nchu');
    expect(destination.searchParams.get('schoolId')).toBe('nchu');
    expect(destination.searchParams.get('school')).toBe('NCHU');
  }
});
