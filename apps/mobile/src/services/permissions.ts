/**
 * Role-Based Access Control (RBAC) 角色權限管理系統
 *
 * 定義所有角色的權限對照表、功能開關、畫面存取規則
 */
import type { ProfileRole } from '@campus/shared/src/roles';

// All possible permissions in the app
export type Permission =
  // Announcements
  | 'announcements.view'
  | 'announcements.create'
  | 'announcements.edit'
  | 'announcements.delete'
  // Courses
  | 'courses.view'
  | 'courses.create'
  | 'courses.manage'
  | 'courses.grade'
  | 'courses.attendance'
  | 'courses.catalog'
  // Campus
  | 'campus.map'
  | 'campus.cafeteria'
  | 'campus.library'
  | 'campus.bus'
  | 'campus.lostfound'
  | 'campus.lostfound.manage'
  // Facilities
  | 'facilities.manage'
  | 'facilities.orders'
  | 'facilities.repairs'
  | 'facilities.printing'
  // Groups/Social
  | 'groups.view'
  | 'groups.create'
  | 'groups.manage'
  // Messages
  | 'messages.view'
  | 'messages.send'
  // User
  | 'profile.view'
  | 'profile.edit'
  | 'achievements.view'
  // Admin
  | 'admin.dashboard'
  | 'admin.members'
  | 'admin.settings'
  | 'admin.analytics'
  | 'admin.course_verify'
  // Department
  | 'approval.workflows'
  | 'approval.reports'
  | 'approval.department';

/** App 帳號角色（users.role）；唯一定義在 packages/shared/src/roles.ts。 */
export type AppRole = ProfileRole;

/**
 * 權限群組：決定分頁、權限基礎集與首頁派發。同義角色共用一組權限
 * （教授→教師；校長、系辦→系所主管；校方→管理員；店家→職員），其餘角色自成一組。
 *
 * 注意：`ta`／`club_officer`／`alumni`／`guest` 故意不歸入更大的群組，
 * 因為它們的首頁與資料邊界與其他群組不同（助教看協助的課程；社團幹部看自家社團；
 * 校友只看公開內容；訪客只看公開資訊）。
 */
export type RoleGroup = Exclude<
  AppRole,
  'professor' | 'principal' | 'department' | 'school' | 'vendor'
>;

export function getRoleGroup(role: AppRole): RoleGroup {
  switch (role) {
    case 'teacher':
    case 'professor':
      return 'teacher';
    case 'ta':
      return 'ta';
    case 'club_officer':
      return 'club_officer';
    case 'staff':
    case 'vendor':
      return 'staff';
    case 'department_head':
    case 'principal':
    case 'department':
      return 'department_head';
    case 'admin':
    case 'school':
      return 'admin';
    case 'alumni':
      return 'alumni';
    case 'guest':
      return 'guest';
    case 'student':
    default:
      return 'student';
  }
}

// Permission matrix
const ROLE_PERMISSIONS: Record<RoleGroup, readonly Permission[]> = {
  student: [
    'announcements.view',
    'courses.view',
    'courses.catalog',
    'campus.map',
    'campus.cafeteria',
    'campus.library',
    'campus.bus',
    'campus.lostfound',
    'groups.view',
    'groups.create',
    'messages.view',
    'messages.send',
    'profile.view',
    'profile.edit',
    'achievements.view',
  ],
  teacher: [
    // Inherits all student permissions
    'announcements.view',
    'announcements.create',
    'announcements.edit',
    'courses.view',
    'courses.catalog',
    'courses.create',
    'courses.manage',
    'courses.grade',
    'courses.attendance',
    'campus.map',
    'campus.cafeteria',
    'campus.library',
    'campus.bus',
    'campus.lostfound',
    'groups.view',
    'groups.create',
    'groups.manage',
    'messages.view',
    'messages.send',
    'profile.view',
    'profile.edit',
    'achievements.view',
  ],
  staff: [
    'announcements.view',
    'courses.catalog',
    'campus.map',
    'campus.cafeteria',
    'campus.library',
    'campus.bus',
    'campus.lostfound',
    'campus.lostfound.manage',
    'facilities.manage',
    'facilities.orders',
    'facilities.repairs',
    'facilities.printing',
    'groups.view',
    'messages.view',
    'messages.send',
    'profile.view',
    'profile.edit',
  ],
  department_head: [
    // Inherits all teacher permissions PLUS approval
    'announcements.view',
    'announcements.create',
    'announcements.edit',
    'announcements.delete',
    'courses.view',
    'courses.catalog',
    'courses.create',
    'courses.manage',
    'courses.grade',
    'courses.attendance',
    'campus.map',
    'campus.cafeteria',
    'campus.library',
    'campus.bus',
    'campus.lostfound',
    'groups.view',
    'groups.create',
    'groups.manage',
    'messages.view',
    'messages.send',
    'profile.view',
    'profile.edit',
    'achievements.view',
    'approval.workflows',
    'approval.reports',
    'approval.department',
    'admin.analytics',
  ],
  admin: [
    // ALL permissions
    'announcements.view',
    'announcements.create',
    'announcements.edit',
    'announcements.delete',
    'courses.view',
    'courses.catalog',
    'courses.create',
    'courses.manage',
    'courses.grade',
    'courses.attendance',
    'campus.map',
    'campus.cafeteria',
    'campus.library',
    'campus.bus',
    'campus.lostfound',
    'campus.lostfound.manage',
    'facilities.manage',
    'facilities.orders',
    'facilities.repairs',
    'facilities.printing',
    'groups.view',
    'groups.create',
    'groups.manage',
    'messages.view',
    'messages.send',
    'profile.view',
    'profile.edit',
    'achievements.view',
    'admin.dashboard',
    'admin.members',
    'admin.settings',
    'admin.analytics',
    'admin.course_verify',
    'approval.workflows',
    'approval.reports',
    'approval.department',
  ],
  // TA：能進教師工作台與看課程內容，但批改／點名才是核心；不能改教材結構、發成績
  ta: [
    'announcements.view',
    'courses.view',
    'courses.catalog',
    'courses.grade',
    'courses.attendance',
    'campus.map',
    'campus.cafeteria',
    'campus.library',
    'campus.bus',
    'campus.lostfound',
    'groups.view',
    'groups.create',
    'messages.view',
    'messages.send',
    'profile.view',
    'profile.edit',
    'achievements.view',
  ],
  // 社團幹部：學生基礎權限 + 自家社團 group 管理 + 發社團公告
  club_officer: [
    'announcements.view',
    'announcements.create',
    'announcements.edit',
    'courses.view',
    'courses.catalog',
    'campus.map',
    'campus.cafeteria',
    'campus.library',
    'campus.bus',
    'campus.lostfound',
    'groups.view',
    'groups.create',
    'groups.manage',
    'messages.view',
    'messages.send',
    'profile.view',
    'profile.edit',
    'achievements.view',
  ],
  // 校友：只能瀏覽公開資訊，不能加入社團、不能借書、不能下單
  alumni: [
    'announcements.view',
    'campus.map',
    'campus.bus',
    'campus.lostfound',
    'messages.view',
    'profile.view',
    'profile.edit',
  ],
  // 訪客：未登入身分，僅公開資訊（但保留 profile.view，避免 Today header / Drawer 直接 crash）
  guest: [
    'announcements.view',
    'campus.map',
    'campus.bus',
    'campus.cafeteria',
    'profile.view',
  ],
};

export function getPermissions(role: AppRole): readonly Permission[] {
  return ROLE_PERMISSIONS[getRoleGroup(role)];
}

export function hasPermission(role: AppRole, permission: Permission): boolean {
  return getPermissions(role).includes(permission);
}

export function hasAnyPermission(role: AppRole, permissions: Permission[]): boolean {
  const userPerms = getPermissions(role);
  return permissions.some((p) => userPerms.includes(p));
}

export function hasAllPermissions(role: AppRole, permissions: Permission[]): boolean {
  const userPerms = getPermissions(role);
  return permissions.every((p) => userPerms.includes(p));
}

import { PRIMARY_DESTINATIONS } from '@campus/shared/src/primaryDestinations';
import type { GeneratedButtonIconId } from '../ui/generatedButtonIcons';

// Tab configuration per role group
export type TabConfig = {
  key: string;
  label: string;
  /** 單一語意資產；焦點狀態以透明度區分 */
  icon: GeneratedButtonIconId;
};

/**
 * 共用入口；交流由 tabsWithMessages 插入，保留各角色既有可見範圍。
 */
const PRIMARY_TAB_ICONS: Record<
  (typeof PRIMARY_DESTINATIONS)[number]['id'],
  GeneratedButtonIconId
> = {
  today: 'ic_tab_today',
  study: 'ic_tab_study',
  life: 'ic_tab_campus',
  connect: 'ic_tab_messages',
  me: 'ic_profile',
};
export const UNIFIED_TABS: TabConfig[] = PRIMARY_DESTINATIONS.filter(
  (destination) => destination.id !== 'connect',
).map((destination) => ({
  key: destination.mobileTab,
  label: destination.label,
  icon: PRIMARY_TAB_ICONS[destination.id],
}));

export function getTabsForRole(role: AppRole): TabConfig[] {
  // 四個入口一樣，角色差異在 Tab 內部處理；店家的第二格是店務，不叫課務
  if (role === 'vendor') {
    return UNIFIED_TABS.map((tab) => (tab.key === '學習' ? { ...tab, label: '店家' } : tab));
  }
  return UNIFIED_TABS;
}

// Screen-level access control
export type ScreenName = string;

const PROTECTED_SCREENS: Record<ScreenName, Permission[]> = {
  AdminDashboard: ['admin.dashboard'],
  AdminCourseVerify: ['admin.course_verify'],
  AddCourse: ['courses.create'],
  /** 與 LearnStack GuardedAcademicOverview／成績／學業 AI 分頁對齊：需課程工作區 */
  AcademicOverview: ['courses.view'],
  Grades: ['courses.view'],
  AcademicInsights: ['courses.view'],
  CreditAuditStack: ['courses.view'],
  /** 選課助理：學生／教師為主；職員可走 AICourseAdvisor 僅在具 courses.catalog 時由畫面另行守門 */
  AICourseAdvisor: ['courses.catalog'],
  /** 與 LearnStack「學業總覽 / 課內成績簿」一致：學生需 courses.view；教師端另依 courses.grade 解鎖編修 */
  CourseGradebook: ['courses.view'],
  /** 課程工作區（與 LearnStack guardCourseView 對齊） */
  CourseHub: ['courses.view'],
  CourseModules: ['courses.view'],
  QuizCenter: ['courses.view'],
  /** 學生簽到／檢視出缺勤需 courses.view；教師操作點名需 courses.attendance */
  Attendance: ['courses.view', 'courses.attendance'],
  LearningAnalytics: ['admin.analytics', 'courses.manage'],
  /** 與 LearnStack GuardedTeacherGrading 對齊 */
  TeacherGrading: ['courses.grade', 'courses.manage'],
};

export function canAccessScreen(role: AppRole, screenName: ScreenName): boolean {
  const required = PROTECTED_SCREENS[screenName];
  if (!required) return true; // No restriction = open to all
  return hasAnyPermission(role, required);
}

// Get the initial route name based on role
// 新導航：所有角色都從「今天」開始；角色差異透過內容適配呈現
export function getInitialRoute(_role: AppRole): string {
  return 'Today';
}

// Role display names (Traditional Chinese)
export function getRoleDisplayName(role: AppRole): string {
  const names: Record<AppRole, string> = {
    student: '學生',
    teacher: '教師',
    professor: '教授',
    ta: '助教 TA',
    club_officer: '社團幹部',
    staff: '職員',
    department_head: '系所主管',
    principal: '系所主管',
    admin: '管理員',
    alumni: '校友',
    department: '系辦',
    school: '校方',
    vendor: '店家',
    guest: '訪客',
  };
  return names[role] ?? '使用者';
}

// Role badge color for UI
export function getRoleBadgeColor(role: AppRole): string {
  const colors: Record<RoleGroup, string> = {
    student: '#4A90D9',
    teacher: '#27AE60',
    ta: '#AF52DE',
    club_officer: '#34C759',
    staff: '#F39C12',
    department_head: '#FF9500',
    admin: '#E74C3C',
    alumni: '#8E8E93',
    guest: '#6E6E73',
  };
  return colors[getRoleGroup(role)];
}
