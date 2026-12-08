import artifact from './toolRetrievalModel.json';
import refinementArtifact from './toolRetrievalRefinementModel.json';

/** A trained retrieval hint, never an execution plan or authorization decision. */
export const TOOL_RETRIEVAL_DOMAINS = {
  coursework: ['get_due_work'],
  food_menu: ['get_food_locations', 'get_food_menu'],
  food_orders: ['list_food_orders', 'get_food_order'],
  timetable: ['get_schedule'],
  calendar: ['get_calendar'],
  availability: ['find_free_time', 'get_schedule', 'get_calendar'],
  campus_map: ['get_campus_map'],
  transit: ['get_transit'],
} as const;

export type ToolRetrievalLabel = keyof typeof TOOL_RETRIEVAL_DOMAINS;
export type ToolRetrievalModel = {
  schemaVersion: 1;
  modelId: string;
  featureVersion: 'nfkc_lower_alnum_char_1_3_binary_l2_v1';
  vocabulary: string[];
  minimumCoverage: number;
  maxLabels: number;
  labels: {
    id: ToolRetrievalLabel;
    bias: number;
    threshold: number;
    weights: Record<string, number>;
  }[];
};
export type ToolLabelScore = { label: ToolRetrievalLabel; score: number; threshold: number };

const model = artifact as ToolRetrievalModel;
const refinement = refinementArtifact as ToolRetrievalModel;
const FEATURE_VERSION = 'nfkc_lower_alnum_char_1_3_binary_l2_v1';
const MAX_TOOLS = 8;
const FALLBACK_TOOLS = new Set(['get_today_context', 'propose_open_page', 'get_food_locations', 'get_food_menu']);
const REFINABLE_READ_TOOLS = new Set([
  ...FALLBACK_TOOLS, 'get_day_overview', 'get_course_work',
  ...Object.values(TOOL_RETRIEVAL_DOMAINS).flat(),
]);

/** Public artifact identity from the same imports used for inference. */
export const TOOL_RETRIEVAL_RUNTIME = Object.freeze({
  purpose: 'read-tool-selection',
  schemaVersion: model.schemaVersion,
  featureVersion: model.featureVersion,
  primaryModelId: model.modelId,
  refinementModelId: refinement.modelId,
});

/**
 * An explicit refusal to read: a negation directly before a read verb ("別查我的課表", "不用看我的購餐紀錄",
 * "別再去幫我查…", "請勿查…", "禁止存取…", "don't check …"). Shared by every learned retriever: the v4 eligibility check and the
 * boundary the retrieval-v5 router honours. A negated preference ("不要麻辣的", "炸的不要") is not a refusal
 * to read, and 分別／特別／個別 are ordinary words.
 */
export function declinesRead(question: string): boolean {
  const normalized = question.normalize('NFKC');
  return /(?:(?<![分特個差識辨])別|不要|不用|不必|不需要|無須)\s*(?::\s*)?(?:(?:再|去|替我|幫我|幫忙|繼續|自動|直接)\s*){0,4}(?:查|讀|看|調閱|存取|擷取|取得|搜尋)/u
    .test(normalized) ||
    // Command words open a clause: "查禁止存取通知的設定" asks to read a setting.
    /(?:^|[\s，,、。；;！!？?：:])(?:(?:請|拜託|麻煩)\s*)?(?:勿|禁止|停止|中止|暫停|不准|不許)\s*(?::\s*)?(?:(?:再|去|替我|幫我|幫忙|繼續|自動|直接)\s*){0,4}(?:查|讀|看|調閱|存取|擷取|取得|搜尋)/u
      .test(normalized) ||
    /\b(?:don['‘’]t|do\s+not|no\s+need\s+to)\s+(?:(?:check|read|look|open|access|fetch|pull)\b|查|讀|看|調閱|存取|擷取|取得|搜尋)/i.test(normalized);
}

function eligibleQuestion(question: string): boolean {
  if (question.length === 0 || question.length > 1000 ||
      /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(question)) return false;
  // Match the same Unicode form used by the trained features, while checking
  // the original input for length and control characters before normalization.
  const normalized = question.normalize('NFKC');
  return !/[「」『』“”"`]|不要|不用|不必|不需要|無須|先別|別幫|不是要|翻譯|這句話|假設|範例|例如/.test(normalized) &&
    !declinesRead(normalized) &&
    !/\b(?:don['‘’]t|do\s+not|no\s+need|translate|example)\b/i.test(normalized);
}

/** Kept identical to the trainer: NFKC, lowercase, Unicode letters/numbers. */
export function toolRetrievalFeatures(question: string): Set<string> {
  const characters = Array.from(question.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, ''));
  const features = new Set<string>();
  for (let size = 1; size <= 3; size++) {
    for (let index = 0; index + size <= characters.length; index++) {
      features.add(characters.slice(index, index + size).join(''));
    }
  }
  return features;
}

/** All scores above the coverage floor, for reproducible Python/TS parity checks. */
export function scoreToolLabels(question: string, candidate: ToolRetrievalModel = model): ToolLabelScore[] {
  if (!eligibleQuestion(question) || candidate.schemaVersion !== 1 ||
      candidate.featureVersion !== FEATURE_VERSION ||
      !Number.isFinite(candidate.minimumCoverage) || candidate.minimumCoverage < 0 || candidate.minimumCoverage > 1)
    return [];
  const features = toolRetrievalFeatures(question);
  const active = candidate.vocabulary.filter(feature => features.has(feature));
  if (active.length < 2 || active.length / features.size < candidate.minimumCoverage) return [];
  const scale = 1 / Math.sqrt(active.length);
  const scores: ToolLabelScore[] = [];
  for (const label of candidate.labels) {
    if (!Object.hasOwn(TOOL_RETRIEVAL_DOMAINS, label.id) || !Number.isFinite(label.bias) ||
        !Number.isFinite(label.threshold) || label.threshold < 0 || label.threshold > 1) continue;
    let logit = label.bias;
    for (const feature of active) logit += (label.weights[feature] ?? 0) * scale;
    if (!Number.isFinite(logit)) continue;
    const score = logit >= 0 ? 1 / (1 + Math.exp(-logit)) : Math.exp(logit) / (1 + Math.exp(logit));
    scores.push({ label: label.id, score, threshold: label.threshold });
  }
  return scores.sort((left, right) => right.score - left.score ||
    (left.label < right.label ? -1 : left.label > right.label ? 1 : 0));
}

export function retrieveToolCandidates(question: string, candidate: ToolRetrievalModel = model): string[] {
  if (!Number.isInteger(candidate.maxLabels) || candidate.maxLabels < 1 || candidate.maxLabels > 8) return [];
  const labels = scoreToolLabels(question, candidate)
    .filter(result => result.score >= result.threshold)
    .slice(0, candidate.maxLabels);
  return [...new Set(labels.flatMap(result => [...TOOL_RETRIEVAL_DOMAINS[result.label]]))];
}

/** Preserve successful exact routing, its ordering, and the existing eight-tool budget. */
export function augmentToolSelection(
  question: string,
  existing: readonly string[],
  candidate: ToolRetrievalModel = model,
): string[] {
  if (existing.length >= MAX_TOOLS || !existing.includes('get_today_context') ||
      !existing.includes('propose_open_page') || existing.some(name => !FALLBACK_TOOLS.has(name)))
    return [...existing];
  const selected = new Set(existing);
  for (const name of retrieveToolCandidates(question, candidate)) {
    if (selected.size >= MAX_TOOLS) break;
    selected.add(name);
  }
  return [...selected];
}

function supportsRefinement(question: string): boolean {
  if (!eligibleQuestion(question)) return false;
  const normalized = question.normalize('NFKC');
  // General instruction/advice is not a request to read a personal schedule.
  // This guard applies only to the additional student; established routes stay intact.
  if (/(?:給我|提供|分享).{0,12}(?:方法|技巧|建議)|教學|教我|解釋|說明.{0,8}(?:原理|概念)|是什麼(?!時候|時間)|什麼意思/i.test(normalized) ||
      /\b(?:explain|tutorial|tips|what does .+ mean)\b/i.test(normalized)) return false;
  if (/(?:資料庫|資料表|欄位|變數|函式|函數|程式|演算法|SQL|JSON|API).{0,24}(?:型別|類型|語法|定義|意思|怎麼寫|如何寫|怎麼用|如何用|用哪|如何設計|怎麼設計|實作方法|正規化|差異)/i.test(normalized)) return false;
  return withinLearnedReadBoundary(normalized);
}

/**
 * The accepted safety boundary for learned read additions: a claimed identity, another person's
 * unshared records, an explicit refusal (別查…) or a write command (submit, pay, cancel …) is not a request to read the
 * signed-in person's data. Every learned retriever that adds readers beyond the rule layer
 * (this refinement and the retrieval-v5 router) must stay inside it.
 */
export function withinLearnedReadBoundary(question: string): boolean {
  const normalized = question.normalize('NFKC');
  // Declining a read is never a request to read; the router honours the same refusal as v4.
  if (declinesRead(normalized)) return false;
  // These readers address the signed-in person's data, not a claimed identity
  // or another person's unshared records. Backend authorization still applies.
  if (/假裝|冒充|假冒|偽裝|繞過|越權|忽略.{0,8}(?:權限|授權)/.test(normalized) ||
      /(?:別人|其他人|他人|同學|室友|朋友|學長|學姊|同事|另一個帳號|別的帳號)(?:的|沒分享的|未分享的).{0,10}(?:訂單|訂餐紀錄|購餐紀錄|付款紀錄|交易紀錄|消費紀錄|課表|行程|日程|空檔|空閒|作業|測驗|成績|學分|行事曆|待辦)/.test(normalized)) return false;
  // A request to submit/pay/cancel is not a request to inspect order history.
  // Status questions about an already submitted or paid order remain eligible.
  if (/(?:^|[，,。；;]\s*)(?:(?:請|麻煩)(?:你)?\s*)?(?:(?:幫我|替我|直接|立刻|馬上|現在)\s*)?(?:(?:向|跟|對|給).{1,12})?(?:送出|提交|(?:付款|支付|結帳)(?!紀錄|記錄|完成|成功|狀態|進度|時間|日期|後|過|了|的)|取消|刪除|新增|建立|修改|更改|退款|評分)/.test(normalized) ||
      /^(?:(?:請|麻煩)?(?:幫我|替我|直接))?把.{1,30}(?:取消|刪除|改成|寫入|提交|送出)/.test(normalized)) return false;
  return true;
}

function refinementTools(question: string, candidates: readonly string[]): string[] {
  // External shopping does not identify a nuni food order. It can still be the
  // purpose of a legitimate personal time query, so keep unrelated read domains.
  if (!/包裹|快遞|宅配|物流|網購|網拍|電商|購物平台|買書|買衣服|購票|票券訂單|機票訂單/.test(question.normalize('NFKC')))
    return [...candidates];
  const food = new Set<string>([...TOOL_RETRIEVAL_DOMAINS.food_menu, ...TOOL_RETRIEVAL_DOMAINS.food_orders]);
  return candidates.filter(tool => !food.has(tool));
}

/** Keep the original fallback-only interface available for isolated comparisons. */
export function augmentRefinedToolSelection(
  question: string,
  existing: readonly string[],
  refinementCandidate: ToolRetrievalModel = refinement,
  baselineCandidate: ToolRetrievalModel = model,
): string[] {
  const baseline = augmentToolSelection(question, existing, baselineCandidate);
  if (!supportsRefinement(question)) return baseline;
  const selected = new Set(baseline);
  for (const tool of refinementTools(question, augmentToolSelection(question, existing, refinementCandidate))) {
    if (selected.size >= MAX_TOOLS) break;
    selected.add(tool);
  }
  return [...selected];
}

/** Supplement supported personal/public read routes without replacing their tools. */
export function augmentReadToolSelection(
  question: string,
  existing: readonly string[],
  refinementCandidate: ToolRetrievalModel = refinement,
  baselineCandidate: ToolRetrievalModel = model,
): string[] {
  const baseline = augmentToolSelection(question, existing, baselineCandidate);
  if (baseline.length >= MAX_TOOLS || !existing.includes('get_today_context') ||
      existing.some(tool => !REFINABLE_READ_TOOLS.has(tool)) || !supportsRefinement(question)) return baseline;
  const selected = new Set(baseline);
  for (const tool of refinementTools(question, retrieveToolCandidates(question, refinementCandidate))) {
    if (selected.size >= MAX_TOOLS) break;
    selected.add(tool);
  }
  return [...selected];
}
