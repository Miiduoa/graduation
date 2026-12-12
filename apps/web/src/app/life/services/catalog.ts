import { isProvidenceSchoolId } from '@campus/shared/src/schoolIds';

export const groups = [
  { id: 'daily', name: '餐飲與住宿' },
  { id: 'resources', name: '校園資源' },
  { id: 'travel', name: '出行與設施' },
] as const;

type Group = (typeof groups)[number]['id'];
export type CampusEntry = {
  name: string;
  path: string;
  terms: string;
  group?: Group;
  providenceOnly?: boolean;
};

// Ungrouped destinations still participate in the campus service search.
const entries: readonly CampusEntry[] = [
  { group: 'daily', name: '宿舍', path: '/dormitory', terms: '住宿 寢室 洗衣 報修 外宿' },
  {
    group: 'daily',
    name: '我的校園餐廳訂單',
    path: '/orders?source=campus',
    terms: '我的訂單 取餐號碼 校園餐廳訂單',
  },
  { group: 'daily', name: '站內點餐', path: '/food', terms: '餐點 菜單 站內訂單 平台訂單 餐飲' },
  { group: 'daily', name: '校園錢包', path: '/wallet', terms: '支付 付款 餘額 交易紀錄' },
  { group: 'resources', name: '校方公告', path: '/announcements', terms: '通知 消息 新聞' },
  { group: 'resources', name: '校園活動', path: '/events', terms: '活動 報名 講座' },
  { group: 'resources', name: '失物招領', path: '/lost-found', terms: '撿到 遺失 拾獲' },
  { group: 'resources', name: '社團', path: '/clubs', terms: '入社 學會 社課' },
  { group: 'resources', name: '職涯', path: '/career', terms: '工讀 實習 求職 就業' },
  {
    group: 'resources',
    name: '學校資訊',
    path: '/school-info',
    terms: '總機 官網 聯絡電話 校園資訊',
  },
  { group: 'resources', name: '健康', path: '/health', terms: '衛生 保健 輔導 諮商' },
  { group: 'resources', name: '列印', path: '/print', terms: '文件 影印 印表機 PDF' },
  { name: '校園公車', path: '/bus/registered', terms: '搭公車 校車 站牌 到站 bus' },
  {
    group: 'travel',
    name: '路線規劃',
    path: '/map?planner=1',
    terms: '地圖 導航 怎麼走 建築 教室',
  },
  {
    group: 'travel',
    name: '台中交通',
    path: '/bus',
    terms: '臺中 公車 站牌 市公車 transit bus',
    providenceOnly: true,
  },
  {
    group: 'travel',
    name: '無障礙設施',
    path: '/map/accessibility',
    terms: '電梯 坡道 自動門 輪椅',
  },
  { name: '圖書館', path: '/library', terms: '借書 還書 自習 館藏 library' },
  { name: '附近餐廳', path: '/cafeteria', terms: '食堂 吃飯 美食 餐飲 菜單' },
];

export function campusEntries(schoolId: string | null, group: Group | undefined, query: string) {
  const terms = query.normalize('NFKC').trim().toLocaleLowerCase().split(/\s+/u);
  return entries.filter((entry) => {
    if (group && group !== entry.group) return false;
    if (entry.providenceOnly && !isProvidenceSchoolId(schoolId)) return false;
    const searchable = (entry.name + ' ' + entry.terms).toLocaleLowerCase();
    return terms.every((term) => searchable.includes(term));
  });
}
