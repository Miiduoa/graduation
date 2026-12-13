import { act, fireEvent, render, screen } from '@testing-library/react';
import { useLayoutEffect } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { AppFrame } from './AppFrame';
import { OfflineBanner } from './OfflineBanner';
import {
  SchoolSessionNoticeProvider,
  useSchoolSessionNoticePublisher,
} from './SchoolSessionNotice';

const navigation = vi.hoisted(() => ({ pathname: '/' }));
vi.mock('next/navigation', () => ({
  usePathname: () => navigation.pathname,
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('./AppHeader', () => ({ AppHeader: () => <header>nuni</header> }));

afterEach(() => {
  navigation.pathname = '/';
  vi.restoreAllMocks();
});

it('keeps the current task and the skip destination when connectivity changes', () => {
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
  render(
    <AppFrame contentId="today-content" header={<header>今天</header>}>
      <input aria-label="尚未送出的內容" defaultValue="下週小組報告" />
    </AppFrame>,
  );
  const field = screen.getByRole('textbox', { name: '尚未送出的內容' });
  field.focus();
  fireEvent(window, new Event('offline'));
  const offlineNotice = screen.getByText('目前沒有網路連線，恢復連線後再試。');
  expect(screen.getByRole('status')).toBe(offlineNotice);
  expect(offlineNotice.getAttribute('aria-live')).toBe('polite');
  expect(document.activeElement).toBe(field);
  expect((field as HTMLInputElement).value).toBe('下週小組報告');
  expect(screen.getByRole('link', { name: '跳到主要內容' }).getAttribute('href')).toBe(
    '#today-content',
  );
  expect(screen.getByRole('main').id).toBe('today-content');
  fireEvent(window, new Event('online'));
  expect(screen.queryByText('目前沒有網路連線，恢復連線後再試。')).toBeNull();
  expect(screen.getByText('裝置已恢復網路連線，可以再試一次。')).toBe(offlineNotice);
  expect(document.activeElement).toBe(field);
  expect((field as HTMLInputElement).value).toBe('下週小組報告');
  expect(screen.getByRole('textbox')).toBe(field);
});

it('keeps the header and the page content as direct children of the shell', () => {
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
  const { container } = render(
    <AppFrame contentId="explore-content">
      <h1>探索</h1>
    </AppFrame>,
  );
  const shell = container.querySelector('[data-workspace-shell="true"]');
  // Route transitions name <main> only; the header stays outside it.
  expect(shell?.querySelector(':scope > header')?.textContent).toBe('nuni');
  const main = shell?.querySelector(':scope > main');
  expect(main?.id).toBe('explore-content');
  expect(main?.getAttribute('tabindex')).toBe('-1');
  expect(main?.querySelector('h1')?.textContent).toBe('探索');
  expect(main?.contains(shell?.querySelector(':scope > header') ?? null)).toBe(false);
});

it('presents school identity failures inside the shell after the header without replacing the active task', () => {
  const retry = vi.fn();
  function Publisher({ message }: { message: string }) {
    const publish = useSchoolSessionNoticePublisher();
    useLayoutEffect(() => publish({ message, retry }), [message, publish]);
    return null;
  }
  const page = (message: string) => (
    <SchoolSessionNoticeProvider>
      <Publisher message={message} />
      <AppFrame>
        <input aria-label="草稿" defaultValue="保留我的內容" />
      </AppFrame>
    </SchoolSessionNoticeProvider>
  );
  const view = render(page('TronClass 帳號已連結，目前尚未取得學生或教師身分。'));
  const alert = screen.getByRole('alert', { name: '校園身分同步' });
  const header = screen.getByRole('banner');
  const main = screen.getByRole('main');
  expect(alert.closest('[data-workspace-shell="true"]')).toBe(header.parentElement);
  expect(header.compareDocumentPosition(alert) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(alert.compareDocumentPosition(main) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  const button = screen.getByRole('button', { name: '重新確認校園身分' });
  expect(button.textContent).toBe('重新確認');
  const field = screen.getByRole('textbox', { name: '草稿' });
  field.focus();
  view.rerender(page('暫時無法確認校園身分，請重新確認。'));
  expect(screen.getByText('暫時無法確認校園身分，請重新確認。')).toBeTruthy();
  expect(screen.getByRole('textbox', { name: '草稿' })).toBe(field);
  expect((field as HTMLInputElement).value).toBe('保留我的內容');
  expect(document.activeElement).toBe(field);
  fireEvent.click(button);
  expect(retry).toHaveBeenCalledTimes(1);
});

it('keeps an empty live region mounted on initial online load and announces only transitions', () => {
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
  render(<OfflineBanner />);
  const region = screen.getByRole('status');
  expect(region.getAttribute('aria-live')).toBe('polite');
  expect(region?.getAttribute('aria-atomic')).toBe('true');
  expect(region?.textContent).toBe('');
  fireEvent(window, new Event('online'));
  expect(region?.textContent).toBe('');
  fireEvent(window, new Event('offline'));
  expect(screen.getByText('目前沒有網路連線，恢復連線後再試。')).toBe(region);
  fireEvent(window, new Event('online'));
  expect(screen.getByText('裝置已恢復網路連線，可以再試一次。')).toBe(region);
  expect(screen.getByRole('status')).toBe(region);
  const restoredText = region?.firstChild;
  fireEvent(window, new Event('online'));
  expect(region?.firstChild).toBe(restoredText);
  fireEvent(window, new Event('offline'));
  expect(screen.getByText('目前沒有網路連線，恢復連線後再試。')).toBe(region);
});

it('shows the offline message on initial offline load and restores the same region', () => {
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
  render(<OfflineBanner />);
  const region = screen.getByText('目前沒有網路連線，恢復連線後再試。');
  fireEvent(window, new Event('online'));
  expect(screen.getByText('裝置已恢復網路連線，可以再試一次。')).toBe(region);
});

it('offers a waiting update without reloading or discarding the active task', async () => {
  const original = Object.getOwnPropertyDescriptor(navigator, 'serviceWorker');
  const postMessage = vi.fn();
  Object.defineProperty(navigator, 'serviceWorker', {
    configurable: true,
    value: { getRegistration: vi.fn().mockResolvedValue({ waiting: { postMessage } }) },
  });
  try {
    render(
      <AppFrame>
        <input aria-label="草稿" defaultValue="保留我的內容" />
      </AppFrame>,
    );
    expect(await screen.findByRole('region', { name: '版本更新' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: '新版本已準備完成' })).toBeTruthy();
    expect(
      screen.getByRole('button', { name: '更新並重新載入' }).getAttribute('aria-describedby'),
    ).toBe('update-banner-hint');
    expect(screen.getByText('儲存正在編輯的內容後，再重新載入。').className).not.toMatch(/srOnly/);
    expect((screen.getByRole('textbox', { name: '草稿' }) as HTMLInputElement).value).toBe(
      '保留我的內容',
    );
    expect(postMessage).not.toHaveBeenCalled();
  } finally {
    if (original) Object.defineProperty(navigator, 'serviceWorker', original);
    else Reflect.deleteProperty(navigator, 'serviceWorker');
  }
});

it('keeps installation unobtrusive during a task and dismissible on the life page', async () => {
  const original = Object.getOwnPropertyDescriptor(window, 'matchMedia');
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    value: vi.fn().mockReturnValue({ matches: false }),
  });
  try {
    const content = () => (
      <AppFrame>
        <h1>今天的課程</h1>
        <input aria-label="尚未送出的內容" defaultValue="下週小組報告" />
      </AppFrame>
    );
    const page = render(content());
    const field = screen.getByRole('textbox', { name: '尚未送出的內容' });
    field.focus();
    const prompt = vi.fn();
    const event = new Event('beforeinstallprompt', { cancelable: true });
    Object.assign(event, {
      prompt,
      userChoice: Promise.resolve({ outcome: 'dismissed' }),
    });
    await act(async () => {
      window.dispatchEvent(event);
    });
    expect(event.defaultPrevented).toBe(true);
    expect(screen.queryByRole('region', { name: '安裝 nuni' })).toBeNull();
    expect(document.activeElement).toBe(field);
    expect((field as HTMLInputElement).value).toBe('下週小組報告');
    expect(prompt).not.toHaveBeenCalled();

    navigation.pathname = '/life';
    page.rerender(content());
    expect(screen.getByRole('region', { name: '安裝 nuni' })).toBeTruthy();
    expect(document.activeElement).toBe(field);
    fireEvent.click(screen.getByRole('button', { name: '稍後' }));
    expect(screen.queryByRole('region', { name: '安裝 nuni' })).toBeNull();
    expect(screen.getByRole('heading', { name: '今天的課程' })).toBeTruthy();
    expect(screen.getByRole('textbox', { name: '尚未送出的內容' })).toBe(field);
    expect((field as HTMLInputElement).value).toBe('下週小組報告');
    expect(prompt).not.toHaveBeenCalled();
  } finally {
    if (original) Object.defineProperty(window, 'matchMedia', original);
    else Reflect.deleteProperty(window, 'matchMedia');
  }
});
