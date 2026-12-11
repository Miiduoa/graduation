import artifact from './toolRouterModel.json';

/**
 * retrieval-v5 tool router: a small linear student distilled from teacher labels
 * (scripts/agent-distillation/retrieval-v5). It suggests read-only tool schemas
 * for one request. It is never an execution plan or an authorization decision:
 * every tool call still passes the dispatcher's own scope and permission checks.
 */
export const TOOL_ROUTER_DOMAINS = {
  coursework: ['get_due_work'],
  materials: ['get_materials'],
  timetable: ['get_schedule'],
  calendar: ['get_calendar'],
  availability: ['find_free_time'],
  overview: ['get_day_overview'],
  food_menu: ['get_food_locations', 'get_food_menu'],
  food_orders: ['list_food_orders', 'get_food_order'],
  dining: ['get_dining'],
  campus_map: ['get_campus_map'],
  transit: ['get_transit'],
  announcements: ['get_campus_announcements'],
  events: ['get_campus_events'],
  lost_found: ['get_lost_found'],
  clubs: ['list_clubs', 'get_club_feed'],
} as const;

export type ToolRouterLabel = keyof typeof TOOL_ROUTER_DOMAINS;

export const TOOL_ROUTER_FEATURE_VERSION = 'request_view_cjk_char_1_3_latin_token_tri_binary_l2_v3';

type ToolRouterHead = {
  bias: number;
  /** Integer weights are multiplied by this factor. */
  weightScale: number;
  /** Decision boundary in logit space; `threshold` is the same boundary as a probability. */
  thresholdLogit: number;
  threshold: number;
  /** One signed 8-bit integer per vocabulary entry, base64. */
  weights: string;
};

export type ToolRouterModel = {
  schemaVersion: 3;
  modelId: string;
  featureVersion: typeof TOOL_ROUTER_FEATURE_VERSION;
  /**
   * Code points the Unicode tables of the training reference leave unassigned, as ascending
   * hexadecimal ranges. Each is read as U+FFFD, so that newer tables in this runtime cannot find
   * a letter, a decomposition or a control where the reference saw none. `fingerprint` digests
   * how the reference reads every other code point; the artifact tests compare it with this runtime.
   */
  repertoire: { unicodeVersion: string; unassigned: string; fingerprint: string };
  vocabulary: string[];
  minimumCoverage: number;
  maxLabels: number;
  /** "Does this message ask for any routed reader?" Below its boundary no label is selected. */
  need?: ToolRouterHead;
  /**
   * Second opinion on readers another retriever suggested: one is dropped when this
   * model scores its label below this logit. Absent means every suggestion is kept.
   */
  suggestionFloorLogit?: number;
  labels: (ToolRouterHead & { id: ToolRouterLabel })[];
};

const MAX_TOOLS = 8;
// Line breaks and tabs separate clauses; every other control character abstains.
const CONTROL = /(?![\t\n\r])[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u;
const QUOTED = /「[^「」]*」|『[^『』]*』|“[^“”]*”|"[^"]*"|`[^`]*`/g;
const QUOTE_CHARS = /[「」『』“”"`]/;
const META = /翻譯|這句話|造句|假設|範例|例如/;
const META_EN = /\b(?:translate|example)\b/i;
// A single period ends a clause only before a space or the end, so 3.5 stays whole.
const PUNCTUATION = /(?:\.{2,}|\.(?=[ \t\n\r]|$)|[\t\n\r,，;；。!！?？、…~～|/\\()（）[\]【】<>《》:：])+/g;
const CJK_SPACE = /(?<=[^\x00-\x7f])[ 　]+|[ 　]+(?=[^\x00-\x7f])/g;
const CONJUNCTION = /(但是|不過|可是|只是|然後|順便|另外|而是|改成|(?<!不)但(?!書))/g;
// 別 after one of these is part of a noun or adverb (特別, 系別, 分別 …), not "don't".
const NOT_DONT = '特個分區性類級告離辨識差道系組班科院部梯屆國派各鑑判甄有永臨惜送揮拜職項隊場期餐';
// A-not-A questions (要不要, 用不用, 是不是要 …) ask; they do not decline.
const NEG = '(?:(?<!要)不要|(?<!用)不用|(?<!必)不必|(?<!需)不需要|無須|無需|毋須|(?<![' + NOT_DONT + '])別' +
  '|(?<!是)不是要|(?<!想)不想要?)';
const ADV = '(?:再|先|又|特別|特地|麻煩你?|去|來|一直|每次|現在|馬上)*';
const TAIL = '(?:啦|吧|喔|哦|囉|唷|耶|謝謝|感謝|感恩|沒關係|[ \\u3000])*$';
const DECLINE = new RegExp(
  NEG + ADV + '(?:幫我|替我|幫忙|給我|為我|跟我|和我|叫我|查|看|找|搜|顯示|列|提醒|通知|告訴|講|說|管|理|知道)' +
  '|(?:(?<!用)不用|(?<!必)不必|(?<!需)不需要|(?<!要)不要|(?<![減豁避難以不])免(?=[了啦])' +
  '|(?<![計估結清盤打預換核試精])算了)(?:了|好了)?' + TAIL,
);
// A clause that only declines ("算了", "不用了謝謝") also withdraws the clause before it.
// "還是不用" without 了 is the second half of a question ("要交嗎，還是不用"), not a withdrawal.
const WITHDRAW = new RegExp(
  '^[ \\u3000]*(?:那|就|先|都|也|好|嗯|喔|哦|啊|欸|我看|想想|其實)*' +
  '(?:(?:還是)?(?:不用|不必|不需要|不要|免)(?:了|好了)|不用|不必|不需要|不要|(?:還是)?算了(?:好了)?' +
  '|沒事了?|當我沒說|當我沒問|取消)' + TAIL,
);
const FILLER_EN = '(?:(?:oh|ok|okay|well|actually|uh|um|ah|just|and|but|so|pls|please) +)*';
// Bare "no need", "never mind", "forget it" and "no thanks" decline only where a clause starts
// or ends, so "did I forget my homework" stays a question.
const DECLINE_EN = new RegExp(
  "\\b(?:don['’]?t|do not|needn['’]?t|no need to|stop) +(?:need|want|check|show|look|tell|remind|bother|search" +
  '|find|open|list|get|give|send|pull|worry)' +
  '|^ *' + FILLER_EN + '(?:no need|never ?mind|forget (?:about )?(?:it|that|the|my)|no,? thanks?)\\b' +
  '|\\b(?:no need|never ?mind|forget (?:about )?(?:it|that)|no,? thanks?)(?: +(?:thanks|thank you|thx|pls|please))?[ .!?]*$',
  'i');
const WITHDRAW_EN = new RegExp(
  '^ *' + FILLER_EN + '(?:never ?mind|no,? thanks?|forget (?:about )?(?:it|that)|no need)' +
  '(?: +(?:thanks|thank you|thx))?[ .!?]*$', 'i');
const LETTER_OR_NUMBER = /[\p{L}\p{N}]/u;
const RANGES = /^[0-9a-f]{1,6}(?:-[0-9a-f]{1,6})?(?:,[0-9a-f]{1,6}(?:-[0-9a-f]{1,6})?)*$/;
const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;
const LABEL_OF_TOOL = new Map<string, ToolRouterLabel>(
  (Object.keys(TOOL_ROUTER_DOMAINS) as ToolRouterLabel[]).flatMap((label) =>
    TOOL_ROUTER_DOMAINS[label].map((name): [string, ToolRouterLabel] => [name, label])),
);

const model = artifact as ToolRouterModel;

/** Identity of the same artifact used by the default router inference. */
export const TOOL_ROUTER_RUNTIME = Object.freeze({
  routerModelId: model.modelId,
  routerSchemaVersion: model.schemaVersion,
  routerFeatureVersion: model.featureVersion,
});
const outside = new WeakMap<ToolRouterModel, RegExp | null>();

/** Matches every code point outside a model's repertoire; null when the model does not state a usable one. */
function outsideRepertoire(candidate: ToolRouterModel): RegExp | null {
  let pattern = outside.get(candidate);
  if (pattern === undefined) {
    pattern = null;
    const listed = candidate.repertoire?.unassigned;
    if (typeof listed === 'string' && RANGES.test(listed)) {
      let body = '';
      let previous = -1;
      for (const part of listed.split(',')) {
        const [first, last = first] = part.split('-').map((value) => parseInt(value, 16));
        if (first <= previous || last < first || last > 0x10ffff) {
          body = '';
          break;
        }
        previous = last;
        body += '\\u{' + first.toString(16) + '}' + (last > first ? '-\\u{' + last.toString(16) + '}' : '');
      }
      if (body) pattern = new RegExp('[' + body + ']', 'gu');
    }
    outside.set(candidate, pattern);
  }
  return pattern;
}

/**
 * The clauses of a message that may be read as a request, or null to abstain.
 * Quoted spans are data rather than requests and are removed; clauses that
 * decline help are dropped, and a clause that only declines also withdraws the
 * clause before it. Keep aligned with router_features.py.
 */
export function requestView(question: string, candidate: ToolRouterModel = model): string | null {
  if (!question || question.length > 1000) return null;
  const unknown = outsideRepertoire(candidate);
  if (!unknown) return null;
  const known = question.replace(unknown, '\uFFFD');
  if (CONTROL.test(known)) return null;
  let value = known.normalize('NFKC');
  for (let pass = 0; pass < 8; pass++) {
    const stripped = value.replace(QUOTED, ' ');
    if (stripped === value) break;
    value = stripped;
  }
  if (QUOTE_CHARS.test(value) || META.test(value) || META_EN.test(value)) return null;
  value = value.replace(PUNCTUATION, '\n').replace(CJK_SPACE, '\n').replace(CONJUNCTION, '\n$1');
  const kept: string[] = [];
  for (const clause of value.split('\n')) {
    if (!clause.replace(/ /g, '')) continue;
    if (WITHDRAW.test(clause) || WITHDRAW_EN.test(clause)) kept.pop();
    else if (!DECLINE.test(clause) && !DECLINE_EN.test(clause)) kept.push(clause);
  }
  return kept.join('\n');
}

export function toolRouterFeatures(view: string): Set<string> {
  const out = new Set<string>();
  const flush = (kind: string, run: string[]) => {
    if (!run.length) return;
    if (kind === 'cjk') {
      for (let size = 1; size <= 3; size++)
        for (let index = 0; index + size <= run.length; index++) out.add(run.slice(index, index + size).join(''));
      return;
    }
    const token = run.join('');
    if (/^[0-9]+$/.test(token)) {
      out.add('=#' + Math.min(token.length, 4));
      return;
    }
    if (token.length <= 24) out.add('=' + token);
    if (token.length >= 3) {
      const padded = '<' + token + '>';
      for (let index = 0; index + 3 <= padded.length; index++) out.add(padded.slice(index, index + 3));
    }
  };
  let kind = '';
  let run: string[] = [];
  // Lowered one code point at a time: toLowerCase() on the whole view would read Σ by its neighbours.
  for (const original of view) {
    for (const ch of original.toLowerCase()) {
      const next = (ch >= 'a' && ch <= 'z') || (ch >= '0' && ch <= '9') ? 'latin' : LETTER_OR_NUMBER.test(ch) ? 'cjk' : '';
      if (next !== kind) {
        flush(kind, run);
        run = [];
      }
      kind = next;
      if (next) run.push(ch);
    }
  }
  flush(kind, run);
  return out;
}

type Prepared = { index: Map<string, number>; weights: Map<ToolRouterHead, Int8Array | null> };
const prepared = new WeakMap<ToolRouterModel, Prepared>();

function prepare(candidate: ToolRouterModel): Prepared {
  let entry = prepared.get(candidate);
  if (!entry) {
    entry = {
      index: new Map(candidate.vocabulary.map((feature, position) => [feature, position])),
      weights: new Map(),
    };
    prepared.set(candidate, entry);
  }
  return entry;
}

/** Decoded weights of one head; null when they do not fit the vocabulary, which disables the head. */
function headWeights(candidate: ToolRouterModel, head: ToolRouterHead): Int8Array | null {
  const cache = prepare(candidate).weights;
  let weights = cache.get(head);
  if (weights === undefined) {
    weights = null;
    // Canonical padded base64 only, the one encoding the reference decoder accepts.
    if (typeof head.weights === 'string' && head.weights.length % 4 === 0 && BASE64.test(head.weights)) {
      const raw = atob(head.weights);
      if (raw.length === candidate.vocabulary.length) {
        weights = new Int8Array(raw.length);
        for (let position = 0; position < raw.length; position++) weights[position] = raw.charCodeAt(position);
      }
    }
    cache.set(head, weights);
  }
  return weights;
}

export type ToolRouterScore = { label: ToolRouterLabel; logit: number; score: number; selected: boolean };

/** Vocabulary columns of a question and their shared scale, or null when the student abstains. */
function activeColumns(question: string, candidate: ToolRouterModel): { columns: number[]; scale: number } | null {
  if (candidate.schemaVersion !== 3 || candidate.featureVersion !== TOOL_ROUTER_FEATURE_VERSION) return null;
  const view = requestView(question, candidate);
  if (view === null) return null;
  const features = toolRouterFeatures(view);
  if (!features.size) return null;
  const { index } = prepare(candidate);
  const columns: number[] = [];
  for (const feature of [...features].sort()) {
    const column = index.get(feature);
    if (column !== undefined) columns.push(column);
  }
  if (columns.length < 2 || columns.length / features.size < candidate.minimumCoverage) return null;
  return { columns, scale: 1 / Math.sqrt(columns.length) };
}

function headLogit(
  candidate: ToolRouterModel, head: ToolRouterHead, columns: readonly number[], scale: number,
): number | null {
  const weights = headWeights(candidate, head);
  if (!weights) return null;
  let total = 0;
  for (const column of columns) total += weights[column];
  return head.bias + total * head.weightScale * scale;
}

/** Logit of the need head; null when the student abstains or the model has no usable need head. */
export function scoreToolRouterNeed(question: string, candidate: ToolRouterModel = model): number | null {
  if (!candidate.need) return null;
  const active = activeColumns(question, candidate);
  return active ? headLogit(candidate, candidate.need, active.columns, active.scale) : null;
}

/** Scores for every routed label, highest first; an empty list means the student abstains. */
export function scoreToolRouterLabels(question: string, candidate: ToolRouterModel = model): ToolRouterScore[] {
  const active = activeColumns(question, candidate);
  if (!active) return [];
  const { columns, scale } = active;
  let needed = true;
  if (candidate.need) {
    const need = headLogit(candidate, candidate.need, columns, scale);
    needed = need !== null && Number.isFinite(candidate.need.thresholdLogit) && need >= candidate.need.thresholdLogit;
  }
  const scores: ToolRouterScore[] = [];
  for (const label of candidate.labels) {
    if (!Object.hasOwn(TOOL_ROUTER_DOMAINS, label.id)) continue;
    const logit = headLogit(candidate, label, columns, scale);
    if (logit === null) continue;
    scores.push({
      label: label.id,
      logit,
      score: 1 / (1 + Math.exp(-Math.max(-40, Math.min(40, logit)))),
      selected: needed && Number.isFinite(label.thresholdLogit) && logit >= label.thresholdLogit,
    });
  }
  return scores.sort((left, right) =>
    right.logit - left.logit || (left.label < right.label ? -1 : left.label > right.label ? 1 : 0));
}

/**
 * Labels above their own decision boundary, at most `maxLabels`, most confident
 * first. `skip` names labels the caller has already routed another way.
 */
export function routeToolLabels(
  question: string,
  candidate: ToolRouterModel = model,
  skip: readonly ToolRouterLabel[] = [],
): ToolRouterLabel[] {
  return scoreToolRouterLabels(question, candidate)
    .filter((item) => item.selected && !skip.includes(item.label))
    .slice(0, Math.max(0, candidate.maxLabels))
    .map((item) => item.label);
}

/**
 * Add readers to a rule-selected tool list. Existing tools and their order are
 * always kept. `suggested` are readers an earlier retriever proposed: each is
 * kept unless this model scores its label below `suggestionFloorLogit`, and all
 * are kept when the model has no opinion. Then the readers of this model's own
 * labels follow; a label is added only when all of its missing readers still
 * fit the eight-tool limit.
 */
export function augmentWithToolRouter(
  question: string,
  existing: readonly string[],
  skip: readonly ToolRouterLabel[] = [],
  suggested: readonly string[] = [],
  candidate: ToolRouterModel = model,
): string[] {
  const selected = [...existing];
  if (selected.length >= MAX_TOOLS) return selected;
  const present = new Set(selected);
  const scores = scoreToolRouterLabels(question, candidate);
  const floor = candidate.suggestionFloorLogit;
  const logits = new Map(scores.map((item) => [item.label, item.logit]));
  for (const name of suggested) {
    if (present.has(name) || selected.length >= MAX_TOOLS) continue;
    const label = LABEL_OF_TOOL.get(name);
    const logit = label === undefined ? undefined : logits.get(label);
    if (typeof floor === 'number' && Number.isFinite(floor) && logit !== undefined && logit < floor) continue;
    selected.push(name);
    present.add(name);
  }
  const labels = scores
    .filter((item) => item.selected && !skip.includes(item.label))
    .slice(0, Math.max(0, candidate.maxLabels));
  for (const { label } of labels) {
    const missing = TOOL_ROUTER_DOMAINS[label].filter((name) => !present.has(name));
    if (!missing.length || selected.length + missing.length > MAX_TOOLS) continue;
    for (const name of missing) {
      selected.push(name);
      present.add(name);
    }
  }
  return selected;
}
