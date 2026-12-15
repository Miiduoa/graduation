import { ACADEMIC_LMS_SECTIONS, ACADEMIC_SECTIONS } from './academicSections';
import { isWebOnlineOrderingEnabled, ONLINE_ORDERING_OFF_TEXT } from './onlineOrdering';
import { ACCOUNT_TERMS, PLATFORM_ADMIN_LABEL } from '@campus/shared/src/accountWork';

export const SERVICE_CATEGORIES = [
  { id: 'study', label: '學習與課務' },
  { id: 'campus', label: '校園生活' },
  { id: 'connect', label: '消息與交流' },
  { id: 'account', label: '帳號與協助' },
] as const;

export type ServiceCategory = (typeof SERVICE_CATEGORIES)[number]['id'];

export const SERVICE_ACCESS = {
  public: '可直接瀏覽',
  device: '儲存在此裝置',
  platform: ACCOUNT_TERMS.platformAccount,
  tronclass: '需連接靜宜玩課雲帳號',
  school: 'TronClass 帳號',
  account: '依帳號查看',
  operator: '需平台管理權限',
} as const;

const academicLabel = (path: (typeof ACADEMIC_SECTIONS)[number]['path']) =>
  ACADEMIC_SECTIONS.find((section) => section.path === path)!.label;

const lmsLabel = (path: (typeof ACADEMIC_LMS_SECTIONS)[number]['path']) =>
  ACADEMIC_LMS_SECTIONS.find((section) => section.path === path)!.label;

export const TRONCLASS_WORKSPACE_SERVICE = {
  name: '玩課雲課程',
  text: '查看本人課程、作業與繳交紀錄，閱讀公告、下載教材',
  href: '/tronclass',
  access: 'tronclass',
  keywords: 'TronClass WOW Class 玩課雲作業 玩課雲課程 LMS 校方作業與教材 截止 草稿',
  category: 'study',
} as const;

export type CampusService = {
  name: string;
  text: string;
  href: string;
  keywords: string;
  category: ServiceCategory;
  access: keyof typeof SERVICE_ACCESS;
  parentHref?: string;
  note?: string;
  /**
   * Role-only work (teacher review, school/platform admin). Kept out of the
   * default directory browse so students are not led into empty workbenches;
   * an explicit search still finds it for the people who do that work.
   */
  audience?: 'teacher' | 'school' | 'operator';
};

export const CAMPUS_SERVICES = [
  {
    name: '數位學生證',
    text: '開啟學生證卡面、出示學號與查找校方證件',
    href: '/student-card',
    access: 'account',
    keywords: '學生證 數位證件 證件 學號 student id card',
    category: 'account',
  },
  {
    name: academicLabel('/calendar'),
    text: '新增、編輯與查看自己的活動、考試與行程',
    href: '/calendar',
    access: 'device',
    keywords: '行事曆 活動 考試 日期 calendar 個人行事曆',
    category: 'study',
  },
  {
    name: '匯入我的資料',
    text: '從截圖、文字或檔案整理課表、成績與行程',
    href: '/import',
    access: 'public',
    keywords: '截圖 匯入 課表 成績 學分 活動 考試 行事曆 import',
    category: 'study',
  },
  {
    name: academicLabel('/timetable'),
    text: '查看、編輯與匯入本學期課表',
    href: '/timetable',
    access: 'public',
    keywords: '上課 行事曆 schedule 空堂 課務',
    category: 'study',
  },
  {
    name: '請假',
    text: '從課表選課、填寫假單、追蹤每門課的站內核閱結果',
    href: '/leave',
    access: 'school',
    keywords: '請假 假單 病假 事假 心理假 生理假 核假 缺課 absence leave',
    category: 'study',
  },
  {
    name: '申請進度',
    text: '查看請假、外宿申請與課務申訴的處理進度',
    href: '/requests',
    access: 'school',
    keywords: '申請 進度 請假紀錄 外宿 申訴 狀態 requests',
    category: 'study',
  },
  {
    name: '請假核閱',
    text: '授課教師依指派課程核閱請假，查看待辦與已處理紀錄',
    href: '/leave/review',
    audience: 'teacher',
    note: '授課教師',
    access: 'school',
    keywords: '老師 教師 請假 核閱 審核 管理 approve',
    category: 'study',
  },
  {
    name: '課務申訴',
    text: '送出課務申訴，看老師處理到哪',
    href: '/appeals',
    access: 'school',
    keywords: '課程申訴 申訴 出缺席 成績 appeal',
    category: 'study',
  },
  {
    name: '授課工作台',
    text: '查看授課課程、批閱工作台與課務申訴審核',
    href: '/teacher',
    audience: 'teacher',
    note: '授課教師',
    access: 'school',
    keywords: '老師 教師 老師工作台 teacher',
    category: 'study',
  },
  {
    name: '課務申訴審核',
    text: '老師看自己課的學生申訴，核准或不核准；授課請到課程與作業',
    href: '/teacher/appeals',
    audience: 'teacher',
    note: '授課教師',
    access: 'school',
    keywords: '老師 教師 申訴 核准 teacher 課務申訴審核',
    category: 'study',
  },
  {
    name: academicLabel('/grades'),
    text: '查詢學校提供的學期成績；課堂評分回饋見次級入口',
    href: '/grades?tab=semester',
    access: 'school',
    keywords: '分數 學期 grade',
    category: 'study',
  },
  {
    name: '成績回饋',
    text: '一頁看各門課已評分、等待公布與缺交，點進去看老師評語和自己交的內容',
    href: '/grades?tab=feedback',
    access: 'platform',
    keywords: '成績 回饋 分數 評分 缺交 作業 測驗 評語 grade feedback 課業成績與回饋',
    category: 'study',
    parentHref: '/grades?tab=semester',
  },
  {
    name: academicLabel('/classroom'),
    text: '選擇學校課程或 nuni 課程，閱讀教材、處理作業與測驗',
    href: '/classroom',
    access: 'public',
    keywords: 'nuni 課程 教材 作業 測驗 繳交 作答 老師 回饋 邀請 classroom 課程空間 課務',
    category: 'study',
  },
  {
    name: '作業',
    text: '依截止時間查看學校與 nuni 課程待完成及已繳交的作業',
    href: '/classroom?workspace=tasks&task=all',
    access: 'platform',
    keywords: '作業 待繳 待完成 已繳交 截止 繳交 assignment homework',
    category: 'study',
    parentHref: '/classroom',
  },
  {
    name: '玩課雲課程',
    text: '查看靜宜玩課雲課程、作業、公告與教材',
    href: '/tronclass',
    access: 'platform',
    keywords: '連接 TronClass 玩課雲 WOW Class 綁定 靜宜 LMS',
    category: 'study',
    parentHref: '/classroom',
  },
  {
    name: 'TronClass 點名',
    text: '選擇校方課程並查看本人點名',
    href: '/tronclass?tab=attendance',
    access: 'platform',
    keywords: '點名 簽到 出席 數字點名 自主簽到 TronClass 玩課雲 WOW Class attendance',
    category: 'study',
    parentHref: '/classroom',
  },
  {
    name: '教材收藏',
    text: '開啟這台裝置上以目前帳號收藏的課程教材',
    href: '/classroom/material-bookmarks',
    note: '這台裝置',
    access: 'platform',
    keywords: '書籤 教材收藏 我的收藏 此裝置收藏 bookmark saved',
    category: 'study',
    parentHref: '/classroom',
  },
  {
    name: lmsLabel('/school-courses'),
    text: '開啟所選學校的學習平臺，查看課堂、教材與作業',
    href: '/school-courses',
    access: 'public',
    keywords:
      'WOW Class TronClass LMS 玩課雲 NTU COOL eLearn eeclass Moodle iLearning E3 iLearn 課程 教材 作業 老師',
    category: 'study',
    parentHref: '/classroom',
  },
  {
    name: lmsLabel('/school-lms'),
    text: '前往校方平臺查看作業、公告與教材；已連線的玩課雲課堂可直接查看截止時間',
    href: '/school-lms',
    access: 'public',
    keywords: '玩課雲作業 作業 截止 教材 公告 WOW Class TronClass 作業與教材',
    category: 'study',
    parentHref: '/classroom',
  },
  {
    name: academicLabel('/credit-planner'),
    text: '依修課紀錄與自訂目標整理學分',
    href: '/credit-planner',
    access: 'school',
    keywords: '畢業 學分 credit',
    category: 'study',
  },
  {
    name: '課程與群組',
    text: '開啟 TronClass 帳號的課程與群組，或使用邀請碼加入',
    href: '/groups',
    access: 'school',
    keywords: '作業 教材 教師 點名 course 群組',
    category: 'study',
    parentHref: '/classroom',
  },
  {
    name: '公告',
    text: '查詢校園公開公告',
    href: '/announcements',
    access: 'public',
    keywords: '消息 news',
    category: 'connect',
  },
  {
    name: '校園活動',
    text: '瀏覽校園公開活動與講座資訊',
    href: '/events',
    access: 'public',
    keywords: '活動 報名 講座 event',
    category: 'campus',
  },
  {
    name: '社團活動',
    text: '查看已加入的社團',
    href: '/clubs',
    access: 'school',
    keywords: '社團 club',
    category: 'campus',
  },
  {
    name: '校內通知',
    text: '查看本人收到的學校服務通知',
    href: '/messages?inbox=school',
    access: 'school',
    keywords: '提醒 notification',
    category: 'connect',
  },
  {
    name: '校內私訊',
    text: '接續已建立的 TronClass 帳號對話',
    href: '/dms?inbox=school',
    access: 'school',
    keywords: '聊天 message 私訊',
    category: 'connect',
  },
  {
    name: '跨校公開交流',
    text: `使用 ${ACCOUNT_TERMS.platformAccount}閱讀公開貼文，參與開放看板`,
    href: '/social',
    access: 'platform',
    keywords: 'Google 公開 跨校 貼文 社群 看板 social community',
    category: 'connect',
  },
  {
    name: '校園交流',
    text: '閱讀與分享校園話題',
    href: '/community',
    access: 'school',
    keywords: '貼文 社群 community',
    category: 'connect',
  },
  {
    name: '找人',
    text: '用找人代號加好友；對方開放分享後可查看課表',
    href: '/friends',
    access: 'school',
    keywords: '好友 朋友 空堂 friend',
    category: 'connect',
  },
  {
    name: '校園地圖',
    text: '查詢校內地點',
    href: '/map',
    access: 'public',
    keywords: '大樓 教室 位置 map',
    category: 'campus',
  },
  {
    name: '公車',
    text: '查詢路線與站牌',
    href: '/bus',
    access: 'public',
    keywords: '交通 搭車 車站 車班 時刻表 巴士 transit bus',
    category: 'campus',
  },
  {
    name: '點餐與取餐',
    text: '選餐點、查訂單、出示取餐憑證；餐廳菜單見次級入口',
    href: '/food',
    access: 'platform',
    keywords: '點餐 訂餐 訂單 取餐 外帶 food order pickup 餐廳 午餐 晚餐 早餐 學餐 吃飯 餐點',
    category: 'campus',
  },
  {
    name: '餐廳',
    text: '查看餐廳與菜單資料',
    href: '/cafeteria',
    access: 'public',
    keywords: '午餐 晚餐 早餐 訂餐 點餐 學餐 吃飯 餐點 food 食堂',
    category: 'campus',
    parentHref: '/food',
  },
  {
    name: 'App 餐廳訂單',
    text: '查看在 App 餐廳下的訂單、取餐號碼與店家接單進度',
    href: '/orders',
    access: 'school',
    keywords: '我的訂單 餐廳訂單 訂單紀錄 取餐號碼 orders',
    category: 'campus',
    parentHref: '/food',
  },
  {
    name: '宿舍',
    text: '自主管理宿舍備忘、設備問題、入住退宿清單與洗衣計時',
    href: '/dormitory',
    access: 'device',
    keywords: '宿舍 住宿 寢室 房間 床位 報修 維修 入住 退宿 洗衣 dormitory laundry',
    category: 'campus',
  },
  {
    name: '失物招領',
    text: '查看學校失物招領，登入後刊登與管理',
    href: '/lost-found',
    access: 'public',
    keywords: '失物 招領 遺失 拾獲 Google lost found',
    category: 'campus',
  },
  {
    name: '在 nuni 開店',
    text: '申請進駐，查看審核進度與授權門市',
    href: '/merchant/start',
    access: 'public',
    keywords: '店家 商家 合作 開店 進駐 申請 審核 merchant',
    category: 'account',
  },
  {
    name: '圖書館',
    text: '搜尋館藏，前往本人借閱帳號',
    href: '/library',
    access: 'public',
    keywords: '書籍 借書 續借 還書 找書 閱讀 館藏 預約書 book library',
    category: 'campus',
  },
  {
    name: '職涯',
    text: '查看職涯資訊、工讀申請與實習學分進度',
    href: '/career',
    access: 'public',
    keywords: '職涯 校內工讀 實習 學分 校園徵才 就業 工作 career internship',
    category: 'campus',
  },
  {
    name: '學校資訊',
    text: '查看官方聯絡電話、網站與名錄地址',
    href: '/school-info',
    access: 'public',
    keywords: '總機 官網 地址 名錄 聯絡 school info contact',
    category: 'campus',
  },
  {
    name: '問 nuni',
    text: '查詢課務與校園服務，接續待辦並確認安排',
    href: '/ai-assistant',
    access: 'account',
    keywords: 'AI agent 問答 助理 代辦 待辦 安排 課表 assistant',
    category: 'account',
  },
  {
    name: '支援',
    text: '目前提供的協助範圍與連絡信箱',
    href: '/support',
    access: 'public',
    keywords: '客服 幫助 support',
    category: 'account',
  },
  {
    name: '刪除帳號',
    text: '了解會刪掉與會留下的資料',
    href: '/account-deletion',
    access: 'account',
    keywords: '刪帳 隱私 deletion',
    category: 'account',
  },
  {
    name: '個人資料',
    text: '查看帳號資料與學校連線',
    href: '/profile',
    access: 'account',
    keywords: '姓名 學號 科系 profile 個人資料',
    category: 'account',
  },
  {
    name: '設定',
    text: '調整外觀、通知與個人資料',
    href: '/settings',
    access: 'public',
    keywords: '主題 帳號 個人資料 setting',
    category: 'account',
  },
  {
    name: '學校資格',
    text: '申請與查看各校資格，確認審核結果',
    href: '/classroom/account',
    access: 'platform',
    keywords: '多校 學籍 驗證 信箱 審核 學校 資格',
    category: 'account',
  },
  {
    name: PLATFORM_ADMIN_LABEL,
    text: '平台管理員處理學校接入、公開看板與跨校檢舉',
    href: '/admin',
    audience: 'operator',
    access: 'operator',
    keywords: '管理員 後台 admin 審核 檢舉 看板',
    category: 'account',
  },
  {
    name: '平台私訊',
    text: '以單次邀請碼建立對話，接續 nuni 帳號的訊息',
    href: '/dms?inbox=platform',
    access: 'platform',
    keywords: '平台 私訊 單次 邀請碼 聊天 message inbox',
    category: 'connect',
  },
  {
    name: '平台新訊息通知',
    text: '查看 nuni 帳號的未讀對話',
    href: '/messages?inbox=platform',
    access: 'platform',
    keywords: '平台 通知 未讀 訊息 notification',
    category: 'connect',
    parentHref: '/dms?inbox=platform',
  },
  {
    name: '店家申請',
    text: '填寫進駐資料與追蹤申請進度',
    href: '/merchant/apply',
    access: 'platform',
    keywords: '店家 進駐 申請 商家',
    category: 'account',
    parentHref: '/merchant/start',
  },
  {
    name: '門市工作區',
    text: '依授權門市完成開店設定與處理訂單',
    href: '/merchant/workspace?view=locations',
    access: 'platform',
    keywords: '店家 工作區 門市 多店 菜單 接單 訂單 營業',
    category: 'account',
    parentHref: '/merchant/start',
  },
  {
    name: '校方管理',
    text: '依校方授權核對學校資格與管理服務',
    href: '/school/admin',
    audience: 'school',
    access: 'platform',
    keywords: '學校 校方 管理 審核 身分 教職員 admin',
    category: 'account',
  },
  {
    name: '宿舍管理',
    text: '依宿舍管理資格處理報修、外宿與住戶資料',
    href: '/staff/dorm',
    access: 'school',
    keywords: '宿舍 舍監 管理 報修 外宿 審核 撤回',
    category: 'campus',
    parentHref: '/dormitory',
  },
  {
    name: '隱私與資料管理',
    text: '管理個人資料申請、必要儲存、通知與公開政策',
    href: '/privacy/manage',
    access: 'public',
    keywords: '隱私 資料 Cookie cookie 推播 退訂 條款',
    category: 'account',
  },
  {
    name: '個人資料申請',
    text: '準備查詢、複製、更正、停止利用或刪除申請信',
    href: '/privacy/requests',
    access: 'public',
    keywords: '個資 查詢 複本 更正 停止 刪除 隱私 申請',
    category: 'account',
    parentHref: '/privacy/manage',
  },
  {
    name: 'Cookie 設定',
    text: '查看必要儲存並重設告知紀錄',
    href: '/cookies',
    access: 'public',
    keywords: 'Cookie cookie 儲存 告知 紀錄 分析',
    category: 'account',
    parentHref: '/privacy/manage',
  },
  {
    name: '通知與退訂',
    text: '取消此瀏覽器推播與準備行銷退訂信',
    href: '/unsubscribe',
    access: 'public',
    keywords: '通知 行銷 退訂 推播 取消 unsubscribe',
    category: 'account',
    parentHref: '/privacy/manage',
  },
  {
    name: '刪除進度',
    text: '使用既有帳號刪除查詢碼查看進度',
    href: '/account-deletion/status',
    access: 'public',
    keywords: '刪除 進度 查詢碼 帳號 deletion',
    category: 'account',
    parentHref: '/privacy/manage',
  },
] satisfies readonly CampusService[];

/** Stable everyday entry points, shared by the compact menu and full directory. */
export const EVERYDAY_SERVICE_HREFS: Record<ServiceCategory, readonly string[]> = {
  study: ['/timetable', '/classroom', '/tronclass', '/calendar', '/import'],
  campus: ['/map', '/bus', '/food', '/dormitory'],
  connect: ['/announcements', '/messages?inbox=school', '/dms?inbox=school', '/social'],
  account: ['/profile', '/settings', '/ai-assistant', '/support'],
};

/** Keep every service reachable while showing a small, consistent first level. */
export function groupCampusServiceEntries<T extends CampusService>(
  services: readonly T[],
  category: ServiceCategory,
  compact = true,
) {
  if (!compact) return { primary: [...services], more: [] as T[] };
  const preferred = EVERYDAY_SERVICE_HREFS[category];
  const primary = preferred.flatMap((href) => services.filter((service) => service.href === href));
  const more = services.filter((service) => !preferred.includes(service.href));
  return { primary, more };
}

function isSecondary(service: CampusService) {
  return typeof service.parentHref === 'string' && service.parentHref.length > 0;
}

export type CampusLmsMode = boolean | 'tronclass';

/** Both legacy shortcuts referred to the school platform before direct integration. */
export function campusLmsServicePath(href: string, mode: CampusLmsMode) {
  return mode === 'tronclass' && (href === '/school-lms' || href === '/school-courses') ? '/tronclass' : href;
}

/** 含主入口與次級選項（供路由判斷、快捷意圖查找）。 */
export function flattenCampusServices(
  lmsMode: CampusLmsMode = false,
  tronClassConnectEnabled = false,
) {
  return CAMPUS_SERVICES.flatMap<CampusService>((service) => {
    if (service.href === '/school-lms') {
      if (lmsMode === 'tronclass') return [TRONCLASS_WORKSPACE_SERVICE];
      if (!lmsMode) return [];
    }
    if (service.href.split('?')[0] === '/tronclass') {
      // In workspace mode the school LMS entry already is /tronclass; its tabs stay reachable.
      if (service.href === '/tronclass' && lmsMode === 'tronclass') return [];
      if (!tronClassConnectEnabled && lmsMode !== 'tronclass') return [];
    }
    if (service.href === '/orders' && !isWebOnlineOrderingEnabled()) return [];
    if (lmsMode === 'tronclass' && service.href === '/school-courses') {
      return [{
        ...service,
        name: '校方課程清單',
        text: '查詢 TronClass 帳號的本期、即將開始及已結束課程',
        keywords: '課程目錄 歷史課程 已結束',
      }];
    }
    // 只有在沒有玩課雲工作區入口時，才將完整搜尋詞指向公開課程頁。
    if (service.href === '/school-courses' && !tronClassConnectEnabled) {
      return [{ ...service, keywords: `${service.keywords} 玩課雲課程` }];
    }
    return [service];
  });
}

export function presentCampusService<T extends { href: string; text: string; name?: string }>(
  service: T,
): T & { note?: string } {
  if (service.href === '/food' && !isWebOnlineOrderingEnabled()) {
    // name 維持「點餐與取餐」；關閉狀態只進次要說明（text／note），不縫進標籤。
    return { ...service, text: ONLINE_ORDERING_OFF_TEXT, note: ONLINE_ORDERING_OFF_TEXT };
  }
  return service;
}

/** Quiet directory badges: access is always visible; extra notes stay short. */
export function directoryServiceStatus(service: {
  href: string;
  access: keyof typeof SERVICE_ACCESS;
  text?: string;
  note?: string;
}): { access: string; notes: string[] } {
  const access = SERVICE_ACCESS[service.access];
  const notes: string[] = [];
  const extras = [service.note, service.href === '/lost-found' ? service.text : undefined];
  for (const extra of extras) {
    if (extra && extra !== access && !notes.includes(extra)) notes.push(extra);
  }
  return { access, notes };
}

export function visibleCampusServices(
  lmsMode: CampusLmsMode = false,
  tronClassConnectEnabled = false,
) {
  return flattenCampusServices(lmsMode, tronClassConnectEnabled);
}

/** 目錄預設只列主入口；有搜尋詞時才展開命中的次級選項。 */
export function directoryCampusServices(
  lmsMode: CampusLmsMode = false,
  tronClassConnectEnabled = false,
) {
  return flattenCampusServices(lmsMode, tronClassConnectEnabled).filter(
    (service) => !isSecondary(service) && !service.audience,
  );
}

/** 主入口底下的次級服務（瀏覽目錄時展開用）。 */
export function secondaryCampusServices(
  parentHref: string,
  lmsMode: CampusLmsMode = false,
  tronClassConnectEnabled = false,
) {
  return flattenCampusServices(lmsMode, tronClassConnectEnabled)
    .filter((service) => isSecondary(service) && service.parentHref === parentHref)
    .map(presentCampusService);
}

export function readCampusServiceFilters(params: URLSearchParams) {
  const category = params.get('category');
  return {
    query: (params.get('q') ?? '').slice(0, 100),
    category: SERVICE_CATEGORIES.some((item) => item.id === category)
      ? (category as ServiceCategory)
      : ('all' as const),
  };
}

export function writeCampusServiceFilters(
  params: URLSearchParams,
  query: string,
  category: ServiceCategory | 'all',
) {
  if (query) params.set('q', query);
  else params.delete('q');
  if (category === 'all') params.delete('category');
  else params.set('category', category);
}

export function countCampusSearchResults(
  matches: readonly CampusService[],
  browsing: boolean,
  lmsMode: CampusLmsMode,
  tronClassConnectEnabled = false,
) {
  if (!browsing) return matches.length;
  return matches.reduce(
    (count, service) =>
      count +
      1 +
      secondaryCampusServices(service.href, lmsMode, tronClassConnectEnabled).length,
    0,
  );
}

export function searchCampusServices(
  query: string,
  category: ServiceCategory | 'all' = 'all',
  lmsMode: CampusLmsMode = false,
  tronClassConnectEnabled = false,
  localizedTerms?: (service: CampusService) => string,
) {
  const normalized = query.normalize('NFKC').trim().toLocaleLowerCase('zh-TW');
  // 日常說法對照：學生打「午餐訂餐」「借書」「點名」要找得到服務，
  // 不能要求整串出現在關鍵字裡。展開成同義詞群，任一命中即可。
  const SYNONYMS: Record<string, string[]> = {
    午餐訂餐: ['午餐', '訂餐', '點餐'],
    訂餐: ['訂餐', '點餐', '午餐'],
    吃飯: ['午餐', '餐廳', '點餐'],
    用餐: ['午餐', '餐廳', '點餐'],
    借書: ['借書', '圖書館', '館藏'],
    還書: ['還書', '圖書館'],
    續借: ['續借', '圖書館'],
    點名: ['點名', '簽到', '出席'],
    簽到: ['簽到', '點名'],
    課表: ['課表', '上課', '行事曆'],
    成績: ['成績', '分數'],
    公告: ['公告', '消息'],
    請假: ['請假', '假單'],
  };
  // 只認表內自己的詞；constructor、__proto__ 這類輸入不能取到物件原型上的值。
  const expanded = Object.hasOwn(SYNONYMS, normalized) ? SYNONYMS[normalized] : undefined;
  const terms = expanded ?? normalized.split(/\s+/).filter(Boolean);
  const all = flattenCampusServices(lmsMode, tronClassConnectEnabled);
  const pool = terms.length ? all : directoryCampusServices(lmsMode, tronClassConnectEnabled);
  const matches = pool.map(presentCampusService).filter((service) => {
    const childText = terms.length
      ? ''
      : all
          .filter((item) => 'parentHref' in item && item.parentHref === service.href)
          .map((item) => `${item.name} ${item.text} ${item.keywords}`)
          .join(' ');
    const content =
      `${service.name} ${service.text} ${service.keywords} ${childText} ${'note' in service && service.note ? service.note : ''} ${localizedTerms?.(service) ?? ''}`
        .normalize('NFKC')
        .toLocaleLowerCase('zh-TW');
    return (
      (category === 'all' || service.category === category) &&
      (expanded ? terms.some((term) => content.includes(term)) : terms.every((term) => content.includes(term)))
    );
  });
  if (!terms.length) return matches;

  // Rank against the typed query. Synonym expansion is only for recall, so
  // 「課表」 still prefers the service named 課表 over 行事曆 in its keywords.
  const rankTerms = expanded ? [normalized] : terms;
  const phrase = rankTerms.join(' ');
  const relevance = (service: CampusService) => {
    const name = service.name.normalize('NFKC').toLocaleLowerCase('zh-TW');
    if (name === phrase) return 4;
    if (name.startsWith(phrase)) return 3;
    if (rankTerms.every((term) => name.includes(term))) return 2;
    const keywords = service.keywords.normalize('NFKC').toLocaleLowerCase('zh-TW');
    return rankTerms.every((term) => keywords.includes(term)) ? 1 : 0;
  };
  return matches.sort((first, second) => relevance(second) - relevance(first));
}

type ServiceSignInOptions = { loading: boolean; error?: boolean; studentId: boolean; campusAccountLogin?: boolean };

export function serviceAccessConditions(
  service: { access: keyof typeof SERVICE_ACCESS; note?: string },
  options?: ServiceSignInOptions,
): string[] {
  const conditions = service.note ? [service.note] : [];
  if (service.access !== 'public') {
    const label = options
      ? serviceAccessLabel(service.access, options)
      : SERVICE_ACCESS[service.access];
    if (!conditions.includes(label)) conditions.push(label);
  }
  return conditions;
}

export function serviceAccessLabel(
  access: keyof typeof SERVICE_ACCESS,
  options: ServiceSignInOptions,
) {
  if (access !== 'school') return SERVICE_ACCESS[access];
  if (options.loading) return 'TronClass 帳號 · 正在確認登入方式';
  if (options.error) return 'TronClass 帳號 · 暫時無法確認登入方式';
  return options.studentId || options.campusAccountLogin ? 'TronClass 帳號' : 'TronClass 帳號 · 尚未開放登入';
}

export function serviceContextSearch(params: URLSearchParams) {
  const context = new URLSearchParams();
  for (const key of ['school', 'schoolId', 'campus']) {
    const value = params.get(key);
    if (value) context.set(key, value);
  }
  return context.size ? `?${context}` : '';
}
