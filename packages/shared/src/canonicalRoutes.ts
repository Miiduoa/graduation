export type CanonicalPillar = 'ask' | 'workspace' | 'tools' | 'account';

export interface CanonicalRouteRule {
  source: string;
  destination: string;
  pillar: CanonicalPillar;
  permanent: boolean;
  reason: string;
}

export const CANONICAL_PILLARS: ReadonlyArray<{
  id: CanonicalPillar;
  label: string;
  href: string;
  description: string;
}> = [
  {
    id: 'ask',
    label: '今天',
    href: '/',
    description: '單一 AI 對話主畫布與當下最多三張焦點卡',
  },
  {
    id: 'workspace',
    label: '課務',
    href: '/timetable',
    description: '統一檢視課表、作業、成績、學分規劃與匯入資料',
  },
  {
    id: 'tools',
    label: '服務',
    href: '/explore',
    description: '公車、地圖、餐飲、宿舍、社團等校園工具抽屜',
  },
  {
    id: 'account',
    label: '我的',
    href: '/me',
    description: '帳號身分、校務與 TronClass 來源綁定、偏好設定',
  },
] as const;

/**
 * Single source of truth for converging redundant top-level routes under apps/web/src/app.
 * These rules are designed to be wired into next.config.ts redirects incrementally without
 * breaking existing deep links or bookmarks.
 */
export const REDUNDANT_ROUTE_RULES: ReadonlyArray<CanonicalRouteRule> = [
  { source: '/today', destination: '/', pillar: 'ask', permanent: false, reason: 'Duplicate home alias' },
  { source: '/today-v2', destination: '/', pillar: 'ask', permanent: false, reason: 'Legacy v2 home alias' },
  { source: '/hub', destination: '/', pillar: 'ask', permanent: false, reason: 'Legacy hub alias' },
  { source: '/food', destination: '/cafeteria', pillar: 'tools', permanent: false, reason: 'Duplicate dining entry' },
  { source: '/shops', destination: '/cafeteria', pillar: 'tools', permanent: false, reason: 'Duplicate dining entry' },
  { source: '/social', destination: '/community', pillar: 'tools', permanent: false, reason: 'Duplicate community entry' },
  { source: '/dms', destination: '/messages', pillar: 'tools', permanent: false, reason: 'Duplicate messaging entry' },
  { source: '/school-info', destination: '/school', pillar: 'tools', permanent: false, reason: 'Duplicate school info entry' },
  { source: '/profile', destination: '/me', pillar: 'account', permanent: false, reason: 'Duplicate account entry' },
];

export function resolveCanonicalRoute(pathname: string | null | undefined): string {
  if (!pathname) return '/';
  const normalized = pathname.length > 1 && pathname.endsWith('/') ? pathname.slice(0, -1) : pathname;
  const exact = REDUNDANT_ROUTE_RULES.find((rule) => rule.source === normalized);
  return exact ? exact.destination : normalized;
}

export function resolveCanonicalPillar(pathname: string | null | undefined): CanonicalPillar {
  const canonical = resolveCanonicalRoute(pathname);
  if (canonical === '/' || canonical.startsWith('/ai-assistant')) return 'ask';
  if (
    ['/timetable', '/course', '/classroom', '/school-lms', '/tronclass', '/school-courses', '/grades', '/credit-planner', '/calendar', '/import'].some(
      (prefix) => canonical === prefix || canonical.startsWith(`${prefix}/`),
    )
  ) {
    return 'workspace';
  }
  if (
    ['/me', '/settings', '/student-card', '/auth', '/login', '/sso', '/account-deletion'].some(
      (prefix) => canonical === prefix || canonical.startsWith(`${prefix}/`),
    )
  ) {
    return 'account';
  }
  return 'tools';
}
