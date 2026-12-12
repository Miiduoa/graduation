import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import type { TronClassCourseTarget } from '@/lib/tronClassWorkspaceLink';
import { SchoolCourseWorkspace } from './SchoolCourseWorkspace';

const navigation = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => navigation }));
vi.mock('./TronClassWorkspace', () => ({
  TronClassWorkspace: ({ onNavigate }: { onNavigate: (target: TronClassCourseTarget | null, exit?: boolean) => void }) => <>
    <button onClick={() => onNavigate({ courseId: 12, view: 'attendance' })}>點名</button>
    <button onClick={() => onNavigate({ courseId: 12, homeworkId: 51 })}>作業</button>
    <button onClick={() => onNavigate(null)}>權限重查</button>
    <button onClick={() => onNavigate(null, true)}>返回課程清單</button>
  </>,
}));
beforeEach(() => { navigation.push.mockReset(); navigation.replace.mockReset(); });

it('keeps tabs and assignment detail on source-scoped classroom routes', () => {
  render(<SchoolCourseWorkspace destination={{ courseId: 12, tab: 'homework' }} />);
  fireEvent.click(screen.getByRole('button', { name: '點名' }));
  expect(navigation.replace).toHaveBeenLastCalledWith('/classroom/school/12?campus=pu&tab=attendance', { scroll: false });
  fireEvent.click(screen.getByRole('button', { name: '作業' }));
  expect(navigation.replace).toHaveBeenLastCalledWith('/classroom/school/12?campus=pu&tab=homework&homework=51', { scroll: false });
});

it('retains the workspace boundary during a permission recheck and exits only on an explicit return', () => {
  render(<SchoolCourseWorkspace destination={{ courseId: 12, tab: 'homework' }} />);
  fireEvent.click(screen.getByRole('button', { name: '權限重查' }));
  expect(navigation.push).not.toHaveBeenCalled();
  expect(navigation.replace).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '返回課程清單' }));
  expect(navigation.push).toHaveBeenCalledExactlyOnceWith('/classroom?campus=pu');
});

it('keeps the source revision on classroom tab changes', () => {
  const revision = 'a'.repeat(32);
  render(<SchoolCourseWorkspace destination={{ courseId: 12, tab: 'homework', revision }} />);
  fireEvent.click(screen.getByRole('button', { name: '點名' }));
  expect(navigation.replace).toHaveBeenLastCalledWith(
    `/classroom/school/12?campus=pu&tab=attendance&revision=${revision}`,
    { scroll: false },
  );
});
