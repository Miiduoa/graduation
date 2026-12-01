import type { PreAuthStackParamList } from './preAuthTypes';

/** Primary services shared by the guest landing page and Explore. */
export const guestCampusServices = [
  { route: 'Map', title: '校園地圖', icon: 'map', keywords: '導航 教室 地點 map' },
  { route: 'Library', title: '圖書館', icon: 'library', keywords: '借書 館藏 自習 library' },
  { route: 'BusSchedule', title: '公車查詢', icon: 'bus', keywords: '交通 站牌 到站 校車 bus' },
] as const;

export const exploreCampusServices = [
  ...guestCampusServices,
  { route: '公告總覽', title: '公開公告', icon: 'megaphone', keywords: '校方公告 消息 新聞' },
  { route: '活動總覽', title: '校園活動', icon: 'calendar', keywords: '講座 活動報名 收藏' },
  { route: 'CourseCatalog', title: '課綱查詢', icon: 'book', keywords: '課程查詢 課程大綱 選課' },
  { route: 'SchoolInfo', title: '學校資訊', icon: 'school', keywords: '聯絡 總機 地址 官網' },
  { route: 'StudentCard', title: '數位學生證', icon: 'id-card', keywords: '身份 身分 驗證 學生證' },
  { route: 'Health', title: '校園健康', icon: 'medkit', keywords: '保健 諮商 就醫' },
  { route: 'Dormitory', title: '宿舍服務', icon: 'bed', keywords: '住宿 報修 入住' },
  { route: 'Career', title: '職涯資訊', icon: 'briefcase', keywords: '工作 就業 實習 工讀' },
  { route: 'PlatformLostFound', title: '失物招領', icon: 'search', keywords: '遺失 遺失物 拾獲 尋物' },
] as const satisfies readonly {
  route: keyof PreAuthStackParamList;
  title: string;
  icon: string;
  keywords: string;
}[];

const schoolRouteTitles: Partial<Record<keyof PreAuthStackParamList, string>> = {
  ...Object.fromEntries(exploreCampusServices.map((service) => [service.route, service.title])),
  LibraryCatalog: '館藏查詢',
  公告詳情: '公告詳情',
  活動詳情: '活動詳情',
  SSOLogin: '學校登入',
  NuniTimetableAssistant: '課表助理',
  PersonalImport: '匯入我的資料',
  PersonalTimetable: '我的課表',
  PersonalCalendar: '個人行事曆',
};

export function schoolRouteTitle(route: keyof PreAuthStackParamList): string {
  return schoolRouteTitles[route] ?? '校園服務';
}
