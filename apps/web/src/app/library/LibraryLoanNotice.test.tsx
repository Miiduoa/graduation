import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { libraryLoanNoticeUnavailable } from '@campus/shared/src/libraryLoanNotice';
import { LibraryLoanNotice } from './LibraryLoanNotice';

const state = vi.hoisted(() => ({ uid: 'alice', read: vi.fn() }));
vi.mock('@/components/AuthGuard', () => ({
  useAuth: () => ({ user: state.uid ? { uid: state.uid } : null, loading: false }),
}));
vi.mock('@/lib/firebase', () => ({ getDb: () => ({}) }));
vi.mock('firebase/firestore', () => ({
  doc: (_: unknown, ...parts: string[]) => parts.join('/'),
  getDocFromServer: state.read,
}));

const props = { schoolId: 'pu', sourceSchoolId: 'tw-pu', loanId: 'loan-9' };
const borrowed = {
  userId: 'alice',
  schoolId: 'tw-pu',
  bookTitle: '校史',
  dueAt: { toDate: () => new Date('2026-12-12T12:00:00Z') },
  status: 'borrowed',
};
beforeEach(() => {
  state.uid = 'alice';
  state.read.mockReset();
});
afterEach(cleanup);

it('reads the latest deadline and rechecks a return after the notice was delivered', async () => {
  state.read
    .mockResolvedValueOnce({ data: () => borrowed })
    .mockResolvedValueOnce({ data: () => ({ ...borrowed, status: 'returned' }) });
  render(<LibraryLoanNotice {...props} />);
  expect(await screen.findByRole('heading', { name: '站內借閱紀錄' })).toBeTruthy();
  expect(screen.getByText('校史')).toBeTruthy();
  expect(screen.getByText('2026/12/12 下午8:00（台北時間）')).toBeTruthy();
  expect(state.read).toHaveBeenCalledWith('schools/tw-pu/libraryLoans/loan-9');
  fireEvent.click(screen.getByRole('button', { name: '重新核對借閱' }));
  expect(await screen.findByRole('heading', { name: '這筆站內借閱已歸還' })).toBeTruthy();
  expect(screen.getByText('《校史》已歸還。')).toBeTruthy();
});

it('hides old account details on switch and rejects malformed or cross-campus targets before reading', async () => {
  state.read.mockResolvedValue({ data: () => borrowed });
  const view = render(<LibraryLoanNotice {...props} />);
  await screen.findByText('校史');
  state.uid = 'bob';
  view.rerender(<LibraryLoanNotice {...props} />);
  expect(screen.queryByText(/校史/)).toBeNull();
  await screen.findByText(libraryLoanNoticeUnavailable);
  for (const changed of [{ schoolId: 'nthu' }, { loanId: 'bad/id' }]) {
    view.rerender(<LibraryLoanNotice {...props} {...changed} />);
    await screen.findByText(libraryLoanNoticeUnavailable);
  }
  expect(state.read).toHaveBeenCalledTimes(2);
});

it('returns to the original notice after sign-in without trusting a different school', () => {
  state.uid = '';
  const view = render(<LibraryLoanNotice {...props} />);
  const href = screen.getByRole('link', { name: '登入原帳號查看借閱' }).getAttribute('href')!;
  const url = new URL(href, 'https://campus.local');
  expect(url.searchParams.get('returnUrl')).toBe('/library?schoolId=tw-pu&campus=pu&loanId=loan-9');
  view.rerender(<LibraryLoanNotice {...props} sourceSchoolId="nthu" />);
  expect(screen.queryByRole('link')).toBeNull();
  expect(state.read).not.toHaveBeenCalled();
});

it('distinguishes a missing deadline and a failed read from a confirmed loan', async () => {
  state.read.mockResolvedValueOnce({ data: () => ({ ...borrowed, dueAt: undefined }) });
  const view = render(<LibraryLoanNotice {...props} />);
  expect(await screen.findByRole('heading', { name: '借閱期限尚待確認' })).toBeTruthy();
  expect(screen.getAllByText('待確認').length).toBeGreaterThan(0);
  view.unmount();
  state.read.mockRejectedValueOnce(new Error('offline'));
  render(<LibraryLoanNotice {...props} />);
  expect(await screen.findByRole('heading', { name: '無法核對站內借閱' })).toBeTruthy();
  expect(screen.queryByText('站內借閱紀錄')).toBeNull();
});

it('asks to sign in with the original account when signed out', () => {
  state.uid = '';
  render(<LibraryLoanNotice {...props} />);
  expect(screen.getByText('登入原帳號查看借閱')).toBeTruthy();
  expect(screen.getByRole('link', { name: '返回我的' }).getAttribute('href')).toBe('/profile');
  expect(state.read).not.toHaveBeenCalled();
});

it('keeps an unknown loan status apart from a missing deadline', async () => {
  state.read.mockResolvedValueOnce({ data: () => ({ ...borrowed, status: 'lost' }) });
  render(<LibraryLoanNotice {...props} />);
  expect(await screen.findByRole('heading', { name: '借閱狀態尚待確認' })).toBeTruthy();
  expect(screen.queryByRole('heading', { name: '借閱期限尚待確認' })).toBeNull();
  expect(screen.queryByText('站內借閱紀錄')).toBeNull();
});
