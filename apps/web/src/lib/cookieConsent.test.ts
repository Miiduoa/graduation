import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  COOKIE_CONSENT_KEY,
  COOKIE_CONSENT_MAX_AGE,
  COOKIE_CONSENT_VERSION,
  cookieConsentSnapshot,
  parseCookieConsent,
  resetCookieChoice,
  saveNecessaryCookieChoice,
  subscribeCookieConsent,
} from './cookieConsent';

const now = Date.UTC(2026, 11, 3, 12);
const choice = (savedAt = now) => ({
  version: COOKIE_CONSENT_VERSION,
  necessary: true,
  analytics: false,
  advertising: false,
  savedAt,
  expiresAt: savedAt + COOKIE_CONSENT_MAX_AGE,
});

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(now);
  resetCookieChoice();
});
afterEach(() => {
  vi.restoreAllMocks();
  resetCookieChoice();
  vi.useRealTimers();
});

describe('cookie choices', () => {
  it('does not treat missing, malformed, expired, future or outdated choices as consent', () => {
    for (const raw of [
      null,
      '{',
      '[]',
      JSON.stringify({ ...choice(), version: 'old' }),
      JSON.stringify(choice(now + 1)),
      JSON.stringify(choice(now - COOKIE_CONSENT_MAX_AGE)),
      JSON.stringify({ ...choice(), expiresAt: now + COOKIE_CONSENT_MAX_AGE * 2 }),
      JSON.stringify({ ...choice(), analytics: true }),
      JSON.stringify({ ...choice(), advertising: true }),
    ]) {
      expect(parseCookieConsent(raw, now)).toBeNull();
    }
    expect(parseCookieConsent(JSON.stringify(choice()), now)).toEqual(choice());
  });

  it('persists only a dated necessary-only record and leaves unrelated storage intact', () => {
    window.localStorage.setItem('school-session', 'keep-session');
    window.localStorage.setItem('timetable-draft', 'keep-draft');
    expect(saveNecessaryCookieChoice(now)).toEqual({ persisted: true, consent: choice() });
    expect(JSON.parse(window.localStorage.getItem(COOKIE_CONSENT_KEY)!)).toEqual(choice());
    expect(cookieConsentSnapshot()).toBe(JSON.stringify(choice()));
    expect(resetCookieChoice()).toBe(true);
    expect(cookieConsentSnapshot()).toBeNull();
    expect(window.localStorage.getItem('school-session')).toBe('keep-session');
    expect(window.localStorage.getItem('timetable-draft')).toBe('keep-draft');
  });

  it('retains a page-only choice when storage access and writes are blocked', () => {
    const getter = vi.spyOn(window, 'localStorage', 'get').mockImplementation(() => {
      throw new Error('denied');
    });
    expect(cookieConsentSnapshot()).toBeNull();
    expect(saveNecessaryCookieChoice(now).persisted).toBe(false);
    expect(parseCookieConsent(cookieConsentSnapshot())).toEqual(choice());
    expect(resetCookieChoice()).toBe(false);
    expect(cookieConsentSnapshot()).toBeNull();
    getter.mockRestore();
  });

  it('announces same-page and other-tab changes, including a full storage clear', () => {
    const changed = vi.fn();
    const stop = subscribeCookieConsent(changed);
    saveNecessaryCookieChoice(now);
    expect(changed).toHaveBeenCalledTimes(1);
    window.dispatchEvent(new StorageEvent('storage', { key: 'unrelated' }));
    expect(changed).toHaveBeenCalledTimes(1);
    window.localStorage.removeItem(COOKIE_CONSENT_KEY);
    window.dispatchEvent(new StorageEvent('storage', { key: COOKIE_CONSENT_KEY }));
    expect(changed).toHaveBeenCalledTimes(2);
    expect(cookieConsentSnapshot()).toBeNull();
    window.dispatchEvent(new StorageEvent('storage', { key: null }));
    expect(changed).toHaveBeenCalledTimes(3);
    stop();
    window.dispatchEvent(new StorageEvent('storage', { key: null }));
    expect(changed).toHaveBeenCalledTimes(3);
  });

  it('expires in an open tab and removes its expiry timer when unsubscribed', () => {
    window.localStorage.setItem(
      COOKIE_CONSENT_KEY,
      JSON.stringify(choice(now - COOKIE_CONSENT_MAX_AGE + 10)),
    );
    const changed = vi.fn();
    const stop = subscribeCookieConsent(changed);
    expect(cookieConsentSnapshot()).not.toBeNull();
    vi.advanceTimersByTime(10);
    expect(changed).toHaveBeenCalledOnce();
    expect(cookieConsentSnapshot()).toBeNull();
    saveNecessaryCookieChoice();
    const notifications = changed.mock.calls.length;
    stop();
    vi.advanceTimersByTime(COOKIE_CONSENT_MAX_AGE);
    expect(changed).toHaveBeenCalledTimes(notifications);
  });
});
