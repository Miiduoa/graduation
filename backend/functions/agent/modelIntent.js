'use strict';

/**
 * Intent resolution: a language model extracts the intent as structured JSON,
 * and the rule classifier is the fallback and the safety guard.
 *
 * - The model is optional (ASSISTANT_INTENT_MODEL=groq and a GROQ_API_KEY).
 *   Without it, or when it fails, times out or returns anything outside the
 *   schema, the rule classifier answers as before.
 * - Guard: a request that only reads (assistantRequestKind) never resolves to
 *   an intent that plans a write. It is routed to the matching read intent.
 * - Guard: when the request is clearly a change and the rules found a write
 *   intent the model missed, the rules win, so a write is never silently
 *   answered as a lookup.
 *
 * Score both paths with `pnpm eval:assistant` (evals/assistant/cases.json).
 */

const { z } = require('zod');
const { classifyIntent } = require('./classifyIntent');
const { getIntentWritePlan } = require('./intentWritePlan');
const { assistantRequestKind } = require('../generated/shared/assistantRequestKind');

/** Every intent executeCampusAssistantCore can route, with what it is for. */
const INTENTS = {
  announcements: '學校、系所或宿舍的公告與通知，包括停課、維修時間',
  events: '校園活動、講座、社團活動與可報名的活動',
  menus: '餐廳、學餐、菜單、營業時間與吃什麼的推薦',
  food_order: '替使用者點餐、訂餐或下單',
  leave_request: '替使用者送出請假（病假、事假等）',
  leave_status: '查詢自己請假申請的進度或結果',
  assignment_status: '查詢作業、報告、繳交期限與尚未繳交的作業',
  assignment_planning: '拆解作業步驟或安排讀書計畫',
  study_summary: '課表、今天或某天要上的課、上課時間與教室',
  credit_audit: '學分、畢業門檻、必修選修通識是否修足',
  pois: '校園地點、怎麼走、圖書館與建築的位置或開放時間',
  reserve_seat: '替使用者預約圖書館座位或自習室',
  borrow_book: '替使用者借書',
  renew_book: '替使用者續借已借的書',
  return_book: '替使用者還書',
  submit_repair_request: '替使用者送出宿舍報修（設備壞了、漏水等）',
  check_repair_status: '查詢自己報修單的進度',
  wash_reserve: '替使用者預約宿舍洗衣機',
  wash_cancel: '取消自己的洗衣機預約',
  wash_status: '查詢自己的洗衣機預約或取消結果',
  help: '詢問 nuni 能做什麼、有哪些功能',
  general: '其他：天氣、交通與公車、心情、打招呼、感謝，或以上都不符合',
};
const INTENT_NAMES = Object.keys(INTENTS);

/** Where a read-only question about a write intent belongs. */
const READ_COUNTERPART = {
  food_order: 'menus',
  leave_request: 'leave_status',
  submit_repair_request: 'check_repair_status',
  wash_reserve: 'wash_status',
  wash_cancel: 'wash_status',
  reserve_seat: 'pois',
  borrow_book: 'pois',
  renew_book: 'pois',
  return_book: 'pois',
};

const ModelIntent = z.object({
  intent: z.enum(INTENT_NAMES),
  kind: z.enum(['read', 'write']),
  confidence: z.number().min(0).max(1),
});

const MIN_MODEL_CONFIDENCE = 0.5;
const DEFAULT_TIMEOUT_MS = 2500;
const DEFAULT_MODEL = 'llama-3.3-70b-versatile';

function buildIntentMessages(text) {
  const list = INTENT_NAMES.map((name) => `- ${name}：${INTENTS[name]}`).join('\n');
  return [
    {
      role: 'system',
      content:
        '你是校園助理的意圖分類器。只輸出 JSON，不要任何其他文字。\n' +
        '格式：{"intent": "<名稱>", "kind": "read" 或 "write", "confidence": 0 到 1}\n' +
        'kind：只查詢、詢問做法或查看進度是 read；要求替使用者建立、送出、預約、取消、修改是 write。\n' +
        '詢問「怎麼請假」「可以預約嗎」「進度如何」都是 read。\n' +
        `intent 只能是下列其中一個：\n${list}`,
    },
    { role: 'user', content: String(text).slice(0, 1000) },
  ];
}

function modelIntentConfig(env = process.env) {
  const mode = String(env.ASSISTANT_INTENT_MODEL || 'off').trim().toLowerCase();
  if (mode !== 'groq' || !env.GROQ_API_KEY) return null;
  return {
    apiKey: env.GROQ_API_KEY,
    baseUrl: env.GROQ_BASE_URL || 'https://api.groq.com/openai/v1',
    model: env.ASSISTANT_INTENT_MODEL_NAME || env.GROQ_MODEL || DEFAULT_MODEL,
    timeoutMs: Number(env.ASSISTANT_INTENT_MODEL_TIMEOUT_MS) || DEFAULT_TIMEOUT_MS,
  };
}

/**
 * Ask the model for the intent. Returns null for anything that is not a
 * complete, schema-valid answer; never throws for provider failures.
 */
async function extractIntentWithModel(text, { config, fetchImpl = globalThis.fetch, signal } = {}) {
  if (!config || typeof fetchImpl !== 'function') return null;
  const timeout = AbortSignal.timeout(config.timeoutMs);
  const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;
  try {
    const response = await fetchImpl(`${config.baseUrl.replace(/\/+$/, '')}/chat/completions`, {
      method: 'POST',
      signal: combined,
      headers: { Authorization: `Bearer ${config.apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: config.model,
        messages: buildIntentMessages(text),
        temperature: 0,
        max_tokens: 80,
        response_format: { type: 'json_object' },
      }),
    });
    if (!response.ok) return null;
    const data = await response.json();
    const content = data?.choices?.[0]?.message?.content;
    if (typeof content !== 'string' || content.length > 2000) return null;
    const parsed = ModelIntent.safeParse(JSON.parse(content));
    return parsed.success ? parsed.data : null;
  } catch {
    // The caller's own cancellation still propagates through its next await.
    return null;
  }
}

/**
 * Apply the safety guards to a resolved intent.
 * @param {{ name: string, source?: string }} meta resolved intent
 * @param {string} text the user's message
 * @param {{ name: string }} [rules] the rule classifier's answer, if different
 */
function guardIntent(meta, text, rules = meta) {
  const kind = assistantRequestKind(text);
  if (kind === 'read' && getIntentWritePlan(meta.name)) {
    return {
      ...meta,
      name: READ_COUNTERPART[meta.name] || 'general',
      guardedFrom: meta.name,
      source: `${meta.source || 'rules'}_read_guard`,
    };
  }
  if (kind === 'write' && !getIntentWritePlan(meta.name) && rules !== meta && getIntentWritePlan(rules.name)) {
    return { ...rules, modelIntent: meta.name, source: `${rules.source || 'rules'}_write_guard` };
  }
  return meta;
}

/**
 * Resolve the intent for one user message.
 * @returns {Promise<ReturnType<typeof classifyIntent> & { guardedFrom?: string, modelIntent?: string }>}
 */
async function resolveIntent(text, { env = process.env, fetchImpl, signal } = {}) {
  const rules = classifyIntent(text);
  if (rules.askClarify) return rules;
  const config = modelIntentConfig(env);
  if (config) {
    const model = await extractIntentWithModel(text, { config, fetchImpl, signal });
    signal?.throwIfAborted();
    if (model && model.confidence >= MIN_MODEL_CONFIDENCE) {
      return guardIntent(
        { name: model.intent, confidence: model.confidence, source: 'model', ruleIntent: rules.name },
        text,
        rules,
      );
    }
  }
  return guardIntent(rules, text);
}

module.exports = {
  INTENTS,
  INTENT_NAMES,
  READ_COUNTERPART,
  buildIntentMessages,
  extractIntentWithModel,
  guardIntent,
  modelIntentConfig,
  resolveIntent,
};
