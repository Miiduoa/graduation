import { platformDestination } from './accountDestination';
import type { LoginIssue } from './loginIssue';

export const GOOGLE_LOGIN_COMPLETE_PAGE = '/auth/platform/google/complete';
export const GOOGLE_LOGIN_DELIVERY_PATH = '/auth/platform/google/deliver';
export const GOOGLE_LOGIN_DELIVERY_STATE = /^[A-Za-z0-9_-]{43}$/;
export const GOOGLE_LOGIN_DELIVERY_TTL_MS = 60_000;
export function googleLoginRecoveryHref(value: string, issue: LoginIssue): string {
  const returnUrl = platformDestination(value);
  const path = new URL(returnUrl, 'https://nuni.tw').pathname;
  const entry = path === '/merchant' || path.startsWith('/merchant/') ? '/login' : '/classroom/login';
  const query = new URLSearchParams({ issue });
  if (returnUrl !== '/classroom') query.set('returnUrl', returnUrl);
  return `${entry}?${query}`;
}
