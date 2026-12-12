/** Shared by every browser entry that can install a platform login. */
export const ACCOUNT_LOGIN_LOCK = 'nuni-campus-account-login';
export const ACCOUNT_LOGIN_FLOW_KEY = 'campus-one.nuni.campus-login.browser-flow';
export const ACCOUNT_LOGIN_FLOW_TOKEN = /^[A-Za-z0-9_-]{43}$/;
export class BrowserCoordinationFailure extends Error {}

/** Call only inside ACCOUNT_LOGIN_LOCK. This value coordinates a browser; it grants no access. */
export function readAccountLoginBrowserFlow(): string {
  try {
    const stored = localStorage.getItem(ACCOUNT_LOGIN_FLOW_KEY);
    if (stored && ACCOUNT_LOGIN_FLOW_TOKEN.test(stored)) return stored;
    const bytes = crypto.getRandomValues(new Uint8Array(32));
    const flow = btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    if (!ACCOUNT_LOGIN_FLOW_TOKEN.test(flow)) throw new BrowserCoordinationFailure();
    localStorage.setItem(ACCOUNT_LOGIN_FLOW_KEY, flow);
    if (localStorage.getItem(ACCOUNT_LOGIN_FLOW_KEY) !== flow) throw new BrowserCoordinationFailure();
    return flow;
  } catch { throw new BrowserCoordinationFailure(); }
}
