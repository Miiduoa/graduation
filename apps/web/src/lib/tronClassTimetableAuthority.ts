import { sha256 } from 'js-sha256';
import { isTronClassActorRevoked } from '@campus/shared/src/tronClassIntegration';

type Denial = { contextKey: string; revision: string | null; message: string };
const denied = new Map<string, Denial>();
const listeners = new Set<(value: Denial) => void>();
const PREFIX = 'nuni-tronclass-timetable-denied:v1:';
const HASH = /^[a-f0-9]{64}$/;
const keyOf = (contextKey: string, revision: string | null) =>
  PREFIX + sha256(JSON.stringify([contextKey, revision]));
const store = () => {
  try {
    return typeof window === 'undefined' ? null : window.localStorage;
  } catch {
    return null;
  }
};
export const isTronClassTimetableAuthorityStorageKey = (key: string | null) =>
  key === null || key.startsWith(PREFIX);

function readDenied(contextKey: string, revision: string | null): Denial | null {
  let raw: string | null;
  try {
    raw = store()?.getItem(keyOf(contextKey, revision)) ?? null;
  } catch {
    return null;
  }
  if (!raw) return null;
  try {
    if (raw.length > 4096) throw new Error();
    const value: unknown = JSON.parse(raw);
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error();
    const item = value as Record<string, unknown>;
    if (
      Object.keys(item).some(
        (key) => !['version', 'contextKey', 'revision', 'message'].includes(key),
      ) ||
      item.version !== 1 ||
      item.contextKey !== contextKey ||
      item.revision !== revision ||
      typeof item.message !== 'string' ||
      item.message.length > 1000
    )
      throw new Error();
    return { contextKey, revision, message: item.message };
  } catch {
    // A damaged rejection record cannot silently turn an old connection back on.
    return { contextKey, revision, message: '校方連線狀態無法確認，請重新登入。' };
  }
}

/** Explicit authorization failures retire saved displays; ordinary feed errors do not. */
export function rejectTronClassTimetableAuthority(
  context: string,
  code: string,
  revision?: string,
  message = '校方連線已失效，請重新連接。',
) {
  if (
    !isTronClassActorRevoked(code) &&
    code !== 'TRONCLASS_DISABLED' &&
    code !== 'TRONCLASS_SOURCE_MISMATCH'
  )
    return;
  const contextWide = [
    'SESSION_EXPIRED',
    'SESSION_CHANGED',
    'SIGN_IN_REQUIRED',
    'TRONCLASS_DISABLED',
  ].includes(code);
  const pinned = revision && /^[a-f0-9]{32}$/.test(revision) ? revision : null;
  // An unscoped compare-and-set failure cannot revoke a different, newly linked binding.
  if (!contextWide && !pinned) return;
  const contextKey = sha256(context);
  const value = {
    contextKey,
    revision: contextWide ? null : pinned,
    message: message.slice(0, 1000),
  };
  denied.set(JSON.stringify([contextKey, value.revision]), value);
  try {
    store()?.setItem(keyOf(contextKey, value.revision), JSON.stringify({ version: 1, ...value }));
  } catch {
    /* The current document still rejects it. */
  }
  while (denied.size > 32) denied.delete(denied.keys().next().value!);
  for (const listener of [...listeners]) listener(value);
}

export function rejectedTronClassTimetableAuthority(
  context: string,
  revision: string,
): string | null {
  const key = sha256(context);
  return (
    denied.get(JSON.stringify([key, null]))?.message ??
    denied.get(JSON.stringify([key, revision]))?.message ??
    readDenied(key, null)?.message ??
    readDenied(key, revision)?.message ??
    null
  );
}

export function subscribeTronClassTimetableAuthority(
  context: string,
  notify: (revision: string | null, message: string) => void,
) {
  const key = sha256(context);
  const listener = (value: Denial) => {
    if (value.contextKey === key) notify(value.revision, value.message);
  };
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function clearTronClassTimetableAuthority() {
  denied.clear();
  const target = store();
  if (!target) return;
  try {
    const keys = Array.from({ length: target.length }, (_, index) => target.key(index));
    for (const key of keys)
      if (key?.startsWith(PREFIX) && HASH.test(key.slice(PREFIX.length))) target.removeItem(key);
  } catch {
    /* Logout also removes the current platform session. */
  }
}
