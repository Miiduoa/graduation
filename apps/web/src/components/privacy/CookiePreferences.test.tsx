import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { COOKIE_CONSENT_KEY, cookieConsentSnapshot, parseCookieConsent, resetCookieChoice } from '@/lib/cookieConsent';
import { CookieConsentNotice, CookiePreferences, CookiePreferencesButton } from './CookiePreferences';

const originalShow = Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, 'showModal');
const originalClose = Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, 'close');
beforeEach(() => {
  resetCookieChoice();
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', {
    configurable: true, value: vi.fn(function (this: HTMLDialogElement) { this.setAttribute('open', ''); }),
  });
  Object.defineProperty(HTMLDialogElement.prototype, 'close', {
    configurable: true, value: vi.fn(function (this: HTMLDialogElement) { this.removeAttribute('open'); }),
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

  it('records a necessary-only choice and reopens from the persistent control', () => {
    render(<><CookieConsentNotice /><CookiePreferencesButton>管理 Cookie</CookiePreferencesButton></>);
    fireEvent.click(screen.getByRole('button', { name: '僅使用必要項目' }));
    expect(screen.queryByRole('complementary')).toBeNull();
    expect(parseCookieConsent(cookieConsentSnapshot())).toMatchObject({ analytics: false, advertising: false });
    const opener = screen.getByRole('button', { name: '管理 Cookie' });
    opener.focus();
    fireEvent.click(opener);
    const dialog = screen.getByRole('dialog', { name: 'Cookie 設定' });
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    fireEvent(dialog, new Event('cancel', { cancelable: true }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(opener);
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
    render(<><CookieConsentNotice /><CookiePreferences /></>);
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
    vi.spyOn(window, 'localStorage', 'get').mockImplementation(() => { throw new Error('denied'); });
    fireEvent.click(screen.getByRole('button', { name: '僅使用必要項目' }));
    expect(screen.getByRole('status').textContent).toContain('瀏覽器未允許儲存設定');
    expect(parseCookieConsent(cookieConsentSnapshot())).toMatchObject({ analytics: false, advertising: false });
  });

  it('does not render the first-visit notice during server rendering', () => {
    expect(renderToString(<CookieConsentNotice />)).not.toContain('Cookie 與裝置儲存');
    expect(window.localStorage.getItem(COOKIE_CONSENT_KEY)).toBeNull();
  });
});
