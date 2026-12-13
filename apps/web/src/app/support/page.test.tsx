import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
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
  expect(screen.getByRole('link', { name: '無法登入 TronClass' })).toBeTruthy();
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

it('signed-in users keep the refunds/licenses pages and can still attach screenshots by email', () => {
  render(<SupportClient />);
  expect(screen.getByRole('link', { name: '退款政策' }).getAttribute('href')).toBe('/refunds');
  expect(screen.getByRole('link', { name: '素材與授權' }).getAttribute('href')).toBe('/licenses');
  expect(screen.queryByLabelText(/附上畫面/, { selector: 'input' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '改用電子郵件附上畫面' }));
  expect(screen.getByRole('heading', { name: '以電子郵件附上畫面' })).toBeTruthy();
  const file = new File(['data'], 'shot.png', { type: 'image/png' });
  fireEvent.change(screen.getByLabelText(/附上畫面/, { selector: 'input' }), { target: { files: [file] } });
  expect(screen.getByRole('button', { name: '移除 shot.png' })).toBeTruthy();
  // The tracked form stays available next to the email draft.
  expect(screen.getByRole('button', { name: '建立支援請求' })).toBeTruthy();
  expect(document.querySelectorAll('#support-form')).toHaveLength(1);
});

it('signed-out visitors are asked to sign in and get the email draft instead of the tracked form', () => {
  state.user = null;
  render(<SupportClient />);
  expect(screen.getByText('登入後送出支援請求')).toBeTruthy();
  expect(screen.queryByRole('button', { name: '建立支援請求' })).toBeNull();
  expect(screen.getByRole('button', { name: '預覽支援信' })).toBeTruthy();
  expect(screen.queryByRole('link', { name: '核對作業是否繳交' })).toBeNull();
});

afterEach(() => vi.unstubAllGlobals());

const describeIssue = (value: string) =>
  fireEvent.change(screen.getByRole('textbox', { name: '問題說明' }), { target: { value } });
const preview = () => fireEvent.click(screen.getByRole('button', { name: '預覽支援信' }));
const attach = (...files: File[]) =>
  fireEvent.change(screen.getByLabelText(/附上畫面/), { target: { files } });

it('依問題類型引導至實際服務，保留內文和換行並避免新增郵件參數', () => {
  state.user = null;
  render(<SupportClient />);
  fireEvent.change(screen.getByRole('combobox', { name: '問題類型' }), {
    target: { value: '課表或作業同步' },
  });
  expect(screen.getByRole('link', { name: '確認課程與作業' }).getAttribute('href')).toBe(
    '/classroom',
  );
  describeIssue('  ');
  preview();
  expect(screen.getByRole('alert').textContent).toMatch(/請填寫/);
  describeIssue('未同步\nA+B &bcc=test@example.com #1');
  preview();
  const href = screen.getByRole('link', { name: '開啟郵件草稿' }).getAttribute('href')!;
  const mail = new URL(href);
  expect(mail.protocol).toBe('mailto:');
  expect(mail.searchParams.get('subject')).toBe('nuni 支援｜課表或作業同步');
  expect(mail.searchParams.get('body')).toBe('未同步\r\nA+B &bcc=test@example.com #1');
  expect(mail.searchParams.has('bcc')).toBe(false);
});

it('限制附件數量、格式與總大小，能移除附件與清除草稿', () => {
  state.user = null;
  render(<SupportClient />);
  const file = new File(['data'], 'shot.png', { type: 'image/png' });
  attach(new File(['invalid'], 'invalid.svg', { type: 'image/svg+xml' }));
  expect(screen.getByRole('alert').textContent).toMatch(/PNG/);
  attach(file, file, file, file);
  expect(screen.getByRole('alert').textContent).toMatch(/3 個附件/);
  const large = new File(['large'], 'large.txt', { type: 'text/plain' });
  Object.defineProperty(large, 'size', { value: 10 * 1024 * 1024 });
  attach(large, file);
  expect(screen.getByRole('alert').textContent).toMatch(/10 MB/);
  attach(file);
  expect(screen.queryByRole('alert')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '移除 shot.png' }));
  expect(screen.queryByText('shot.png')).toBeNull();
  describeIssue('原始問題');
  attach(file);
  fireEvent.click(screen.getByRole('button', { name: '清除草稿' }));
  expect(screen.queryByText('shot.png')).toBeNull();
  expect(screen.queryByDisplayValue('原始問題')).toBeNull();
});

it('先預覽，再由使用者選擇分享，取消後保留草稿及附件', async () => {
  const share = vi.fn().mockRejectedValue(new DOMException('cancel', 'AbortError'));
  vi.stubGlobal(
    'navigator',
    Object.create(navigator, {
      share: { value: share },
      canShare: { value: () => true },
    }),
  );
  state.user = null;
  render(<SupportClient />);
  const file = new File(['data'], 'image.png', { type: 'image/png' });
  describeIssue('取消分享');
  attach(file);
  preview();
  expect(share).not.toHaveBeenCalled();
  expect(screen.queryByRole('link', { name: '開啟郵件草稿' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '選擇 App 分享附件' }));
  expect(await screen.findByText(/已取消分享/)).toBeTruthy();
  expect(share).toHaveBeenCalledWith({
    title: 'nuni 支援｜功能操作',
    text: '取消分享',
    files: [file],
  });
  fireEvent.click(screen.getByRole('button', { name: '返回編輯' }));
  expect(screen.getByDisplayValue('取消分享')).toBeTruthy();
  expect(screen.getByText('image.png')).toBeTruthy();
});

it('無法分享與超長說明均能改用複製，不將開啟外部應用視為已送出', async () => {
  const writeText = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal(
    'navigator',
    Object.create(navigator, {
      share: { value: undefined },
      clipboard: { value: { writeText } },
    }),
  );
  state.user = null;
  render(<SupportClient />);
  const text = '中文'.repeat(800);
  describeIssue(text);
  attach(new File(['data'], 'log.txt', { type: 'text/plain' }));
  preview();
  fireEvent.click(screen.getByRole('button', { name: '選擇 App 分享附件' }));
  expect(await screen.findByText(/無法分享附件/)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '返回編輯' }));
  fireEvent.click(screen.getByRole('button', { name: '移除 log.txt' }));
  preview();
  expect(screen.queryByRole('link', { name: '開啟郵件草稿' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '複製郵件內容' }));
  expect(await screen.findByText(/已複製收件人/)).toBeTruthy();
  expect(writeText).toHaveBeenCalledWith(expect.stringContaining(text));
  expect(screen.queryByText(/已送出/)).toBeNull();
});

it('搜尋並展開通知說明，清除無結果搜尋後可重新選擇說明', () => {
  render(<SupportClient />);
  const search = screen.getByRole('searchbox', { name: '搜尋常見問題' });
  fireEvent.change(search, { target: { value: '免打擾' } });
  const notifications = screen.getByRole('button', { name: '如何設定通知？' });
  fireEvent.click(notifications);
  expect(screen.getByRole('link', { name: '前往通知設定' }).getAttribute('href')).toBe('/settings?section=notifications');
  fireEvent.click(notifications);
  expect(screen.queryByRole('link', { name: '前往通知設定' })).toBeNull();
  fireEvent.change(search, { target: { value: '不存在的問題' } });
  expect(screen.getByRole('status').textContent).toBe('找不到相關說明');
  expect(screen.getByRole('link', { name: '意見回饋' }).getAttribute('href')).toBe('#support-form');
  fireEvent.click(screen.getByRole('button', { name: '清除搜尋' }));
  expect(document.activeElement).toBe(search);
  expect(screen.getByRole('button', { name: '如何修改個人資料？' })).toBeTruthy();
});
