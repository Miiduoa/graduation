import type { CampusEvent, CampusEventSource } from '@/lib/campusEvents';
import { eventRegistrationLabel, type EventRegistrationState } from '@/lib/campusEventRegistration';
import { schoolLoginHref } from '@/lib/navigation';
import { listPageNumber, listQueryValue, listSearchText, type ServiceListQuery } from '@/lib/serviceListNavigation';
import { campusEventPhase, type CampusEventTime } from '@campus/shared/src/campusEventTime';
import { buildCampusClassroomMapHref, MAX_CAMPUS_CLASSROOM_QUERY_LENGTH } from '@campus/shared/src/campusClassroomLookup';
import { isPersonalImportDate } from '@campus/shared/src/imports/validation';
import { taipeiDayKey } from '@campus/shared/src/taipeiTime';

export type CampusEventView = 'all' | 'upcoming' | 'ongoing' | 'past' | 'unscheduled';
/** `saved` selects the device-local saved view and is only present when it is on. */
export type CampusEventFilters = { q: string; view: CampusEventView; page?: number; saved?: boolean };
export const EVENT_RESTORE_BATCH_SIZE = 10;

export const CAMPUS_EVENT_VIEWS: ReadonlyArray<{ value: CampusEventView; label: string }> = [
  { value: 'all', label: '全部活動' },
  { value: 'ongoing', label: '進行中' },
  { value: 'upcoming', label: '即將開始' },
  { value: 'past', label: '已開始／過往' },
  { value: 'unscheduled', label: '時間待公告' },
];

export function readCampusEventFilters(query?: ServiceListQuery): CampusEventFilters {
  const view = listQueryValue(query, 'view');
  const page = listPageNumber(listQueryValue(query, 'page'));
  const saved = listQueryValue(query, 'saved') === '1';
  return {
    q: listSearchText(listQueryValue(query, 'q')),
    view: CAMPUS_EVENT_VIEWS.some((item) => item.value === view) ? view as CampusEventView : 'all',
    ...(page > 1 ? { page } : {}),
    ...(saved ? { saved: true } : {}),
  };
}

export function campusEventFilterQuery(filters: CampusEventFilters): URLSearchParams {
  const params = new URLSearchParams();
  const q = listSearchText(filters.q);
  if (q) params.set('q', q);
  if (filters.view !== 'all' && CAMPUS_EVENT_VIEWS.some((item) => item.value === filters.view)) {
    params.set('view', filters.view);
  }
  if (filters.page && filters.page > 1) params.set('page', String(Math.min(100, filters.page)));
  if (filters.saved) params.set('saved', '1');
  return params;
}

export function campusEventMatchesView(event: CampusEventTime, view: CampusEventView, now: number): boolean {
  if (view === 'all') return true;
  const phase = campusEventPhase(event, now);
  return view === 'past' ? phase === 'ended' || phase === 'started' : phase === view;
}

const EVENT_SOURCES: CampusEventSource[] = [
  'school-club-events',
  'school-events',
  'legacy-events',
];

export function isCampusEventSource(value: unknown): value is CampusEventSource {
  return typeof value === 'string' && EVENT_SOURCES.includes(value as CampusEventSource);
}

export function campusEventSourceLabel(source: CampusEventSource): string {
  if (source === 'school-club-events') return '社團活動資料';
  if (source === 'school-events') return '校園活動資料';
  return '其他活動資料';
}

export function campusEventKey(event: Pick<CampusEvent, 'source' | 'id'>): string {
  return `${event.source}:${event.id}`;
}

export const EVENT_ARRIVAL_WINDOW_MS = 30 * 60_000;
const NON_PHYSICAL_LOCATION = /待(?:定|公告|通知)|尚未(?:公布|公告|確定)|未(?:提供|設定)|另行通知|線上|遠距|視訊|\b(?:tba|tbd|online|virtual|zoom|teams|webex|meet)\b|[a-z][a-z\d+.-]*:\/\/|^www\./iu;

export function campusEventMapHref(event: CampusEvent) {
  const location = event.location?.trim();
  if (!location || NON_PHYSICAL_LOCATION.test(location) ||
      Array.from(location).length > MAX_CAMPUS_CLASSROOM_QUERY_LENGTH) return null;
  return buildCampusClassroomMapHref({ schoolId: event.schoolId, location });
}

export function campusEventNextStep(event: CampusEvent, now: number) {
  const time = event.calendarTime ?? event;
  const phase = campusEventPhase(time, now);
  if (!time.startsAt || (phase !== 'upcoming' && phase !== 'ongoing' && phase !== 'started')) return null;
  const location = event.location?.trim();
  const startingSoon = Date.parse(time.startsAt) - now <= EVENT_ARRIVAL_WINDOW_MS;
  if (startingSoon && location) {
    const href = campusEventMapHref(event);
    if (href) return {
      reason: `「${event.title}」${phase === 'upcoming' ? '將在半小時內開始' : phase === 'started' ? '已開始' : '正在進行'}，活動地點是「${location}」。`,
      label: '在校園地圖查地點',
      href,
    };
  }
  if (phase !== 'upcoming') return null;
  const date = taipeiDayKey(time.startsAt);
  if (!date || !isPersonalImportDate(date)) return null;
  return {
    reason: `「${event.title}」將於 ${formatCampusEventDateTime(time.startsAt)} 開始，可以先看看當天已經排了哪些行程。`,
    label: '查看活動當天的個人行程',
    href: `/calendar?${new URLSearchParams({ schoolId: event.schoolId, date })}`,
  };
}

export function formatCampusEventDateTime(value: string | null | undefined): string {
  if (!value) return '時間未提供';
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return '時間未提供';
  return date.toLocaleString('zh-TW', {
    timeZone: 'Asia/Taipei',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function formatCampusEventDate(value: string | null | undefined): string {
  if (!value) return '時間未提供';
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return '時間未提供';
  return date.toLocaleDateString('zh-TW', {
    timeZone: 'Asia/Taipei',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
  });
}

export function campusEventMatchesSearch(event: CampusEvent, query: string): boolean {
  const terms = query
    .normalize('NFKC')
    .trim()
    .toLocaleLowerCase('zh-TW')
    .split(/\s+/)
    .filter(Boolean);
  if (!terms.length) return true;
  const content = [
    event.title,
    event.description,
    event.location,
    event.organizer,
    campusEventSourceLabel(event.source),
  ]
    .filter(Boolean)
    .join(' ')
    .normalize('NFKC')
    .toLocaleLowerCase('zh-TW');
  return terms.every((term) => content.includes(term));
}

function eventNavigationQuery(schoolSearch: string, filters?: CampusEventFilters): URLSearchParams {
  const params = new URLSearchParams(schoolSearch.startsWith('?') ? schoolSearch.slice(1) : schoolSearch);
  for (const key of [...params.keys()]) {
    if (!['school', 'schoolId', 'campus'].includes(key)) params.delete(key);
  }
  if (filters) campusEventFilterQuery(filters).forEach((value, key) => params.set(key, value));
  return params;
}

export function buildCampusEventListHref(schoolSearch: string, filters?: CampusEventFilters): string {
  const params = eventNavigationQuery(schoolSearch, filters);
  const query = params.toString();
  return query ? `/events?${query}` : '/events';
}

/** Where a campus event list is shown. The calendar hosts the same list as one of its views. */
export type CampusEventListHost = 'events' | 'calendar';

export function buildCampusEventDetailHref(
  eventId: string,
  source: CampusEventSource,
  schoolSearch: string,
  filters?: CampusEventFilters,
  host: CampusEventListHost = 'events',
): string {
  const params = eventNavigationQuery(schoolSearch, filters);
  params.set('source', source);
  if (host === 'calendar') params.set('from', 'calendar');
  return `/events/${encodeURIComponent(eventId)}?${params.toString()}`;
}

/** The calendar's 校園活動 view, keeping the campus and the list position. */
export function buildCalendarCampusEventsHref(schoolSearch: string, filters?: CampusEventFilters): string {
  const params = eventNavigationQuery(schoolSearch, filters);
  params.set('scope', 'campus');
  return `/calendar?${params.toString()}`;
}

export function buildCampusEventLoginHref(returnPath: string): string {
  return schoolLoginHref(returnPath);
}

export function campusEventRegistrationCountLabel(state: EventRegistrationState): string | null {
  if (state.count === null) return null;
  if (state.capacity != null) {
    return `本系統報名 ${state.count} / ${state.capacity} 人`;
  }
  return `本系統報名 ${state.count} 人`;
}

export function campusEventAvailabilityCopy(state: EventRegistrationState): string {
  return eventRegistrationLabel(state);
}

export function userFacingCampusEventError(error: unknown, fallback: string): string {
  if (!(error instanceof Error) || !error.message) return fallback;
  const message = error.message.trim();
  if (!message) return fallback;
  // Keep product Chinese copy; hide raw English / internal tokens.
  if (/[A-Za-z]{4,}/.test(message) && !/[\u4e00-\u9fff]/.test(message)) return fallback;
  return message;
}
