/**
 * The browser's own password manager (Credential Management API).
 *
 * nuni never keeps the school password on the web: no localStorage,
 * sessionStorage, IndexedDB, cookie or server copy. When the student opts in,
 * the password is handed to the browser, which asks the student itself; it is
 * read back only to reconnect the same bound school account. Browsers without
 * `PasswordCredential` keep using the form's autocomplete fields.
 */

type PasswordCredentialInit = { id: string; password: string; name?: string };
type PasswordCredentialConstructor = new (data: PasswordCredentialInit) => Credential;
type PasswordRequestOptions = CredentialRequestOptions & { password: true };

export type BrowserPasswordCredential = { id: string; password: string };

const CREDENTIAL_NAME = '靜宜 TronClass';
export const SILENT_BROWSER_RECONNECT_INTERVAL_MS = 10 * 60 * 1000;

function passwordCredentialConstructor(): PasswordCredentialConstructor | null {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return null;
  if (!('PasswordCredential' in window)) return null;
  const constructor = (window as unknown as { PasswordCredential?: unknown }).PasswordCredential;
  const container = navigator.credentials;
  return typeof constructor === 'function' && !!container && typeof container.get === 'function' &&
    typeof container.store === 'function' ? constructor as PasswordCredentialConstructor : null;
}

export function browserPasswordCredentialsSupported(): boolean {
  return passwordCredentialConstructor() !== null;
}

export function sameBrowserCredentialAccount(left: string, right: string): boolean {
  const normalized = left.trim().toLowerCase();
  return normalized.length > 0 && normalized === right.trim().toLowerCase();
}

/** Offer the browser a successfully used login. The browser asks the student; refusals are ignored. */
export async function rememberBrowserPasswordCredential(account: string, password: string): Promise<void> {
  const PasswordCredential = passwordCredentialConstructor();
  if (!PasswordCredential || !account || !password) return;
  try {
    await navigator.credentials.store(new PasswordCredential({ id: account, password, name: CREDENTIAL_NAME }));
  } catch {
    // The browser keeps the decision; nuni has nothing to retry or keep.
  }
}

/**
 * `optional` may show the browser's account chooser; `silent` returns a login
 * only if the student allowed automatic sign-in in this browser.
 */
export async function readBrowserPasswordCredential(
  mediation: 'optional' | 'silent',
): Promise<BrowserPasswordCredential | null> {
  if (!passwordCredentialConstructor()) return null;
  try {
    const options: PasswordRequestOptions = { password: true, mediation };
    const credential = await navigator.credentials.get(options) as
      (Credential & { password?: unknown; id?: unknown }) | null;
    if (!credential || credential.type !== 'password' ||
      typeof credential.id !== 'string' || typeof credential.password !== 'string' || !credential.password) return null;
    return { id: credential.id, password: credential.password };
  } catch {
    return null;
  }
}

/** Stop automatic sign-in until the student next picks a login explicitly. */
export async function preventBrowserSilentAccess(): Promise<void> {
  if (!passwordCredentialConstructor() || typeof navigator.credentials.preventSilentAccess !== 'function') return;
  try {
    await navigator.credentials.preventSilentAccess();
  } catch {
    // Nothing else to clear: nuni never held the password.
  }
}

// Page-memory only: once per (owner, account, revision) per page load, and
// never more than once per interval across scopes, so an expiring or rejected
// binding cannot turn into a reconnect loop.
const silentReconnectScopes = new Set<string>();
let lastSilentReconnectAt = Number.NEGATIVE_INFINITY;

export function claimSilentBrowserReconnect(scope: string, now = Date.now()): boolean {
  if (silentReconnectScopes.has(scope) || now - lastSilentReconnectAt < SILENT_BROWSER_RECONNECT_INTERVAL_MS) return false;
  silentReconnectScopes.add(scope);
  lastSilentReconnectAt = now;
  return true;
}

export function resetSilentBrowserReconnectForTests(): void {
  silentReconnectScopes.clear();
  lastSilentReconnectAt = Number.NEGATIVE_INFINITY;
}
