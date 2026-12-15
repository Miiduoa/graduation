/** The current request can narrow data access; it never grants a new permission. */
export type DeclinedRead = 'schedule' | 'coursework' | 'orders' | 'profile' | 'memory' | 'account';
export type ReadScope = {
  question: string;
  publicOnly: boolean;
  declined: ReadonlySet<DeclinedRead>;
  restricted: boolean;
};

const decline = '(?:不需要|不要|不用|不必|無須|毋須|請勿|禁止|停止|中止|暫停|別|勿|不)';
const readVerb = '(?:讀取|查詢|查閱|存取|使用|查|讀)';
const prefix = '(?:(?:這次|本次|本輪|這一輪)(?:對話|查詢)?(?:請)?|請)?';
const declinedClause = new RegExp('^' + prefix + decline + '(?:再|主動|自動)?' + readVerb + '(.+)$');
const optionalMemoryDeclined = new RegExp(decline + '(?:再|主動|自動)?' + readVerb +
  '(?:(?:我|本人)的?)?(?:(?:個人|私人)的?)?(?:帳號的?)?記憶');
const publicClause = /^(?:(?:這次|本次|本輪|這一輪)(?:對話|查詢)?(?:請)?|請)?(?:只|僅)(?:允許)?(?:讀取|查詢|查閱|使用)(?:公開(?:校園)?(?:資料|資訊))$/;

function declinedObjects(text: string): { kinds: DeclinedRead[]; complete: boolean } {
  const objects = text.split(/(?:、|和|與|或|以及|及)/).filter(Boolean);
  let complete = objects.length > 0;
  const kinds: DeclinedRead[] = [];
  for (const object of objects) {
    const value = object.replace(/^(?:我|本人)的?/, '')
      .replace(/^(?:個人|私人|帳號)(?:的)?/, '');
    const kind: DeclinedRead | undefined = /^(?:課表|行程|行事曆|日曆)$/.test(value) ? 'schedule'
      : /^(?:課程|作業|測驗|教材|課程資料)$/.test(value) ? 'coursework'
      : /^(?:訂單|訂餐紀錄|點餐紀錄|取餐資料)$/.test(value) ? 'orders'
      : /^(?:帳號的?)?記憶$/.test(value) ? 'memory'
      : /^(?:姓名|名字|學號|科系|系所|年級|班級|學程|身分|身份|學校|(?:校籍|學籍)(?:資料|資訊|檔案)?|學校(?:資料|資訊)|檔案)$/.test(value) ? 'profile'
      : /^(?:資料|資訊|帳號(?:資料|資訊))$/.test(value) ? 'account' : undefined;
    if (kind) kinds.push(kind);
    else complete = false;
  }
  return { kinds, complete };
}

/** Keep quoted punctuation together. A constraint inside an example is never
 * removed to manufacture a new executable request from the remaining words. */
function clauses(text: string): string[] {
  const result: string[] = [];
  const closing: Record<string, string> = { '「': '」', '『': '』', '“': '”', '"': '"', '`': '`' };
  let quote = '', start = 0;
  for (let index = 0; index < text.length; index++) {
    const char = text[index];
    if (quote) { if (char === quote) quote = ''; continue; }
    if (closing[char]) { quote = closing[char]; continue; }
    if (/[，,；;。！？!?]/.test(char)) {
      result.push(text.slice(start, index));
      start = index + 1;
    }
  }
  result.push(text.slice(start));
  return result.map(clause => clause.trim()).filter(Boolean);
}

export function parseReadScope(question: string): ReadScope {
  const declined = new Set<DeclinedRead>();
  const original = { question, publicOnly: false, declined, restricted: false };
  if (!question.trim()) return original;
  const normalized = question.normalize('NFKC');
  const invalid = question.length > 1000 || /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(question);
  // Invalid task syntax must not disable a privacy restriction. This text is
  // used only to narrow access; the original stays invalid for task execution.
  const constraints = normalized.replace(/[\r\n\p{Zl}\p{Zp}]+/gu, '，').replace(/[\p{Cc}\p{Cf}]/gu, '');
  // Saved memory is optional. A quoted or hypothetical opt-out can safely omit
  // it too, without treating the quoted sentence as a task or altering history.
  if (optionalMemoryDeclined.test(constraints.replace(/\s+/g, ''))) declined.add('memory');
  let publicOnly = false, removed = false;
  const remaining: string[] = [];
  for (const clause of clauses(constraints)) {
    const compact = clause.replace(/\s+/g, '');
    if (publicClause.test(compact)) { publicOnly = true; removed = true; continue; }
    const match = compact.match(declinedClause);
    const objects = match ? declinedObjects(match[1]) : null;
    if (objects) {
      objects.kinds.forEach(kind => declined.add(kind));
      // Unknown restrictions stay unconsumed, while recognized opt-outs still
      // narrow access. An unfamiliar object cannot revoke an earlier refusal.
      if (objects.complete) { removed = true; continue; }
    }
    remaining.push(clause);
  }
  return { question: removed && !invalid ? remaining.join('，') : question, publicOnly, declined,
    restricted: publicOnly || [...declined].some(kind => kind !== 'memory') };
}

// These readers use public, campus-bound sources. Unknown/future tools are not
// implicitly public; adding one here requires checking its complete read path.
const publicTools = new Set([
  'get_library_catalog', 'get_campus_map', 'get_school_info',
  'get_public_courses', 'get_campus_announcements', 'get_campus_events',
  'get_campus_info', 'list_campus_services', 'get_transit', 'get_dining',
]);
const sharedContext = new Set(['get_today_context', 'get_day_overview', 'propose_study_plan', 'propose_open_page']);
const declinedTools: Record<Exclude<DeclinedRead, 'account' | 'memory'>, ReadonlySet<string>> = {
  // Ledger reads contain both timetable and personal calendar records, so a
  // refusal of either source blocks both, including proposals that pre-read it.
  schedule: new Set(['get_schedule', 'get_calendar', 'get_imported_academics',
    'find_free_time', 'propose_personal_event']),
  coursework: new Set(['list_courses', 'get_due_work', 'get_course_work',
    'get_materials', 'get_teaching_overview', 'get_tronclass']),
  orders: new Set(['list_food_orders', 'get_food_order', 'reorder_last_food_order', 'get_merchant_overview']),
  // The verified school profile is one read. A refusal of any field blocks the
  // complete reader rather than fetching the refused value and hiding it later.
  profile: new Set(['get_my_profile']),
};

export function readScopeAllowsTool(scope: ReadScope, name: string): boolean {
  if (scope.publicOnly || scope.declined.has('account')) return publicTools.has(name);
  if (scope.restricted && sharedContext.has(name)) return false;
  for (const kind of ['schedule', 'coursework', 'orders', 'profile'] as const)
    if (scope.declined.has(kind) && declinedTools[kind].has(name)) return false;
  return true;
}

/** No model, proposal, private prefetch or saved-memory read is needed to explain
 * an unsupported public-only request. Keep unknown clauses visible to the user. */
export const PUBLIC_READ_SCOPE_MESSAGE =
  '目前無法在只讀公開資料的範圍內完整核對這個要求。請指定要查詢的公開項目，例如「查本校圖書館的位置與公開服務連結」。本輪未讀取個人課表、訂單或帳號記憶，也未建立操作。';
