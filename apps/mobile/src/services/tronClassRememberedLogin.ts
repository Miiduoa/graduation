import { Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';

/**
 * Opt-in only: the student may let this device keep the Providence school
 * password so an expired TronClass connection reconnects without retyping.
 *
 * - Off by default; the connect form asks each time and "off" deletes it.
 * - Only the platform keychain/keystore (this device, unlocked) may hold it.
 *   There is no AsyncStorage, web or in-memory fallback.
 * - One owner at a time. Sign-out, unlinking, a rejected password or age
 *   removes it. The password still leaves the device only through the
 *   redirect-safe connect request to nuni's own BFF.
 */
export const TRONCLASS_REMEMBERED_LOGIN_KEY = 'campus.tronclass.remembered-login.v1';
export const TRONCLASS_REMEMBERED_LOGIN_MAX_AGE_MS = 120 * 24 * 60 * 60_000;

type Saved = { v: 1; owner: string; account: string; password: string; savedAt: number };
type SecureStoreModule = typeof SecureStore;

const choices = new Map<string, boolean>();

async function secureStore(): Promise<SecureStoreModule | null> {
  if (Platform.OS !== 'ios' && Platform.OS !== 'android') return null;
  try {
    return typeof SecureStore.isAvailableAsync === 'function' && await SecureStore.isAvailableAsync() ? SecureStore : null;
  } catch {
    return null;
  }
}

function sameAccount(left: string, right: string): boolean {
  return left.trim().toLowerCase() === right.trim().toLowerCase();
}

function parse(raw: string | null): Saved | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as Partial<Saved>;
    if (value?.v !== 1 || typeof value.owner !== 'string' || typeof value.account !== 'string' ||
      typeof value.password !== 'string' || !value.account.trim() || !value.password ||
      typeof value.savedAt !== 'number' || !Number.isSafeInteger(value.savedAt)) return null;
    return value as Saved;
  } catch {
    return null;
  }
}

export async function isTronClassLoginMemoryAvailable(): Promise<boolean> {
  return (await secureStore()) !== null;
}

/** The connect form's current choice for this owner; undefined means "unchanged". */
export function setTronClassRememberChoice(owner: string, remember: boolean): void {
  choices.set(owner, remember);
}

export function tronClassRememberChoice(owner: string): boolean | undefined {
  return choices.get(owner);
}

export async function rememberTronClassLogin(owner: string, account: string, password: string): Promise<boolean> {
  const store = await secureStore();
  if (!store || !owner || !account.trim() || !password || password.length > 1000) return false;
  const value: Saved = { v: 1, owner, account: account.trim(), password, savedAt: Date.now() };
  await store.setItemAsync(TRONCLASS_REMEMBERED_LOGIN_KEY, JSON.stringify(value), {
    keychainAccessible: store.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
  });
  return true;
}

/** The saved login for this owner, and for the bound school account when one is known. */
export async function readRememberedTronClassLogin(owner: string, account?: string | null):
  Promise<{ account: string; password: string } | null> {
  const store = await secureStore();
  if (!store) return null;
  const saved = parse(await store.getItemAsync(TRONCLASS_REMEMBERED_LOGIN_KEY));
  if (!saved || saved.owner !== owner) return null;
  if (!(Date.now() - saved.savedAt < TRONCLASS_REMEMBERED_LOGIN_MAX_AGE_MS) ||
    (account && !sameAccount(account, saved.account))) {
    await store.deleteItemAsync(TRONCLASS_REMEMBERED_LOGIN_KEY).catch(() => undefined);
    return null;
  }
  return { account: saved.account, password: saved.password };
}

export async function hasRememberedTronClassLogin(owner: string): Promise<boolean> {
  return (await readRememberedTronClassLogin(owner)) !== null;
}

/** Remove the saved login: for one owner, or any owner when none is given. */
export async function forgetTronClassLogin(owner?: string): Promise<void> {
  if (owner) choices.delete(owner);
  else choices.clear();
  const store = await secureStore();
  if (!store) return;
  // Touch the keychain only when it holds a login saved here; an unreadable
  // entry is never used, so it is left alone rather than guessed at.
  const saved = parse(await store.getItemAsync(TRONCLASS_REMEMBERED_LOGIN_KEY));
  if (!saved || (owner && saved.owner !== owner)) return;
  await store.deleteItemAsync(TRONCLASS_REMEMBERED_LOGIN_KEY);
}
