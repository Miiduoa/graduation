'use client';

import { sha256 } from 'js-sha256';
import { decodePuTimetableLoginReceipt, type PuTimetableLoginReceipt } from './puTimetable';

const KEY = 'nuni-pu-timetable-login:v1';
const FALLBACK_KEY = 'nuni-pu-timetable-login:fallback:v1';
const CHANGE = 'nuni-pu-timetable-login-change';
type Pending = { receipt: PuTimetableLoginReceipt; context: string | null };
let cachedRaw: string | null = null;
let cached: Pending | null = null;

/** Only an opaque, short-lived receipt crosses login; no timetable or cookies. */
export function pendingPuTimetableLogin(): Pending | null {
  let raw: string | null = null;
  try { raw = sessionStorage.getItem(KEY); } catch { /* The login already requires origin storage. */ }
  if (!raw) try { raw = localStorage.getItem(FALLBACK_KEY); } catch { /* Neither store is available. */ }
  if (raw === cachedRaw) return cached;
  cachedRaw = raw; cached = null;
  if (!raw || raw.length > 2048) return null;
  try {
    const value: unknown = JSON.parse(raw);
    if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
    const data = value as Record<string, unknown>;
    if (Object.keys(data).some(key => !['receipt', 'context'].includes(key)) ||
      !(data.context === null || (typeof data.context === 'string' && /^[a-f0-9]{64}$/.test(data.context)))) return null;
    const receipt = decodePuTimetableLoginReceipt(data.receipt);
    if (receipt) cached = { receipt, context: data.context };
  } catch { /* Untrusted storage never becomes school data. */ }
  return cached;
}

export function subscribePuTimetableLogin(notify: () => void): () => void {
  const storage = (event: StorageEvent) => { if (event.key === KEY || event.key === FALLBACK_KEY || event.key === null) notify(); };
  window.addEventListener(CHANGE, notify);
  window.addEventListener('storage', storage);
  return () => { window.removeEventListener(CHANGE, notify); window.removeEventListener('storage', storage); };
}

function write(value: Pending | null) {
  const raw = value ? JSON.stringify(value) : null;
  let stored = false;
  try {
    if (raw) sessionStorage.setItem(KEY, raw);
    else sessionStorage.removeItem(KEY);
    stored = sessionStorage.getItem(KEY) === raw;
  } catch { /* Only the same opaque receipt may use the fallback. */ }
  if (!stored) try { sessionStorage.removeItem(KEY); } catch { /* Hide a stale primary when possible. */ }
  try {
    if (stored || !raw) localStorage.removeItem(FALLBACK_KEY);
    else localStorage.setItem(FALLBACK_KEY, raw);
  } catch { /* Both stores can be unavailable; account login must still finish. */ }
  window.dispatchEvent(new Event(CHANGE));
}

export function stashPuTimetableLogin(value: unknown, now = Date.now()): void {
  const receipt = decodePuTimetableLoginReceipt(value);
  // An expired receipt still records that login already attempted a school read.
  // The store rejects its claim and requires a manual update instead of scraping again.
  if (!receipt || Date.parse(receipt.expiresAt) > now + 11 * 60_000) return;
  write({ receipt, context: null });
}

export function puTimetableLoginForScope(loginScope: string): PuTimetableLoginReceipt | null {
  const pending = pendingPuTimetableLogin();
  if (!pending) return null;
  try {
    const scope: unknown = JSON.parse(loginScope);
    return Array.isArray(scope) && scope.length === 3 && scope[0] === 'platform' &&
      scope[1] === pending.receipt.accountId && typeof scope[2] === 'string' && scope[2].length > 0 &&
      (pending.context === null || pending.context === sha256(loginScope)) ? pending.receipt : null;
  } catch { return null; }
}

/** Bind to the confirmed platform login, never a possibly stale Firebase UID. */
export function bindPuTimetableLogin(receipt: PuTimetableLoginReceipt, loginScope: string): void {
  const pending = pendingPuTimetableLogin();
  if (pending?.receipt.token === receipt.token && puTimetableLoginForScope(loginScope))
    write({ receipt: pending.receipt, context: sha256(loginScope) });
}

/** Only a current successful owner-verified claim may remove its own receipt. */
export function consumePuTimetableLogin(receipt: PuTimetableLoginReceipt, loginScope: string): void {
  if (puTimetableLoginForScope(loginScope)?.token === receipt.token) write(null);
}
