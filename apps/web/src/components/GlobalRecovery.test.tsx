import { act, fireEvent, render, screen } from '@testing-library/react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, expect, it, vi } from 'vitest';
import GlobalError from '@/app/global-error';
import { GlobalRecovery } from './GlobalRecovery';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('renders a complete standalone document without exposing the failed provider or its private error', () => {
  const error = Object.assign(new Error('private account token=do-not-show'), {
    digest: 'private-diagnostic-value',
  });
  const retry = vi.fn();
  const html = renderToStaticMarkup(<GlobalError error={error} reset={retry} />);

  expect(html).toContain('<html lang="zh-Hant-TW"');
  expect(html).toContain('<head>');
  expect(html).toContain('<body');
  expect(html).toContain('nuni 暫時打不開');
  expect(html).not.toContain(error.message);
  expect(html).not.toContain(error.digest);
  expect(html).not.toContain('token=');
  expect(retry).not.toHaveBeenCalled();
});

it('announces the new heading and retries only after an explicit action', () => {
  const retry = vi.fn();
  render(<GlobalRecovery onRetry={retry} />);

  expect(document.activeElement).toBe(screen.getByRole('heading', { level: 1 }));
  expect(screen.getByRole('main').getAttribute('aria-labelledby')).toBe('recovery-title');
  expect(retry).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '再試一次' }));
  expect(retry).toHaveBeenCalledOnce();
  expect(screen.getByRole('link', { name: '返回今天' }).getAttribute('href')).toBe('/');
  expect(screen.getByRole('link', { name: '取得協助' }).getAttribute('href')).toBe('/support');
});

it('reloads the current document without replacing its campus, task query or fragment', () => {
  const retry = vi.fn();
  const reload = vi.fn();
  render(<GlobalRecovery onRetry={retry} />);
  const location = {
    href: 'https://nuni.example/classroom/course/one?campus=pu&assignmentId=two#submission',
    reload,
    assign: vi.fn(),
    replace: vi.fn(),
  };
  const originalWindow = window;
  // jsdom Location is nonconfigurable; substitute only the global lookup used by
  // this native navigation action, leaving the mounted document and events intact.
  vi.stubGlobal('window', new Proxy(originalWindow, {
    get(target, property) {
      return property === 'location' ? location : Reflect.get(target, property, target);
    },
  }));
  try {
    fireEvent.click(screen.getByRole('button', { name: '重新整理頁面' }));
  } finally {
    vi.unstubAllGlobals();
  }

  expect(reload).toHaveBeenCalledOnce();
  expect(location.href).toBe('https://nuni.example/classroom/course/one?campus=pu&assignmentId=two#submission');
  expect(location.assign).not.toHaveBeenCalled();
  expect(location.replace).not.toHaveBeenCalled();
  expect(retry).not.toHaveBeenCalled();
  expect(screen.getByRole('button', { name: '重新整理頁面' }).getAttribute('aria-describedby')).toBe('recovery-note');
});

it('updates offline guidance without automatically retrying or replacing the page', () => {
  const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
  const retry = vi.fn();
  const { unmount } = render(<GlobalRecovery onRetry={retry} />);
  expect(screen.getByRole('status').textContent).toContain('目前沒有網路連線');

  act(() => {
    online.mockReturnValue(true);
    window.dispatchEvent(new Event('online'));
  });
  expect(screen.getByRole('status').textContent).toBe('');
  expect(retry).not.toHaveBeenCalled();

  act(() => {
    online.mockReturnValue(false);
    window.dispatchEvent(new Event('offline'));
  });
  expect(screen.getByRole('status').textContent).toContain('目前沒有網路連線');

  const remove = vi.spyOn(window, 'removeEventListener');
  unmount();
  expect(remove).toHaveBeenCalledWith('online', expect.any(Function));
  expect(remove).toHaveBeenCalledWith('offline', expect.any(Function));
});
