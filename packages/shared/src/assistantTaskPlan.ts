import {
  ASSISTANT_SERVICES,
  getAssistantService,
  type AssistantServiceId,
} from './assistantServices';

export type AssistantTaskStatus = 'completed' | 'ready' | 'partial' | 'blocked' | 'handoff';

/** Display evidence only. Neither a status nor a card ID grants permission to execute. */
export type AssistantTaskStep = {
  id: string;
  label: string;
  serviceId: AssistantServiceId;
  dependsOn: string[];
  status: AssistantTaskStatus;
  summary: string;
  cardIds?: string[];
  href?: string;
};

export type AssistantTaskPlan = { version: 1; steps: AssistantTaskStep[] };

export type AssistantServiceCapabilityMode = 'read' | 'prepare' | 'handoff';
export type AssistantServiceCapability = {
  readonly serviceId: AssistantServiceId;
  readonly modes: readonly AssistantServiceCapabilityMode[];
  readonly summary: string;
  readonly tools: readonly string[];
};

type CapabilityDescription = Omit<AssistantServiceCapability, 'serviceId'>;
const handoff = (summary: string): CapabilityDescription => ({
  modes: ['handoff'], summary, tools: ['list_campus_services', 'propose_open_page'],
});

/**
 * Web V2's connected readers and proposal tools, not the capabilities of every
 * backend or the current account. Runtime permissions and source availability
 * must still be checked by the original tool. A prepared action is not a write.
 */
const capabilityDescriptions = {
  today: {
    modes: ['read', 'prepare'],
    summary: '可查今天的課表、個人行程與課程待辦，並準備待確認的讀書行程。',
    tools: ['get_today_context', 'get_day_overview', 'get_due_work', 'propose_study_plan'],
  },
  timetable: {
    modes: ['read'],
    summary: '可查目前帳號已同步的課表並核對課間空堂；不會代替校方選課。',
    tools: ['get_schedule', 'find_free_time'],
  },
  classroom: {
    modes: ['read', 'prepare'],
    summary: '可查本人有權限的 nuni 課程、作業、測驗與教材，並準備讀書行程；教師可核對負責課程的收件數、首次待批與重繳待複閱份數，再安排個人批改時間。',
    tools: ['list_courses', 'get_course_work', 'get_due_work', 'get_materials', 'propose_study_plan', 'get_teaching_overview'],
  },
  assignments: {
    modes: ['read'],
    summary: '可依截止時間查本人有權限的 nuni 與已授權 TronClass 作業，區分已交、未交與未確認；選定作業後可準備內容並依開放能力確認繳交。',
    tools: ['get_due_work', 'get_course_work'],
  },
  tronclass: {
    modes: ['read'],
    summary: '可依本人已開啟的 TronClass 讀取權限查詢靜宜課程、跨課作業、公告與教材，保留各來源的未讀取或不完整狀態。',
    tools: ['get_tronclass', 'get_due_work'],
  },
  'tronclass-attendance': handoff('可開啟 TronClass 點名頁；課程選擇、狀態查詢與簽到仍由本人在原頁完成，本助理不會代查或代送。'),
  'material-bookmarks': handoff('可開啟教材收藏；本助理尚未讀取裝置收藏或代替收藏。'),
  calendar: {
    modes: ['read', 'prepare'],
    summary: '可查個人行程、核對空堂並準備新增行程；仍需確認與讀回，才算建立完成。',
    tools: ['get_calendar', 'find_free_time', 'propose_personal_event'],
  },
  grades: handoff('可開啟學期成績頁；校方成績尚未接入本助理的資料查詢。'),
  'grade-feedback': handoff('可開啟課程成績回饋；本助理尚未讀取老師評語或評分。'),
  credits: {
    modes: ['read'],
    summary: '可查已保存的個人匯入學業紀錄；不計算正式採計、GPA 或畢業資格，學分規劃需回原頁核對。',
    tools: ['get_imported_academics'],
  },
  import: {
    modes: ['read'],
    summary: '可查已保存的匯入學業紀錄；新增或更改匯入資料需到匯入頁核對。',
    tools: ['get_imported_academics'],
  },
  'school-courses': {
    modes: ['read', 'handoff'],
    summary: '可查清大、暨大的已接通公開開課資料，保留校名、關鍵字、星期與學分條件；其他校園保留入口，匯入課表與正式選課仍須在原流程核對。',
    tools: ['get_public_courses', 'list_campus_services', 'propose_open_page'],
  },
  'school-lms': handoff('可開啟校方作業與教材入口；本助理尚未接通校方作業繳交。'),
  attendance: handoff('可開啟課程的點名與出席入口；本助理尚未代查或代送點名。'),
  announcements: {
    modes: ['read'],
    summary: '可讀取所選校園目前公開學生公告牆的標題、摘要與原文來源；保留來源異常、缺漏與非完整歷史範圍。',
    tools: ['get_campus_announcements'],
  },
  events: {
    modes: ['read', 'prepare'],
    summary: '可讀取所選校園公開活動；明確選取後重新核對完整且尚未開始的活動時間，準備待確認的個人行程卡。資料分頁或缺漏會標示，建立行程不代表活動報名。',
    tools: ['get_campus_events', 'propose_personal_event'],
  },
  library: {
    modes: ['read', 'handoff'],
    summary: '可查所選學校圖書館的官方名稱、公開館藏目錄網址與已列出的官網、開館資訊頁；不查書目、館藏狀態、借閱紀錄、實際開館時間，也不能續借或預約座位，需要時可開啟圖書館服務。',
    tools: ['get_library_catalog', 'list_campus_services', 'propose_open_page'],
  },
  map: {
    modes: ['read'],
    summary: '可查所選校園的地點、已有來源的樓層與設施，並由下一堂課的教室接續查位置；同名、缺漏及預載資料會分別標示，路線需在地圖核對。',
    tools: ['get_campus_map'],
  },
  bus: {
    modes: ['read'],
    summary: '可查所選校園的站點與到站資料；保留來源失敗、即時或表定狀態。',
    tools: ['get_transit'],
  },
  'school-info': {
    modes: ['read'],
    summary: '可查所選學校的官方校名、地址、總機與網站，附教育部公開資料快照日期及來源；系所聯絡方式與即時服務狀態需另行核對。',
    tools: ['get_school_info'],
  },
  career: handoff('可開啟職涯服務頁；本助理尚未代查工讀申請或實習學分進度，申請與承辦操作仍由原頁確認。'),
  'student-card': handoff('可開啟本人的學生證頁；本助理不會變更校籍、出示憑證或感應門禁。'),
  cafeteria: {
    modes: ['read'],
    summary: '可查餐廳與已提供的菜單資料；實際下單由點餐流程另行確認。',
    tools: ['get_dining', 'get_food_locations', 'get_food_menu'],
  },
  food: {
    modes: ['read', 'prepare'],
    summary: '可查可用店家、菜單與本人訂單，準備餐點提議；入口或購物車備妥不代表已下單或付款。',
    tools: ['get_food_locations', 'get_food_menu', 'list_food_orders', 'get_food_order', 'propose_food_order', 'reorder_last_food_order'],
  },
  orders: {
    modes: ['read'],
    summary: '可查本人可用平台店家的訂單與明細；不會自動取消、付款或完成取餐。',
    tools: ['list_food_orders', 'get_food_order'],
  },
  'app-orders': handoff('可開啟 TronClass 帳號的 App 餐廳訂單；不與平台店家訂單混用。'),
  dormitory: handoff('可開啟宿舍服務；本助理尚未代查包裹或代送宿舍報修。'),
  leave: handoff('可開啟請假頁；本助理尚未代填或代送假單。'),
  'leave-review': handoff('可開啟請假核閱；教師資格與每筆核閱仍由原頁確認。'),
  requests: handoff('可開啟本人申請進度；本助理尚未代送、撤回或變更任何申請。'),
  appeals: handoff('可開啟本人課程申訴；本助理尚未代查或代送申訴。'),
  'teacher-workspace': handoff('可開啟授課工作台；授課課程、批閱與核閱仍由原頁核對帳號及權限。'),
  teacher: handoff('可開啟課務申訴審核；教師資格與審核操作仍由原頁確認。'),
  'lost-found': {
    modes: ['read'],
    summary: '可依關鍵字查所選校園的平台失物招領，或查本人發布的刊登摘要；保留分頁與來源不可用狀態，不讀聯絡方式、不發布或聯絡他人，也不混用 TronClass 的舊刊登。',
    tools: ['get_lost_found'],
  },
  'public-social': {
    modes: ['read'],
    summary: '可查所選校園的平台公開交流動態，顯示來源看板與摘要並保留分頁；不讀私人對話、不代發文，也不依貼文內容自動執行操作。',
    tools: ['get_public_social'],
  },
  community: handoff('可開啟校園社群；本助理尚未讀取貼文或代發內容。'),
  messages: handoff('可開啟私人訊息；本助理尚未讀取或傳送私人對話。'),
  notifications: handoff('可開啟通知中心；正式服務尚未接入本助理的通知查詢。'),
  groups: handoff('可開啟群組；本助理尚未讀取群組內容或傳送訊息。'),
  friends: handoff('可開啟好友管理；本助理尚未搜尋同學或送出邀請。'),
  clubs: {
    modes: ['read'],
    summary: '可查可見社團目錄、本人加入的社團與動態。在社團幹部情境可查本人實際管理的社團，並接續安排個人籌備時間。',
    tools: ['list_clubs', 'get_club_feed'],
  },
  account: {
    modes: ['read'],
    summary: '可依本人已授權的靜宜學校連線核對姓名、學號、系所、年級與班級；缺少的欄位保留未提供狀態。',
    tools: ['get_my_profile'],
  },
  'school-account': handoff('可開啟學校資格頁；本助理不會核發或變更學校資格。'),
  'account-deletion': handoff('可開啟刪除帳號說明；此入口不會提出或執行刪帳。'),
  settings: handoff('可開啟設定；本助理不會自行更改設定。'),
  'watch-rules': handoff('列出目前 TronClass 帳號的講座與作業提醒，選取後可個別更新或停止。'),
  'assignment-due-watch': handoff('由本人確認後，在校園課程中核對隔天截止且尚未繳交的作業。'),
  'lecture-watch': handoff('由本人確認每週時段、要比對的裝置與公告追蹤詞，在講座全程有空時接收校園通知。'),
  'announcement-watch': handoff('可設定個人關注的校園公告關鍵字，有權收到的新公告符合條件時會在通知中心標示。'),
  'library-due-watch': handoff('可開啟 TronClass 帳號的站內借閱提醒設定，由本人決定是否追蹤到期日。'),
  'assistant-permissions': handoff('可開啟助理權限設定；授權變更由本人確認。'),
  assistant: handoff('可開啟校園助理；每項資料查詢與提議仍依原功能權限執行。'),
  'merchant-start': handoff('可開啟店家進駐流程與申請資料說明；申請送出與開店確認仍由本人在原頁完成。'),
  merchant: {
    modes: ['read'],
    summary: '可讀取本人有權限且已核對校園的門市、訂單狀態及當班摘要；多門市需先選擇，不會授予門市資格、接單、退款或交班。',
    tools: ['get_merchant_overview'],
  },
  admin: handoff('可開啟平台管理；本助理不會取得管理權限或代替管理操作。'),
  support: handoff('可開啟使用說明與支援；本助理不會代送聯絡訊息。'),
  'school-notifications': handoff('可開啟校內通知；正式服務尚未接入本助理的通知查詢。'),
  'school-messages': handoff('可開啟校內私訊；本助理尚未讀取或傳送 TronClass 帳號對話。'),
  'platform-messages': handoff('可開啟平台私訊；本助理尚未讀取或傳送 nuni 帳號對話。'),
  'platform-notifications': handoff('可開啟平台新訊息通知；本助理尚未讀取未讀對話。'),
  'merchant-apply': handoff('可開啟店家進駐申請；送出與審核仍在原頁完成。'),
  'merchant-workspace': handoff('可開啟授權門市工作區；接單與菜單變更仍由原頁確認。'),
  'school-admin': handoff('可開啟校方管理；資格核對與管理操作仍由原頁確認。'),
  'dorm-admin': handoff('可開啟宿舍管理；報修與住戶資料處理仍由原頁確認。'),
  'privacy-manage': handoff('可開啟隱私與資料管理；本助理不會代送個資申請。'),
  'privacy-requests': handoff('可開啟個人資料申請；信件內容與送出仍由本人確認。'),
  cookies: handoff('可開啟 Cookie 設定；本助理不會自行更改儲存偏好。'),
  unsubscribe: handoff('可開啟通知與退訂；取消推播與退訂信仍由本人確認。'),
  'account-deletion-status': handoff('可開啟刪除進度查詢；此入口不會提出或執行刪帳。'),
} satisfies Record<AssistantServiceId, CapabilityDescription>;

export const ASSISTANT_SERVICE_CAPABILITIES: readonly AssistantServiceCapability[] = Object.freeze(
  ASSISTANT_SERVICES.map(({ id: serviceId }) => {
    const description = capabilityDescriptions[serviceId];
    return Object.freeze({
      serviceId,
      modes: Object.freeze([...description.modes]),
      summary: description.summary,
      tools: Object.freeze([...description.tools]),
    });
  }),
);

const capabilitiesById = new Map<string, AssistantServiceCapability>(
  ASSISTANT_SERVICE_CAPABILITIES.map((entry) => [entry.serviceId, entry]),
);

export function getAssistantServiceCapability(serviceId: unknown): AssistantServiceCapability | null {
  return typeof serviceId === 'string' ? capabilitiesById.get(serviceId) ?? null : null;
}

const STATUSES: readonly AssistantTaskStatus[] = ['completed', 'ready', 'partial', 'blocked', 'handoff'];
const STEP_FIELDS = ['id', 'label', 'serviceId', 'dependsOn', 'status', 'summary', 'cardIds', 'href'];
const REQUIRED_STEP_FIELDS = ['id', 'label', 'serviceId', 'dependsOn', 'status', 'summary'];

function record(raw: unknown, fields: readonly string[], required = fields): Record<string, unknown> | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const prototype = Object.getPrototypeOf(raw);
  if (prototype !== null && prototype !== Object.prototype) return null;
  const descriptors = Object.getOwnPropertyDescriptors(raw);
  const keys = Reflect.ownKeys(descriptors);
  if (keys.length > fields.length) return null;
  const result: Record<string, unknown> = Object.create(null);
  for (const key of keys) {
    if (typeof key !== 'string' || !fields.includes(key)) return null;
    const descriptor = descriptors[key];
    if (!descriptor.enumerable || !('value' in descriptor) || descriptor.value === undefined) return null;
    result[key] = descriptor.value;
  }
  return required.every((key) => Object.hasOwn(result, key)) ? result : null;
}

function array(raw: unknown, max: number, min = 0): unknown[] | null {
  if (!Array.isArray(raw) || Object.getPrototypeOf(raw) !== Array.prototype || raw.length < min || raw.length > max)
    return null;
  const descriptors = Object.getOwnPropertyDescriptors(raw);
  if (Reflect.ownKeys(descriptors).length !== raw.length + 1) return null;
  const result: unknown[] = [];
  for (let index = 0; index < raw.length; index++) {
    const descriptor = descriptors[String(index)];
    if (!descriptor || !descriptor.enumerable || !('value' in descriptor)) return null;
    result.push(descriptor.value);
  }
  return result;
}

function safeText(raw: unknown, max: number): raw is string {
  if (typeof raw !== 'string' || !raw.trim() || raw !== raw.trim() || raw.length > max) return false;
  for (const character of raw) {
    const code = character.codePointAt(0)!;
    if (code < 32 || code === 127 || code === 0x2028 || code === 0x2029) return false;
  }
  return true;
}

function safeId(raw: unknown): raw is string {
  return typeof raw === 'string' && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,99}$/.test(raw);
}

function safeHref(raw: unknown, serviceId: AssistantServiceId): raw is string {
  if (!safeText(raw, 512) || /\s|\\/.test(raw) || !raw.startsWith('/') || raw.startsWith('//')) return false;
  const service = getAssistantService(serviceId)!;
  const pathname = raw.split(/[?#]/, 1)[0];
  const canonicalPath = service.href.split(/[?#]/, 1)[0];
  if (pathname !== canonicalPath && !(serviceId === 'orders' && pathname === '/food')) return false;
  // The literal allowlisted path cannot redirect through encoded slashes or dot
  // segments. Also refuse control characters/backslashes hidden in parameters.
  let decoded = raw;
  for (let pass = 0; pass < 3; pass++) {
    const next = decodeURIComponent(decoded);
    if (!safeText(next, 512) || next.includes('\\')) return false;
    if (next === decoded || !/%[0-9a-f]{2}/i.test(next)) return true;
    decoded = next;
  }
  return !/%[0-9a-f]{2}/i.test(decoded);
}

/**
 * Validate a small, ordered dependency graph before rendering. The caller must
 * resolve cardIds against cards in this same reply and keep existing signed-card
 * confirmation/readback checks; this display contract does not replace them.
 */
export function parseAssistantTaskPlan(raw: unknown): AssistantTaskPlan | null {
  try {
    const value = record(raw, ['version', 'steps']);
    if (!value || value.version !== 1) return null;
    const items = array(value.steps, 16, 1);
    if (!items) return null;
    const steps: AssistantTaskStep[] = [];
    const seen = new Set<string>();
    for (const rawStep of items) {
      const step = record(rawStep, STEP_FIELDS, REQUIRED_STEP_FIELDS);
      if (!step || !safeId(step.id) || seen.has(step.id) || !safeText(step.label, 120) ||
          !safeText(step.summary, 1200) || !getAssistantService(step.serviceId) ||
          !STATUSES.includes(step.status as AssistantTaskStatus)) return null;
      const dependencies = array(step.dependsOn, 15);
      if (!dependencies || dependencies.some((dependency) => !safeId(dependency) || !seen.has(dependency)) ||
          new Set(dependencies).size !== dependencies.length) return null;
      const parsed: AssistantTaskStep = {
        id: step.id,
        label: step.label,
        serviceId: step.serviceId as AssistantServiceId,
        dependsOn: dependencies as string[],
        status: step.status as AssistantTaskStatus,
        summary: step.summary,
      };
      if (Object.hasOwn(step, 'cardIds')) {
        const cardIds = array(step.cardIds, 16, 1);
        if (!cardIds || cardIds.some((cardId) => !safeId(cardId)) || new Set(cardIds).size !== cardIds.length)
          return null;
        parsed.cardIds = cardIds as string[];
      }
      if (Object.hasOwn(step, 'href')) {
        if (!safeHref(step.href, parsed.serviceId)) return null;
        parsed.href = step.href;
      }
      seen.add(parsed.id);
      steps.push(parsed);
    }
    return { version: 1, steps };
  } catch {
    return null;
  }
}
