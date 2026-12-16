import { cartArgs, foodHref, foodOrderIntent, pickupAt, priceCart } from './food';
import { operationSignal, withOperationSignal } from './operation';
import { genericOrderQuestion, informationKinds } from './information';
import { withoutDeclinedPlanning } from './planningIntent';
import { parseReadScope, readScopeAllowsTool } from './readScope';
import { parsePublicLibraryRequest } from './publicLibraryRequest';
import {
  augmentReadToolSelection,
  augmentToolSelection,
  TOOL_RETRIEVAL_DOMAINS,
  withinLearnedReadBoundary,
} from './toolRetrieval';
import { augmentWithToolRouter, type ToolRouterLabel } from './toolRouter';
import type { GradingGuard } from './gradingQueueGuard';
import { assertCourseworkSourceCurrent, studyGuardForTask } from './courseworkStudy';
import { parseTronClassOverviewArgs, TRONCLASS_WORDS } from './tronClassOverview';
import type { TronClassDueWorkRead, TronClassDueWorkTask } from './tronClassDueWork';
import { loadTronClassStudyTasks } from './tronClassStudySelection';
import { ASSISTANT_SERVICES, assistantServiceHref, getAssistantService } from '@campus/shared/src/assistantServices';
import { getAssistantServiceCapability } from '@campus/shared/src/assistantTaskPlan';
import { parseAssistantPublicCourseResults, type AssistantPublicCourseResult } from '@campus/shared/src/assistantPublicCourseResults';
import { parsePublicCourseArguments, publicCourseArguments, publicCourseSearches, taskQuestionOutsidePublicCourses } from './publicCourses';
import { parsePublicCampusRead, parsePublicCampusResult, type PublicCampusRead } from './publicCampus';
import { CAMPUS_EVENT_SELECTION_REQUIRED_MESSAGE, publicEventCalendarSourceIntent } from './publicCampusSelection';
import { lostFoundListInput, parseLostFoundRead, parseLostFoundResult } from './lostFound';
import { parseCampusMapArguments, parseCampusMapResult } from './campusMap';
import { parseCampusMapCommand } from './campusMapRequest';
import { parsePublicSocialArguments, parsePublicSocialResult } from './publicSocial';
import { parseSchoolInfoArguments, parseSchoolInfoResult, readSchoolInfo } from './schoolInfo';
import { parseLibraryCatalogArguments, parseLibraryCatalogResult, readLibraryCatalog } from './libraryCatalog';
import { connectedServiceClauses, connectedServiceRead, connectedServiceReads, publicPostSourceReferenced } from './connectedServiceReads';
import { isRoleWorkspaceTool, parseRoleWorkspaceResult } from './roleWorkspaceReads';
import { parseTeachingArguments } from './teacherWorkspace';
import { summarizeImportedAcademics } from '@campus/shared/src/importedAcademicSummary';
import { parseAssistantCalendarIntent } from '@campus/shared/src/assistantCalendarIntent';
import { parseClubMembershipRead } from '@campus/shared/src/assistantRoleReadIntent';
import { assistantRoleToolAllowed, getAssistantRoleProfile, type AssistantRoleProfileId } from '@campus/shared/src/assistantRoleProfiles';
import {
  getOfficialCampusMapUrl,
  PROVIDENCE_LIBRARY_FLOOR_GUIDE_URL,
} from '@campus/shared/src/campusMapLookup';
import { buildPersonalToday } from '@campus/shared/src/imports/today';
import { beginProposal, eventInterval, pageArgs, pageHref, signCard } from './actions';
import {
  addDays,
  assistantPermissionRecovery,
  bounded,
  canonical,
  clock,
  date,
  eventArgs,
  fail,
  id,
  isSessionInvalidation,
  object,
  proposalPermission,
  requireAssistantPermission,
  taipeiDate,
  text,
  type Adapter,
  type AssistantPermissionKey,
  type Binding,
  type Card,
  type EventArgs,
  type Ledger,
  type Obj,
  type Task,
} from './contracts';
import { TRANSIT_TOOL_PROPERTIES, createAssistantTransitReader, parseAssistantTransitArguments } from './transitRead';
export { compactTransitResult, TRANSIT_COMPACT_MAX_BYTES,
  type CompactTransitStop, type CompactTransitArrival, type CompactTransitResult } from './transitRead';
import { hasPersonalProfileRequest } from './personalProfile';
const s = { type: 'string', maxLength: 100 };
const d = { type: 'string', format: 'date' };
const t = { type: 'string', pattern: '^([01]\\d|2[0-3]):[0-5]\\d$' };
const definitions: Record<string, [Obj, string[]]> = {
  get_my_profile: [{}, []],
  get_teaching_overview: [{ limit: { type: 'integer', minimum: 1, maximum: 3 }, reviewQueue: { enum: [true] } }, []],
  get_merchant_overview: [{}, []],
  get_public_social: [{ limit: { type: 'integer', minimum: 1, maximum: 5 } }, []],
  get_school_info: [{ field: { enum: ['overview', 'address', 'phone', 'website'] } }, []],
  get_library_catalog: [{}, []],
  get_campus_announcements: [{ limit: { type: 'integer', minimum: 1, maximum: 5 } }, []],
  get_campus_events: [{ limit: { type: 'integer', minimum: 1, maximum: 5 } }, []],
  get_campus_map: [{ query: { type: 'string', minLength: 1, maxLength: 120 },
    limit: { type: 'integer', minimum: 1, maximum: 5 } }, ['query']],
  get_lost_found: [{
    q: { type: 'string', minLength: 1, maxLength: 100 },
    type: { enum: ['lost', 'found'] },
    category: { enum: ['electronics', 'cards', 'documents', 'wallet', 'clothing', 'accessories', 'books', 'keys', 'other'] },
    status: { enum: ['open', 'resolved', 'all'] },
    mine: { type: 'boolean' },
    limit: { type: 'integer', minimum: 1, maximum: 5 },
  }, []],
  get_public_courses: [
    { schoolId: { enum: ['nthu', 'ncnu'] }, query: { type: 'string', maxLength: 80 },
      weekday: { type: 'integer', minimum: 1, maximum: 7 },
      credits: { type: 'number', minimum: 0, maximum: 40 } },
    ['schoolId', 'query'],
  ],
  list_campus_services: [
    {
      serviceId: { enum: ASSISTANT_SERVICES.map((service) => service.id) },
      offset: { type: 'integer', minimum: 0, maximum: 100 },
      limit: { type: 'integer', minimum: 1, maximum: 6 },
    },
    [],
  ],
  get_imported_academics: [
    {
      academicYear: { type: 'string', maxLength: 4 },
      semester: { enum: ['1', '2', '3'] },
      offset: { type: 'integer', minimum: 0, maximum: 2000 },
      limit: { type: 'integer', minimum: 1, maximum: 10 },
    },
    [],
  ],
  get_food_locations: [{ tenantId: s }, []],
  get_food_menu: [{ tenantId: s, locationId: s, maxPrice: { type: 'integer', minimum: 1, maximum: 10000 } }, []],
  propose_food_order: [
    {
      tenantId: s,
      locationId: s,
      requestedPickupAt: { type: 'string', maxLength: 40 },
      items: {
        type: 'array',
        minItems: 1,
        maxItems: 5,
        items: {
          type: 'object',
          additionalProperties: false,
          properties: {
            menuItemId: s,
            quantity: { type: 'integer', minimum: 1, maximum: 20 },
            selectedOptionIds: { type: 'array', items: s, maxItems: 20 },
          },
          required: ['menuItemId', 'quantity', 'selectedOptionIds'],
        },
      },
    },
    ['tenantId', 'locationId', 'requestedPickupAt', 'items'],
  ],
  reorder_last_food_order: [{ tenantId: s, requestedPickupAt: { type: 'string', maxLength: 40 } }, []],
  get_due_work: [{ from: d, to: d }, []],
  get_day_overview: [{ date: d }, ['date']],
  get_today_context: [{}, []],
  get_schedule: [{ from: d, to: d }, ['from', 'to']],
  get_calendar: [{ from: d, to: d }, ['from', 'to']],
  list_courses: [{}, []],
  get_course_work: [{ workspaceId: s, kind: { enum: ['assignments', 'quizzes', 'both'] } }, []],
  get_materials: [{ workspaceId: s, cursor: { type: 'string', maxLength: 500 } }, []],
  list_food_orders: [
    {
      tenantId: s,
      state: {
        enum: [
          'payment-pending',
          'paid',
          'accepted',
          'cancellation-pending-refund',
          'rejection-pending-refund',
          'rejected',
          'preparing',
          'ready',
          'fulfilled',
          'canceled',
          'payment-expired',
        ],
      },
      limit: { type: 'integer', minimum: 1, maximum: 5 },
      cursor: { type: 'string', maxLength: 500 },
    },
    [],
  ],
  get_food_order: [{ tenantId: s, orderId: s }, ['tenantId', 'orderId']],
  get_dining: [{ locationId: s }, []],
  list_clubs: [
    {
      tenantId: s,
      membership: { enum: ['joined', 'moderated', 'all'] },
      cursor: { type: 'string', maxLength: 500 },
    },
    [],
  ],
  get_club_feed: [
    { tenantId: s, communityId: s, cursor: { type: 'string', maxLength: 500 } },
    ['tenantId', 'communityId'],
  ],
  get_campus_info: [
    { kind: { enum: ['map', 'library', 'bus', 'announcements', 'events'] } },
    ['kind'],
  ],
  get_transit: [TRANSIT_TOOL_PROPERTIES, ['action']],
  get_notifications: [{ limit: { type: 'integer', minimum: 1, maximum: 5 } }, []],
  find_free_time: [
    { date: d, from: t, to: t, minMinutes: { type: 'integer', minimum: 15, maximum: 480 } },
    ['date'],
  ],
  propose_personal_event: [
    {
      title: { type: 'string', maxLength: 120 },
      date: d,
      endDate: d,
      allDay: { type: 'boolean' },
      startTime: t,
      endTime: t,
    },
    ['title', 'date', 'allDay'],
  ],
  propose_study_plan: [
    {
      date: d,
      from: t,
      to: t,
      minMinutes: { type: 'integer', minimum: 15, maximum: 180 },
      taskIds: { type: 'array', items: s, minItems: 1, maxItems: 4 },
      // 這週: the days to look across, from `date`; one block a day at most.
      dates: { type: 'array', items: d, minItems: 1, maxItems: 7 },
      // With no pending homework, keep this many minutes under this title instead.
      blockTitle: { type: 'string', maxLength: 40 },
    },
    ['date'],
  ],
  get_tronclass: [
    {
      area: { enum: ['courses', 'homework', 'announcements', 'materials'] },
      pendingOnly: { type: 'boolean' },
      course: { type: 'string', maxLength: 60 },
      courseId: { type: 'integer', minimum: 1, maximum: Number.MAX_SAFE_INTEGER },
      revision: { type: 'string', minLength: 32, maxLength: 32, pattern: '^[a-f0-9]{32}$' },
    },
    ['area'],
  ],
  propose_open_page: [
    {
      page: {
        enum: ASSISTANT_SERVICES.map((service) => service.id),
      },
      entityId: s,
    },
    ['page'],
  ],
};
export function studyTitle(title: string): string {
  const clean = title
    .replace(/作[」』”"']\s*作業/g, '作業')
    .replace(/[「」『』“”"']/g, '')
    .replace(/^(?:寫作業[：:]?\s*|寫\s*)+/, '')
    .trim();
  return ('寫作業：' + clean.replace(/作業(?:作業)+/g, '作業')).slice(0, 120);
}
export function scheduleIntent(question: string): boolean {
  question = withoutDeclinedPlanning(question);
  return (
    /規劃|安排|排寫|留.?(?:一)?小時/.test(question) ||
    /幫我排(?!隊)[\s\S]{0,12}(?:時間|作業|讀書|寫|小時)/.test(question) ||
    /幫我留(?!言)[\s\S]{0,12}(?:時間|作業|讀書|寫|小時)/.test(question)
  );
}
export function studyPlanSelect(question: string): boolean {
  question = withoutDeclinedPlanning(question);
  return /規劃|安排|排寫/.test(question) || /幫我排(?!隊)/.test(question);
}
// An evening clock time only says when. 今晚8點的公車還有嗎 or 今晚九點圖書館還能讀書嗎
// asks about something else at that time; it does not ask to keep the time.
const EVENING_CLOCK = /(?:今晚|今夜|明晚).{0,12}(?:[零一二三四五六七八九十兩\d]+點|\d{1,2}[:：]\d{2})/;
// Asks to keep or schedule an amount of time, as 幫我留…時間 does.
const KEEP_TIME = /(?:幫|替|為)我(?:預留|保留|空出|騰出|挪出|安排|規劃|排(?!隊))[^，,。；;！!？?]{0,12}?(?:時間|時段|空檔|小時|鐘頭|分鐘)/;
// Reserves a slot by name, as 幫我預留今晚七點到八點去運動 does, whatever the plan is.
const RESERVE_SLOT = /(?:幫|替|為)我(?:預留|保留|空出|騰出|挪出)/;
// The user's own study work, not a group, room, class or event named after it.
const OWN_WORK = /(?:寫|做|趕|刷)[^，,。；;！!？?\s]{0,10}?(?:作業|功課|報告|簡報|心得|筆記|題|論文|專題|程式|實驗)|寫(?=$|[，,。！!；;])|讀(?!書(?:會|室|中心)|者)|[念唸]書|看書(?!展)|[KkＫｋ]書(?!中心|室|館)|背(?:單字|書|課文|公式)|複習(?!課(?!本)|班|考(?!古|試))|預習|自習(?!室|教室|中心|課)|準備[^，,。；;！!？?\s]{0,6}?(?:考試|期中|期末|小考|報告|簡報)/;
// Asks to put something on the user's calendar; still a request when phrased as a question.
const WRITE_REQUEST = /(?:幫|替|為)我(?:新增|建立|加入|加到|記|排(?!隊)|安排|規劃|留(?!言)|預留|保留|空出)|(?:新增|建立|加入|加到|排進|排入|放進|記到|記在|寫進)[^，,。；;！!？?]{0,10}?(?:行程|行事曆|日曆)/;
// Keeps an amount of time (留一個小時, 空出時間), unlike 停留時間.
const KEEP_AMOUNT = /(?:預留|保留|空出|騰出|挪出|(?<![停逗滯居殘])留)(?:一?[個段點些]|[一二兩三四五六七八九十\d]+個?半?)?(?:時間|時段|空檔|小時|鐘頭)/;
// Asks something or asks to look something up. 寫幾題 and 讀幾頁 count work instead.
const QUESTION = /[？?嗎吗呢]|哪|誰|幾(?!乎|題|頁|章|篇)|什麼|甚麼|啥|怎麼|怎樣|如何|是否|多少|多久|(\p{Script=Han})[不沒]\1|請問|告訴我|推薦|(?:幫|替)我(?:查|找|看)(?!時間)|[查找](?:一下|看看)|查詢/u;
// 今晚8點可以留一個小時讀書嗎 asks to keep time for the user's work even without 幫我.
function asksToWrite(clause: string): boolean {
  return WRITE_REQUEST.test(clause) || (KEEP_AMOUNT.test(clause) && OWN_WORK.test(clause));
}
function eveningSlotRequest(question: string): boolean {
  if (!EVENING_CLOCK.test(question)) return false;
  if (KEEP_TIME.test(question)) return true;
  const clauses = question.split(/(?<=[，,。！!？?；;\n])/);
  if (clauses.some((clause) => RESERVE_SLOT.test(clause) && EVENING_CLOCK.test(clause) && !QUESTION.test(clause))) return true;
  const asks = clauses.filter((clause) => !asksToWrite(clause) && QUESTION.test(clause));
  // A message that asks something and makes no request is a question, even when
  // it says what the user will do then: 今晚九點要讀書，圖書館還開嗎.
  if (asks.length && !clauses.some(asksToWrite)) return false;
  // Without its questions, the message must still give the evening time and the
  // user's own work: 今晚8點寫作業, but not 今晚8點的公車還有嗎，幫我記一下要讀書.
  const statements = clauses.filter((clause) => !asks.includes(clause)).join('');
  return EVENING_CLOCK.test(statements) && OWN_WORK.test(statements);
}
/** A request to keep time for the user's own work (留一小時, 幫我留…時間,
 * 今晚八點幫我排寫作業). Mentioning an evening time is not enough. */
export function personalSlotSelect(question: string): boolean {
  question = withoutDeclinedPlanning(question);
  return (
    /留.?(?:一)?小時/.test(question) ||
    /幫我留(?!言)[\s\S]{0,12}(?:時間|作業|讀書|寫|小時)/.test(question) ||
    eveningSlotRequest(question)
  );
}
export function parseClock(raw: unknown): string | undefined {
  if (typeof raw !== 'string' && typeof raw !== 'number') return;
  const s = String(raw).trim().replace(/：/g, ':');
  const hms = s.match(/^(\d{1,2}):([0-5]\d)(?::[0-5]\d)?$/);
  if (hms) {
    const hour = hms[1].padStart(2, '0');
    if (Number(hour) > 23) return;
    return hour + ':' + hms[2];
  }
  return;
}
const CN_HOUR: Record<string, number> = {
  零: 0,
  一: 1,
  二: 2,
  兩: 2,
  三: 3,
  四: 4,
  五: 5,
  六: 6,
  七: 7,
  八: 8,
  九: 9,
};
function chineseHour(raw: string): number | undefined {
  if (/^\d{1,2}$/.test(raw)) return Number(raw);
  if (raw === '十') return 10;
  if (raw === '十一') return 11;
  if (raw === '十二') return 12;
  if (raw === '二十') return 20;
  if (raw.length === 1 && raw in CN_HOUR) return CN_HOUR[raw];
  if (raw.startsWith('十') && raw.length === 2 && raw[1] in CN_HOUR) return 10 + CN_HOUR[raw[1]];
  if (raw.endsWith('十') && raw.length === 2 && raw[0] in CN_HOUR) return CN_HOUR[raw[0]] * 10;
  if (raw.length === 3 && raw[1] === '十' && raw[0] in CN_HOUR && raw[2] in CN_HOUR)
    return CN_HOUR[raw[0]] * 10 + CN_HOUR[raw[2]];
}
function addHour(clock: string): string | undefined {
  const next = Number(clock.slice(0, 2)) + 1;
  if (next > 23) return;
  return String(next).padStart(2, '0') + clock.slice(2);
}
export function parseSpokenClock(text: string): string | undefined {
  const digital = text.match(/(\d{1,2})[:：](\d{2})/);
  if (digital) return parseClock(digital[1] + ':' + digital[2]);
  const spoken = text.match(
    /(凌晨|早上|上午|今早|明早|中午|下午|傍晚|晚上|今晚|今夜|明晚)?\s*([零一二三四五六七八九十兩\d]{1,3})\s*點(半)?/,
  );
  if (!spoken) return;
  const hour = chineseHour(spoken[2]);
  if (hour === undefined || hour > 23) return;
  let h = hour;
  const period =
    spoken[1] ||
    (/今晚|今夜|明晚|晚上/.test(text)
      ? '晚上'
      : /下午|傍晚/.test(text)
        ? '下午'
        : /上午|早上|凌晨|今早|明早/.test(text)
          ? '上午'
          : '');
  if (
    ['下午', '傍晚', '晚上', '今晚', '今夜', '明晚'].includes(period) &&
    h > 0 &&
    h < 12
  )
    h += 12;
  else if (!period && h >= 5 && h <= 11) h += 12;
  if (period === '中午' && h <= 1) h = 12;
  if (h > 23) return;
  return String(h).padStart(2, '0') + ':' + (spoken[3] ? '30' : '00');
}
function parseRange(raw: unknown): { from: string; to: string } | undefined {
  if (typeof raw !== 'string') return;
  const match = raw
    .trim()
    .replace(/：/g, ':')
    .match(/^(\d{1,2}):([0-5]\d)(?::[0-5]\d)?\s*[-–—~至到]\s*(\d{1,2}):([0-5]\d)(?::[0-5]\d)?$/);
  if (!match) return;
  const from = parseClock(match[1] + ':' + match[2]);
  const to = parseClock(match[3] + ':' + match[4]);
  if (!from || !to || from >= to) return;
  return { from, to };
}
function clockRanges(text: string): { from: string; to: string }[] {
  const ranges: { from: string; to: string }[] = [];
  const re =
    /(\d{1,2})[:：](\d{2})(?:[:：]\d{2})?\s*[-–—~至到]\s*(\d{1,2})[:：](\d{2})(?:[:：]\d{2})?/g;
  for (const match of text.matchAll(re)) {
    const from = parseClock(match[1] + ':' + match[2]);
    const to = parseClock(match[3] + ':' + match[4]);
    if (from && to && from < to) ranges.push({ from, to });
  }
  return ranges;
}
const PERIODS: [RegExp, string, string][] = [
  [/上午|早上|早晨|今早|明早/, '08:00', '12:00'],
  [/中午/, '11:00', '13:00'],
  [/晚上|晚間|今晚|今夜|明晚/, '18:00', '22:00'],
  [/下午/, '13:00', '18:00'],
];
export function studyWindow(question: string, answer = ''): { from: string; to: string } {
  const fromQuestion = clockRanges(question);
  if (fromQuestion.length)
    return { from: fromQuestion[0].from, to: fromQuestion[fromQuestion.length - 1].to };
  const clock = parseSpokenClock(question);
  if (clock) {
    const to = addHour(clock);
    return { from: clock, to: to && to > clock ? to : clock };
  }
  for (const [pattern, from, to] of PERIODS) {
    if (pattern.test(question)) return { from, to };
  }
  const fromAnswer = clockRanges(answer);
  if (fromAnswer.length)
    return { from: fromAnswer[0].from, to: fromAnswer[fromAnswer.length - 1].to };
  return { from: '08:00', to: '22:00' };
}
export const toolNames = Object.keys(definitions);
// A personal event is requested by name (行程／事件), by reserving a slot, or by
// filing an evening time in the calendar (「今晚…記到行事曆」). An evening word
// alone only dates another request: 「今晚的公車還有嗎」, 「今晚學餐還有開嗎」.
// Other calendar mentions keep their existing page and event-selection routes.
function personalEventRequested(question: string): boolean {
  return /行程|事件/.test(question) || personalSlotSelect(question) ||
    (/今晚|今夜|明晚/.test(question) && /行事曆|日曆/.test(question));
}
// Role overviews and the fixed library directory are deliberately not mixed with
// the broader campus-info keyword tools for the same clause.
const dedicatedRead = (name: string) => isRoleWorkspaceTool(name) || name === 'get_library_catalog';
// Cafeteria wording for get_dining; 學餐 is the usual short form of 學生餐廳.
const diningQuestion = (question: string) => /吃|中午|餐廳|學餐/.test(question);
// One executable reader/proposal per explicitly requested domain takes precedence
// over optional context and secondary tools when the eight-tool budget is full.
function requestedToolDomains(question: string, simulation: boolean, schoolId = ''): [string, string][] {
  question = withoutDeclinedPlanning(question);
  if (parsePublicLibraryRequest(question, schoolId))
    return [['圖書館公開服務', 'get_library_catalog'], ['圖書館位置', 'get_campus_map']];
  const connected = connectedServiceReads(question);
  const dedicated = connected.filter(read => dedicatedRead(read.tool));
  if (dedicated.length) {
    const remaining = connectedServiceClauses(question).filter(clause =>
      !dedicatedRead(connectedServiceRead(clause)?.tool || '')).join('，');
    return [...dedicated.map(read => [read.label, read.tool] as [string, string]),
      ...(remaining ? requestedToolDomains(remaining, simulation, schoolId) : [])];
  }
  const campusMap = parseCampusMapCommand(question);
  if (campusMap) return campusMap.kind === 'next-class'
    ? [['課表／行程', 'get_schedule'], ['校園位置', 'get_campus_map']] : [['校園位置', 'get_campus_map']];
  const lostFound = parseLostFoundRead(question);
  if (lostFound) return [['失物招領', lostFound.tool]];
  const publicCampus = parsePublicCampusRead(question);
  if (publicCampus) return [[publicCampus.kind === 'announcements' ? '學生公告' : '公開活動', publicCampus.tool]];
  const other = taskQuestionOutsidePublicCourses(question, schoolId);
  if (other !== question) {
    const domains: [string, string][] = publicCourseSearches(question, schoolId).length
      ? [['公開開課', 'get_public_courses']] : [];
    return [...domains, ...requestedToolDomains(other, simulation, schoolId)];
  }
  const domains: [string, string][] = [];
  const add = (requested: boolean, label: string, tool: string) => {
    if (requested) domains.push([label, tool]);
  };
  for (const read of connected) add(true, read.label, read.tool);
  add(hasPersonalProfileRequest(question), '我的個人資料', 'get_my_profile');
  add(schoolId === 'pu' && TRONCLASS_WORDS.test(question), '玩課雲', 'get_tronclass');
  add(/作業|測驗|要交/.test(question), '作業／測驗', 'get_due_work');
  add(informationKinds(question).includes('orders'), '訂單進度', 'list_food_orders');
  add(studyPlanSelect(question), '學習規劃', 'propose_study_plan');
  add(/教材/.test(question), '教材', 'get_materials');
  add(/社團/.test(question), '社團', 'list_clubs');
  add(/公車|交通|到站/.test(question), '公車／交通', 'get_transit');
  // Match campusInfoPrelude's exclusions: a mention in an example, negation or
  // historical statement does not request a campus lookup.
  const campusQuestion = question.normalize('NFKC').trim();
  const campusLookup = question.length <= 1000 &&
    !/[\p{Cc}\p{Zl}\p{Zp}]/u.test(question) &&
    !/[「」『』“”"'`]|不要|不用|不必|無須|不需要|不想|不是要|先別|別幫|翻譯|這句話|假設|如果|昨天|前天|剛才|之前|曾經|以前/.test(campusQuestion);
  add(campusLookup && /圖書館|怎麼走|地圖/.test(campusQuestion), '校園資訊', 'get_campus_info');
  add(campusLookup && /公告/.test(campusQuestion) && !/開啟|打開|前往|進入/.test(campusQuestion), '學生公告', 'get_campus_announcements');
  add(campusLookup && /活動/.test(campusQuestion) && !/開啟|打開|前往|進入|報名/.test(campusQuestion), '公開活動', 'get_campus_events');
  add(foodOrderIntent(question) || (/點餐|菜單|便當/.test(question) && !genericOrderQuestion(question)), '點餐',
    /再點|跟上次一樣/.test(question) ? 'reorder_last_food_order' : 'get_food_menu');
  add(diningQuestion(question) && !foodOrderIntent(question), '餐廳', 'get_dining');
  add(/課|有空|下午|行程/.test(question) && !studyPlanSelect(question), '課表／行程', 'get_schedule');
  add(!studyPlanSelect(question) && personalEventRequested(question), '個人事件', 'propose_personal_event');
  add(/成績|學分/.test(question) && /匯入|儲存|保存|本機紀錄/.test(question),
    '匯入學業紀錄', 'get_imported_academics');
  add(/功能|服務|能做|可以做|開啟|打開|帶我到|宿舍|請假|社群|私訊|帳號|設定|學分/.test(question),
    '服務入口', 'list_campus_services');
  add(simulation && /通知/.test(question), '通知', 'get_notifications');
  return domains;
}
// Call only after execution, with successful (including cached) tool steps.
// Selection alone does not establish coverage; preludes can cover unselected tools.
export function toolSelectionNotice(question: string, simulation: boolean, completedNames: string[], schoolId = ''): string {
  const scope = parseReadScope(question);
  const completed = new Set(completedNames);
  // A successful day overview also reads due work and the schedule.
  if (completed.has('get_day_overview')) {
    completed.add('get_due_work');
    completed.add('get_schedule');
  }
  if (completed.has('get_course_work')) completed.add('get_due_work');
  const deferred = requestedToolDomains(scope.question, simulation, schoolId)
    .filter(([, tool]) => readScopeAllowsTool(scope, tool))
    .filter(([, tool]) => !completed.has(tool)).map(([label]) => label);
  return deferred.length
    ? '本輪尚未完成查詢：' + deferred.join('、') + '。這些項目的內容仍待確認。'
    : '';
}
/** Only an explicit physical destination justifies an automatic route read. */
export function campusInfoPrelude(question: string): 'library' | 'directions' | null {
  if (question.length > 1000 || /[\p{Cc}\p{Zl}\p{Zp}]/u.test(question)) return null;
  const text = question.normalize('NFKC').trim();
  // Leave quoted examples, negation and historical statements to the normal
  // question handler; mentioning a place is not a request to navigate there.
  if (/[「」『』“”"'`]|不要|不用|不必|無須|不需要|不想|不是要|先別|別幫|翻譯|這句話|假設|如果|昨天|前天|剛才|之前|曾經|以前/.test(text))
    return null;
  const library = /圖書館/.test(text);
  const campusPlace = library || /校園|校內|學校|宿舍|教室|餐廳|教學樓|校門|活動中心/.test(text);
  const serviceSurface = /網頁|頁面|網站|流程|操作步驟|線上服務|功能入口/.test(text);
  const directions = campusPlace && !serviceSurface && (
    /怎麼走|如何走|如何前往|如何抵達|怎麼去|怎麼抵達|怎麼到達/.test(text) ||
    /帶我(?:去|到)|導航(?:去|到)|(?:走路|步行)(?:去|到)/.test(text) ||
    (library && /圖書館(?:的)?(?:位置|交通指引)|(?:前往|走到)圖書館|在哪(?:裡|裏)?(?:[？?。!！,，\s]|$)/.test(text))
  );
  return directions ? 'directions' : library ? 'library' : null;
}
export function selectTools(question: string, simulation: boolean, schoolId = ''): string[] {
  const scope = parseReadScope(question);
  question = withoutDeclinedPlanning(scope.question);
  const existing = selectRuleTools(question, simulation, schoolId);
  const allowed = (names: string[]) => names.filter(name => readScopeAllowsTool(scope, name));
  // The distilled retrievers only supplement a general selection. Dedicated reads,
  // orders and planning routes keep their curated tool lists.
  if (!existing.includes('get_today_context') || studyPlanSelect(question) ||
      scheduleIntent(question) || personalSlotSelect(question))
    return allowed(existing);
  // Include known simulation-only domains in this scope check. A missing live
  // reader (for example notifications) is not an invitation to guess a new domain.
  const requested = requestedToolDomains(question, true, schoolId).map(([, name]) => name);
  if (requested.includes('get_notifications')) return allowed(existing);
  // The first retriever keeps its own scope: requests whose rule-routed domains it knows.
  const retrievalTools = new Set<string>(Object.values(TOOL_RETRIEVAL_DOMAINS).flat());
  const inScope = !requested.some((name) => !retrievalTools.has(name));
  // Declined, quoted, impersonation and write requests are not learned personal reads.
  // Keep the original fallback retriever; do not let the v5 router re-serve them.
  if (!withinLearnedReadBoundary(question))
    return allowed(inScope ? augmentToolSelection(question, existing) : existing);
  const suggested = inScope
    ? augmentReadToolSelection(question, existing).slice(existing.length) : [];
  // One curated list stays without the map reader: a request for a campus lookup (圖書館, 怎麼走 or 地圖)
  // for which the rule layer lists the campus entry and the runner reads the map entry itself before the
  // model is asked. A request that reaches this point has no public-course clause, so this is the
  // question the runner's prelude reads.
  const routed: ToolRouterLabel[] = requested.includes('get_campus_info') && existing.includes('get_campus_info') &&
    campusInfoPrelude(question) === 'directions' ? ['campus_map'] : [];
  // The router reviews the first retriever's suggestions, then adds its own readers.
  return allowed(augmentWithToolRouter(question, existing, routed, suggested));
}

function selectRuleTools(question: string, simulation: boolean, schoolId = ''): string[] {
  if (parsePublicLibraryRequest(question, schoolId)) return ['get_library_catalog', 'get_campus_map'];
  const connected = connectedServiceReads(question);
  const dedicated = connected.filter(read => dedicatedRead(read.tool));
  if (dedicated.length) {
    const remaining = connectedServiceClauses(question).filter(clause =>
      !dedicatedRead(connectedServiceRead(clause)?.tool || '')).join('，');
    const other = remaining ? selectRuleTools(remaining, simulation, schoolId)
      .filter(name => !['get_today_context', 'propose_open_page'].includes(name)) : [];
    return [...new Set([...dedicated.map(read => read.tool), ...other])].slice(0, 8);
  }
  const campusMap = parseCampusMapCommand(question);
  if (campusMap) return campusMap.kind === 'next-class'
    ? ['get_schedule', 'get_campus_map'] : ['get_campus_map'];
  const lostFound = parseLostFoundRead(question);
  if (lostFound) return [lostFound.tool];
  const publicCampus = parsePublicCampusRead(question);
  if (publicCampus) return [publicCampus.tool];
  const other = taskQuestionOutsidePublicCourses(question, schoolId);
  if (other !== question) {
    const names = selectRuleTools(other, simulation, schoolId)
      .filter(name => name !== 'get_today_context' && name !== 'propose_open_page');
    const publicNames = publicCourseSearches(question, schoolId).length ? ['get_public_courses'] : [];
    return [...new Set([...publicNames, ...names])].slice(0, 8);
  }
  const out = new Set<string>(['get_today_context', 'propose_open_page']);
  const add = (...names: string[]) => names.forEach((n) => out.add(n));
  if (connected.length) {
    out.delete('get_today_context');
    out.delete('propose_open_page');
    add(...connected.map(read => read.tool));
  }
  if (hasPersonalProfileRequest(question)) add('get_my_profile');
  if (schoolId === 'pu' && TRONCLASS_WORDS.test(question)) add('get_tronclass');
  const information = informationKinds(question);
  // A shortcut card cannot satisfy a request for facts already available to readers.
  if (information.length || personalSlotSelect(question)) out.delete('propose_open_page');
  if (information.includes('schedule')) add('get_schedule');
  if (information.includes('work')) add('get_due_work');
  if (information.includes('orders')) add('list_food_orders', 'get_food_order');
  // School grades stay on campus readers; imported records need an explicit local source.
  if (/成績|學分/.test(question) && /匯入|儲存|保存|本機紀錄/.test(question)) add('get_imported_academics');
  if (/功能|服務|能做|可以做|開啟|打開|帶我到|宿舍|請假|社群|私訊|帳號|設定|學分/.test(question))
    add('list_campus_services');
  if (
    /作業|測驗|要交|規劃|剛剛|剛才/.test(question) ||
    studyPlanSelect(question) ||
    personalSlotSelect(question)
  )
    add(
      'get_due_work',
      'get_day_overview',
      'get_course_work',
      'find_free_time',
      'propose_personal_event',
      'propose_study_plan',
    );
  if (personalEventRequested(question)) add('propose_personal_event');
  if (/課|有空|下午|行程|規劃/.test(question))
    add('get_schedule', 'get_calendar', 'find_free_time');
  if (/教材/.test(question)) add('list_courses', 'get_materials');
  if (diningQuestion(question) || /規劃/.test(question)) add('get_dining');
  if (foodOrderIntent(question))
    add(
      'get_food_locations',
      'get_food_menu',
      'propose_food_order',
      'list_food_orders',
      'get_food_order',
      'reorder_last_food_order',
    );
  else if (/點餐|菜單|便當/.test(question) && !genericOrderQuestion(question)) add('get_food_locations', 'get_food_menu');
  if (/社團/.test(question)) add('list_clubs', 'get_club_feed');
  if (/圖書館|怎麼走|公車|交通|到站|地圖|公告|活動/.test(question))
    add('get_campus_info', 'get_transit');
  if (/公告/.test(question) && !/開啟|打開|前往|進入/.test(question)) add('get_campus_announcements');
  if (/活動/.test(question) && !/開啟|打開|前往|進入|報名/.test(question)) add('get_campus_events');
  if (/通知/.test(question) && simulation) add('get_notifications');
  if (information.length && !foodOrderIntent(question) && !scheduleIntent(question) && !personalSlotSelect(question)) {
    out.delete('propose_personal_event');
    out.delete('propose_study_plan');
  }
  // Prioritize the requested domain, retaining proposals for planning questions.
  if (foodOrderIntent(question)) {
    out.delete('get_today_context');
    out.delete('propose_open_page');
    out.delete('get_dining');
  }
  if (studyPlanSelect(question)) {
    out.delete('propose_open_page');
    out.delete('propose_personal_event');
    out.delete('get_schedule');
    out.delete('get_calendar');
    out.delete('get_course_work');
  }
  if (foodOrderIntent(question) && !/再點|上次/.test(question)) {
    out.delete('list_food_orders');
    out.delete('get_food_order');
    out.delete('reorder_last_food_order');
  }
  if (/再點|跟上次一樣/.test(question))
    return ['reorder_last_food_order', 'propose_food_order', 'get_food_menu', 'list_food_orders'];
  const names = [...out];
  const remove = (name: string) => {
    const index = names.indexOf(name);
    if (index >= 0) names.splice(index, 1);
  };
  if (names.length > 8) remove('propose_open_page');
  if (names.length > 8 && names.includes('find_free_time')) remove('get_calendar');
  if (studyPlanSelect(question))
    return [...new Set([
      'get_day_overview',
      'get_today_context',
      'get_due_work',
      'find_free_time',
      'propose_study_plan',
      ...requestedToolDomains(question, simulation, schoolId).map(([, tool]) => tool),
      ...(diningQuestion(question) ? ['get_dining'] : []),
      ...connected.map(read => read.tool),
    ])].slice(0, 8);
  if (names.length <= 8) return names;
  const primary = requestedToolDomains(question, simulation, schoolId)
    .map(([, tool]) => tool).filter((tool) => names.includes(tool));
  return [...new Set([...primary, ...names])].slice(0, 8);
}
export const schemas = (names: string[]) =>
  names.map((name) => ({
    type: 'function',
    function: {
      name,
      parameters: {
        type: 'object',
        properties: JSON.parse(JSON.stringify(definitions[name][0], (key, value) =>
          ['maxLength', 'minItems', 'maxItems', 'pattern'].includes(key) ? undefined : value,
        )),
        required: definitions[name][1],
        additionalProperties: false,
      },
    },
  }));
export function validateTool(name: string, raw: unknown): Obj {
  if (!Object.hasOwn(definitions, name)) return fail('UNKNOWN_TOOL');
  const [props, required] = definitions[name];
  const a = object(raw, Object.keys(props));
  if (required.some((k) => a[k] === undefined)) return fail();
  if (name === 'get_teaching_overview') return { ...parseTeachingArguments(a) };
  if (name === 'get_public_courses') return publicCourseArguments(parsePublicCourseArguments(a));
  if (name === 'get_campus_map') return { ...parseCampusMapArguments(a) };
  if (name === 'get_public_social') return { ...parsePublicSocialArguments(a) };
  if (name === 'get_school_info') return { ...parseSchoolInfoArguments(a) };
  if (name === 'get_library_catalog') return { ...parseLibraryCatalogArguments(a) };
  if (name === 'propose_food_order') return { ...cartArgs(a) };
  for (const [key, value] of Object.entries(a)) {
    const spec = props[key] as Obj;
    if (spec.enum && !(spec.enum as unknown[]).includes(value)) return fail();
    if (spec.type === 'string') {
      if (spec.format === 'date') date(value);
      else if (key === 'from' || key === 'to' || key.endsWith('Time')) clock(value);
      else if (key === 'cursor') {
        if (!/^[A-Za-z0-9_-]{1,500}$/.test(text(value, 500))) return fail();
      } else if (key.endsWith('Id')) id(value);
      else text(value, Number(spec.maxLength || 100));
    }
    if (spec.type === 'boolean' && typeof value !== 'boolean') return fail();
    if (
      spec.type === 'integer' &&
      (!Number.isInteger(value) ||
        Number(value) < Number(spec.minimum) ||
        Number(value) > Number(spec.maximum))
    )
      return fail();
    if (
      spec.type === 'array' &&
      (!Array.isArray(value) ||
        value.length < Number(spec.minItems ?? 1) ||
        value.length > Number(spec.maxItems ?? 4) ||
        value.some((v) => {
          if ((spec.items as Obj | undefined)?.format === 'date') date(v);
          else id(v);
          return false;
        }))
    )
      return fail();
  }
  if (name === 'propose_personal_event') return { ...eventArgs(a) };
  if (name === 'propose_open_page') return pageArgs(a);
  if (name === 'get_tronclass') return parseTronClassOverviewArgs(a);
  if (name === 'get_imported_academics' && a.academicYear !== undefined &&
      !/^\d{2,4}$/.test(String(a.academicYear))) return fail();
  if (name === 'get_transit') return parseAssistantTransitArguments(a);
  if (name === 'get_schedule' || name === 'get_calendar' || name === 'get_due_work') {
    if (
      String(a.from || '0000') > String(a.to || '9999') ||
      Date.parse(String(a.to)) - Date.parse(String(a.from)) >
        (name === 'get_schedule' ? 6 : 30) * 86400000
    )
      return fail();
  }
  if (
    ['find_free_time', 'propose_study_plan'].includes(name) &&
    String(a.from || '08:00') > String(a.to || '22:00')
  )
    return fail();
  return a;
}
export function schedule(ledger: Ledger, from: string, to: string) {
  const result: {
    title: string;
    location: string;
    date: string;
    startTime: string;
    endTime: string;
    start: number;
    end: number;
  }[] = [];
  let unplaced = 0;
  for (let day = from; day <= to; day = addDays(day, 1)) {
    const data = buildPersonalToday(ledger.records, {
      schoolId: ledger.schoolId,
      now: new Date(day + 'T12:00:00+08:00'),
    });
    unplaced = Math.max(unplaced, data.unplacedCount);
    for (const c of data.today)
      result.push({
        title: c.row.title,
        location: c.row.location || '未提供',
        date: day,
        startTime: c.startTime,
        endTime: c.endTime,
        start: c.startAt,
        end: c.endAt,
      });
  }
  return { classes: result, unplaced, hasTimetableSource: ledger.records.some(record => record.kind === 'timetable'),
    source: 'personal-imports', updatedAt: ledger.updatedAt };
}
export function calendar(ledger: Ledger, from: string, to: string) {
  return ledger.records
    .filter((r) => r.kind === 'events' && r.date && r.date <= to && (r.endDate || r.date) >= from)
    .map((r) => ({
      title: r.title,
      date: r.date!,
      endDate: r.endDate,
      startTime: r.startTime,
      endTime: r.endTime,
      allDay: r.allDay ?? !r.startTime,
    }));
}
export function freeTime(ledger: Ledger, args: Obj, notBefore = -Infinity) {
  const day = date(args.date),
    from = String(args.from || '08:00'),
    to = String(args.to || '22:00'),
    duration = Number(args.minMinutes || 60);
  const start = Date.parse(`${day}T${from}:00+08:00`),
    end = Date.parse(`${day}T${to}:00+08:00`);
  const classes = schedule(ledger, day, day);
  // An empty calendar is not proof of a class-free day. All free-time callers,
  // including model-selected tools, need the same source check as the planners.
  if (!classes.hasTimetableSource) return fail('SCHEDULE_INCOMPLETE', 409);
  const busy: [number, number][] = classes.classes.map((c) => [c.start, c.end]);
  for (const e of calendar(ledger, addDays(day, -31), day)) {
    try {
      busy.push(eventInterval(eventArgs(e)));
    } catch {
      return fail('CALENDAR_INCOMPLETE', 409);
    }
  }
  if (classes.unplaced) return fail('SCHEDULE_INCOMPLETE', 409);
  let cursor = Math.max(start, Math.ceil(notBefore / 60000) * 60000);
  const slots: { date: string; startTime: string; endTime: string; minutes: number }[] = [];
  const append = (a: number, b: number) => {
    if (b - a >= duration * 60000)
      slots.push({
        date: day,
        startTime: new Date(a + 28800000).toISOString().slice(11, 16),
        endTime: new Date(b + 28800000).toISOString().slice(11, 16),
        minutes: (b - a) / 60000,
      });
  };
  for (const [a, b] of busy.sort((a, b) => a[0] - b[0])) {
    if (b <= start || a >= end) continue;
    append(cursor, Math.min(a, end));
    cursor = Math.max(cursor, Math.min(b, end));
  }
  append(cursor, end);
  return { slots, source: 'personal-imports', coverage: '僅已同步資料，未同步裝置資料不包含在內' };
}
/** Shared interval policy for model proposals and exact form-based revisions. */
export function validateEventProposal(
  ledger: Ledger, raw: unknown, priorEvents: readonly EventArgs[], now: number, requireFuture: boolean,
): EventArgs {
  const event = eventArgs(raw), [start, end] = eventInterval(event);
  if (requireFuture && (event.allDay ? end <= now : start < now))
    return fail('EVENT_START_PASSED', 409);
  const classes = schedule(ledger, event.date, event.endDate || event.date);
  if (classes.unplaced) return fail('SCHEDULE_INCOMPLETE', 409);
  if (
    classes.classes.some(row => row.start < end && start < row.end) ||
    priorEvents.some(previous => {
      const [a, b] = eventInterval(previous);
      return a < end && start < b;
    }) ||
    calendar(ledger, addDays(event.date, -31), event.endDate || event.date).some(row => {
      const [a, b] = eventInterval(eventArgs(row));
      return a < end && start < b;
    })
  ) return fail('EVENT_CONFLICT', 409);
  return event;
}
export function createTools(
  adapter: Adapter,
  binding: Binding,
  secret: string,
  now: number,
  writes: boolean,
  reorder = false,
  question = '',
  exactEventArguments = false,
  // Signed read-only retries retain the original query for provenance without
  // reactivating its completed write intent or time normalization.
  readRequestQuestion = question,
  // Only a verified read-retry signature can supply this target. Never model or HTTP input.
  merchantRetryTarget?: { tenantId: string; locationId: string },
  taskProfile?: AssistantRoleProfileId,
) {
  // Preserve the profile argument used on main and the signed retry provenance
  // used by this branch. Profile IDs are fixed application values, never roles.
  const positionalProfile = getAssistantRoleProfile(readRequestQuestion);
  if (!taskProfile && positionalProfile) {
    taskProfile = positionalProfile.id;
    readRequestQuestion = question;
  }
  const readScope = parseReadScope(readRequestQuestion);
  const executionQuestion = taskQuestionOutsidePublicCourses(parseReadScope(question).question, binding.schoolId);
  const transitReader = createAssistantTransitReader(adapter, binding.schoolId, now);
  const cache = new Map<string, Promise<unknown>>();
  let ledger: Promise<Ledger> | undefined;
  const courseSelections = new Map<'catalog' | 'coursework', ReturnType<Adapter['courses']>>();
  let contextCache: Promise<Obj> | undefined;
  const workCache = new Map<string, Promise<Task[]>>();
  let schoolDueRead: Promise<TronClassDueWorkRead> | undefined;
  let realms: Promise<{ tenantId: string; schoolId?: string }[]> | undefined;
  const tasks = new Map<string, Task>();
  const schoolTasks = new Map<string, TronClassDueWorkTask>();
  const schoolPlanUnavailable = new Map<string, string>();
  const ambiguousTaskIds = new Set<string>();
  const orders = new Set<string>(),
    clubs = new Set<string>();
  const cards: Card[] = [];
  const clearStudyProposals = () => {
    for (let index = cards.length - 1; index >= 0; index--)
      if (cards[index].coursework) cards.splice(index, 1);
    for (const key of cache.keys()) if (key.startsWith('propose_study_plan')) cache.delete(key);
  };
  const publicCourseResults: AssistantPublicCourseResult[] = [];
  const sourceEventRequested = publicEventCalendarSourceIntent(executionQuestion, now);
  const sourcePostActionRequested = publicPostSourceReferenced(executionQuestion, now);
  let publicEventReadAttempted = false;
  let publicEventRead: PublicCampusRead | undefined;
  let publicEventReadGeneration = 0;
  const requiresEventSelection = () => sourceEventRequested || publicEventReadAttempted;
  async function requirePermission(key: AssistantPermissionKey) {
    try {
      await requireAssistantPermission(adapter, key);
      operationSignal()?.throwIfAborted();
    } catch (error) {
      // Repeated calls cannot reuse an earlier card after its grant was revoked.
      for (let i = cards.length - 1; i >= 0; i--) {
        if (proposalPermission(cards[i].tool) === key) cards.splice(i, 1);
      }
      for (const cached of cache.keys()) {
        const name = cached.slice(0, cached.indexOf('{'));
        if (proposalPermission(name) === key) cache.delete(cached);
      }
      throw error;
    }
  }
  let proposalSeq: string | undefined;
  const sequence = () => (proposalSeq ||= beginProposal(binding, now));
  const diningIds = new Set<string>();
  const foodLocations = new Set<string>();
  const getLedger = () =>
    (ledger ||= adapter.ledger().then((value) => {
      if (value.schoolId !== binding.schoolId) return fail('FORBIDDEN_SCOPE', 403);
      return value;
    }));
  const courseIds: string[] = [],
    tenantIds: string[] = [];
  const getCourses = (purpose: 'catalog' | 'coursework' = 'coursework', reserveApiCalls = 0) => {
    if (!courseSelections.has(purpose)) {
      courseSelections.set(purpose, adapter.courses({ purpose, ...(reserveApiCalls ? { reserveApiCalls } : {}) }).then(result => {
        for (const row of result.courses) if (!courseIds.includes(row.id)) courseIds.push(row.id);
        return result;
      }));
    }
    return courseSelections.get(purpose)!;
  };
  const getRealms = () =>
    (realms ||= adapter.realms().then((rows) => {
      tenantIds.push(...rows.filter((r) => r.schoolId === binding.schoolId).map((r) => r.tenantId));
      return rows;
    }));
  async function course(a: Obj) {
    const workspaceId = String(a.workspaceId);
    if (courseIds.includes(workspaceId)) return;
    // A summary's budget is not an authorization boundary. A selected course
    // outside that summary still gets the same fresh, school-scoped membership
    // check used by the structured coursework planner.
    if (adapter.course) {
      const selected = await adapter.course(workspaceId);
      if (!selected || selected.id !== workspaceId) return fail('FORBIDDEN_SCOPE', 403);
      courseIds.push(selected.id);
      return;
    }
    if (!(await getCourses()).courses.some((c) => c.id === workspaceId)) return fail('FORBIDDEN_SCOPE', 403);
  }
  async function tenant(a: Obj, readOnly = false) {
    const realms = await getRealms(); const scoped = realms.filter((r) => r.schoolId === binding.schoolId); const visible = scoped.length || !readOnly ? scoped : realms;
    const matched = visible.filter((r) => r.tenantId.toLowerCase() === String(a.tenantId || '').toLowerCase());
    if (matched.length === 1) a.tenantId = matched[0].tenantId;
    if (!a.tenantId && visible.length === 1) a.tenantId = visible[0].tenantId;
    if (
      !(await getRealms()).some((r) => r.tenantId === a.tenantId && r.schoolId === binding.schoolId)
    )
      return fail('FORBIDDEN_SCOPE', 403);
  }
  async function work(courseId: string) {
    if (!workCache.has(courseId)) workCache.set(courseId, adapter.work(courseId));
    const found = await workCache.get(courseId)!;
    found.forEach((t) => {
      const previous = tasks.get(t.id);
      if (previous && (previous.courseId !== t.courseId || previous.kind !== t.kind)) ambiguousTaskIds.add(t.id);
      tasks.set(t.id, t);
    });
    return found;
  }
  async function dueWork(a: Obj, options: { sequentialNative?: boolean } = {}) {
    const from = date(a.from || taipeiDate(now)),
      to = date(a.to || addDays(from, 6));
    if (to < from || Date.parse(to) - Date.parse(from) > 30 * 86400000) return fail();
    const unqueried: { id: string; title: string; reason: string }[] = [];
    const found: ((Task & { courseTitle: string }) | TronClassDueWorkTask)[] = [];
    // School coursework is independent of a nuni class-workspace. Read it before
    // workspace fan-out can spend the API allowance needed to revalidate the
    // platform account. Only a per-request read is cached, never across accounts.
    let school: TronClassDueWorkRead | undefined;
    if (binding.schoolId === 'pu' && readScopeAllowsTool(readScope, 'get_tronclass')) {
      if (adapter.tronClassDueWork) {
        schoolDueRead ||= adapter.tronClassDueWork();
        try {
          school = await schoolDueRead;
          operationSignal()?.throwIfAborted();
          found.push(...school.tasks);
          school.tasks.forEach(task => schoolTasks.set(task.id, task));
          unqueried.push(...school.unqueried);
          if (school.unavailable)
            unqueried.push({ id: 'tronclass', title: 'TronClass', reason: school.unavailable });
        } catch (error) {
          operationSignal()?.throwIfAborted();
          if (isSessionInvalidation(error)) throw error;
          school = { source: 'tronclass', tasks: [], partial: true, unqueried: [], href: '/tronclass', unavailable: 'unavailable' };
          unqueried.push({ id: 'tronclass', title: 'TronClass', reason: (error as { code?: string }).code || 'UNAVAILABLE' });
        }
      } else if (!adapter.simulation) {
        school = { source: 'tronclass', tasks: [], partial: true, unqueried: [], href: '/tronclass', unavailable: 'unavailable' };
        unqueried.push({ id: 'tronclass', title: 'TronClass', reason: 'TRONCLASS_UNAVAILABLE' });
      }
    }
    let list: Awaited<ReturnType<Adapter['courses']>>['courses'] = [];
    let courseCoveragePartial = false;
    let unverifiedCourseCount: number | undefined;
    const schoolStudyCandidates = studyPlanSelect(executionQuestion) ? (school?.tasks ?? [])
      .filter(task => task.submitted === false && task.dueAt && Date.parse(task.dueAt) > now)
      .slice(0, 4) : [];
    // Each exact school batch needs two account checks as well as its read;
    // every proposed event also needs a final source check. Keep the native
    // course-index read possible, then reserve what the available budget can
    // cover. Unread courses and unplanned school work remain explicit below.
    const schoolPlanningCost = (ledger ? 0 : 1) + 3 * new Set(schoolStudyCandidates.map(task => task.courseworkSource.courseId)).size +
      schoolStudyCandidates.length;
    const reservedPlanningCalls = schoolStudyCandidates.length
      ? Math.min(10, schoolPlanningCost, Math.max(0, (adapter.remainingApiCalls?.() ?? 12) - 1)) : 0;
    try {
      ({ courses: list, partial: courseCoveragePartial, unverifiedCourseCount } = await getCourses('coursework', reservedPlanningCalls));
    } catch (error) {
      operationSignal()?.throwIfAborted();
      if (isSessionInvalidation(error)) throw error;
      courseCoveragePartial = true;
      unqueried.push({ id: 'class-workspaces', title: 'nuni 課程', reason: (error as { code?: string }).code || 'UNAVAILABLE' });
    }
    // Reserve whole assignment/quiz pairs before starting parallel work.
    let remaining = (adapter.remainingApiCalls?.() ?? 12) - reservedPlanningCalls;
    const selected = list.filter((c) => {
      if (workCache.has(c.id)) return true;
      if (remaining < 2) {
        unqueried.push({ ...c, reason: 'API_BUDGET_EXCEEDED' });
        return false;
      }
      remaining -= 2;
      return true;
    });
    const readCourse = async (c: (typeof selected)[number]) => {
      try {
        found.push(
          ...(await bounded(
            (child) => withOperationSignal(child, () => work(c.id)),
            operationSignal() || new AbortController().signal,
            3000,
          )).map((task) => ({ ...task, courseTitle: c.title })),
        );
      } catch (e) {
        if (isSessionInvalidation(e)) throw e;
        unqueried.push({ ...c, reason: (e as { code?: string }).code || 'UNAVAILABLE' });
      }
    };
    // Fallback context historically stops before the next private source on
    // session invalidation. Keep that guarantee while sharing the same source
    // projection and permissions with ordinary coursework queries.
    if (options.sequentialNative) {
      for (const c of selected) await readCourse(c);
    } else await Promise.all(selected.map(readCourse));
    found.sort((a, b) => (a.dueAt ? Date.parse(a.dueAt) : Infinity) - (b.dueAt ? Date.parse(b.dueAt) : Infinity));
    const end = Date.parse(addDays(to, 1) + 'T00:00:00+08:00');
    const start = Date.parse(from + 'T00:00:00+08:00');
    const inRange = (t: { dueAt: string | null }) => Boolean(t.dueAt && Date.parse(t.dueAt) >= start && Date.parse(t.dueAt) < end);
    const pending = found.filter((t) => t.submitted === false && t.state === 'open');
    return {
      from,
      to,
      pending: pending.filter(
        (t) => t.dueAt && Date.parse(t.dueAt) >= Math.max(now, start) && Date.parse(t.dueAt) < end,
      ),
      undated: pending.filter((t) => !t.dueAt),
      submitted: found.filter((t) => t.submitted === true && inRange(t)),
      overdue: found.filter((t) => t.submitted === false && inRange(t) && t.dueAt && Date.parse(t.dueAt) < now),
      unconfirmed: found.filter((t) => t.submitted === null && (!t.dueAt || inRange(t))),
      partial: courseCoveragePartial || school?.partial === true || unqueried.length > 0,
      unqueried,
      ...(unverifiedCourseCount ? { unverifiedCourseCount } : {}),
      source: school ? 'class-workspaces / tronclass' : 'class-workspaces',
      ...(school ? { school: {
        source: 'tronclass', fetchedAt: school.fetchedAt, partial: school.partial,
        ...(school.unavailable ? { unavailable: school.unavailable } : {}), href: school.href,
      } } : {}),
    };
  }
  async function propose(raw: Obj, studyTask?: Task, requestQuestion = executionQuestion, gradingGuard?: GradingGuard) {
    if (!studyTask && requiresEventSelection()) return fail('CAMPUS_EVENT_SELECTION_REQUIRED', 409);
    if (!writes)
      return {
        unavailable: 'WRITES_DISABLED',
        href: pageHref({ page: 'calendar' }, binding.schoolId),
      };
    const explicit = parseAssistantCalendarIntent(requestQuestion, now);
    if (!exactEventArguments && typeof raw.title === 'string' && /^寫/.test(raw.title) &&
      !(explicit?.kind === 'draft' && raw.title === explicit.event.title))
      raw = { ...raw, title: studyTitle(raw.title) };
    const l = await getLedger();
    const priorEvents = cards.filter((card) => card.tool === 'propose_personal_event');
    validateEventProposal(l, raw, priorEvents.map(card => eventArgs(card.args)), now, scheduleIntent(executionQuestion));
    await requirePermission('createPersonalEvent');
    const studyGuard = studyTask ? studyGuardForTask(studyTask, 'study') : undefined;
    if (studyGuard) {
      try {
        await assertCourseworkSourceCurrent(adapter, studyGuard);
        operationSignal()?.throwIfAborted();
      } catch (error) {
        clearStudyProposals();
        throw error;
      }
    }
    // A concurrent/late public lookup cannot turn these model-supplied fields
    // into a source-bound event while ledger or permission reads were pending.
    if (!studyTask && requiresEventSelection()) return fail('CAMPUS_EVENT_SELECTION_REQUIRED', 409);
    const card = signCard(
      binding,
      'propose_personal_event',
      raw,
      l.revision + priorEvents.length,
      secret,
      now,
      sequence(),
      priorEvents.at(-1),
      studyGuard, gradingGuard,
    );
    cards.push(card);
    return { proposed: true, ...raw, requiresConfirmation: true };
  }
  async function dispatch(name: string, raw: unknown, requestQuestion = executionQuestion, gradingGuard?: GradingGuard): Promise<unknown> {
    const a = validateTool(name, raw);
    switch (name) {
      case 'get_my_profile':
        if (!adapter.personalProfile || binding.schoolId !== 'pu')
          return { source: 'tronclass', schoolId: binding.schoolId, checkedAt: new Date(now).toISOString(),
            status: 'unavailable', reason: binding.schoolId === 'pu' ? 'source_unavailable' : 'unsupported_school' };
        return adapter.personalProfile();
      case 'get_teaching_overview':
      case 'get_merchant_overview': {
        if (!connectedServiceReads(readScope.question).some(read =>
          read.tool === name && canonical(read.args) === canonical(a)))
          return fail('ROLE_READ_QUERY_MISMATCH');
        if (name === 'get_teaching_overview') {
          if (!adapter.teachingOverview) return fail('TEACHING_UNAVAILABLE', 503);
          return parseRoleWorkspaceResult(name, await adapter.teachingOverview(a), binding.schoolId, a);
        }
        if (!adapter.merchantOverview) return fail('MERCHANT_UNAVAILABLE', 503);
        const result = parseRoleWorkspaceResult(name,
          await adapter.merchantOverview(a, merchantRetryTarget), binding.schoolId, a, merchantRetryTarget);
        // Adapter implementations, including fixtures, cannot return another store on retry.
        if (merchantRetryTarget && (!('selected' in result) || !result.selected ||
          result.selected.tenantId !== merchantRetryTarget.tenantId ||
          result.selected.locationId !== merchantRetryTarget.locationId)) return fail('FORBIDDEN_SCOPE', 403);
        return result;
      }
      case 'get_library_catalog':
      case 'get_public_social':
      case 'get_school_info': {
        const requested = connectedServiceReads(readScope.question);
        if (parsePublicLibraryRequest(readScope.question, binding.schoolId))
          requested.push({ tool: 'get_library_catalog', args: {}, serviceId: 'library', label: '查圖書館公開服務' });
        if (!requested.some(read => read.tool === name && canonical(read.args) === canonical(a)))
          return fail('PUBLIC_READ_QUERY_MISMATCH');
        if (name === 'get_library_catalog') return parseLibraryCatalogResult(readLibraryCatalog(binding.schoolId, a, now), binding.schoolId, a);
        if (name === 'get_school_info') return parseSchoolInfoResult(readSchoolInfo(binding.schoolId, a, now), binding.schoolId, a);
        if (!adapter.publicSocial) return fail('PUBLIC_SOCIAL_UNAVAILABLE', 503);
        return parsePublicSocialResult(await adapter.publicSocial(a), binding.schoolId, a);
      }
      case 'get_campus_map': {
        const args = parseCampusMapArguments(a);
        if (!adapter.campusMap) return fail('CAMPUS_MAP_UNAVAILABLE', 503);
        const result = await adapter.campusMap(args);
        return parseCampusMapResult(result, binding.schoolId, args);
      }
      case 'get_lost_found': {
        lostFoundListInput(a, binding.schoolId);
        if (!adapter.lostFound) return fail('LOST_FOUND_UNAVAILABLE', 503);
        const result = await adapter.lostFound(a);
        return parseLostFoundResult(result, binding.schoolId, a);
      }
      case 'get_campus_announcements':
      case 'get_campus_events': {
        if (!adapter.publicCampus) return fail('PUBLIC_CAMPUS_UNAVAILABLE', 503);
        const kind = name === 'get_campus_announcements' ? 'announcements' : 'events';
        const result = await adapter.publicCampus(kind, Number(a.limit ?? 5));
        return parsePublicCampusResult(result, binding.schoolId, kind);
      }
      case 'get_public_courses': {
        const search = parsePublicCourseArguments(a);
        const requested = publicCourseSearches(readScope.question, binding.schoolId);
        if (!requested.some(item => canonical(publicCourseArguments(item)) === canonical(a)))
          return fail('PUBLIC_COURSE_QUERY_MISMATCH');
        if (!adapter.publicCourses) return fail('PUBLIC_COURSES_UNAVAILABLE', 503);
        const data = await adapter.publicCourses(search);
        const result = { search, data };
        if (!parseAssistantPublicCourseResults([...publicCourseResults, result])?.length)
          return fail('INVALID_PUBLIC_COURSE_RESULT', 502);
        publicCourseResults.push(result);
        return result;
      }
      case 'list_campus_services': {
        const selected = a.serviceId ? getAssistantService(a.serviceId) : null;
        const services = a.serviceId ? (selected ? [selected] : []) : ASSISTANT_SERVICES;
        const offset = Number(a.offset || 0), limit = Number(a.limit || 6);
        return {
          source: 'service-directory',
          schoolId: binding.schoolId,
          services: services.slice(offset, offset + limit).map((service) => ({
            id: service.id,
            label: service.label,
            summary: service.summary,
            access: service.access,
            capability: getAssistantServiceCapability(service.id),
            href: assistantServiceHref(service.id, binding.schoolId, 'platform'),
          })),
          total: services.length,
          nextOffset: offset + limit < services.length ? offset + limit : null,
          note: '這是服務入口與接通範圍，不代表已查詢私人資料或已執行操作；登入與角色權限由目的服務確認。',
        };
      }
      case 'get_imported_academics': {
        const ledger = await getLedger();
        return summarizeImportedAcademics({
          records: ledger.records,
          schoolId: binding.schoolId,
          availability: 'available',
          fetchedAt: new Date(now).toISOString(),
          updatedAt: ledger.updatedAt,
          ...(a.academicYear !== undefined && { academicYear: String(a.academicYear) }),
          ...(a.semester !== undefined && { semester: String(a.semester) }),
          offset: Number(a.offset || 0),
          limit: Number(a.limit || 5),
        });
      }
      case 'get_food_locations': {
        if (!a.tenantId) {
          const realms = await getRealms(); const scoped = realms.filter((r) => r.schoolId === binding.schoolId); const visible = scoped.length ? scoped : realms;
          if (visible.length !== 1)
            return {
              realms: visible.slice(0, 5),
              nextStep:
                '使用上述 tenantId 呼叫 get_food_locations；沒有 realm 表示目前 scope 未連接',
            };
        }
        await tenant(a);
        if (!adapter.food) return { unavailable: 'NOT_CONNECTED' };
        const data = object(await adapter.food.locations(String(a.tenantId)));
        if (Array.isArray(data.locations))
          data.locations.forEach((v) => foodLocations.add(a.tenantId + ':' + id(object(v).id)));
        return {
          locations: Array.isArray(data.locations)
            ? data.locations.map((v) => {
                const row = object(v);
                return { tenantId: a.tenantId, id: row.id, name: row.name, state: row.state };
              })
            : [],
          truncated: Boolean(data.nextCursor),
          completePageHref: '/food?tenant=' + encodeURIComponent(String(a.tenantId)),
        };
      }
      case 'get_food_menu': {
        await tenant(a);
        if (!a.locationId)
          return {
            ...object(await dispatch('get_food_locations', { tenantId: a.tenantId })),
            nextStep: '用上述 location id 呼叫 get_food_menu',
          };
        if (!adapter.food || !foodLocations.has(a.tenantId + ':' + a.locationId))
          return fail('FORBIDDEN_SCOPE', 403);
        const menu = await adapter.food.menu(String(a.tenantId), String(a.locationId));
        return {
          locationId: menu.location.id,
          items: menu.sections
            .flatMap((s) => s.items)
            .filter((i) => i.available && (!a.maxPrice || i.basePrice.amountMinor <= Number(a.maxPrice) * 100))
          .sort((x, y) => x.basePrice.amountMinor - y.basePrice.amountMinor)
            .slice(0, 5)
            .map((item) => ({
              id: item.id,
              name: item.name,
              amountMinor: item.basePrice.amountMinor,
              tags: item.dietaryTags,
              groups: item.optionGroups.map((g) => ({
                min: g.minimumSelections,
                max: g.maximumSelections,
                options: g.options
                  .filter((o) => o.available)
                  .map((o) => ({ id: o.id, name: o.name, deltaMinor: o.priceDelta.amountMinor })),
              })),
            })),
          partial: true,
          completePageHref:
            '/food?tenant=' +
            encodeURIComponent(String(a.tenantId)) +
            '&location=' +
            encodeURIComponent(String(a.locationId)),
        };
      }
      case 'propose_food_order': {
        await tenant(a);
        if (!adapter.food || !foodLocations.has(a.tenantId + ':' + a.locationId))
          return fail('FORBIDDEN_SCOPE', 403);
        const cart = cartArgs(a);
        if (Date.parse(cart.requestedPickupAt) <= now) return fail('INVALID_PICKUP_TIME');
        const summary = priceCart(cart, await adapter.food.menu(cart.tenantId, cart.locationId));
        const mode = adapter.food.enabled() && !adapter.food.paymentRequired ? 'order' : 'page';
        const args = {
          cart,
          summary,
          mode,
          href: foodHref(cart),
          reason: !(adapter.food.onlineEnabled?.() ?? adapter.food.enabled())
            ? '線上點餐尚未開放；帶到點餐頁'
            : !adapter.food.enabled()
              ? '助理下單尚未開放；帶到點餐頁'
              : adapter.food.paymentRequired
                ? '此訂單需付款，請到點餐頁完成'
                : '確認後下單，自取',
        };
        await requirePermission('prepareFoodOrder');
        cards.push(signCard(binding, name, args, 0, secret, now, sequence()));
        return { proposed: true, mode, reason: args.reason, summary, href: args.href, requiresConfirmation: true };
      }
      case 'reorder_last_food_order': {
        await tenant(a);
        const listed = object(await dispatch('list_food_orders', { tenantId: a.tenantId }));
        const rows = Array.isArray(listed.orders) ? listed.orders : [];
        if (!rows.length)
          return {
            unavailable: 'NO_RECENT_ORDER',
            nextStep: '沒有近期訂單可重點；請改查菜單後直接備單',
          };
        const newest = rows.reduce((best, raw) => {
          const row = object(raw);
          const next = Date.parse(String(row.createdAt ?? ''));
          const current = Date.parse(String(object(best).createdAt ?? ''));
          return (Number.isFinite(next) ? next : Number.NEGATIVE_INFINITY) >
            (Number.isFinite(current) ? current : Number.NEGATIVE_INFINITY)
            ? row
            : object(best);
        }, object(rows[0]));
        const detail = object(
          await dispatch('get_food_order', { tenantId: a.tenantId, orderId: newest.id }),
        );
        if (typeof detail.locationId !== 'string' || !detail.locationId)
          return fail('INVALID_INPUT');
        const pickup = pickupAt(now, a.requestedPickupAt, executionQuestion);
        const items = (Array.isArray(detail.lines) ? detail.lines : []).slice(0, 5).map((raw) => {
          const line = object(raw);
          const selected = Array.isArray(line.selectedOptionIds)
            ? line.selectedOptionIds
            : Array.isArray(line.selectedOptions)
              ? line.selectedOptions.map((option) => object(option).optionId).filter((v) => typeof v === 'string')
              : [];
          return {
            menuItemId: line.menuItemId,
            quantity: Number.isInteger(line.quantity) ? line.quantity : 1,
            selectedOptionIds: selected,
          };
        });
        if (!items.length) return fail('INVALID_INPUT');
        return dispatch('propose_food_order', {
          tenantId: a.tenantId,
          locationId: detail.locationId,
          requestedPickupAt: pickup,
          items,
        });
      }
      case 'get_tronclass':
        if (!adapter.tronClassOverview || binding.schoolId !== 'pu') return fail('TRONCLASS_UNAVAILABLE', 503);
        return adapter.tronClassOverview(parseTronClassOverviewArgs(a));
      case 'get_due_work':
        return dueWork(a);
      case 'get_day_overview': {
        const day = date(a.date);
        const l = await getLedger();
        const due = await dueWork({ from: day, to: day });
        const classes = schedule(l, day, day);
        let free: unknown;
        try {
          free = freeTime(l, { date: day }, day === taipeiDate(now) ? now : undefined);
        } catch {
          free = { incomplete: true, note: '課表或事件不完整，無法判定空檔' };
        }
        return {
          date: day,
          schedule: classes,
          events: calendar(l, day, day),
          due,
          free,
          partial: due.partial || classes.unplaced > 0 || Boolean((free as Obj).incomplete),
          coverage: '僅已同步資料；不得推測未查到的課表',
        };
      }
      case 'get_today_context':
        return context();
      case 'get_schedule':
        return schedule(await getLedger(), String(a.from), String(a.to));
      case 'get_calendar':
        return {
          events: calendar(await getLedger(), String(a.from), String(a.to)),
          source: 'personal-imports',
        };
      case 'list_courses': {
        const found = await getCourses('catalog');
        return { courses: found.courses, truncated: found.partial,
          ...(found.unverifiedCourseCount ? { unverifiedCourseCount: found.unverifiedCourseCount } : {}) };
      }
      case 'get_course_work':
        if (!a.workspaceId) return dueWork({});
        await course(a);
        return (await work(String(a.workspaceId))).filter(
          (t) =>
            !a.kind ||
            a.kind === 'both' ||
            t.kind === (a.kind === 'assignments' ? 'assignment' : 'quiz'),
        );
      case 'get_materials':
        if (!a.workspaceId) {
          const found = await getCourses('catalog');
          return {
            courses: found.courses.slice(0, 20),
            partial: found.partial || found.courses.length > 20,
            ...(found.unverifiedCourseCount ? { unverifiedCourseCount: found.unverifiedCourseCount } : {}),
            nextStep: '用上述課程 id 作 workspaceId 呼叫 get_materials',
          };
        }
        await course(a);
        return adapter.materials(String(a.workspaceId), a.cursor as string | undefined);
      case 'list_food_orders': {
        await tenant(a);
        const value = await adapter.orders(String(a.tenantId), a.cursor as string | undefined, {
          state: a.state as string | undefined,
          limit: Number(a.limit || 5),
        });
        value.orders.forEach((o) => {
          orders.add(a.tenantId + ':' + o.id);
          if (typeof o.locationId === 'string' && o.locationId) foodLocations.add(a.tenantId + ':' + id(o.locationId));
        });
        return {
          ...value,
          ...(value.orders.length ? {} : { nextStep: '查無訂單；請省略 state 重查全部近期訂單，不代表沒有歷史訂單。' }),
          orders: value.orders
            .filter((o) => !a.state || o.state === a.state)
            .slice(0, Number(a.limit || 5)),
        };
      }
      case 'get_food_order': {
        await tenant(a);
        if (!orders.has(a.tenantId + ':' + a.orderId)) return fail('FORBIDDEN_SCOPE', 403);
        const order = object(await adapter.order(String(a.tenantId), String(a.orderId)));
        if (typeof order.locationId === 'string' && order.locationId) foodLocations.add(a.tenantId + ':' + id(order.locationId));
        return order;
      }
      case 'list_clubs': {
        if (a.membership === 'moderated') {
          if (taskProfile !== 'club') return fail('TASK_CONTEXT_MISMATCH', 409);
          if (!connectedServiceClauses(readRequestQuestion).some(clause => parseClubMembershipRead(clause)?.membership === 'moderated'))
            return fail('ROLE_READ_QUERY_MISMATCH');
        }
        await tenant(a);
        const value = await adapter.clubs(
          String(a.tenantId),
          String(a.membership || 'joined'),
          a.cursor as string | undefined,
        );
        value.communities.forEach((c) => clubs.add(a.tenantId + ':' + c.id));
        return value;
      }
      case 'get_club_feed':
        await tenant(a);
        if (!clubs.has(a.tenantId + ':' + a.communityId)) return fail('FORBIDDEN_SCOPE', 403);
        return adapter.feed(
          String(a.tenantId),
          String(a.communityId),
          a.cursor as string | undefined,
        );
      case 'get_dining': {
        if (a.locationId && !diningIds.has(String(a.locationId)))
          return fail('FORBIDDEN_SCOPE', 403);
        const data = await adapter.dining(a.locationId as string | undefined);
        data.cafeterias?.forEach((c) => diningIds.add(c.id));
        return data;
      }
      case 'get_notifications':
        return adapter.notifications(Number(a.limit || 5));
      case 'get_transit':
        return transitReader(a, requestQuestion);
      case 'get_campus_info':
        return {
          officialSource:
            a.kind === 'library' && binding.schoolId === 'pu'
              ? PROVIDENCE_LIBRARY_FLOOR_GUIDE_URL
              : a.kind === 'map'
                ? getOfficialCampusMapUrl(binding.schoolId)
                : null,
          source: '站內入口，未讀完整內容',
          href: pageHref({ page: a.kind }, binding.schoolId),
          note:
            a.kind === 'library' ? '可前往圖書館查詢館藏與服務；此步驟未查借閱紀錄或預約座位' : '請以頁面最新資料為準',
        };
      case 'find_free_time':
        return freeTime(await getLedger(), a, a.date === taipeiDate(now) ? now : undefined);
      case 'propose_personal_event':
        return propose(a, undefined, requestQuestion, gradingGuard);
      case 'propose_open_page': {
        if (a.entityId) {
          // A page proposal must not indirectly read student courses or buyer
          // orders while the active task context excludes those sources.
          if (taskProfile && taskProfile !== 'student' && ['classroom', 'orders'].includes(String(a.page)))
            return fail('TASK_CONTEXT_MISMATCH', 409);
          const entity = String(a.entityId);
          const observedOrders = a.page === 'orders'
            ? [...orders].filter((key) => key.endsWith(':' + entity))
            : [];
          if (a.page === 'classroom') await course({ workspaceId: entity });
          const allowed =
            a.page === 'classroom'
              ? true
              : a.page === 'orders'
                ? observedOrders.length === 1
                : a.page === 'cafeteria' && diningIds.has(entity);
          if (!allowed) return fail('FORBIDDEN_SCOPE', 403);
          if (a.page === 'orders') a.tenantId = id(observedOrders[0].slice(0, -entity.length - 1));
        }
        const card = signCard(binding, name, a, 0, secret, now, sequence());
        cards.push(card);
        return { proposed: true, requiresConfirmation: true };
      }
      case 'propose_study_plan': {
        const requested = Array.isArray(a.taskIds) ? (a.taskIds as string[]) : [];
        if (new Set(requested).size !== requested.length) return fail();
        const unread = requested.filter(key => schoolPlanUnavailable.has(key));
        if (requested.length && requested.some((k) => (!tasks.has(k) && !schoolPlanUnavailable.has(k)) || ambiguousTaskIds.has(k))) return fail('UNKNOWN_PENDING_TASK');
        const selected = (requested.length ? requested.filter(key => tasks.has(key)).map((k) => tasks.get(k)!) : [...tasks.values()].filter((t) => !t.submitted && t.state === 'open' && t.dueAt && Date.parse(t.dueAt) >= now))
          .sort((a, b) => (a.dueAt ? Date.parse(a.dueAt) : Infinity) - (b.dueAt ? Date.parse(b.dueAt) : Infinity))
          .slice(0, 4);
        if (selected.some(t => ambiguousTaskIds.has(t.id))) return fail('UNKNOWN_PENDING_TASK');
        if (selected.some((t) => t.submitted || t.state !== 'open'))
          return fail('UNKNOWN_PENDING_TASK');
        const blockTitle = typeof a.blockTitle === 'string' ? a.blockTitle.trim().slice(0, 40) : '';
        if (!selected.length && (!blockTitle || unread.length))
          return { planned: [], unplanned: unread.length,
            ...(unread.length ? { unavailable: unread.map(id => ({ id, reason: schoolPlanUnavailable.get(id) })) } : {}),
            note: unread.length ? '所選校方作業尚未完成重新核對，這次未建立安排' : '目前期間沒有未交作業可安排' };
        const days = [...new Set(Array.isArray(a.dates) && a.dates.length ? (a.dates as string[]) : [String(a.date)])]
          .filter((day) => day >= taipeiDate(now))
          .sort()
          .slice(0, 7);
        if (String(a.from || '08:00') >= String(a.to || '22:00'))
          return selected.length
            ? { planned: [], unplanned: selected.length + unread.length,
              ...(unread.length ? { unverifiedTasks: unread.map(id => ({ id, reason: schoolPlanUnavailable.get(id) })) } : {}),
              note: '指定時段沒有可安排空檔' }
            : { planned: [], unplanned: days.length, unplannedDates: days.map(day => ({ date: day, reason: 'no_free_time' })),
              note: '指定時段沒有可安排空檔' };
        const ledger = await getLedger();
        const slots = days.flatMap((day) => freeTime(ledger, { ...a, date: day }, now).slots);
        const minutes = Number(a.minMinutes || 60),
          planned: unknown[] = [];
        // Only a signed confirmation card counts as planned. A write-disabled
        // result is a page link, not a proposal, and is reported separately.
        const isProposal = (value: unknown) => !!value && typeof value === 'object' && (value as Obj).proposed === true;
        if (!selected.length) {
          // 「幫我安排空檔」with nothing due: keep the first free hour of each day
          // asked for, as a personal event the person confirms before it is written.
          const unplannedDates: { date: string; reason: 'no_free_time' | 'writes_disabled' | 'card_limit' }[] = [];
          let unavailable: unknown;
          for (const day of days) {
            if (planned.length >= 4) { unplannedDates.push({ date: day, reason: 'card_limit' }); continue; }
            const slot = slots.find((s) => s.date === day && s.minutes >= minutes);
            if (!slot) { unplannedDates.push({ date: day, reason: 'no_free_time' }); continue; }
            const start = Date.parse(`${slot.date}T${slot.startTime}:00+08:00`);
            const endTime = new Date(start + minutes * 60000 + 28800000).toISOString().slice(11, 16);
            const result = await propose({
              title: blockTitle, date: slot.date, startTime: slot.startTime, endTime, allDay: false,
            });
            if (isProposal(result)) planned.push(result);
            else { unavailable = result; unplannedDates.push({ date: day, reason: 'writes_disabled' }); }
          }
          return { planned, unplanned: days.length - planned.length,
            ...(unplannedDates.length ? { unplannedDates } : {}),
            ...(unavailable ? { unavailable } : {}),
            ...(planned.length ? {} : { note: unavailable ? '目前無法建立確認卡' : '指定時段沒有可安排空檔' }) };
        }
        let unavailable: unknown;
        for (const task of selected) {
          const slot = slots.find(
            (s) =>
              s.minutes >= minutes &&
              (!task!.dueAt ||
                Date.parse(`${s.date}T${s.startTime}:00+08:00`) + minutes * 60000 <=
                  Date.parse(task!.dueAt)),
          );
          if (!slot) continue;
          const start = Date.parse(`${slot.date}T${slot.startTime}:00+08:00`);
          const endTime = new Date(start + minutes * 60000 + 28800000).toISOString().slice(11, 16);
          const result = await propose({
            title: studyTitle(task!.title),
            date: slot.date,
            startTime: slot.startTime,
            endTime,
            allDay: false,
          }, task);
          if (!isProposal(result)) { unavailable = result; continue; }
          planned.push(result);
          slot.startTime = endTime;
          slot.minutes -= minutes;
        }
        return { planned, unplanned: selected.length - planned.length + unread.length,
          ...(unread.length ? { unverifiedTasks: unread.map(id => ({ id, reason: schoolPlanUnavailable.get(id) })) } : {}),
          ...(unavailable ? { unavailable } : {}) };
      }
    }
    return fail('UNKNOWN_TOOL');
  }
  function context() {
    if (!readScopeAllowsTool(readScope, 'get_today_context')) return fail('READ_SCOPE_RESTRICTED', 409);
    if (taskProfile && !assistantRoleToolAllowed(taskProfile, 'get_today_context'))
      return fail('TASK_CONTEXT_MISMATCH', 409);
    return (contextCache ||= buildContext());
  }
  async function buildContext() {
    const today = taipeiDate(now),
      missing: string[] = [],
      result: Obj = {
        now: new Date(now + 28800000).toISOString().replace('Z', '+08:00'),
        school: binding.schoolId,
        schoolSource: 'browse_scope',
        source: 'personal-imports / class-workspaces',
        coverage: '僅目前已同步且已授權讀取的個人資料；每項摘要最多三筆',
        simulation: adapter.simulation,
      };
    try {
      const l = await getLedger();
      const data = schedule(l, today, today);
      result.classes = data.classes.map((c) => [c.title, c.startTime, c.endTime, c.location]);
      result.next = data.classes.find((c) => c.start > now);
      result.events = calendar(l, today, addDays(today, 7)).slice(0, 3);
      result.updatedAt = l.updatedAt;
      if (data.unplaced) missing.push('unplaced_schedule');
    } catch (e) {
      if (isSessionInvalidation(e)) throw e;
      missing.push('personal-imports');
    }
    try {
      const due = await dueWork({ from: today, to: addDays(today, 6) }, { sequentialNative: true });
      if (due.partial) missing.push('course_coverage');
      result.due = due.pending.slice(0, 3);
      result.unconfirmedWork = due.unconfirmed.slice(0, 3);
      result.unqueriedCourses = due.unqueried;
      result.source = 'personal-imports / ' + due.source;
      if (due.school) result.schoolCoursework = due.school;
      const { courses: list } = await getCourses();
      result.courses = list.slice(0, 3);
      if (list.length > 3 && !due.partial) missing.push('course_coverage');
    } catch (e) {
      if (isSessionInvalidation(e)) throw e;
      missing.push('courses');
    }
    if (!studyPlanSelect(executionQuestion)) {
      try {
        result.realms = await getRealms();
        if (!(result.realms as unknown[]).length) missing.push('realm_school_mapping');
      } catch (e) {
        if (isSessionInvalidation(e)) throw e;
        missing.push('realms');
      }
    }
    if (!adapter.simulation) missing.push('notifications_NOT_CONNECTED');
    result.missing = missing;
    return result;
  }
  const known = new Map<string, { id: string; title: string }[]>();
  function remember(value: unknown, source: string) {
    if (Array.isArray(value)) {
      value.forEach((v) => remember(v, source));
      return;
    }
    if (!value || typeof value !== 'object') return;
    const row = value as Obj;
    if (typeof row.id === 'string' && typeof (row.title || row.name) === 'string') {
      const list = known.get(source) || [];
      if (!list.some((r) => r.id === row.id))
        list.push({ id: row.id, title: String(row.title || row.name) });
      known.set(source, list);
    }
    Object.values(row).forEach((v) => {
      if (v && typeof v === 'object') remember(v, source);
    });
  }
  return {
    cards,
    context,
    get publicCourseResults() { return [...publicCourseResults]; },
    get publicEventReadAttempted() { return publicEventReadAttempted; },
    get publicEventRead() { return publicEventRead; },
    recovery(name: string) {
      if ((name === 'propose_personal_event' && requiresEventSelection()) ||
          (name === 'propose_study_plan' && sourceEventRequested))
        return { nextStep: CAMPUS_EVENT_SELECTION_REQUIRED_MESSAGE, availableIds: [] };
      const next: Record<string, string> = {
        get_dining: '先呼叫 get_dining {} 取得 locationId',
        get_food_locations:
          '呼叫 get_food_locations {} 列出可用 realm，或用 context 中的 tenantId 重試',
        list_food_orders: '可省略 tenantId；多 realm 時用 context 可見 tenantId 重試',
        list_clubs: '可省略 tenantId；多 realm 時用 context 可見 tenantId 重試',
        get_food_menu: '先呼叫 get_food_locations {} 取得 tenantId/locationId',
        propose_food_order: '先呼叫 get_food_locations，再 get_food_menu；依菜單 id 重試',
        reorder_last_food_order:
          '請省略全部參數後重試；伺服器會讀最近一筆自己的訂單並填入取餐時間，勿傳 HH:mm',
        get_course_work: '先呼叫 list_courses，使用回傳的 workspaceId',
        get_materials: '先呼叫 list_courses，使用回傳的 workspaceId',
        get_food_order: '先呼叫 list_food_orders 取得 orderId',
        get_club_feed: '先呼叫 list_clubs 取得 communityId',
        propose_study_plan: '可省略 taskIds；伺服器會用已讀取的未交作業安排，勿向使用者索取代碼',
        get_transit: '靜宜即時到站用 campus-next；目的地用 direct + destination；站牌用 campus/search，arrivals 僅接受本輪查得的 city/stopId。過期資料不報即時分鐘',
      };
      return {
        ...(name === 'get_public_courses' ? {
          requestedQueries: publicCourseSearches(readScope.question, binding.schoolId).map(publicCourseArguments),
        } : {}),
        nextStep:
          next[name] || `依 ${name} schema 補正參數後重試；日期 YYYY-MM-DD、時間 HH:mm，不猜 id`,
        availableIds: (['get_public_courses', 'get_public_social', 'get_school_info', 'get_library_catalog', 'get_teaching_overview', 'get_merchant_overview'].includes(name) ? [] : ['list_food_orders', 'list_clubs', 'get_food_locations'].includes(name)
          ? tenantIds
          : name === 'get_dining'
            ? [...diningIds]
            : name === 'get_food_order'
              ? [...orders]
              : name === 'propose_food_order'
                ? [...foodLocations, ...(known.get('get_food_menu') || []).map((r) => r.id)]
                : name.includes('food')
                  ? [...foodLocations]
                  : name.includes('club')
                    ? [...clubs]
                    : /course|materials/.test(name)
                      ? courseIds
                      : name.includes('study')
                        ? [...tasks.keys()]
                        : tenantIds
        ).slice(0, 5),
      };
    },
    withSignal: withOperationSignal,
    async call(name: string, raw: unknown, requestQuestion = executionQuestion, gradingGuard?: GradingGuard) {
      // Enforce opt-outs before argument repair, tenant lookup, proposals or
      // cache access. Filtering the model's advertised tools alone is not a gate.
      if (!readScopeAllowsTool(readScope, name)) return fail('READ_SCOPE_RESTRICTED', 409);
      // Context selection can narrow tool use, never authorize a new resource.
      // Check before argument repair, pre-reads, permissions or cache access.
      if (taskProfile && !assistantRoleToolAllowed(taskProfile, name))
        return fail('TASK_CONTEXT_MISMATCH', 409);
      if (sourcePostActionRequested && proposalPermission(name))
        return fail('PUBLIC_POST_ACTION_SOURCE_UNVERIFIED', 409);
      let eventReadGeneration: number | undefined;
      // Mark the attempt before argument validation or I/O. A failed lookup
      // must not authorize a guessed event, nor revive a previous choice list.
      if (name === 'get_campus_events') {
        publicEventReadAttempted = true;
        publicEventRead = undefined;
        eventReadGeneration = ++publicEventReadGeneration;
      }
      if ((name === 'propose_personal_event' && requiresEventSelection()) ||
          (name === 'propose_study_plan' && sourceEventRequested))
        return fail('CAMPUS_EVENT_SELECTION_REQUIRED', 409);
      const permission = proposalPermission(name);
      if (permission) await requirePermission(permission);
      const cleaned = { ...object(raw) };
      if (!exactEventArguments && name === 'propose_personal_event') {
        const spoken = parseSpokenClock(requestQuestion);
        if (spoken) {
          const window = studyWindow(requestQuestion);
          if (
            window.from < window.to &&
            (personalSlotSelect(requestQuestion) || !parseClock(cleaned.startTime))
          ) {
            cleaned.startTime = window.from;
            cleaned.endTime = window.to;
            if (cleaned.allDay === undefined) cleaned.allDay = false;
          }
        }
      }
      if (name === 'propose_study_plan' || name === 'find_free_time') {
        const window = studyWindow(requestQuestion);
        const ranged = parseRange(cleaned.from) || parseRange(cleaned.to);
        const from = parseClock(cleaned.from) || ranged?.from || window.from;
        const to = parseClock(cleaned.to) || ranged?.to || window.to;
        if (from && to) {
          const requestedWindow = name === 'propose_study_plan' &&
            (parseSpokenClock(requestQuestion) || PERIODS.some(([pattern]) => pattern.test(requestQuestion)));
          cleaned.from = requestedWindow && from < window.from ? window.from : from;
          cleaned.to = requestedWindow && to > window.to ? window.to : to;
        }
        if (cleaned.minMinutes !== undefined) {
          const minutes = Number(cleaned.minMinutes);
          const max = name === 'find_free_time' ? 480 : 180;
          cleaned.minMinutes = Number.isInteger(minutes)
            ? Math.min(max, Math.max(15, minutes))
            : 60;
        }
        if (cleaned.date !== undefined) cleaned.date = date(cleaned.date);
      }
      if (name === 'propose_study_plan') {
        if (cleaned.taskIds === undefined && cleaned.taskId !== undefined)
          cleaned.taskIds = Array.isArray(cleaned.taskId) ? cleaned.taskId : [cleaned.taskId];
        delete cleaned.taskId;
        if (typeof cleaned.taskIds === 'string' && cleaned.taskIds.trim())
          cleaned.taskIds = [cleaned.taskIds];
        const day = typeof cleaned.date === 'string' ? String(cleaned.date) : taipeiDate(now);
        await dueWork({ from: day, to: addDays(day, 6) });
        if (!Array.isArray(cleaned.taskIds) || !cleaned.taskIds.length) {
          const pending = [...[...tasks.values()].filter(task => !task.courseworkSource),
            ...schoolTasks.values()]
            .filter((row) => row.submitted === false && row.state === 'open' && row.dueAt && Date.parse(row.dueAt) >= now)
            .sort((a, b) => Date.parse(a.dueAt!) - Date.parse(b.dueAt!))
            .slice(0, 4)
            .map((row) => row.id);
          if (pending.length) cleaned.taskIds = pending;
          else delete cleaned.taskIds;
        }
        const selectedIds = Array.isArray(cleaned.taskIds) ? cleaned.taskIds : [];
        const selectedSchoolTasks = selectedIds.flatMap(key => typeof key === 'string' && schoolTasks.has(key)
          ? [schoolTasks.get(key)!] : []);
        if (selectedSchoolTasks.length) {
          // A native workspace cannot acquire a school's authority by using a
          // matching display ID. Source identity remains the only authority.
          if (selectedSchoolTasks.some(item => tasks.has(item.id) && !tasks.get(item.id)!.courseworkSource))
            return fail('UNKNOWN_PENDING_TASK', 409);
          const previous = new Map(selectedSchoolTasks.flatMap(item => tasks.has(item.id)
            ? [[item.id, tasks.get(item.id)!] as const] : []));
          let checked: Awaited<ReturnType<typeof loadTronClassStudyTasks>>;
          try { checked = await loadTronClassStudyTasks(adapter, selectedSchoolTasks, { reserveLedgerRead: !ledger }); }
          catch (error) { clearStudyProposals(); throw error; }
          for (const item of selectedSchoolTasks) { tasks.delete(item.id); schoolPlanUnavailable.delete(item.id); }
          const changed = [...checked.tasks].some(([key, task]) => previous.has(key) &&
            canonical(studyGuardForTask(previous.get(key)!, 'study')) !== canonical(studyGuardForTask(task, 'study')));
          if (changed) { clearStudyProposals(); return fail('COURSEWORK_CHANGED', 409); }
          checked.tasks.forEach((task, key) => tasks.set(key, task));
          checked.unavailable.forEach(item => schoolPlanUnavailable.set(item.id, item.reason));
          // A repeated model call cannot retrieve an old proposal after its
          // school source or grant stopped verifying.
          if (checked.unavailable.some(item => previous.has(item.id))) {
            clearStudyProposals();
            return fail('COURSEWORK_CHANGED', 409);
          }
        }
      }
      if (name === 'list_food_orders' && reorder) delete cleaned.state;
      if (name === 'reorder_last_food_order' || name === 'propose_food_order')
        cleaned.requestedPickupAt = pickupAt(now, cleaned.requestedPickupAt, requestQuestion);
      // Public content readers do not reinterpret unsupported school, date or
      // endpoint fields as an unfiltered query for the bound campus.
      if (['get_campus_announcements', 'get_campus_events', 'get_lost_found', 'get_campus_map', 'get_public_social', 'get_school_info', 'get_library_catalog', 'get_teaching_overview', 'get_merchant_overview'].includes(name)) validateTool(name, cleaned);
      const ignored = Object.keys(cleaned).filter((k) => !(k in (definitions[name]?.[0] || {})));
      if (name === 'get_transit' && (cleaned.action === 'campus' || cleaned.action === 'campus-next')) {
        for (const key of ['city', 'stopId']) if (key in cleaned) ignored.push(key);
      }
      ignored.forEach((k) => delete cleaned[k]);
      if (name === 'propose_food_order' && Array.isArray(cleaned.items)) {
        cleaned.items = cleaned.items.map((item) => {
          const row = { ...object(item) };
          for (const key of Object.keys(row))
            if (!['menuItemId', 'quantity', 'selectedOptionIds'].includes(key)) {
              ignored.push('items.' + key);
              delete row[key];
            }
          return row;
        });
      }
      const sources: Record<string, string[]> = {
        workspaceId: ['list_courses'],
        orderId: ['list_food_orders'],
        communityId: ['list_clubs'],
        locationId: ['get_food_locations', 'get_dining'],
        taskIds: ['get_due_work', 'get_day_overview'],
        menuItemId: ['get_food_menu'],
        selectedOptionIds: ['get_food_menu'],
        entityId:
          cleaned.page === 'classroom'
            ? ['list_courses']
            : cleaned.page === 'orders'
              ? ['list_food_orders']
              : ['get_dining'],
      };
      function resolve(value: unknown, key: string): unknown {
        const rows = (sources[key] || []).flatMap((source) => known.get(source) || []);
        if (key === 'taskIds') rows.push(...tasks.values());
        if (rows.some((r) => r.id === value)) return value;
        const matches = [
          ...new Map(rows.filter((r) => r.title === value).map((r) => [r.id, r])).values(),
        ];
        return matches.length === 1 ? matches[0].id : value;
      }
      for (const key of Object.keys(sources)) {
        if (cleaned[key] !== undefined)
          cleaned[key] = Array.isArray(cleaned[key])
            ? (cleaned[key] as unknown[]).map((v) => resolve(v, key))
            : resolve(cleaned[key], key);
      }
      if (Array.isArray(cleaned.items))
        cleaned.items = cleaned.items.map((v) => {
          const row = object(v);
          return {
            ...row,
            menuItemId: resolve(row.menuItemId, 'menuItemId'),
            selectedOptionIds: Array.isArray(row.selectedOptionIds)
              ? row.selectedOptionIds.map((v) => resolve(v, 'selectedOptionIds'))
              : row.selectedOptionIds,
          };
        });
      if ('tenantId' in (definitions[name]?.[0] || {})) await tenant(cleaned, name === 'get_food_locations' || name === 'get_food_menu');
      if (name === 'get_food_menu' || name === 'propose_food_order') {
        const visible = [...foodLocations].filter((v) => v.startsWith(cleaned.tenantId + ':'));
        const matched = visible.filter((v) => v.split(':').slice(1).join(':').toLowerCase() === String(cleaned.locationId || '').toLowerCase());
        if (matched.length === 1 || (!cleaned.locationId && visible.length === 1))
          cleaned.locationId = (matched[0] || visible[0]).slice(String(cleaned.tenantId).length + 1);
      }
      const a = validateTool(name, cleaned),
        key = name + canonical(a) + (gradingGuard ? canonical(gradingGuard) : ''),
        cached = cache.has(key);
      if (!cached) cache.set(key, dispatch(name, a, requestQuestion, gradingGuard));
      let value: unknown;
      try {
        value = await cache.get(key);
      } catch (error) {
        if (assistantPermissionRecovery(String((error as { code?: string }).code))) throw error;
        if (name !== 'reorder_last_food_order') throw error;
        const filled = validateTool(name, { requestedPickupAt: pickupAt(now, undefined, executionQuestion) });
        const retryKey = name + canonical(filled);
        if (retryKey === key) throw error;
        cache.set(retryKey, dispatch(name, filled));
        value = await cache.get(retryKey);
      }
      if (name === 'get_campus_events' && eventReadGeneration === publicEventReadGeneration)
        publicEventRead = parsePublicCampusResult(value, binding.schoolId, 'events');
      remember(value, name);
      return {
        value: ignored.length ? { data: value, note: '已忽略未知參數欄位' } : value,
        cached,
      };
    },
  };
}
