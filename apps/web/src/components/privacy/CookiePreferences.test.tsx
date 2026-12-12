import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  COOKIE_CONSENT_KEY,
  COOKIE_CONSENT_MAX_AGE,
  COOKIE_CONSENT_VERSION,
  cookieConsentSnapshot,
  parseCookieConsent,
  resetCookieChoice,
} from '@/lib/cookieConsent';
import {
  CookieConsentNotice,
  CookiePreferences,
  CookiePreferencesButton,
} from './CookiePreferences';

const originalShow = Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, 'showModal');
const originalClose = Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, 'close');
beforeEach(() => {
  resetCookieChoice();
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', {
    configurable: true,
    value: vi.fn(function (this: HTMLDialogElement) {
      this.setAttribute('open', '');
    }),
  });
  Object.defineProperty(HTMLDialogElement.prototype, 'close', {
    configurable: true,
    value: vi.fn(function (this: HTMLDialogElement) {
      this.removeAttribute('open');
    }),
  });
});
afterEach(() => {
  vi.restoreAllMocks();
  resetCookieChoice();
  if (originalShow) Object.defineProperty(HTMLDialogElement.prototype, 'showModal', originalShow);
  else Reflect.deleteProperty(HTMLDialogElement.prototype, 'showModal');
  if (originalClose) Object.defineProperty(HTMLDialogElement.prototype, 'close', originalClose);
  else Reflect.deleteProperty(HTMLDialogElement.prototype, 'close');
});

describe('cookie notice and preference controls', () => {
  it('does not open a blocking dialog or move focus on first visit', () => {
    const opener = document.createElement('button');
    document.body.append(opener);
    opener.focus();
    render(<CookieConsentNotice />);
    expect(screen.getByRole('complementary', { name: 'Cookie 與裝置儲存' })).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(opener);
    expect(window.localStorage.getItem(COOKIE_CONSENT_KEY)).toBeNull();
    expect(screen.queryByRole('checkbox')).toBeNull();
    opener.remove();
  });

  it('points the first-visit notice and preferences dialog at a single cookie policy page', () => {
    render(<CookieConsentNotice />);
    const banner = screen.getByRole('complementary', { name: 'Cookie 與裝置儲存' });
    const bannerPolicies = within(banner).getAllByRole('link');
    expect(bannerPolicies).toHaveLength(1);
    expect(bannerPolicies[0].getAttribute('href')).toBe('/cookies');
    fireEvent.click(screen.getByRole('button', { name: 'Cookie 設定' }));
    const dialog = screen.getByRole('dialog', { name: 'Cookie 設定' });
    const dialogPolicies = within(dialog).getAllByRole('link');
    expect(dialogPolicies).toHaveLength(1);
    expect(dialogPolicies[0].getAttribute('href')).toBe('/cookies');
    fireEvent(dialog, new Event('cancel', { cancelable: true }));
  });

  it('records a necessary-only choice and reopens from the persistent control', () => {
    render(
      <>
        <CookieConsentNotice />
        <CookiePreferencesButton>管理 Cookie</CookiePreferencesButton>
      </>,
    );
    fireEvent.click(screen.getByRole('button', { name: '僅使用必要項目' }));
    expect(screen.queryByRole('complementary')).toBeNull();
    expect(parseCookieConsent(cookieConsentSnapshot())).toMatchObject({
      analytics: false,
      advertising: false,
    });
    const opener = screen.getByRole('button', { name: '管理 Cookie' });
    opener.focus();
    fireEvent.click(opener);
    const dialog = screen.getByRole('dialog', { name: 'Cookie 設定' });
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    within(dialog).getByRole('button', { name: '關閉視窗' }).focus();
    fireEvent(dialog, new Event('cancel', { cancelable: true }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(opener);
  });

  it('returns to main after accepting the first-visit notice from its focused button', () => {
    render(
      <>
        <CookieConsentNotice />
        <main tabIndex={-1}>
          <h1>課程與校園生活</h1>
        </main>
      </>,
    );
    const accept = screen.getByRole('button', { name: '僅使用必要項目' });
    accept.focus();
    fireEvent.click(accept);
    expect(accept.isConnected).toBe(false);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(parseCookieConsent(cookieConsentSnapshot())).toMatchObject({
      analytics: false,
      advertising: false,
    });
    expect(document.activeElement).toBe(screen.getByRole('main'));
  });

  it('keeps an existing input focus when accepting without focusing the notice button', () => {
    render(
      <>
        <CookieConsentNotice />
        <main tabIndex={-1}>
          <input aria-label="搜尋課程" />
        </main>
      </>,
    );
    const input = screen.getByRole('textbox', { name: '搜尋課程' });
    input.focus();
    fireEvent.click(screen.getByRole('button', { name: '僅使用必要項目' }));
    expect(screen.queryByRole('complementary')).toBeNull();
    expect(document.activeElement).toBe(input);
  });

  it.each(['input', 'body'] as const)(
    'does not move %s focus after another tab saves the choice',
    (focus) => {
      render(
        <>
          <CookieConsentNotice />
          <main tabIndex={-1}>
            <input aria-label="搜尋課程" />
          </main>
        </>,
      );
      if (focus === 'input') screen.getByRole('textbox', { name: '搜尋課程' }).focus();
      const previous = document.activeElement;
      act(() => {
        const savedAt = Date.now();
        const raw = JSON.stringify({
          version: COOKIE_CONSENT_VERSION,
          necessary: true,
          analytics: false,
          advertising: false,
          savedAt,
          expiresAt: savedAt + COOKIE_CONSENT_MAX_AGE,
        });
        window.localStorage.setItem(COOKIE_CONSENT_KEY, raw);
        window.dispatchEvent(
          new StorageEvent('storage', { key: COOKIE_CONSENT_KEY, newValue: raw }),
        );
      });
      expect(screen.queryByRole('complementary')).toBeNull();
      expect(document.activeElement).toBe(previous);
    },
  );

  it.each(['cancel', 'close button'] as const)(
    'returns to main content after saving removes the first-visit trigger and closing with %s',
    (closeMethod) => {
      render(
        <>
          <CookieConsentNotice />
          <main tabIndex={-1}>
            <h1>課程與校園生活</h1>
          </main>
        </>,
      );
      const opener = screen.getByRole('button', { name: 'Cookie 設定' });
      opener.focus();
      fireEvent.click(opener);
      const dialog = screen.getByRole('dialog', { name: 'Cookie 設定' });
      const save = within(dialog).getByRole('button', { name: '僅使用必要項目' });
      save.focus();
      fireEvent.click(save);
      expect(screen.queryByRole('complementary')).toBeNull();
      expect(opener.isConnected).toBe(false);
      expect(parseCookieConsent(cookieConsentSnapshot())).toMatchObject({
        analytics: false,
        advertising: false,
      });
      expect(document.activeElement).toBe(save);
      if (closeMethod === 'cancel') fireEvent(dialog, new Event('cancel', { cancelable: true }));
      else fireEvent.click(within(dialog).getByRole('button', { name: '關閉視窗' }));
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(document.activeElement).toBe(screen.getByRole('main'));
    },
  );

  it('skips a hidden opener and hidden main content when restoring focus', () => {
    render(
      <>
        <CookieConsentNotice />
        <div>
          <CookiePreferencesButton>管理 Cookie</CookiePreferencesButton>
        </div>
        <main tabIndex={-1} hidden>
          已隱藏的頁面
        </main>
        <main tabIndex={-1}>
          <h1>目前的頁面</h1>
        </main>
      </>,
    );
    const opener = screen.getByRole('button', { name: '管理 Cookie' });
    opener.focus();
    fireEvent.click(opener);
    const dialog = screen.getByRole('dialog', { name: 'Cookie 設定' });
    within(dialog).getByRole('button', { name: '關閉視窗' }).focus();
    opener.parentElement!.style.display = 'none';
    expect(opener.isConnected).toBe(true);
    fireEvent(dialog, new Event('cancel', { cancelable: true }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole('main'));
  });

  it('returns focus to the same first-visit trigger when the preferences dialog is cancelled', () => {
    render(<CookieConsentNotice />);
    const opener = screen.getByRole('button', { name: 'Cookie 設定' });
    opener.focus();
    fireEvent.click(opener);
    const dialog = screen.getByRole('dialog', { name: 'Cookie 設定' });
    // jsdom does not implement native dialog focus or the Escape-to-cancel default action.
    within(dialog).getByRole('button', { name: '關閉視窗' }).focus();
    fireEvent(dialog, new Event('cancel', { cancelable: true }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByRole('button', { name: 'Cookie 設定' })).toBe(opener);
    expect(document.activeElement).toBe(opener);
  });

  it('reset preserves unrelated data and another-tab removal restores the notice', () => {
    window.localStorage.setItem('course-data', 'keep');
    render(
      <>
        <CookieConsentNotice />
        <CookiePreferences />
      </>,
    );
    fireEvent.click(screen.getAllByRole('button', { name: '僅使用必要項目' })[0]);
    expect(screen.queryByRole('complementary')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '重設選擇' }));
    expect(screen.getByRole('complementary')).toBeTruthy();
    expect(window.localStorage.getItem('course-data')).toBe('keep');
    fireEvent.click(screen.getAllByRole('button', { name: '僅使用必要項目' })[0]);
    act(() => {
      window.localStorage.removeItem(COOKIE_CONSENT_KEY);
      window.dispatchEvent(new StorageEvent('storage', { key: COOKIE_CONSENT_KEY }));
    });
    expect(screen.getByRole('complementary')).toBeTruthy();
  });

  it('explains a storage failure instead of claiming a persisted setting', () => {
    render(<CookiePreferences />);
    vi.spyOn(window, 'localStorage', 'get').mockImplementation(() => {
      throw new Error('denied');
    });
    fireEvent.click(screen.getByRole('button', { name: '僅使用必要項目' }));
    expect(screen.getByRole('status').textContent).toContain('瀏覽器未允許儲存設定');
    expect(parseCookieConsent(cookieConsentSnapshot())).toMatchObject({
      analytics: false,
      advertising: false,
    });
  });

  it('does not render the first-visit notice during server rendering', () => {
    expect(renderToString(<CookieConsentNotice />)).not.toContain('Cookie 與裝置儲存');
    expect(window.localStorage.getItem(COOKIE_CONSENT_KEY)).toBeNull();
  });
});
