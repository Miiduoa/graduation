import { CAMPUS_SERVICES } from './campusServices';
import { campusServicePathname } from './campusNavigationLinks';
import {
  PRIMARY_DESTINATIONS as SHARED_DESTINATIONS,
  SERVICE_DESTINATIONS,
} from '@campus/shared/src/primaryDestinations';

const icons = {
  today: 'home',
  assistant: 'social',
  study: 'course',
  life: 'services',
  connect: 'social',
  me: 'profile',
} as const;
export const PRIMARY_DESTINATIONS = SHARED_DESTINATIONS.map((destination) => ({
  id: destination.id,
  label: destination.label,
  href: destination.webPath,
  icon: icons[destination.id],
}));

export const SECONDARY_DESTINATIONS = SERVICE_DESTINATIONS.map((destination) => ({
  id: destination.id,
  label: destination.label,
  href: destination.webPath,
  icon: icons[destination.id],
}));
export const ALL_DESTINATIONS = [...PRIMARY_DESTINATIONS, ...SECONDARY_DESTINATIONS];

export type PrimaryNavigationSection = (typeof ALL_DESTINATIONS)[number]['id'] | 'more' | 'explore';

const standaloneServices = new Set(['/admin', '/merchant', '/support']);

function includesRoute(pathname: string, route: string) {
  return pathname === route || pathname.startsWith(`${route}/`);
}

export function primaryNavigationSection(
  pathname: string | null | undefined,
): PrimaryNavigationSection | null {
  if (!pathname) return null;
  // Legacy home aliases redirect to /; keep their active destination consistent.
  if (['/', '/today', '/today-v2', '/hub'].includes(pathname)) return 'today';
  if (includesRoute(pathname, '/ai-assistant')) return 'assistant';
  if (includesRoute(pathname, '/explore')) return 'explore';
  if (includesRoute(pathname, '/life')) return 'life';
  if (includesRoute(pathname, '/connect')) return 'connect';
  if (
    includesRoute(pathname, '/orders') ||
    includesRoute(pathname, '/food') ||
    pathname === '/shops'
  )
    return 'life';
  if (
    pathname === '/me' ||
    pathname === '/services' ||
    includesRoute(pathname, '/auth/account') ||
    pathname === '/school/account'
  )
    return 'me';
  if (includesRoute(pathname, '/auth/platform/class-workspace')) return 'study';
  // 課務 hub and the cross-app 收藏 page (g03) are not catalogue services.
  if (pathname === '/study') return 'study';
  if (pathname === '/saved') return 'me';
  if (pathname === '/settings') return 'more';
  if (includesRoute(pathname, '/tronclass')) return 'study';
  // The service directory now opens the unified task workspace; keep saved assignment links in study.
  if (includesRoute(pathname, '/assignments')) return 'study';
  if (pathname === '/search') return 'more';
  if (includesRoute(pathname, '/course') || includesRoute(pathname, '/classroom')) {
    if (pathname === '/classroom/account' || pathname.startsWith('/classroom/account/'))
      return 'me';
    if (pathname === '/classroom/login' || pathname.startsWith('/classroom/login/')) return null;
    return 'study';
  }

  const servicePathname = campusServicePathname(pathname);
  const service = CAMPUS_SERVICES.filter((item) =>
    includesRoute(servicePathname, item.href.split(/[?#]/, 1)[0]),
  ).sort((first, second) => second.href.length - first.href.length)[0];
  if (!service) return null;
  if (standaloneServices.has(service.href)) return 'more';
  if (service.category === 'study') return 'study';
  if (service.category === 'account') return 'me';
  if (service.category === 'connect') return 'connect';
  return 'life';
}
