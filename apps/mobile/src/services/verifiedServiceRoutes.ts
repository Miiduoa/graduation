import { ASSISTANT_SERVICES } from '@campus/shared/src/assistantServices';
import { ROUTE_TO_TAB } from '../utils/routeRegistry';

export type VerifiedServiceRoute = {
  route: string;
  label: string;
  params?: Record<string, unknown>;
};

const PASS_QUERY_KEYS = new Set(['tab', 'source', 'section', 'inbox', 'kind']);

function queryParams(href: string): Record<string, unknown> | undefined {
  const queryAt = href.indexOf('?');
  if (queryAt < 0) return undefined;
  const params: Record<string, unknown> = {};
  new URLSearchParams(href.slice(queryAt + 1).split('#')[0]).forEach((value, key) => {
    if (PASS_QUERY_KEYS.has(key) && value) params[key] = value;
  });
  return Object.keys(params).length ? params : undefined;
}

function isMerchantHref(href: string): boolean {
  return href === '/merchant' || href.startsWith('/merchant/');
}

/**
 * Verified assistant destinations, taken from the shared catalog's mobileRoute
 * fields. Merchant workspace entries stay out of this map.
 */
export function buildVerifiedServiceRoutes(): Record<string, VerifiedServiceRoute> {
  const out: Record<string, VerifiedServiceRoute> = {};
  for (const service of ASSISTANT_SERVICES) {
    if (isMerchantHref(service.href) || service.access === 'merchant') continue;
    if (!service.mobileRoute || !ROUTE_TO_TAB[service.mobileRoute]) continue;
    const params = queryParams(service.href);
    const entry: VerifiedServiceRoute = {
      route: service.mobileRoute,
      label: service.label,
      ...(params ? { params } : {}),
    };
    out[service.href] = entry;
    const path = service.href.split('?')[0];
    if (!out[path]) out[path] = { route: service.mobileRoute, label: service.label };
  }
  // Same-intent canonical screens as web, while both native screens stay registered.
  if (out['/messages']) out['/messages'] = { ...out['/messages'], route: 'Notifications' };
  if (out['/profile']) out['/profile'] = { ...out['/profile'], route: 'MeHome' };
  if (out['/lost-found']) out['/lost-found'] = { ...out['/lost-found'], route: 'PlatformLostFound' };
  out['/grades?tab=feedback'] = {
    route: 'Grades',
    label: '成績回饋',
    params: { tab: 'feedback' },
  };
  return out;
}

export const VERIFIED_SERVICE_ROUTES = buildVerifiedServiceRoutes();

export function resolveVerifiedServiceRoute(route?: string): VerifiedServiceRoute | undefined {
  if (!route) return undefined;
  return VERIFIED_SERVICE_ROUTES[route] ?? VERIFIED_SERVICE_ROUTES[route.split('?')[0]];
}
