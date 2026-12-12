import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import SupportPage from './page';

vi.mock('@/components/SiteShell', () => ({
  SiteShell: ({ children, title }: { children: React.ReactNode; title?: string }) => (
    <main>
      {title ? <h1>{title}</h1> : null}
      {children}
    </main>
  ),
}));

it('學校事務用功能說明，不寫特定學校名稱', () => {
  render(<SupportPage />);
  expect(screen.getByRole('heading', { name: '支援' })).toBeTruthy();
  expect(screen.getByText(/學校校務系統與各處室/)).toBeTruthy();
  expect(screen.queryByText(/靜宜/)).toBeNull();
});

afterEach(() => vi.unstubAllGlobals());

const describeIssue = (value: string) =>
  fireEvent.change(screen.getByRole('textbox', { name: '問題說明' }), { target: { value } });
const preview = () => fireEvent.click(screen.getByRole('button', { name: '預覽支援信' }));
const attach = (...files: File[]) =>
  fireEvent.change(screen.getByLabelText(/附上畫面/), { target: { files } });

it('依問題類型引導至實際服務，保留內文和換行並避免新增郵件參數', () => {
  render(<SupportPage />);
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
  render(<SupportPage />);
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
  render(<SupportPage />);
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
  render(<SupportPage />);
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
  render(<SupportPage />);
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
