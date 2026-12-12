import { readLifeFilters } from '@/app/life/lifeFilters';
import type { CampusIconName } from '@/components/CampusIcon';
import {
  SERVICE_CATEGORIES,
  presentCampusService,
  searchCampusServices,
  visibleCampusServices,
  type CampusLmsMode,
  type CampusService,
} from './campusServices';

export type ServiceJourney = 'life' | 'connect' | 'all';

/** Only grouping lives here; names, access requirements and feature flags use the service catalog. */
export const SERVICE_JOURNEY_GROUPS = {
  all: SERVICE_CATEGORIES,
  life: [
    { id: 'travel', label: '出門與交通' },
    { id: 'daily', label: '吃飯與住宿' },
    { id: 'resources', label: '校園資源' },
  ],
  connect: [
    { id: 'topics', label: '看話題' },
    { id: 'people', label: '找人與聊天' },
    { id: 'updates', label: '公告與通知' },
  ],
} as const;

export type JourneyFilters = { query: string; group: string; publicOnly?: boolean };

export function isDirectlyAvailable(service: CampusService) {
  return service.access === 'public' || service.access === 'device';
}

export function serviceJourneyGroup(journey: ServiceJourney, service: CampusService): string {
  if (journey === 'all') return service.category;
  const href = service.parentHref || service.href;
  if (journey === 'life') {
    if (href === '/map' || href === '/bus') return 'travel';
    if (href === '/food' || href === '/dormitory') return 'daily';
    return 'resources';
  }
  if (href === '/social' || href === '/community') return 'topics';
  if (href.split('?')[0] === '/dms' || href === '/friends') return 'people';
  return 'updates';
}

export function journeyServices(
  journey: ServiceJourney,
  filters: JourneyFilters,
  lmsMode: CampusLmsMode = false,
  tronClassConnectEnabled = false,
) {
  const category = journey === 'all' ? 'all' : journey === 'life' ? 'campus' : 'connect';
  const candidates =
    filters.publicOnly && !filters.query.trim()
      ? visibleCampusServices(lmsMode, tronClassConnectEnabled)
          .filter((service) => category === 'all' || service.category === category)
          .map(presentCampusService)
      : searchCampusServices(filters.query, category, lmsMode, tronClassConnectEnabled);
  const accessible = filters.publicOnly ? candidates.filter(isDirectlyAvailable) : candidates;
  // A public child such as the cafeteria remains reachable even when its
  // signed-in parent (ordering) is excluded by the visitor's filter.
  const availableParents = new Set(accessible.map((service) => service.href));
  return accessible
    .filter(
      (service) =>
        !filters.publicOnly ||
        filters.query.trim() ||
        !service.parentHref ||
        !availableParents.has(service.parentHref),
    )
    .filter(
      (service) =>
        filters.group === 'all' || serviceJourneyGroup(journey, service) === filters.group,
    );
}

export function readJourneyFilters(
  params: URLSearchParams,
  journey: ServiceJourney,
): JourneyFilters {
  const group = params.get('group') ?? (journey === 'all' ? params.get('category') : null);
  return {
    // Remove ASCII control characters from URL search terms.
    query:
      journey === 'life'
        ? readLifeFilters(params).query
        : (params.get('q') || '').replace(/[\u0000-\u001f\u007f]/g, '').slice(0, 100),
    group: SERVICE_JOURNEY_GROUPS[journey].some((item) => item.id === group) ? group! : 'all',
    ...((params.get('access') === 'public' ||
    (journey === 'life' && readLifeFilters(params).category === 'public'))
      ? { publicOnly: true }
      : {}),
  };
}

export function writeJourneyFilters(params: URLSearchParams, filters: JourneyFilters) {
  // Old life links keep working; subsequent edits use the shared directory schema.
  params.delete('category');
  if (filters.query) params.set('q', filters.query);
  else params.delete('q');
  if (filters.group === 'all') params.delete('group');
  else params.set('group', filters.group);
  if (filters.publicOnly) params.set('access', 'public');
  else params.delete('access');
}

const SERVICE_ICONS: Partial<Record<string, CampusIconName>> = {
  '/map': 'map',
  '/bus': 'bus',
  '/food': 'cafeteria',
  '/cafeteria': 'cafeteria',
  '/orders': 'orders',
  '/dormitory': 'repair',
  '/library': 'library',
  '/school-info': 'services',
  '/career': 'calendar',
  '/lost-found': 'lost-found',
  '/events': 'calendar',
  '/clubs': 'people',
  '/social': 'social',
  '/community': 'community',
  // 私訊是對話，不用代表「校園」的房子圖示。
  '/dms': 'social',
  '/friends': 'friends',
  '/announcements': 'announcements',
  '/messages': 'announcements',
  // 學習與課務：所有服務目錄（/search）也用同一套圖示，不再全部落到通用方格。
  '/timetable': 'timetable',
  '/calendar': 'calendar',
  '/import': 'import',
  '/classroom': 'course',
  '/classroom/material-bookmarks': 'library',
  '/school-courses': 'course',
  '/school-lms': 'course',
  '/teacher': 'course',
  '/credit-planner': 'course',
  '/grades?tab=semester': 'course',
  '/grades?tab=feedback': 'course',
  '/groups': 'people',
  '/leave': 'calendar',
  '/leave/review': 'calendar',
  '/appeals': 'support',
  // 帳號與協助
  '/profile': 'profile',
  '/student-card': 'profile',
  '/classroom/account': 'profile',
  '/account-deletion': 'profile',
  '/support': 'support',
  '/ai-assistant': 'social',
  '/merchant': 'orders',
};

export function serviceJourneyIcon(href: string): CampusIconName {
  return SERVICE_ICONS[href] || 'services';
}
