import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { UpdateBanner } from './UpdateBanner';
import { activateServiceWorkerUpdate } from '@/lib/serviceWorkerUpdates';

vi.mock('@/lib/serviceWorkerUpdates', () => ({ activateServiceWorkerUpdate: vi.fn() }));
const registration = { waiting: { postMessage: vi.fn() } };
const getRegistration = vi.fn();
beforeEach(() => {
  vi.clearAllMocks();
  getRegistration.mockResolvedValue(registration);
  vi.stubGlobal('navigator', { serviceWorker: { getRegistration } });
});
afterEach(() => vi.unstubAllGlobals());

it('finds an update that was waiting before this page mounted', async () => {
  render(<UpdateBanner />);
  expect(await screen.findByRole('region', { name: '版本更新' })).toBeTruthy();
  expect(activateServiceWorkerUpdate).not.toHaveBeenCalled();
});

it('does not show a first install or a failed worker lookup as an available update', async () => {
  getRegistration
    .mockResolvedValueOnce({ waiting: null })
    .mockRejectedValueOnce(new Error('offline'));
  render(<UpdateBanner />);
  await act(async () => {
    window.dispatchEvent(new Event('swUpdate'));
  });
  expect(screen.queryByRole('region')).toBeNull();
});

it('waits for activation, prevents duplicate requests, and preserves the page when activation fails', async () => {
  let reject!: (reason: unknown) => void;
  vi.mocked(activateServiceWorkerUpdate).mockImplementation(
    () =>
      new Promise((_, fail) => {
        reject = fail;
      }),
  );
  render(<UpdateBanner />);
  const button = await screen.findByRole('button', { name: '更新並重新載入' });
  fireEvent.click(button);
  fireEvent.click(button);
  expect(activateServiceWorkerUpdate).toHaveBeenCalledTimes(1);
  expect(button.hasAttribute('disabled')).toBe(true);
  await act(async () => {
    reject(new Error('timed out'));
  });
  expect(screen.getByRole('alert').textContent).toContain('頁面已保留');
  expect(screen.getByRole('alert').textContent).toContain('暫時讀不到資料，請稍後再試');
  expect(screen.getByRole('alert').textContent).not.toContain('請確認網路後再試');
  expect(button.hasAttribute('disabled')).toBe(false);
});

it('asks to check the network only when the device is offline', async () => {
  vi.mocked(activateServiceWorkerUpdate).mockRejectedValueOnce(new TypeError('Failed to fetch'));
  Object.defineProperty(window.navigator, 'onLine', { configurable: true, value: false });
  render(<UpdateBanner />);
  fireEvent.click(await screen.findByRole('button', { name: '更新並重新載入' }));
  expect((await screen.findByRole('alert')).textContent).toContain('請確認網路後再試');
  expect(screen.getByRole('alert').textContent).not.toContain('暫時讀不到資料，請稍後再試');
});

it('cleans up listeners and ignores a late registration lookup after leaving the page', async () => {
  let resolve!: (value: unknown) => void;
  getRegistration.mockImplementationOnce(
    () =>
      new Promise((finish) => {
        resolve = finish;
      }),
  );
  const view = render(<UpdateBanner />);
  view.unmount();
  await act(async () => {
    resolve(registration);
    window.dispatchEvent(new Event('swUpdate'));
  });
  await waitFor(() => expect(getRegistration).toHaveBeenCalledTimes(1));
  expect(screen.queryByRole('region')).toBeNull();
});

it('lets the person postpone a ready update without activating it', async () => {
  render(<UpdateBanner />);
  expect(await screen.findByRole('heading', { name: '新版本已準備完成' })).toBeTruthy();
  const hint = screen.getByText('儲存正在編輯的內容後，再重新載入。');
  expect(hint.className).not.toMatch(/srOnly/);
  expect(hint.id).toBe('update-banner-hint');
  expect(
    screen.getByRole('button', { name: '更新並重新載入' }).getAttribute('aria-describedby'),
  ).toBe('update-banner-hint');
  fireEvent.click(screen.getByRole('button', { name: '稍後更新' }));
  expect(screen.queryByRole('region', { name: '版本更新' })).toBeNull();
  expect(activateServiceWorkerUpdate).not.toHaveBeenCalled();
});

it('shows the updating state while the new version is applied', async () => {
  vi.mocked(activateServiceWorkerUpdate).mockImplementation(() => new Promise(() => {}));
  render(<UpdateBanner />);
  fireEvent.click(await screen.findByRole('button', { name: '更新並重新載入' }));
  expect(screen.getByRole('heading', { name: '正在更新' })).toBeTruthy();
  expect(screen.getByRole('button', { name: '稍後更新' }).hasAttribute('disabled')).toBe(true);
});
