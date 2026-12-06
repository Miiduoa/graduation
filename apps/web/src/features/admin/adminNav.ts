import { collapseInternalPathHash } from '@/lib/navigation';

export type AdminSection =
  | 'overview'
  | 'school-review'
  | 'schools'
  | 'people'
  | 'announcements'
  | 'merchants'
  | 'affiliation'
  | 'boards'
  | 'reports'
  | 'audit';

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
  schoolId: string | null;
  reportId: string | null;
  reviewId: string | null;
  reportState: ReportStateFilter;
  schoolQuery: string;
  schoolLifecycle: SchoolLifecycleFilter;
  boardsCreate: boolean;
  auditQuery: string;
  auditTenantId: string;
  auditSchoolName: string;
};

export const sectionMeta: Record<
  AdminSection,
  { label: string; heading: string }
> = {
  overview: {
    label: '工作總覽',
    heading: '工作總覽',
  },
  'school-review': {
    label: '學校接入',
    heading: '學校接入申請',
  },
  schools: {
    label: '學校管理',
    heading: '學校管理',
  },
  people: {
    label: '人員授權',
    heading: '校方人員與授權',
  },
  announcements: {
    label: '校園公告',
    heading: '校園公告',
  },
  merchants: {
    label: '店家管理',
    heading: '店家申請與營運',
  },
  affiliation: {
    label: '課班掛靠',
    heading: '課班掛靠申請',
  },
  boards: {
    label: '公開看板',
    heading: '公開看板',
  },
  reports: {
    label: '社群檢舉',
    heading: '社群檢舉',
  },
  audit: {
    label: '操作紀錄',
    heading: '操作紀錄',
  },
};

const sections = Object.keys(sectionMeta) as AdminSection[];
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
    schoolId: null,
    reportId: null,
    reviewId: null,
    reportState: 'open',
    schoolQuery: '',
    schoolLifecycle: 'all',
    boardsCreate: false,
    auditQuery: '',
    auditTenantId: '',
    auditSchoolName: '',
  };
}

function readParam(params: URLSearchParams, key: string): string {
  return params.get(key)?.trim() ?? '';
}

/** True when the hash addresses an admin workbench section, not a page content anchor. */
export function isAdminWorkbenchHash(hash: string): boolean {
  const raw = hash.startsWith('#') ? hash.slice(1) : hash;
  if (!raw) return false;
  const pathPart = raw.split('?')[0] || '';
  const section = pathPart.split('/').filter(Boolean)[0];
  return sections.includes(section as AdminSection);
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
  const section = sections.includes(segments[0] as AdminSection)
    ? (segments[0] as AdminSection)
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
    schoolId:
      section === 'schools' || section === 'people' || section === 'announcements'
        ? selected
        : null,
    reportId: section === 'reports' ? selected : null,
    reviewId:
      section === 'school-review' || section === 'merchants' || section === 'affiliation'
        ? selected
        : null,
    reportState,
    schoolQuery: section === 'schools' ? readParam(params, 'q') : '',
    schoolLifecycle: section === 'schools' ? schoolLifecycle : 'all',
    boardsCreate: section === 'boards' && params.get('create') === '1',
    auditQuery: section === 'audit' ? readParam(params, 'q') : '',
    auditTenantId: section === 'audit' ? readParam(params, 'tenantId') : '',
    auditSchoolName: section === 'audit' ? readParam(params, 'schoolName') : '',
  };
}

export function serializeAdminHash(location: AdminLocation): string {
  const params = new URLSearchParams();
  let path = location.section;
  if (
    location.section === 'schools' ||
    location.section === 'people' ||
    location.section === 'announcements'
  ) {
    if (location.schoolId) path += `/${encodeURIComponent(location.schoolId)}`;
    if (location.section === 'schools') {
      if (location.schoolQuery) params.set('q', location.schoolQuery);
      if (location.schoolLifecycle !== 'all') params.set('lifecycle', location.schoolLifecycle);
    }
  } else if (location.section === 'reports') {
    if (location.reportId) path += `/${encodeURIComponent(location.reportId)}`;
    if (location.reportState !== 'open') params.set('state', location.reportState);
  } else if (
    location.section === 'school-review' ||
    location.section === 'merchants' ||
    location.section === 'affiliation'
  ) {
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
    const legacySections: AdminSection[] = [
      'schools',
      'people',
      'merchants',
      'affiliation',
      'audit',
    ];
    const querySection = params.get('tab') as AdminSection;
    const withHash = !hash || hash.startsWith('#') ? hash : `#${hash}`;
    const fragment = tryParseAdminHash(collapseInternalPathHash(withHash));
    const section = legacySections.includes(querySection)
      ? querySection
      : fragment && legacySections.includes(fragment.section)
        ? fragment.section
        : 'schools';
    const school = params.get('school') ?? params.get('tenantId');
    const schoolId = school && /^[a-z0-9][a-z0-9-]{0,98}[a-z0-9]$/.test(school) ? school : null;
    return {
      ...defaultAdminLocation(),
      section,
      schoolId: section === 'schools' || section === 'people' ? schoolId : null,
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
}
