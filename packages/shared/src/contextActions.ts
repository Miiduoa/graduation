/**
 * 情境式快速動作（contextual actions）
 * ═══════════════════════════════════════════════════════════════════════
 * 純函式、不依賴任何框架，web 與 mobile 共用。
 *
 * 規則：
 * - 每個畫面給 2–3 個真正有用的動作，不做裝飾。
 * - `write` 動作絕不直接執行：只會帶著 prompt 開啟助理，
 *   助理在任何寫入之前都會自己出示確認卡片。
 * - 所有來自畫面的文字（ctx）都會先清理，再放進 prompt。
 */

export type ContextScreen = 'timetable' | 'assignments' | 'credits' | 'ordering' | 'campusInfo';

export type ContextActionKind = 'read' | 'write';

export type ContextAction = {
  id: string;
  /** 簡短的日常動詞片語，≤ 12 字 */
  label: string;
  /** 完整的自然語句，含畫面脈絡，會原樣送給助理 */
  prompt: string;
  kind: ContextActionKind;
};

export type ContextActionContext = {
  courseName?: string;
  assignmentTitle?: string;
  dueAt?: string;
  remainingCredits?: number;
  shopName?: string;
  topic?: string;
};

/** 動作列前方的小標題，web 與 mobile 共用 */
export const CONTEXT_ACTIONS_LEAD = '一句話交給助理';

export const CONTEXT_ACTIONS_ROUTE = '/ai-assistant';
export const CONTEXT_CTX_MAX_LENGTH = 60;
export const CONTEXT_PROMPT_MAX_LENGTH = 4000;

/** 以 code point 計算長度，避免截斷代理對（surrogate pair） */
function truncate(text: string, max: number): string {
  const chars = Array.from(text);
  return chars.length <= max ? text : chars.slice(0, max).join('');
}

/**
 * 清理脈絡字串：移除控制字元與不可見的方向／零寬字元、
 * 拿掉會破壞 prompt 引號的「」、合併空白、去頭尾、最多 60 字。
 */
function cleanText(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const text = value
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000E-\u001F\u007F-\u009F\u200B-\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF]/g, '')
    .replace(/[「」]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  const capped = truncate(text, CONTEXT_CTX_MAX_LENGTH).trim();
  return capped.length > 0 ? capped : undefined;
}

const TAIPEI_OFFSET_MS = 8 * 60 * 60 * 1000;
const ISO_WITH_ZONE = /^\d{4}-\d{2}-\d{2}T.*(Z|[+-]\d{2}:?\d{2})$/i;

/** 截止時間轉成台灣時間的「月/日 時:分」；無法判斷時保留清理後的原文 */
function formatDue(raw: string): string {
  const dateOnly = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw);
  if (dateOnly) return `${Number(dateOnly[2])}/${Number(dateOnly[3])}`;
  if (!ISO_WITH_ZONE.test(raw)) return raw;
  const ms = Date.parse(raw);
  if (Number.isNaN(ms)) return raw;
  const t = new Date(ms + TAIPEI_OFFSET_MS);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${t.getUTCMonth() + 1}/${t.getUTCDate()} ${pad(t.getUTCHours())}:${pad(t.getUTCMinutes())}`;
}

type NormalizedContext = {
  courseName?: string;
  assignmentTitle?: string;
  dueAt?: string;
  remainingCredits?: number;
  shopName?: string;
  topic?: string;
};

function normalizeContext(ctx: ContextActionContext | null | undefined): NormalizedContext {
  const source = ctx ?? {};
  const dueRaw = cleanText(source.dueAt);
  const credits = source.remainingCredits;
  return {
    courseName: cleanText(source.courseName),
    assignmentTitle: cleanText(source.assignmentTitle),
    dueAt: dueRaw ? formatDue(dueRaw) : undefined,
    remainingCredits:
      typeof credits === 'number' && Number.isFinite(credits) && credits >= 0
        ? Math.round(credits * 10) / 10
        : undefined,
    shopName: cleanText(source.shopName),
    topic: cleanText(source.topic),
  };
}

function timetableActions(c: NormalizedContext): ContextAction[] {
  return [
    {
      id: 'timetable-free-gap',
      label: '找下一節前的空檔',
      kind: 'read',
      prompt: '請看我的課表，找出下一節課開始前的空檔，告訴我有多久、可以拿來做什麼。',
    },
    {
      id: 'timetable-exams-to-calendar',
      label: '考試排進行事曆',
      kind: 'write',
      prompt:
        '請從我的課表整理這週的考試，列出日期、時間和地點；我確認之後，再幫我加進行事曆。',
    },
    c.courseName
      ? {
          id: 'timetable-course-next',
          label: '這堂課下次幾點',
          kind: 'read',
          prompt: `請看我的課表，「${c.courseName}」下一次上課是幾月幾號、幾點、在哪間教室？`,
        }
      : {
          id: 'timetable-tomorrow-first',
          label: '明天第一堂幾點',
          kind: 'read',
          prompt: '請看我的課表，明天第一堂課是什麼、幾點開始、在哪間教室？',
        },
  ];
}

function assignmentActions(c: NormalizedContext): ContextAction[] {
  const planTail = '請對照我的課表和其他作業，建議幾個適合的時段；我確認之後，再加進行事曆。';
  return [
    {
      id: 'assignments-plan',
      label: '幫我排時間寫作業',
      kind: 'write',
      prompt: c.assignmentTitle
        ? `請幫我排時間寫「${c.assignmentTitle}」${c.dueAt ? `，截止時間是 ${c.dueAt}` : ''}。${planTail}`
        : `請幫我排時間寫最快要交的那份作業。${planTail}`,
    },
    {
      id: 'assignments-due-soon',
      label: '哪些作業快到期',
      kind: 'read',
      prompt: '請列出我最近快到期的作業，依截止時間由近到遠排，並標出哪些還沒開始。',
    },
    {
      id: 'assignments-course-summary',
      label: '整理這門課要交的',
      kind: 'read',
      prompt: c.courseName
        ? `請整理「${c.courseName}」這門課目前要交的作業，包含截止時間和還剩幾天。`
        : '請整理我每一門課目前要交的作業，依課程分組，並標出截止時間。',
    },
  ];
}

function creditActions(c: NormalizedContext): ContextAction[] {
  const remaining =
    c.remainingCredits !== undefined ? `系統顯示我還差 ${c.remainingCredits} 學分。` : '';
  return [
    {
      id: 'credits-missing',
      label: '我還差哪些學分',
      kind: 'read',
      prompt: `${remaining}請對照我的修課紀錄和畢業門檻，列出我還差哪些學分，依必修、選修、通識分類整理。`,
    },
    {
      id: 'credits-next-semester',
      label: '下學期怎麼選課',
      kind: 'read',
      prompt: `${remaining}請幫我看下學期要怎麼選課，才能如期畢業？請列出建議修的課和學分數。`,
    },
  ];
}

function orderingActions(c: NormalizedContext): ContextAction[] {
  const actions: ContextAction[] = [
    {
      id: 'ordering-reorder',
      label: '照上次再點一份',
      kind: 'write',
      prompt: c.shopName
        ? `請照我上次在「${c.shopName}」點的內容，再準備一份訂單。請先列出品項和金額；我確認之後才送出。`
        : '請照我上次點的餐點，再準備一份訂單。請先列出店家、品項和金額；我確認之後才送出。',
    },
    {
      id: 'ordering-quiet',
      label: '現在哪家人比較少',
      kind: 'read',
      prompt: '請看現在各家餐廳的忙碌狀況，告訴我哪幾家人比較少、大概要等多久。',
    },
  ];
  if (c.shopName) {
    actions.push({
      id: 'ordering-wait',
      label: '這家現在要等多久',
      kind: 'read',
      prompt: `請告訴我「${c.shopName}」現在大概要等多久，會不會很忙。`,
    });
  }
  return actions;
}

function campusInfoActions(c: NormalizedContext): ContextAction[] {
  const actions: ContextAction[] = [];
  if (c.topic) {
    actions.push({
      id: 'campus-info-topic',
      label: '查這項的重點',
      kind: 'read',
      prompt: `我正在看校園資訊裡的「${c.topic}」。請用一句話說重點，再補充要注意的地方。`,
    });
  }
  actions.push(
    {
      id: 'campus-info-ask',
      label: '用一句話問校園資訊',
      kind: 'read',
      prompt:
        '我想問一個校園資訊的問題。請先等我說出問題，再用一句話回答；查不到的話，告訴我該聯絡哪個單位。',
    },
    {
      id: 'campus-info-this-week',
      label: '這週校園有什麼事',
      kind: 'read',
      prompt: '請告訴我這週校園有哪些重要的行事曆和公告，依日期排序。',
    },
  );
  return actions;
}

/** 某個畫面可用的快速動作；未知畫面回傳空陣列 */
export function contextActions(
  screen: ContextScreen,
  ctx?: ContextActionContext | null,
): ContextAction[] {
  const c = normalizeContext(ctx);
  switch (screen) {
    case 'timetable':
      return timetableActions(c);
    case 'assignments':
      return assignmentActions(c);
    case 'credits':
      return creditActions(c);
    case 'ordering':
      return orderingActions(c);
    case 'campusInfo':
      return campusInfoActions(c);
    default:
      return [];
  }
}

/** 實際送給助理的 prompt（最多 4000 字） */
export function contextActionPrompt(action: ContextAction): string {
  return truncate(action.prompt, CONTEXT_PROMPT_MAX_LENGTH);
}

/** 開啟助理頁並帶入 prompt；只導覽，不執行任何動作 */
export function contextActionHref(action: ContextAction, screen: ContextScreen): string {
  const q = encodeURIComponent(contextActionPrompt(action));
  return `${CONTEXT_ACTIONS_ROUTE}?q=${q}&from=${encodeURIComponent(screen)}`;
}
