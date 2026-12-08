import { collapseInternalPathHash, currentReturnPath } from '@/lib/navigation';

export const CLASS_HONESTY_STORAGE_KEY = 'nuni-class-honesty-banner';
export const CLASS_HONESTY_TEXT =
  '這是課班空間：可開班、邀請、課堂簽到與作業。不是學校正式學籍，也不是正式請假、校發證件或校內點餐。';

export const JOIN_PATH = '/auth/platform/class-workspace/join';
export const CREATE_PATH = '/auth/platform/class-workspace/new';

export function workspacePath(id: string): string {
  return `/classroom/course/${encodeURIComponent(id)}`;
}

export function classroomLoginHref(path: string): string {
  return `/classroom/login?returnUrl=${encodeURIComponent(path)}`;
}

export function adminLoginHref(path: string): string {
  const destination = collapseInternalPathHash(path);
  const href = `/admin/login?returnUrl=${encodeURIComponent(destination)}`;
  // Next.js <Link> keeps the current document fragment when the target has none.
  // Encoded %23 in returnUrl is not a fragment, so end with # to replace it.
  return destination.includes('#') ? `${href}#` : href;
}

export function currentPageReturnPath(fallback: string): string {
  if (typeof window === 'undefined') return fallback;
  return (
    currentReturnPath(window.location.pathname, window.location.search, window.location.hash) ||
    fallback
  );
}
