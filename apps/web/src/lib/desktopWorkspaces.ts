import type { CampusIconName } from '@/components/CampusIcon';
import { sectionGroup, tryParseAdminHash, type AdminSection } from '@/features/admin/adminNav';
import {
  merchantLocationsHref,
  merchantWorkspaceHref,
  readMerchantWorkspaceLocation,
} from './merchantWorkspaceNavigation';
import { SCHOOL_ADMIN_PATH, SCHOOL_TENANT } from './schoolRoles';
import { buildCampusNavigationSearch, campusServiceHref } from './campusNavigationLinks';

/**
 * The spaces shown in the desktop sidebar switcher (Figma D01–D16).
 * A space only changes which links the sidebar offers; every destination page
 * still checks the account's role on its own.
 */
export type WorkspaceId =
  | 'student'
  | 'teacher'
  | 'merchant'
  | 'school'
  | 'platform'
  | 'dorm'
  | 'lms';

export const WORKSPACE_LABELS: Record<WorkspaceId, string> = {
  student: '個人空間',
  teacher: '教師工作台',
  merchant: '門市接單',
  school: '校方工作台',
  platform: '平台管理',
  dorm: '宿舍服務台',
  lms: '教學管理',
};

export const WORKSPACE_HOME: Record<WorkspaceId, string> = {
  student: '/',
  teacher: '/teacher',
  merchant: '/merchant/workspace',
  school: SCHOOL_ADMIN_PATH,
  platform: '/admin',
  dorm: '/staff/dorm',
  lms: '/lms-admin',
};

export type WorkspaceLink = {
  id: string;
  label: string;
  href: string;
  icon: CampusIconName;
  current: boolean;
};

function within(pathname: string, route: string) {
  return pathname === route || pathname.startsWith(`${route}/`);
}

/** Which space the current page belongs to. Anything else is the personal (student) space. */
export function workspaceForPath(pathname: string | null | undefined): WorkspaceId {
  if (!pathname) return 'student';
  if (within(pathname, '/teacher')) return 'teacher';
  if (within(pathname, '/merchant/workspace')) return 'merchant';
  if (
    within(pathname, SCHOOL_ADMIN_PATH) ||
    within(pathname, '/admin/announcements') ||
    within(pathname, '/admin/course-verifications') ||
    within(pathname, '/admin/members')
  )
    return 'school';
  if (within(pathname, '/admin/login')) return 'student';
  if (within(pathname, '/admin')) return 'platform';
  if (within(pathname, '/staff/dorm')) return 'dorm';
  if (within(pathname, '/lms-admin')) return 'lms';
  return 'student';
}

type Location = {
  pathname: string;
  search?: { getAll(name: string): string[]; get(name: string): string | null } | null;
  hash?: string;
};

const PLATFORM_LINKS: Array<{ section: AdminSection; label: string; icon: CampusIconName }> = [
  { section: 'overview', label: '營運總覽', icon: 'home' },
  { section: 'school-review', label: '資格審核', icon: 'announcements' },
  { section: 'schools', label: '學校與成員', icon: 'people' },
  { section: 'reports', label: '內容與檢舉', icon: 'support' },
  { section: 'audit', label: '稽核紀錄', icon: 'orders' },
];

/** Sidebar destinations of a role space. Only routes that exist are offered. */
export function workspaceLinks(workspace: WorkspaceId, location: Location): WorkspaceLink[] {
  const { pathname } = location;
  switch (workspace) {
    case 'teacher': {
      // Figma D03–D05: the five teaching areas are always offered; inside a course the
      // matching area stays marked.
      const match = /^\/teacher\/course\/[^/]+(?:\/([^/]+))?/.exec(pathname);
      const tool = match ? (match[1] ?? '') : null;
      return [
        {
          id: 'overview',
          label: '授課總覽',
          href: '/teacher',
          icon: 'home',
          current: pathname === '/teacher',
        },
        {
          id: 'content',
          label: '課程內容',
          href: '/teacher/content',
          icon: 'course',
          current:
            within(pathname, '/teacher/content') ||
            (tool !== null &&
              ['', 'modules', 'quizzes', 'question-banks', 'members'].includes(tool)),
        },
        {
          id: 'grading',
          label: '批改與成績',
          href: '/teacher/grading',
          icon: 'orders',
          current:
            within(pathname, '/teacher/grading') ||
            (tool !== null && ['gradebook', 'rubrics'].includes(tool)),
        },
        {
          id: 'attendance',
          label: '點名',
          href: '/teacher/attendance',
          icon: 'people',
          current: within(pathname, '/teacher/attendance') || tool === 'attendance',
        },
        {
          id: 'requests',
          label: '申請審核',
          href: '/teacher/requests',
          icon: 'announcements',
          current: within(pathname, '/teacher/requests'),
        },
      ];
    }
    case 'merchant': {
      const selected = location.search
        ? readMerchantWorkspaceLocation(location.search)
        : ({ status: 'list' } as const);
      if (selected.status === 'selected') {
        const store = { tenantId: selected.tenantId, locationId: selected.locationId };
        return [
          {
            id: 'orders',
            label: '接單',
            href: merchantWorkspaceHref({ ...store, section: 'orders' }),
            icon: 'orders',
            current: selected.section === 'orders',
          },
          {
            id: 'store',
            label: '菜單與門市',
            href: merchantWorkspaceHref(store),
            icon: 'cafeteria',
            current: selected.section === 'overview' || selected.section === 'menu',
          },
        ];
      }
      const view = location.search?.get('view');
      return [
        {
          id: 'orders',
          label: '接單',
          href: WORKSPACE_HOME.merchant,
          icon: 'orders',
          current: view !== 'locations' && view !== 'applications',
        },
        {
          id: 'store',
          label: '菜單與門市',
          href: merchantLocationsHref,
          icon: 'cafeteria',
          current: view === 'locations',
        },
      ];
    }
    case 'school': {
      // Figma D08: 校方工作台 · 服務審核 · 成員與權限 · 住宿服務 · 教學管理 · 紀錄與匯出.
      // Keep the school chosen in the workbench when moving between its pages.
      const tenant = location.search?.get('tenantId') ?? '';
      const keep = SCHOOL_TENANT.test(tenant) ? `?tenantId=${encodeURIComponent(tenant)}` : '';
      return [
        {
          id: 'overview',
          label: '校方工作台',
          href: SCHOOL_ADMIN_PATH + keep,
          icon: 'home',
          current:
            pathname === SCHOOL_ADMIN_PATH || within(pathname, `${SCHOOL_ADMIN_PATH}/settings`),
        },
        {
          id: 'review',
          label: '服務審核',
          href: `${SCHOOL_ADMIN_PATH}/review` + keep,
          icon: 'services',
          current: within(pathname, `${SCHOOL_ADMIN_PATH}/review`),
        },
        {
          id: 'members',
          label: '成員與權限',
          href: `${SCHOOL_ADMIN_PATH}/members` + keep,
          icon: 'people',
          current: within(pathname, `${SCHOOL_ADMIN_PATH}/members`),
        },
        {
          id: 'dorm',
          label: '住宿服務',
          href: '/staff/dorm',
          icon: 'repair',
          current: false,
        },
        {
          id: 'teaching',
          label: '教學管理',
          href: '/lms-admin',
          icon: 'course',
          current: false,
        },
        {
          id: 'records',
          label: '紀錄與匯出',
          href: `${SCHOOL_ADMIN_PATH}/records` + keep,
          icon: 'import',
          current: within(pathname, `${SCHOOL_ADMIN_PATH}/records`),
        },
        {
          id: 'announcements',
          label: '校園公告',
          href: '/admin/announcements',
          icon: 'announcements',
          current: within(pathname, '/admin/announcements'),
        },
        {
          id: 'course-verifications',
          label: '課程認證',
          href: campusServiceHref('/admin/course-verifications', buildCampusNavigationSearch(location.search)),
          icon: 'course',
          current: within(pathname, '/admin/course-verifications'),
        },
        {
          id: 'members',
          label: '本校會員權限',
          href: '/admin/members',
          icon: 'people',
          current: within(pathname, '/admin/members'),
        },
      ];
    }
    case 'platform': {
      const section =
        pathname === '/admin'
          ? (tryParseAdminHash(location.hash ?? '')?.section ?? 'overview')
          : null;
      return PLATFORM_LINKS.map((link) => ({
        id: link.section,
        label: link.label,
        href: `/admin#${link.section}`,
        icon: link.icon,
        // Sections inside a group (店家申請 under 資格審核) keep their group marked.
        current: section !== null && sectionGroup(section).sections[0] === link.section,
      }));
    }
    case 'dorm':
      return [
        {
          id: 'desk',
          label: '宿舍服務台',
          href: '/staff/dorm',
          icon: 'home',
          current: within(pathname, '/staff/dorm'),
        },
      ];
    case 'lms': {
      const tool = pathname.split('/')[2] ?? '';
      return [
        {
          id: 'overview',
          label: '教學管理',
          href: '/lms-admin',
          icon: 'home',
          current: tool === '' || tool === 'dashboard',
        },
        {
          id: 'courses',
          label: '課程與單元',
          href: '/lms-admin/courses',
          icon: 'course',
          current: tool === 'courses',
        },
        {
          id: 'members',
          label: '成員與權限',
          href: '/lms-admin/members',
          icon: 'people',
          current: tool === 'members' || tool === 'role-matrix',
        },
        {
          id: 'notifications',
          label: '通知紀錄',
          href: '/lms-admin/push-logs',
          icon: 'bell',
          current: tool === 'push-logs' || tool === 'notify',
        },
        {
          id: 'transfer',
          label: '匯入與匯出',
          href: '/lms-admin/bulk-import',
          icon: 'import',
          current: tool === 'bulk-import' || tool === 'export-jobs',
        },
      ];
    }
    default:
      return [];
  }
}

/**
 * Spaces the switcher offers: the personal space, the space of the current page,
 * and role spaces the signed-in session already confirmed. Teaching and store work
 * are listed on the personal 「我的工作」 section after their own lookup.
 */
export function workspaceChoices(options: {
  current: WorkspaceId;
  hasSchoolRole: boolean;
  isPlatformOperator: boolean;
}): Array<{ id: WorkspaceId; label: string; href: string }> {
  const ids: WorkspaceId[] = ['student'];
  if (options.current !== 'student') ids.push(options.current);
  if (options.hasSchoolRole) ids.push('school');
  if (options.isPlatformOperator) ids.push('platform');
  return [...new Set(ids)].map((id) => ({
    id,
    label: WORKSPACE_LABELS[id],
    href: WORKSPACE_HOME[id],
  }));
}
