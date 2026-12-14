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

/**
 * 校園分頁（Figma M26）的 10 個服務方塊，依序排列。`routes` 依序取第一個已註冊的路由
 * （學校殼層與訪客殼層的路由名稱不同）；都沒有註冊時隱藏方塊。
 */
export const campusHomeServices = [
  { id: 'map', title: '地圖', icon: 'map-outline', routes: ['MapV2', 'Map'], keywords: '校園地圖 導航 教室 地點 map' },
  { id: 'bus', title: '公車', icon: 'bus-outline', routes: ['BusSchedule', 'BusV2'], keywords: '校園公車 交通 站牌 到站 校車 bus' },
  { id: 'food', title: '附近餐廳', icon: 'restaurant-outline', routes: ['餐廳總覽'], keywords: '餐廳 吃 菜單 點餐 訂餐 午餐 晚餐 早餐 學餐 吃飯 餐飲' },
  { id: 'library', title: '圖書館', icon: 'library-outline', routes: ['Library'], keywords: '借書 館藏 自習 library' },
  { id: 'dorm', title: '宿舍', icon: 'home-outline', routes: ['Dormitory'], keywords: '宿舍服務 住宿 報修 入住 外宿 洗衣' },
  { id: 'lost-found', title: '失物招領', icon: 'bag-handle-outline', routes: ['LostFound', 'PlatformLostFound'], keywords: '遺失 遺失物 拾獲 尋物' },
  { id: 'events', title: '校園活動', icon: 'calendar-outline', routes: ['活動總覽'], keywords: '活動 講座 活動報名 收藏' },
  { id: 'clubs', title: '社團', icon: 'people-outline', routes: ['Clubs'], keywords: '社團 學會 招新 社課' },
  { id: 'career', title: '職涯與實習', icon: 'briefcase-outline', routes: ['Career'], keywords: '職涯資訊 工作 就業 實習 工讀' },
  { id: 'school-info', title: '學校資訊', icon: 'document-text-outline', routes: ['SchoolInfo'], keywords: '聯絡 總機 地址 官網' },
] as const;

export type CampusHomeService = (typeof campusHomeServices)[number];

const schoolRouteTitles: Partial<Record<keyof PreAuthStackParamList, string>> = {
  ...Object.fromEntries(exploreCampusServices.map((service) => [service.route, service.title])),
  LibraryCatalog: '館藏查詢',
  公告詳情: '公告詳情',
  活動詳情: '活動詳情',
  SSOLogin: '學校登入',
  NuniTimetableAssistant: '問 nuni',
  PersonalImport: '匯入我的資料',
  PersonalTimetable: '我的課表',
  PersonalCalendar: '個人行事曆',
};

export function schoolRouteTitle(route: keyof PreAuthStackParamList): string {
  return schoolRouteTitles[route] ?? '校園服務';
}
