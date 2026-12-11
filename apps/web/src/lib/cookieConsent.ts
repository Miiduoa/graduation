/**
 * This release has no optional analytics or advertising SDK on the website.
 * Acknowledging necessary storage must never grant consent to a future SDK.
 */
export const COOKIE_CONSENT_KEY = 'nuni-cookie-preferences-v1';
export const COOKIE_CONSENT_VERSION = '2026-12-03';
export const COOKIE_CONSENT_MAX_AGE = 180 * 24 * 60 * 60 * 1000;
export const COOKIE_CONSENT_EVENT = 'nuni-cookie-preferences-changed';
export const COOKIE_PREFERENCES_OPEN_EVENT = 'nuni-cookie-preferences-open';

export type CookieConsent = {
  version: typeof COOKIE_CONSENT_VERSION;
  necessary: true;
  analytics: false;
  advertising: false;
  savedAt: number;
  expiresAt: number;
};

// A restricted browser can still keep the choice for the current page session.
// undefined means use persistent storage; null explicitly resets a failed removal.
let sessionChoice: string | null | undefined;

export function parseCookieConsent(raw: string | null, now = Date.now()): CookieConsent | null {
  if (!raw) return null;
  try {
    const value: unknown = JSON.parse(raw);
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
    const row = value as Record<string, unknown>;
    if (
      row.version !== COOKIE_CONSENT_VERSION ||
      row.necessary !== true ||
      row.analytics !== false ||
      row.advertising !== false ||
      typeof row.savedAt !== 'number' ||
      !Number.isSafeInteger(row.savedAt) ||
      row.savedAt < 0 ||
      row.savedAt > now ||
      typeof row.expiresAt !== 'number' ||
      !Number.isSafeInteger(row.expiresAt) ||
      row.expiresAt !== row.savedAt + COOKIE_CONSENT_MAX_AGE ||
      row.expiresAt <= now
    )
      return null;
    return {
      version: COOKIE_CONSENT_VERSION,
      necessary: true,
      analytics: false,
      advertising: false,
      savedAt: row.savedAt,
      expiresAt: row.expiresAt,
    };
  } catch {
    return null;
  }
}

/** Primitive snapshots remain stable for useSyncExternalStore. */
export function cookieConsentSnapshot(): string | null {
  if (typeof window === 'undefined') return null;
  let raw = sessionChoice;
  if (raw === undefined) {
    try {
      raw = window.localStorage.getItem(COOKIE_CONSENT_KEY);
    } catch {
      raw = null;
    }
  }
  return parseCookieConsent(raw) ? raw : null;
}

export function saveNecessaryCookieChoice(now = Date.now()): {
  persisted: boolean;
  consent: CookieConsent;
} {
  const consent: CookieConsent = {
    version: COOKIE_CONSENT_VERSION,
    necessary: true,
    analytics: false,
    advertising: false,
    savedAt: now,
    expiresAt: now + COOKIE_CONSENT_MAX_AGE,
  };
  if (typeof window === 'undefined') return { persisted: false, consent };
  const raw = JSON.stringify(consent);
  let persisted = false;
  try {
    window.localStorage.setItem(COOKIE_CONSENT_KEY, raw);
    sessionChoice = undefined;
    persisted = true;
  } catch {
    sessionChoice = raw;
  }
  window.dispatchEvent(new Event(COOKIE_CONSENT_EVENT));
  return { persisted, consent };
}

/** Reset only our notice record. Login, coursework and appearance are untouched. */
export function resetCookieChoice(): boolean {
  if (typeof window === 'undefined') return false;
  let persisted = false;
  try {
    window.localStorage.removeItem(COOKIE_CONSENT_KEY);
    sessionChoice = undefined;
    persisted = true;
  } catch {
    sessionChoice = null;
  }
  window.dispatchEvent(new Event(COOKIE_CONSENT_EVENT));
  return persisted;
}

export function subscribeCookieConsent(listener: () => void): () => void {
  if (typeof window === 'undefined') return () => {};
  let timer: ReturnType<typeof setTimeout> | undefined;
  function scheduleExpiry() {
    clearTimeout(timer);
    const consent = parseCookieConsent(cookieConsentSnapshot());
    if (consent) {
      // Browsers clamp timers above 2^31-1 ms; revisit long-lived tabs in chunks.
      timer = setTimeout(changed, Math.min(consent.expiresAt - Date.now(), 2_147_483_647));
    }
  }
  function changed() {
    listener();
    scheduleExpiry();
  }
  function storageChanged(event: StorageEvent) {
    if (event.key !== null && event.key !== COOKIE_CONSENT_KEY) return;
    // A same-origin tab's newer choice supersedes a page-only fallback.
    sessionChoice = undefined;
    changed();
  }
  window.addEventListener(COOKIE_CONSENT_EVENT, changed);
  window.addEventListener('storage', storageChanged);
  window.addEventListener('focus', changed);
  scheduleExpiry();
  return () => {
    clearTimeout(timer);
    window.removeEventListener(COOKIE_CONSENT_EVENT, changed);
    window.removeEventListener('storage', storageChanged);
    window.removeEventListener('focus', changed);
  };
}

export function openCookiePreferences() {
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(COOKIE_PREFERENCES_OPEN_EVENT));
}
