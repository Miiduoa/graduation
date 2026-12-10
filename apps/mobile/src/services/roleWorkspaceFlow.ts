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
const teaching: RoleWorkspaceAction = {
  label: '查看教學待辦',
  route: 'TeachingHub',
};

/** Navigation recommendations only. Each destination retains its own authorization. */
export function roleWorkspaceFlow(role: ResolvedDashboardRole): RoleWorkspaceFlow {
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
    case 'department':
      return {
        title: '系所工作',
        primary: teaching,
        next: [announcements, { label: '校方聯絡窗口', route: 'SchoolInfo' }],
      };
    case 'admin':
      return {
        title: '校園管理',
        primary: { label: '管理公告與活動', route: 'AdminDashboard' },
        next: [teaching, announcements],
      };
    case 'staff':
      return {
        title: '校務服務',
        primary: { label: '開啟校園服務', route: 'CampusHome' },
        next: [announcements, { label: '校方聯絡窗口', route: 'SchoolInfo' }],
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
