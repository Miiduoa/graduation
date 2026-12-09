/**
 * 角色列舉收斂的對照測試：App 的 AppRole／UserRole／RoleGroup／ResolvedDashboardRole
 * 改由 packages/shared/src/roles.ts 推導後，權限判斷結果必須與收斂前完全相同。
 * 下方表格是收斂前（HEAD a08e3e4）實際執行 services/permissions.ts 與
 * services/dashboardRole.ts 得到的結果；不要為了讓測試通過而改表格。
 */
import {
  CAMPUS_ROLES,
  LEGACY_PROFILE_ROLES,
  PROFILE_ROLES,
  isProfileRole,
  toCampusRole,
} from '@campus/shared/src/roles';
import {
  UNIFIED_TABS,
  canAccessScreen,
  getInitialRoute,
  getPermissions,
  getRoleBadgeColor,
  getRoleDisplayName,
  getRoleGroup,
  getTabsForRole,
  hasAllPermissions,
  hasAnyPermission,
  hasPermission,
  type AppRole,
  type Permission,
} from '../services/permissions';
import { resolveDashboardRole } from '../services/dashboardRole';

/** 收斂前 App 的 AppRole 與 data/types.ts 的 UserRole（兩份相同）。 */
const LEGACY_APP_ROLES = [
  'student', 'teacher', 'professor', 'ta', 'club_officer', 'staff', 'department_head',
  'principal', 'admin', 'alumni', 'department', 'school', 'vendor', 'guest',
];

/** 收斂前兩份 RoleGroup 的值。 */
const LEGACY_ROLE_GROUPS = [
  'student', 'teacher', 'ta', 'club_officer', 'staff', 'department_head', 'admin', 'alumni', 'guest',
];

/** 收斂前 ResolvedDashboardRole 的值。 */
const LEGACY_DASHBOARD_ROLES = [
  'student', 'teacher', 'ta', 'club_officer', 'department', 'admin', 'vendor', 'staff', 'alumni',
  'guest',
];

const PROTECTED_SCREENS = [
  'AdminDashboard', 'AdminCourseVerify', 'AddCourse', 'AcademicOverview', 'Grades',
  'AcademicInsights', 'CreditAuditStack', 'AICourseAdvisor', 'CourseGradebook', 'CourseHub',
  'CourseModules', 'QuizCenter', 'Attendance', 'LearningAnalytics', 'TeacherGrading',
];

const GROUP_SCREENS: Record<string, readonly string[]> = {
  student: [
    'AcademicOverview', 'Grades', 'AcademicInsights', 'CreditAuditStack', 'AICourseAdvisor',
    'CourseGradebook', 'CourseHub', 'CourseModules', 'QuizCenter', 'Attendance',
  ],
  teacher: [
    'AddCourse', 'AcademicOverview', 'Grades', 'AcademicInsights', 'CreditAuditStack',
    'AICourseAdvisor', 'CourseGradebook', 'CourseHub', 'CourseModules', 'QuizCenter', 'Attendance',
    'LearningAnalytics', 'TeacherGrading',
  ],
  ta: [
    'AcademicOverview', 'Grades', 'AcademicInsights', 'CreditAuditStack', 'AICourseAdvisor',
    'CourseGradebook', 'CourseHub', 'CourseModules', 'QuizCenter', 'Attendance', 'TeacherGrading',
  ],
  club_officer: [
    'AcademicOverview', 'Grades', 'AcademicInsights', 'CreditAuditStack', 'AICourseAdvisor',
    'CourseGradebook', 'CourseHub', 'CourseModules', 'QuizCenter', 'Attendance',
  ],
  staff: ['AICourseAdvisor'],
  department_head: [
    'AddCourse', 'AcademicOverview', 'Grades', 'AcademicInsights', 'CreditAuditStack',
    'AICourseAdvisor', 'CourseGradebook', 'CourseHub', 'CourseModules', 'QuizCenter', 'Attendance',
    'LearningAnalytics', 'TeacherGrading',
  ],
  admin: [
    'AdminDashboard', 'AdminCourseVerify', 'AddCourse', 'AcademicOverview', 'Grades',
    'AcademicInsights', 'CreditAuditStack', 'AICourseAdvisor', 'CourseGradebook', 'CourseHub',
    'CourseModules', 'QuizCenter', 'Attendance', 'LearningAnalytics', 'TeacherGrading',
  ],
  alumni: [],
  guest: [],
};

const GROUP_PERMISSIONS: Record<string, readonly string[]> = {
  student: [
    'announcements.view', 'courses.view', 'courses.catalog', 'campus.map', 'campus.cafeteria',
    'campus.library', 'campus.bus', 'campus.lostfound', 'groups.view', 'groups.create',
    'messages.view', 'messages.send', 'profile.view', 'profile.edit', 'achievements.view',
  ],
  teacher: [
    'announcements.view', 'announcements.create', 'announcements.edit', 'courses.view',
    'courses.catalog', 'courses.create', 'courses.manage', 'courses.grade', 'courses.attendance',
    'campus.map', 'campus.cafeteria', 'campus.library', 'campus.bus', 'campus.lostfound',
    'groups.view', 'groups.create', 'groups.manage', 'messages.view', 'messages.send',
    'profile.view', 'profile.edit', 'achievements.view',
  ],
  ta: [
    'announcements.view', 'courses.view', 'courses.catalog', 'courses.grade',
    'courses.attendance', 'campus.map', 'campus.cafeteria', 'campus.library', 'campus.bus',
    'campus.lostfound', 'groups.view', 'groups.create', 'messages.view', 'messages.send',
    'profile.view', 'profile.edit', 'achievements.view',
  ],
  club_officer: [
    'announcements.view', 'announcements.create', 'announcements.edit', 'courses.view',
    'courses.catalog', 'campus.map', 'campus.cafeteria', 'campus.library', 'campus.bus',
    'campus.lostfound', 'groups.view', 'groups.create', 'groups.manage', 'messages.view',
    'messages.send', 'profile.view', 'profile.edit', 'achievements.view',
  ],
  staff: [
    'announcements.view', 'courses.catalog', 'campus.map', 'campus.cafeteria', 'campus.library',
    'campus.bus', 'campus.lostfound', 'campus.lostfound.manage', 'facilities.manage',
    'facilities.orders', 'facilities.repairs', 'facilities.printing', 'groups.view',
    'messages.view', 'messages.send', 'profile.view', 'profile.edit',
  ],
  department_head: [
    'announcements.view', 'announcements.create', 'announcements.edit', 'announcements.delete',
    'courses.view', 'courses.catalog', 'courses.create', 'courses.manage', 'courses.grade',
    'courses.attendance', 'campus.map', 'campus.cafeteria', 'campus.library', 'campus.bus',
    'campus.lostfound', 'groups.view', 'groups.create', 'groups.manage', 'messages.view',
    'messages.send', 'profile.view', 'profile.edit', 'achievements.view', 'approval.workflows',
    'approval.reports', 'approval.department', 'admin.analytics',
  ],
  admin: [
    'announcements.view', 'announcements.create', 'announcements.edit', 'announcements.delete',
    'courses.view', 'courses.catalog', 'courses.create', 'courses.manage', 'courses.grade',
    'courses.attendance', 'campus.map', 'campus.cafeteria', 'campus.library', 'campus.bus',
    'campus.lostfound', 'campus.lostfound.manage', 'facilities.manage', 'facilities.orders',
    'facilities.repairs', 'facilities.printing', 'groups.view', 'groups.create', 'groups.manage',
    'messages.view', 'messages.send', 'profile.view', 'profile.edit', 'achievements.view',
    'admin.dashboard', 'admin.members', 'admin.settings', 'admin.analytics',
    'admin.course_verify', 'approval.workflows', 'approval.reports', 'approval.department',
  ],
  alumni: [
    'announcements.view', 'campus.map', 'campus.bus', 'campus.lostfound', 'messages.view',
    'profile.view', 'profile.edit',
  ],
  guest: [
    'announcements.view', 'campus.map', 'campus.bus', 'campus.cafeteria', 'profile.view',
  ],
};

// 角色 → [權限群組, 顯示名稱, 徽章顏色, 首頁派發（依 role）, 首頁派發（依 roleGroup）]
const ROLE_TABLE: Record<string, readonly [string, string, string, string, string]> = {
  student: ['student', '學生', '#4A90D9', 'student', 'student'],
  teacher: ['teacher', '教師', '#27AE60', 'teacher', 'teacher'],
  professor: ['teacher', '教授', '#27AE60', 'teacher', 'guest'],
  ta: ['ta', '助教 TA', '#AF52DE', 'ta', 'ta'],
  club_officer: ['club_officer', '社團幹部', '#34C759', 'club_officer', 'club_officer'],
  staff: ['staff', '職員', '#F39C12', 'staff', 'staff'],
  department_head: ['department_head', '系所主管', '#FF9500', 'department', 'department'],
  principal: ['department_head', '系所主管', '#FF9500', 'department', 'guest'],
  admin: ['admin', '管理員', '#E74C3C', 'admin', 'admin'],
  alumni: ['alumni', '校友', '#8E8E93', 'alumni', 'alumni'],
  department: ['department_head', '系辦', '#FF9500', 'department', 'department'],
  school: ['admin', '校方', '#E74C3C', 'admin', 'guest'],
  vendor: ['staff', '店家', '#F39C12', 'vendor', 'guest'],
  guest: ['guest', '訪客', '#6E6E73', 'guest', 'guest'],
  parent: ['student', '使用者', '#4A90D9', 'guest', 'guest'],
  cafeteria: ['student', '使用者', '#4A90D9', 'vendor', 'guest'],
  '': ['student', '使用者', '#4A90D9', 'guest', 'guest'],
  unknown: ['student', '使用者', '#4A90D9', 'guest', 'guest'],
};

const ALL_PERMISSIONS = [...new Set(Object.values(GROUP_PERMISSIONS).flat())] as Permission[];

describe('App 角色列舉由 packages/shared/src/roles.ts 推導', () => {
  it('帳號角色的值域與收斂前的 AppRole／UserRole 完全相同', () => {
    expect([...PROFILE_ROLES].sort()).toEqual([...LEGACY_APP_ROLES].sort());
    expect(new Set(PROFILE_ROLES).size).toBe(PROFILE_ROLES.length);
    for (const role of LEGACY_APP_ROLES) expect(isProfileRole(role)).toBe(true);
    for (const value of ['parent', 'cafeteria', 'owner', '', 'Student', null, undefined, 1]) {
      expect(isProfileRole(value)).toBe(false);
    }
  });

  it('CampusRole 以外的值都是舊資料別名，而且能收斂回 CampusRole', () => {
    const outside = PROFILE_ROLES.filter((role) => !(CAMPUS_ROLES as readonly string[]).includes(role));
    expect([...outside].sort()).toEqual([...LEGACY_PROFILE_ROLES].sort());
    for (const role of PROFILE_ROLES) expect(toCampusRole(role)).not.toBeNull();
  });

  it('權限群組與首頁派發的值域與收斂前相同', () => {
    const groups = new Set(PROFILE_ROLES.map((role) => getRoleGroup(role)));
    expect([...groups].sort()).toEqual([...LEGACY_ROLE_GROUPS].sort());
    const dashboards = new Set(PROFILE_ROLES.map((role) => resolveDashboardRole({ role })));
    expect([...dashboards].sort()).toEqual([...LEGACY_DASHBOARD_ROLES].sort());
  });
});

describe.each(Object.entries(ROLE_TABLE))('角色 %j 的權限結果與收斂前相同', (role, row) => {
  const [group, displayName, badgeColor, dashboardByRole, dashboardByGroup] = row;
  const appRole = role as AppRole;

  it('權限群組、名稱、徽章與起始頁', () => {
    expect(getRoleGroup(appRole)).toBe(group);
    expect(getRoleDisplayName(appRole)).toBe(displayName);
    expect(getRoleBadgeColor(appRole)).toBe(badgeColor);
    expect(getInitialRoute(appRole)).toBe('Today');
  });

  it('每一項權限', () => {
    expect([...getPermissions(appRole)]).toEqual(GROUP_PERMISSIONS[group]);
    for (const permission of ALL_PERMISSIONS) {
      expect(hasPermission(appRole, permission)).toBe(GROUP_PERMISSIONS[group].includes(permission));
    }
    expect(hasAnyPermission(appRole, ALL_PERMISSIONS)).toBe(GROUP_PERMISSIONS[group].length > 0);
    expect(hasAllPermissions(appRole, ALL_PERMISSIONS)).toBe(
      GROUP_PERMISSIONS[group].length === ALL_PERMISSIONS.length,
    );
    expect(hasAllPermissions(appRole, [...GROUP_PERMISSIONS[group]] as Permission[])).toBe(true);
  });

  it('受保護畫面', () => {
    expect(PROTECTED_SCREENS.filter((screen) => canAccessScreen(appRole, screen))).toEqual(
      GROUP_SCREENS[group],
    );
    expect(canAccessScreen(appRole, 'Today')).toBe(true);
  });

  it('分頁：只有店家的第二格改名', () => {
    const expected =
      role === 'vendor'
        ? UNIFIED_TABS.map((tab) => (tab.key === '學習' ? { ...tab, label: '店家' } : tab))
        : UNIFIED_TABS;
    expect(getTabsForRole(appRole)).toEqual(expected);
  });

  it('首頁派發', () => {
    expect(resolveDashboardRole({ role })).toBe(dashboardByRole);
    expect(resolveDashboardRole({ roleGroup: role })).toBe(dashboardByGroup);
  });
});
