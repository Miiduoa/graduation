import type { ResolvedDashboardRole } from './dashboardRole';

export type RoleWorkspaceAction = {
  label: string;
  route: string;
  params?: { initialSegment: 'mine' };
};

type RoleWorkspaceFlow = {
  title: string;
  primary: RoleWorkspaceAction;
  next: RoleWorkspaceAction[];
};

const announcements: RoleWorkspaceAction = {
  label: '查看校方公告',
  route: '公告總覽',
};
const events: RoleWorkspaceAction = {
  label: '查看校園活動',
  route: '活動總覽',
};
const schoolContacts: RoleWorkspaceAction = { label: '校方聯絡窗口', route: 'SchoolInfo' };
const courseCatalog: RoleWorkspaceAction = { label: '查詢開課與課綱', route: 'CourseCatalog' };
const schoolManagement: RoleWorkspaceAction = { label: '管理公告與活動', route: 'AdminDashboard' };
const campusServices: RoleWorkspaceAction = { label: '開啟校園服務', route: 'CampusHome' };

const teaching: RoleWorkspaceAction = {
  label: '查看教學待辦',
  route: 'TeachingHub',
};

/** Navigation recommendations only. Each destination retains its own authorization. */
export function roleWorkspaceFlow(
  role: ResolvedDashboardRole,
  profileRole: string | null | undefined,
  canManageContent: boolean,
): RoleWorkspaceFlow {
  switch (role) {
    case 'ta':
      return {
        title: '助教工作',
        primary: teaching,
        next: [
          { label: '我的課表', route: 'PersonalTimetable' },
          { label: '課程群組', route: 'Groups' },
        ],
      };
    case 'club_officer':
      return {
        title: '社團與課務',
        primary: { label: '我的社團', route: 'Clubs', params: { initialSegment: 'mine' } },
        next: [
          { label: '處理我的課務', route: 'LearnHome' },
          events,
        ],
      };
    case 'department': {
      const principal = profileRole === 'principal';
      const usualTask = principal ? announcements : courseCatalog;
      const next = principal ? [schoolContacts, events] : [schoolContacts, announcements];
      if (profileRole === 'department_head') next.push(teaching);
      return {
        title: principal ? '校務工作' : '系所工作',
        primary: canManageContent ? schoolManagement : usualTask,
        next: canManageContent ? [usualTask, ...next] : next,
      };
    }
    case 'admin':
      return {
        title: canManageContent ? '校園管理' : '校務服務',
        primary: canManageContent ? schoolManagement : campusServices,
        next: [teaching, announcements],
      };
    case 'staff':
      return {
        title: '校務服務',
        primary: canManageContent ? schoolManagement : campusServices,
        next: [announcements, schoolContacts],
      };
    case 'alumni':
      return {
        title: '校友生活',
        primary: events,
        next: [announcements, { label: '校園交流', route: 'CampusSocialScreen' }],
      };
    default:
      return {
        title: '探索校園',
        primary: announcements,
        next: [events, { label: '認識這所學校', route: 'SchoolInfo' }],
      };
  }
}

export const ROLE_DAILY_ACTIONS: RoleWorkspaceAction[] = [
  { label: '校園生活', route: 'CampusHome' },
  { label: '我的帳號與設定', route: 'MeHome' },
];
