import { collapseInternalPathHash } from '@/lib/navigation';
import { announceLocationHashChange } from '@/lib/locationHashEvents';
import type { OpsCapability } from '@/lib/opsCapabilities';

export type AdminSection =
  | 'overview'
  | 'school-review'
  | 'merchants'
  | 'affiliation'
  | 'reports'
  | 'schools'
  | 'merchant-directory'
  | 'store-staff'
  | 'boards'
  | 'accounts'
  | 'operators'
  | 'audit'
  | 'lost-found'
  | 'clubs'
  | 'events'
  | 'data-sources'
  | 'campus-announcements'
  | 'course-verifications';

export type ReportStateFilter = 'open' | 'hidden' | 'dismissed';

export type SchoolLifecycleFilter =
  | 'all'
  | 'pending'
  | 'provisioned'
  | 'open'
  | 'suspended'
  | 'rejected';

export type AdminLocation = {
  section: AdminSection;
  overviewCompleted: boolean;
  schoolId: string | null;
  reportId: string | null;
  reviewId: string | null;
  reportState: ReportStateFilter;
  schoolQuery: string;
  schoolLifecycle: SchoolLifecycleFilter;
  /** The add-a-school form is open on the schools page. */
  schoolsCreate: boolean;
  boardsCreate: boolean;
  auditQuery: string;
  auditTenantId: string;
  auditSchoolName: string;
};

export const sectionMeta: Record<AdminSection, { label: string; heading: string }> = {
  overview: { label: '營運總覽', heading: '平台管理' },
  'school-review': { label: '學校申請', heading: '學校接入申請' },
  merchants: { label: '店家申請', heading: '店家申請' },
  affiliation: { label: '課班掛靠', heading: '課班掛靠申請' },
  reports: { label: '社群檢舉', heading: '社群檢舉' },
  schools: { label: '學校', heading: '學校' },
  'merchant-directory': { label: '店家目錄', heading: '店家目錄' },
  'store-staff': { label: '店員', heading: '店員' },
  boards: { label: '公開看板', heading: '公開看板' },
  accounts: { label: '帳號', heading: '帳號' },
  operators: { label: '平台管理員', heading: '平台管理員' },
  audit: { label: '稽核紀錄', heading: '稽核紀錄' },
  'lost-found': { label: '失物', heading: '失物' },
  clubs: { label: '社團', heading: '社團' },
  events: { label: '活動', heading: '活動' },
  'data-sources': { label: '學校資料來源', heading: '學校資料來源' },
  'campus-announcements': { label: '校園公告', heading: '校園公告' },
  'course-verifications': { label: '課程認證', heading: '課程認證' },
};

export const schoolScopedSections: AdminSection[] = [
  'schools',
  'data-sources',
  'campus-announcements',
  'course-verifications',
];
const reviewScopedSections: AdminSection[] = [
  'school-review',
  'merchants',
  'affiliation',
  'lost-found',
  'clubs',
  'events',
];

/**
 * Sidebar groups. Each section is a destination. Old hashes still open
 * directly.
 */
export const navGroups: Array<{ label: string; sections: AdminSection[] }> = [
  { label: '營運總覽', sections: ['overview'] },
  { label: '資格審核', sections: ['school-review', 'merchants', 'affiliation'] },
  {
    label: '學校與成員',
    sections: [
      'schools',
      'merchant-directory',
      'store-staff',
      'data-sources',
      'campus-announcements',
      'course-verifications',
    ],
  },
  { label: '內容與檢舉', sections: ['reports', 'boards', 'lost-found', 'clubs', 'events'] },
  { label: '帳號與權限', sections: ['accounts', 'operators'] },
  { label: '稽核紀錄', sections: ['audit'] },
];

/** Sections that exist only once the deployed API says it can do them. */
export const sectionCapabilities: Partial<Record<AdminSection, OpsCapability>> = {
  accounts: 'account-lookup',
  operators: 'platform-operators',
};

/** Hide store-staff while the food-counter surface is off, so the sidebar does not open a dead page. */
export function visibleNavGroups(
  foodCounterEnabled: boolean,
  capabilities: ReadonlySet<OpsCapability> = new Set(),
) {
  return navGroups
    .map((group) => ({
      ...group,
      sections: group.sections.filter((section) => {
        // Likewise for sections the deployed API cannot do yet.
        const needs = sectionCapabilities[section];
        return (
          (foodCounterEnabled || section !== 'store-staff') && (!needs || capabilities.has(needs))
        );
      }),
    }))
    .filter((group) => group.sections.length > 0);
}

export function sectionGroupLabel(section: AdminSection): string {
  return navGroups.find((group) => group.sections.includes(section))?.label ?? '';
}

export function sectionGroup(section: AdminSection): { label: string; sections: AdminSection[] } {
  return navGroups.find((group) => group.sections.includes(section)) ?? navGroups[0];
}

const sections = Object.keys(sectionMeta) as AdminSection[];
/**
 * Sections that used to be separate pages. People and announcements now live on
 * each school's own page, so saved links open that school instead.
 */
const retiredSchoolSections = ['people', 'announcements'];
const reportStates: ReportStateFilter[] = ['open', 'hidden', 'dismissed'];
const lifecycles: SchoolLifecycleFilter[] = [
  'all',
  'pending',
  'provisioned',
  'open',
  'suspended',
  'rejected',
];

export function defaultAdminLocation(): AdminLocation {
  return {
    section: 'overview',
    overviewCompleted: false,
    schoolId: null,
    reportId: null,
    reviewId: null,
    reportState: 'open',
    schoolQuery: '',
    schoolLifecycle: 'all',
    schoolsCreate: false,
    boardsCreate: false,
    auditQuery: '',
    auditTenantId: '',
    auditSchoolName: '',
  };
}

function readParam(params: URLSearchParams, key: string): string {
  return params.get(key)?.trim() ?? '';
}

function hashSection(hash: string): string {
  const raw = hash.startsWith('#') ? hash.slice(1) : hash;
  const pathPart = raw.split('?')[0] || '';
  return pathPart.split('/').filter(Boolean)[0] ?? '';
}

/** True when the hash addresses an admin workbench section, not a page content anchor. */
export function isAdminWorkbenchHash(hash: string): boolean {
  const section = hashSection(hash);
  return sections.includes(section as AdminSection) || retiredSchoolSections.includes(section);
}

/**
 * Parse a workbench location from the hash. Returns null for ordinary content
 * anchors (e.g. #page-content) so callers can keep the current admin location.
 */
export function tryParseAdminHash(hash: string): AdminLocation | null {
  if (!isAdminWorkbenchHash(hash)) return null;
  return parseAdminHash(hash);
}

export function parseAdminHash(hash: string): AdminLocation {
  const raw = hash.startsWith('#') ? hash.slice(1) : hash;
  const [pathPart = '', queryPart = ''] = raw.split('?');
  const segments = pathPart.split('/').filter(Boolean);
  const requested = segments[0] ?? '';
  const section: AdminSection = retiredSchoolSections.includes(requested)
    ? 'schools'
    : sections.includes(requested as AdminSection)
      ? (requested as AdminSection)
      : 'overview';
  const params = new URLSearchParams(queryPart);
  const schoolLifecycle = lifecycles.includes(
    readParam(params, 'lifecycle') as SchoolLifecycleFilter,
  )
    ? (readParam(params, 'lifecycle') as SchoolLifecycleFilter)
    : 'all';
  const reportState = reportStates.includes(readParam(params, 'state') as ReportStateFilter)
    ? (readParam(params, 'state') as ReportStateFilter)
    : 'open';
  let selected: string | null = null;
  try {
    selected = segments[1] ? decodeURIComponent(segments[1]) : null;
  } catch {
    // A malformed bookmark can still open its section without selecting an item.
  }
  return {
    section,
    overviewCompleted: section === 'overview' && readParam(params, 'queue') === 'completed',
    schoolId: schoolScopedSections.includes(section) ? selected : null,
    reportId: section === 'reports' ? selected : null,
    reviewId: reviewScopedSections.includes(section) ? selected : null,
    reportState,
    schoolQuery: section === 'schools' ? readParam(params, 'q') : '',
    schoolLifecycle: section === 'schools' ? schoolLifecycle : 'all',
    schoolsCreate: section === 'schools' && !selected && params.get('create') === '1',
    boardsCreate: section === 'boards' && params.get('create') === '1',
    auditQuery: section === 'audit' ? readParam(params, 'q') : '',
    auditTenantId: section === 'audit' ? readParam(params, 'tenantId') : '',
    auditSchoolName: section === 'audit' ? readParam(params, 'schoolName') : '',
  };
}

export function serializeAdminHash(location: AdminLocation): string {
  const params = new URLSearchParams();
  let path: string = location.section;
  if (location.section === 'overview') {
    if (location.overviewCompleted) params.set('queue', 'completed');
  } else if (schoolScopedSections.includes(location.section)) {
    if (location.schoolId) path += `/${encodeURIComponent(location.schoolId)}`;
    if (location.section === 'schools') {
      if (location.schoolQuery) params.set('q', location.schoolQuery);
      if (location.schoolLifecycle !== 'all') params.set('lifecycle', location.schoolLifecycle);
      if (location.schoolsCreate && !location.schoolId) params.set('create', '1');
    }
  } else if (location.section === 'reports') {
    if (location.reportId) path += `/${encodeURIComponent(location.reportId)}`;
    if (location.reportState !== 'open') params.set('state', location.reportState);
  } else if (reviewScopedSections.includes(location.section)) {
    if (location.reviewId) path += `/${encodeURIComponent(location.reviewId)}`;
  } else if (location.section === 'boards') {
    if (location.boardsCreate) params.set('create', '1');
  } else if (location.section === 'audit') {
    if (location.auditQuery) params.set('q', location.auditQuery);
    if (location.auditTenantId) {
      params.set('tenantId', location.auditTenantId);
      if (location.auditSchoolName) params.set('schoolName', location.auditSchoolName);
    }
  }
  const query = params.toString();
  return query ? `#${path}?${query}` : `#${path}`;
}

export function readAdminLocation(): AdminLocation {
  if (typeof window === 'undefined') return defaultAdminLocation();
  return resolveAdminLocation(
    window.location.pathname,
    window.location.search,
    window.location.hash,
  );
}

/** Preserve saved operations links while moving every task into the same workspace. */
export function resolveAdminLocation(
  pathname: string,
  search: string,
  hash: string,
): AdminLocation {
  if (pathname === '/admin/school-review') {
    return { ...defaultAdminLocation(), section: 'school-review' };
  }
  if (pathname === '/admin/ops') {
    const params = new URLSearchParams(search);
    // The old console had its own tabs; people was one of them and is now part of a school.
    const legacyTabs: Record<string, AdminSection> = {
      schools: 'schools',
      people: 'schools',
      merchants: 'merchants',
      affiliation: 'affiliation',
      audit: 'audit',
    };
    const withHash = !hash || hash.startsWith('#') ? hash : `#${hash}`;
    const fragment = hashSection(collapseInternalPathHash(withHash));
    const section = legacyTabs[params.get('tab') ?? ''] ?? legacyTabs[fragment] ?? 'schools';
    const school = params.get('school') ?? params.get('tenantId');
    const schoolId = school && /^[a-z0-9][a-z0-9-]{0,98}[a-z0-9]$/.test(school) ? school : null;
    return {
      ...defaultAdminLocation(),
      section,
      schoolId: section === 'schools' ? schoolId : null,
    };
  }
  return tryParseAdminHash(hash) ?? defaultAdminLocation();
}

export function writeAdminLocation(location: AdminLocation, mode: 'push' | 'replace' = 'push') {
  if (typeof window === 'undefined') return;
  const next = serializeAdminHash(location);
  if (
    window.location.pathname === '/admin' &&
    !window.location.search &&
    next === window.location.hash
  )
    return;
  const url = `/admin${next}`;
  if (mode === 'replace') {
    window.history.replaceState(null, '', url);
  } else {
    window.history.pushState(null, '', url);
  }
  announceLocationHashChange();
}
