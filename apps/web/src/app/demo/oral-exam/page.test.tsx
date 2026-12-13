import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ORAL_EXAM_STORAGE_KEY } from '@campus/shared/src/oralExamDemo';
import { OralExamPlayground } from './OralExamPlayground';

const navigation = vi.hoisted(() => ({ search: 'role=student' }));

vi.mock('@/components/SiteShell', () => ({
  SiteShell: ({
    title,
    children,
  }: {
    title?: string;
    children: ReactNode;
  }) => (
    <main>
      {title ? <h1>{title}</h1> : null}
      {children}
    </main>
  ),
}));

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(navigation.search),
}));

beforeEach(() => {
  navigation.search = 'role=student';
  window.localStorage.clear();
});

afterEach(() => {
  cleanup();
  window.localStorage.clear();
});

it('lets a labelled demo student submit homework and check in without real credentials', () => {
  render(<OralExamPlayground />);
  expect(screen.getByRole('heading', { name: '口試示範工作區' })).toBeTruthy();
  expect(screen.getAllByText(/示範學生王小明/).length).toBeGreaterThan(0);
  expect(screen.getAllByText(/DEMO1140001/).length).toBeGreaterThan(0);
  expect(screen.getAllByText(/資料結構/).length).toBeGreaterThan(0);
  fireEvent.click(screen.getByRole('button', { name: '繳交鏈結串列作業' }));
  fireEvent.click(screen.getByRole('button', { name: '簽到' }));
  expect(screen.getAllByText(/已繳交/).length).toBeGreaterThan(0);
  expect(screen.getByText(/第.*已簽到/)).toBeTruthy();
  expect(screen.getByRole('status').textContent).toContain('已簽到 · 示範');
  expect(window.localStorage.getItem(ORAL_EXAM_STORAGE_KEY)).toMatch(/assignmentSubmitted/);
});

it('keeps teacher grading and leave review on the same labelled demo roster', () => {
  navigation.search = 'role=teacher';
  window.localStorage.setItem(
    ORAL_EXAM_STORAGE_KEY,
    JSON.stringify({
      assignmentSubmitted: true,
      attendanceCheckedIn: true,
      leaveRequested: true,
      leaveApproved: false,
      gradePublished: false,
      orderReady: false,
      announcementPosted: false,
      storyPosted: false,
      dmSent: false,
      lostFoundClaimed: false,
    }),
  );
  render(<OralExamPlayground />);
  expect(screen.getAllByText(/示範教師林佳蓉/).length).toBeGreaterThan(0);
  expect(screen.getByRole('heading', { name: '成績冊' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '發布王小明作業二成績 82 分' }));
  fireEvent.click(screen.getByRole('button', { name: '核准病假' }));
  expect(screen.getByText(/作業二已發布/)).toBeTruthy();
  expect(screen.getByText('已核准')).toBeTruthy();
});

it('shows merchant prepared orders without enabling live ordering', () => {
  navigation.search = 'role=merchant';
  render(<OralExamPlayground />);
  expect(screen.getAllByText(/示範店長黃阿英/).length).toBeGreaterThan(0);
  expect(screen.getAllByText(/咖哩雞腿飯/).length).toBeGreaterThan(0);
  expect(screen.getByText(/正式環境未開放線上點餐/)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '標為可取餐' }));
  expect(screen.getAllByText(/可取餐/).length).toBeGreaterThan(0);
});

it('limits school admin and ops views to the demo tenant', () => {
  navigation.search = 'role=school_admin';
  render(<OralExamPlayground />);
  expect(screen.getAllByText(/示範校務陳志明/).length).toBeGreaterThan(0);
  expect(screen.getByText(/只列出 nuni-oral-exam/)).toBeTruthy();
  cleanup();
  navigation.search = 'role=ops';
  render(<OralExamPlayground />);
  expect(screen.getAllByText(/示範營運吳平台/).length).toBeGreaterThan(0);
  expect(screen.getByText('其他租戶可見：否')).toBeTruthy();
  expect(screen.getByText('線上點餐：關')).toBeTruthy();
  expect(screen.getByText(/正式 \/admin\/ops 仍需平台營運帳號/)).toBeTruthy();
});

it('keeps each handoff on the receiving role and out of unrelated summaries', () => {
  const view = render(<OralExamPlayground />);
  const switchTo = (role: string) => {
    navigation.search = `role=${role}`;
    view.rerender(<OralExamPlayground />);
  };
  const panel = (title: string) => within(screen.getByRole('heading', { name: title }).closest('section')!);
  const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));

  press('繳交鏈結串列作業');
  press('送出病假');
  switchTo('teacher');
  press('核准病假');
  press('發布王小明作業二成績 82 分');
  expect(panel('成績冊').getByText(/作業二已發布.*作業三已繳交待批/)).toBeTruthy();
  switchTo('merchant');
  expect(panel('校園助理（示範脈絡）').queryByText(/病假|作業/)).toBeNull();
  press('標為可取餐');
  switchTo('school_admin');
  press('發布示範公告');
  switchTo('ops');
  expect(panel('校園助理（示範脈絡）').queryByText(/病假|作業|可取餐/)).toBeNull();
  switchTo('student');
  expect(panel('點名與請假').getByText(/病假：已核准/)).toBeTruthy();
  expect(panel('作業與繳交').getByText(/82 分已發布/)).toBeTruthy();
  expect(panel('餐飲與失物招領').getByText(/訂單：咖哩雞腿飯 · 可取餐/)).toBeTruthy();
  expect(screen.getByText(/空調維護延長/)).toBeTruthy();
});

it('reads an open student tab’s handoff and preserves it when the teacher acts', () => {
  navigation.search = 'role=teacher';
  render(<OralExamPlayground />);
  const approve = screen.getByRole('button', { name: '核准病假' });
  expect(approve.hasAttribute('disabled')).toBe(true);
  act(() => {
    window.localStorage.setItem(ORAL_EXAM_STORAGE_KEY, JSON.stringify({ leaveRequested: true }));
    window.dispatchEvent(new StorageEvent('storage', { key: ORAL_EXAM_STORAGE_KEY }));
  });
  expect(approve.hasAttribute('disabled')).toBe(false);
  // Another write can land before its asynchronous storage event reaches this tab.
  window.localStorage.setItem(ORAL_EXAM_STORAGE_KEY, JSON.stringify({ leaveRequested: true, assignmentSubmitted: true }));
  fireEvent.click(approve);
  expect(JSON.parse(window.localStorage.getItem(ORAL_EXAM_STORAGE_KEY)!)).toMatchObject({
    leaveRequested: true, leaveApproved: true, assignmentSubmitted: true,
  });
  act(() => {
    window.localStorage.clear();
    window.dispatchEvent(new StorageEvent('storage', { key: null }));
  });
  expect(approve.hasAttribute('disabled')).toBe(true);
});

it('exposes every role entry on the hub', () => {
  render(<OralExamPlayground />);
  expect(screen.getByRole('link', { name: /學生 · 示範學生王小明/ }).getAttribute('href')).toBe(
    '/demo/oral-exam?role=student',
  );
  expect(screen.getByRole('link', { name: /教師 · 示範教師林佳蓉/ })).toBeTruthy();
  expect(screen.getByRole('link', { name: /校方管理員 · 示範校務陳志明/ })).toBeTruthy();
  expect(screen.getByRole('link', { name: /店家 · 示範店長黃阿英/ })).toBeTruthy();
  expect(screen.getByRole('link', { name: /平台營運 · 示範營運吳平台/ })).toBeTruthy();
});

it('示範動作完成後顯示帶「示範」標記的結果，還原前需確認', () => {
  window.localStorage.clear();
  render(<OralExamPlayground />);
  fireEvent.click(screen.getByRole('button', { name: '繳交鏈結串列作業' }));
  const status = screen.getByRole('status');
  expect(status.textContent).toContain('作業已繳交 · 示範');
  expect(status.textContent).toContain('本機示範');
  expect(screen.getByRole('link', { name: '切換角色查看' }).getAttribute('href')).toContain(
    'role=teacher',
  );
  fireEvent.click(screen.getByRole('button', { name: '還原示範狀態' }));
  expect(screen.getByRole('heading', { name: '還原示範狀態？' })).toBeTruthy();
  expect(screen.getAllByText(/已繳交/).length).toBeGreaterThan(0);
  fireEvent.click(screen.getByRole('button', { name: '還原' }));
  expect(screen.queryByRole('heading', { name: '還原示範狀態？' })).toBeNull();
  expect(JSON.parse(window.localStorage.getItem(ORAL_EXAM_STORAGE_KEY) || '{}').assignmentSubmitted).toBe(
    false,
  );
});
