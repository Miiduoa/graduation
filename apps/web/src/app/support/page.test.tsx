import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { SupportClient } from './SupportClient';

const state = vi.hoisted(() => ({
  user: { uid: 'a', email: 'a@pu.edu.tw' } as { uid: string; email?: string } | null,
  loading: false,
  call: vi.fn(),
}));

vi.mock('@/components/SiteShell', () => ({
  SiteShell: ({ children, title }: { children: React.ReactNode; title?: string }) => (
    <main>
      {title ? <h1>{title}</h1> : null}
      {children}
    </main>
  ),
}));
vi.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams() }));
vi.mock('@/components/AuthGuard', () => ({
  useAuth: () => ({ user: state.user, loading: state.loading }),
}));
vi.mock('@/components/SelectedSchoolProvider', () => ({
  useOptionalSelectedSchool: () => ({ selectedSchoolId: 'pu' }),
}));
vi.mock('@/lib/firebase', () => ({
  getAuth: () => ({ currentUser: state.user }),
  getFunctionsInstance: () => ({}),
}));
vi.mock('firebase/functions', () => ({
  httpsCallable: (_: unknown, name: string) => (input: unknown) => state.call(name, input),
}));

beforeEach(() => {
  vi.clearAllMocks();
  state.user = { uid: 'a', email: 'a@pu.edu.tw' };
  state.loading = false;
});

it('shows the Figma layout without standing disclaimers or school names', () => {
  render(<SupportClient />);
  expect(screen.getByRole('heading', { name: '支援' })).toBeTruthy();
  expect(screen.getByRole('link', { name: '無法登入學校帳號' })).toBeTruthy();
  expect(screen.getByRole('link', { name: '查看訂單處理狀態' }).getAttribute('href')).toBe('/orders');
  expect(screen.getByRole('link', { name: '隱私權政策' }).getAttribute('href')).toBe('/privacy');
  expect(screen.queryByText(/這是電子郵件管道|沒有即時客服|學校校務系統與各處室/)).toBeNull();
  expect(screen.queryByText(/靜宜/)).toBeNull();
  // The privacy warning is announced with the field, not shown as a standing line.
  const hint = document.getElementById('support-description-hint');
  expect(hint?.className).toMatch(/srOnly/);
});

it('requires a description and shows success only with the server receipt id', async () => {
  let finish!: (value: unknown) => void;
  state.call.mockReturnValue(new Promise((resolve) => (finish = resolve)));
  render(<SupportClient />);
  fireEvent.click(screen.getByRole('button', { name: '建立支援請求' }));
  expect(screen.getByText('請描述發生的狀況')).toBeTruthy();
  expect(state.call).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText('問題說明'), { target: { value: '課表無法載入' } });
  fireEvent.click(screen.getByRole('button', { name: '建立支援請求' }));
  expect(state.call).toHaveBeenCalledWith(
    'submitProductFeedback',
    expect.objectContaining({
      schoolId: 'pu',
      kind: 'general',
      feedbackType: 'bug',
      title: '支援請求：功能操作',
      description: '課表無法載入',
      contactEmail: 'a@pu.edu.tw',
    }),
  );
  expect(screen.queryByText('支援請求已送出')).toBeNull();
  await act(async () => finish({ data: { ok: true, feedbackId: 'feedback-1', reused: false } }));
  expect(screen.getByText('支援請求已送出')).toBeTruthy();
  expect(screen.getByText('feedback-1')).toBeTruthy();
});

it('an unconfirmed send keeps the draft and retries with the same request id', async () => {
  state.call.mockRejectedValueOnce(new Error('offline'));
  render(<SupportClient />);
  fireEvent.change(screen.getByLabelText('問題說明'), { target: { value: '無法登入' } });
  await act(async () => fireEvent.click(screen.getByRole('button', { name: '建立支援請求' })));
  expect(screen.getByText('尚未確認支援請求已送出')).toBeTruthy();
  expect(screen.queryByText('支援請求已送出')).toBeNull();
  state.call.mockResolvedValueOnce({ data: { ok: true, feedbackId: 'feedback-2', reused: true } });
  await act(async () => fireEvent.click(screen.getByRole('button', { name: '重試提交' })));
  expect(state.call.mock.calls[1][1].requestId).toBe(state.call.mock.calls[0][1].requestId);
  expect(screen.getByText('支援請求已送出')).toBeTruthy();
});

it('signed-out visitors are asked to sign in and see no form', () => {
  state.user = null;
  render(<SupportClient />);
  expect(screen.getByText('登入後送出支援請求')).toBeTruthy();
  expect(screen.queryByLabelText('問題說明')).toBeNull();
  expect(screen.queryByRole('link', { name: '核對作業是否繳交' })).toBeNull();
});
