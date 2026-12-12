import type { AssistantServiceId } from './assistantServices';
import type { AssistantWorkContext } from './assistantRoleWorkflows';

/** Discovery describes a useful starting point. It neither grants a role nor
 * executes a request; destinations retain their own identity and access checks. */
export const ASSISTANT_EXPERIENCE_CATEGORIES = [
  { id: 'plan', label: '安排一天', description: '從課表與待辦開始，留出自己的時間。' },
  { id: 'study', label: '處理課業', description: '找到課程、作業與接下來要準備的事。' },
  { id: 'campus', label: '探索校園', description: '查地點、找資源，安排課堂以外的生活。' },
  { id: 'connect', label: '參與交流', description: '接住校園消息，找到一起參與的人。' },
  { id: 'work', label: '進入工作', description: '從自己的授課、門市或管理工作開始。' },
] as const;

export type AssistantExperienceCategory = (typeof ASSISTANT_EXPERIENCE_CATEGORIES)[number]['id'];
export type AssistantExperience = {
  readonly id: string;
  readonly title: string;
  readonly description: string;
  readonly category: AssistantExperienceCategory;
  readonly workContext: AssistantWorkContext | 'all';
  /** An existing supported question, copied into a draft only. */
  readonly prompt: string;
  readonly serviceId: AssistantServiceId;
  readonly keywords: string;
};

export const ASSISTANT_EXPERIENCES: readonly AssistantExperience[] = [
  {
    id: 'next-class', title: '下一堂課的教室與時間',
    description: '查這堂課幾點開始、在哪間教室上課。',
    category: 'plan', workContext: 'student',
    prompt: '下一堂課在哪，幾點', serviceId: 'timetable', keywords: '課表 教室 timetable next class schedule',
  },
  {
    id: 'study-evening', title: '安排今晚的作業時間',
    description: '選好時段後，可以加入個人行事曆。',
    category: 'plan', workContext: 'student',
    prompt: '幫我排今晚寫作業', serviceId: 'calendar', keywords: '作業 讀書 規劃 行事曆 study plan homework calendar',
  },
  {
    id: 'coursework-week', title: '這週要交的作業',
    description: '按期限查看作業，再回到各課程繳交。',
    category: 'study', workContext: 'student',
    prompt: '這禮拜有什麼要交的', serviceId: 'classroom', keywords: '作業 截止 教材 課程 assignment deadline coursework',
  },
  {
    id: 'library', title: '查圖書館館藏',
    description: '開啟學校的館藏目錄，查書名和在架狀態。',
    category: 'study', workContext: 'all',
    prompt: '查圖書館館藏入口', serviceId: 'library', keywords: '圖書館 館藏 書 library books resources',
  },
  {
    id: 'campus-map', title: '找校園地點',
    description: '在目前校園的地圖上找教室、場館與辦公室。',
    category: 'campus', workContext: 'all',
    prompt: '開啟校園地圖', serviceId: 'map', keywords: '地點 校園 地圖 map navigation location',
  },
  {
    id: 'lunch', title: '看午餐菜單',
    description: '查看校園餐廳、菜單與營業資訊。',
    category: 'campus', workContext: 'all',
    prompt: '中午吃什麼', serviceId: 'cafeteria', keywords: '餐廳 午餐 菜單 food lunch cafeteria',
  },
  {
    id: 'campus-bus', title: '查公車到站時間',
    description: '選路線和站牌，查看到站資訊。',
    category: 'campus', workContext: 'all',
    prompt: '查公車', serviceId: 'bus', keywords: '交通 公車 站牌 bus transit travel',
  },
  {
    id: 'campus-events', title: '查近期活動',
    description: '查看活動日期、地點與報名方式。',
    category: 'connect', workContext: 'all',
    prompt: '查近期活動', serviceId: 'events', keywords: '活動 講座 報名 events join campus',
  },
  {
    id: 'campus-announcements', title: '讀校園公告',
    description: '閱讀校園消息，查看原始公告。',
    category: 'connect', workContext: 'all',
    prompt: '查校園公告', serviceId: 'announcements', keywords: '公告 消息 通知 announcements news updates',
  },
  {
    id: 'public-community', title: '看跨校公開話題',
    description: '瀏覽公開討論，依帳號權限參與。',
    category: 'connect', workContext: 'all',
    prompt: '查公開交流', serviceId: 'public-social', keywords: '社群 交流 貼文 community social connect',
  },
  {
    id: 'teaching-overview', title: '查看授課進度',
    description: '從授課概況回到課程，處理作業與測驗。',
    category: 'work', workContext: 'teacher',
    prompt: '查我的授課概況', serviceId: 'classroom', keywords: '教師 老師 授課 批改 teacher teaching classroom',
  },
  {
    id: 'teaching-preparation', title: '安排備課時段',
    description: '核對授課安排與備課時間，再加入個人行事曆。',
    category: 'plan', workContext: 'teacher',
    prompt: '查我的授課概況，安排明天下午一小時備課', serviceId: 'calendar', keywords: '老師 教師 備課 教案 teacher preparation calendar',
  },
  {
    id: 'merchant-overview', title: '查看門市營運',
    description: '查看已授權門市的營運概況。',
    category: 'work', workContext: 'merchant',
    prompt: '查我的門市營運概況', serviceId: 'merchant', keywords: '店家 商家 門市 訂單 merchant shop orders',
  },
  {
    id: 'merchant-campus', title: '對照門市與校園活動',
    description: '查看門市營運和近期活動，安排當班工作。',
    category: 'work', workContext: 'merchant',
    prompt: '查我的門市營運概況，查近期活動', serviceId: 'merchant', keywords: '商家 店家 活動 營運 merchant events operations',
  },
  {
    id: 'club-events', title: '查社團與近期活動',
    description: '查看自己的社團、活動時間及管理入口。',
    category: 'work', workContext: 'club',
    prompt: '查我的社團，查近期活動', serviceId: 'clubs', keywords: '社團 幹部 活動 club events',
  },
  {
    id: 'club-planning', title: '安排社團籌備時段',
    description: '確認籌備時間後，加入個人行事曆。',
    category: 'plan', workContext: 'club',
    prompt: '安排明天下午一小時社團籌備', serviceId: 'calendar', keywords: '社團 籌備 行程 club planning calendar',
  },
  {
    id: 'staff-information', title: '查校務公告與聯絡電話',
    description: '查找學校公告與承辦單位的聯絡方式。',
    category: 'work', workContext: 'staff',
    prompt: '查校園公告，查學校電話', serviceId: 'school-info', keywords: '行政 校務 職員 聯絡 電話 staff office contact',
  },
  {
    id: 'platform-services', title: '查看平台公開服務',
    description: '查學校資訊與跨校公開話題。',
    category: 'work', workContext: 'operator',
    prompt: '查學校資訊，查公開交流', serviceId: 'admin', keywords: '平台 管理 管理員 platform operator admin',
  },
];

export function filterAssistantExperiences({
  category = 'all', workContext = 'all', query = '', localizedTitle,
}: {
  category?: AssistantExperienceCategory | 'all';
  workContext?: AssistantWorkContext | 'all';
  query?: string;
  localizedTitle?: (title: string) => string;
} = {}): readonly AssistantExperience[] {
  const terms = query.normalize('NFKC').trim().toLocaleLowerCase().split(/\s+/u).filter(Boolean);
  return ASSISTANT_EXPERIENCES.filter((experience) => {
    if (category !== 'all' && experience.category !== category) return false;
    if (workContext !== 'all' && experience.workContext !== 'all' && experience.workContext !== workContext) return false;
    const text = `${experience.title} ${experience.description} ${experience.prompt} ${experience.keywords} ${localizedTitle?.(experience.title) ?? ''}`
      .normalize('NFKC').toLocaleLowerCase();
    return terms.every((term) => text.includes(term));
  });
}
