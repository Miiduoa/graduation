if (typeof window !== 'undefined') throw new Error('Server only');

import { createHash } from 'node:crypto';
import { NuniError } from '@campus/shared/src/nuni';
import {
  NUNI_LOST_FOUND_CATEGORIES,
  NUNI_LOST_FOUND_CONTACT_NOTE,
  parseNuniLostFoundResponse,
  validateNuniLostFoundRequest,
} from '@campus/shared/src/nuniLostFound';
import type {
  NuniLostFoundAction,
  NuniLostFoundCreateInput,
  NuniLostFoundItem,
  NuniLostFoundRequests,
  NuniLostFoundResponses,
} from '@campus/shared/src/nuniLostFound';
import { canWakeRetryNuniRequest } from '@campus/shared/src/nuniRetryPolicy';
import { ExecutionError } from '../types';
import type {
  ActionHandler,
  ConfirmationPreview,
  JsonObject,
  JsonSchema,
  RunContext,
} from '../types';

/** Only the literal string 'true' turns the lost-and-found write actions on. */
export const LOST_FOUND_FLAG = 'CAMPUS_ASSISTANT_AGENT_LOST_FOUND_WRITES_ENABLED';

/** Must match the undo window declared for lost_found_create in the catalog. */
const UNDO_WINDOW_MS = 30 * 60_000;
const PREVIEW_TIMEOUT_MS = 10_000;
const SESSION_HANDLE = /^ps_[A-Za-z0-9_-]{43}$/;

// Stand-ins used only to run the shared request validator on a part of a request.
const PLACEHOLDER_SCHOOL = 'preview';
const PLACEHOLDER_ITEM = 'plf_00000000-0000-4000-8000-000000000000';
const PLACEHOLDER_MUTATION = 'placeholder';

type Env = Readonly<Record<string, string | undefined>>;
type Fields = NuniLostFoundCreateInput['fields'];

/** Carries the user's own Platform session handle and the call's cancellation signal. */
export type LostFoundCall = { session: string; signal: AbortSignal };

/** Sends one lost-and-found request to the platform API and returns the raw JSON body. */
export type LostFoundTransport = (
  action: NuniLostFoundAction,
  input: Record<string, unknown>,
  call: LostFoundCall,
) => Promise<unknown>;

export type LostFoundHandlerDeps = { transport?: LostFoundTransport };

const CATEGORY_LABELS: Record<string, string> = {
  electronics: '電子產品',
  cards: '卡片',
  documents: '文件',
  wallet: '皮夾',
  clothing: '衣物',
  accessories: '配件',
  books: '書籍',
  keys: '鑰匙',
  other: '其他',
};

const REPORT_SCHEMA: JsonSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['type', 'title', 'description', 'category', 'location', 'date'],
  properties: {
    type: { type: 'string', enum: ['lost', 'found'], description: 'lost 是遺失物，found 是撿到的物品' },
    title: { type: 'string', minLength: 1, maxLength: 80 },
    description: { type: 'string', minLength: 1, maxLength: 2000 },
    category: { type: 'string', enum: [...NUNI_LOST_FOUND_CATEGORIES] },
    location: { type: 'string', minLength: 1, maxLength: 120 },
    date: { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$', description: '遺失或撿到的日期，格式 YYYY-MM-DD' },
    contactInfo: { type: 'string', maxLength: 200, description: '選填；會公開給所有已登入使用者' },
  },
};

const TARGET_SCHEMA: JsonSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['id'],
  properties: {
    id: { type: 'string', minLength: 40, maxLength: 40, pattern: '^plf_[0-9a-f-]{36}$' },
    expectedVersion: { type: 'integer', minimum: 1, maximum: 2147483646 },
  },
};

// ── helpers ──────────────────────────────────────────────────────────────────

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function invalidArgs(): ExecutionError {
  return new ExecutionError({ code: 'invalid_args', message: '失物資料格式不正確，請確認後再試' });
}

function digest(label: string, key: string): string {
  return createHash('sha256').update(`${label}\n${key}`).digest('hex');
}

/** 43 characters from [A-Za-z0-9], accepted by the API's mutationId rule. */
function mutationIdFrom(label: string, key: string): string {
  return `ast${digest(label, key).slice(0, 40)}`;
}

/** A stable, UUID-shaped item id so a replayed create targets the same upstream record. */
function itemIdFrom(key: string): string {
  const hex = digest('lost_found.create.id', key);
  const variant = ['8', '9', 'a', 'b'][parseInt(hex[16], 16) & 3];
  return `plf_${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-${variant}${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

function requireKey(key: string | undefined): string {
  if (key === undefined) {
    throw new ExecutionError({ code: 'idempotency_missing', message: '缺少重複送出的保護，已停止' });
  }
  return key;
}

function mapError(error: unknown): ExecutionError {
  if (error instanceof ExecutionError) return error;
  if (error instanceof NuniError) {
    const status = error.status;
    if (error.code === 'INVALID_RESPONSE') {
      return new ExecutionError({ code: 'invalid_response', message: '失物招領服務回傳的資料不正確' });
    }
    if (status === 401 || status === 403) {
      return new ExecutionError({ code: 'forbidden', message: '登入已失效或沒有權限，請重新登入後再試' });
    }
    if (status === 404) {
      return new ExecutionError({ code: 'not_found', message: '找不到這則失物招領，可能已被撤下' });
    }
    if (status === 409) {
      return new ExecutionError({ code: 'conflict', message: '這則內容剛剛被更新過，請重新確認後再試' });
    }
    if (status === 429) {
      return new ExecutionError({ code: 'rate_limited', message: '操作太頻繁，請稍後再試', retryable: true });
    }
    if (status === 408) {
      return new ExecutionError({ code: 'timeout', message: '失物招領服務回應太慢，請稍後再試', retryable: true });
    }
    if (status >= 500) {
      return new ExecutionError({
        code: 'upstream_unavailable',
        message: '失物招領服務暫時無法使用，請稍後再試',
        retryable: true,
      });
    }
    if (status === 400 || status === 422) return invalidArgs();
    return new ExecutionError({ code: 'upstream_error', message: '失物招領服務無法完成這個動作' });
  }
  if (error instanceof Error && error.name === 'TimeoutError') {
    return new ExecutionError({ code: 'timeout', message: '失物招領服務回應太慢，請稍後再試', retryable: true });
  }
  if (error instanceof Error && error.name === 'AbortError') {
    return new ExecutionError({ code: 'aborted', message: '已取消執行', retryable: true });
  }
  // Raw error text may carry sensitive data; never forward it.
  return new ExecutionError({ code: 'upstream_error', message: '失物招領服務無法完成這個動作' });
}

/** Bounds a preview or undo call by a timeout and the request's own cancellation. */
async function withDeadline<T>(ctx: RunContext, work: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), PREVIEW_TIMEOUT_MS);
  const parent = ctx.signal;
  const onAbort = () => controller.abort();
  if (parent?.aborted) controller.abort();
  else parent?.addEventListener('abort', onAbort, { once: true });
  try {
    return await work(controller.signal);
  } finally {
    clearTimeout(timer);
    parent?.removeEventListener('abort', onAbort);
  }
}

const defaultTransport: LostFoundTransport = async (action, input, call) => {
  if (!SESSION_HANDLE.test(call.session)) {
    throw new ExecutionError({ code: 'forbidden', message: '登入已失效或沒有權限，請重新登入後再試' });
  }
  // Loaded lazily so importing this module does not pull in the web server runtime.
  const { apiOrigin, fetchJson } = await import('../../../server');
  const path = `lost-found/${action}`;
  return fetchJson(
    `${apiOrigin()}/v1/auth/platform/${path}`,
    {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        Authorization: `Platform ${call.session}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(input),
      signal: call.signal,
    },
    undefined,
    { retry: canWakeRetryNuniRequest('POST', path) },
  );
};

/** Validates like the UI path, sends, validates the reply, and classifies any failure. */
async function request<A extends NuniLostFoundAction>(
  transport: LostFoundTransport,
  ctx: RunContext,
  signal: AbortSignal,
  action: A,
  raw: NuniLostFoundRequests[A],
): Promise<NuniLostFoundResponses[A]> {
  try {
    const input = validateNuniLostFoundRequest(action, raw);
    const value = await transport(action, { ...input }, { session: ctx.session, signal });
    return parseNuniLostFoundResponse(action, value, input);
  } catch (error) {
    throw mapError(error);
  }
}

// ── argument parsing ─────────────────────────────────────────────────────────

function parseReport(raw: unknown): Fields {
  try {
    const validated = validateNuniLostFoundRequest('create', {
      schoolId: PLACEHOLDER_SCHOOL,
      id: PLACEHOLDER_ITEM,
      mutationId: PLACEHOLDER_MUTATION,
      fields: raw,
    });
    return { ...validated.fields, contactInfo: validated.fields.contactInfo ?? '' };
  } catch {
    throw invalidArgs();
  }
}

function reportToJson(fields: Fields): JsonObject {
  return {
    type: fields.type,
    title: fields.title,
    description: fields.description,
    category: fields.category,
    location: fields.location,
    date: fields.date,
    contactInfo: fields.contactInfo ?? '',
  };
}

type Target = { id: string; expectedVersion?: number };

function parseTarget(raw: unknown): Target {
  if (!isRecord(raw) || Object.keys(raw).some((key) => key !== 'id' && key !== 'expectedVersion')) {
    throw invalidArgs();
  }
  let id: string;
  try {
    id = validateNuniLostFoundRequest('get', { schoolId: PLACEHOLDER_SCHOOL, id: raw.id }).id;
  } catch {
    throw invalidArgs();
  }
  const version = raw.expectedVersion;
  if (version === undefined) return { id };
  if (typeof version !== 'number' || !Number.isSafeInteger(version) || version < 1 || version > 2_147_483_646) {
    throw invalidArgs();
  }
  return { id, expectedVersion: version };
}

function targetToJson(target: Target): JsonObject {
  return target.expectedVersion === undefined
    ? { id: target.id }
    : { id: target.id, expectedVersion: target.expectedVersion };
}

// ── shared pieces ────────────────────────────────────────────────────────────

const typeLabel = (type: string): string => (type === 'lost' ? '遺失物' : '撿到的物品');
const detail = (label: string, value: string) => ({ label, value });

function summarize(item: NuniLostFoundItem): JsonObject {
  return {
    id: item.id,
    type: item.type,
    title: item.title,
    category: item.category,
    status: item.status,
    version: item.version,
  };
}

function itemDetails(item: NuniLostFoundItem) {
  return [
    detail('類型', typeLabel(item.type)),
    detail('標題', item.title),
    detail('地點', item.location),
    detail('日期', item.date),
    detail('目前狀態', item.status === 'open' ? '刊登中' : '已結案'),
  ];
}

/** Reads the current item and refuses if it is not the user's or no longer matches the plan. */
async function loadOwnItem(
  transport: LostFoundTransport,
  ctx: RunContext,
  signal: AbortSignal,
  target: Target,
): Promise<NuniLostFoundItem> {
  const { item } = await request(transport, ctx, signal, 'get', { schoolId: ctx.schoolId, id: target.id });
  if (!item.isOwner) {
    throw new ExecutionError({ code: 'forbidden', message: '這則不是你刊登的，沒辦法變更' });
  }
  if (target.expectedVersion !== undefined && item.version !== target.expectedVersion) {
    throw new ExecutionError({ code: 'conflict', message: '這則內容剛剛被更新過，請重新確認後再試' });
  }
  return item;
}

// ── create ───────────────────────────────────────────────────────────────────

type UndoClaims = { schoolId: string; id: string; version: number; at: number };

function parseUndoClaims(token: string): UndoClaims {
  const bad = () => new ExecutionError({ code: 'undo_token_invalid', message: '復原憑證無效' });
  let value: unknown;
  try {
    value = JSON.parse(token);
  } catch {
    throw bad();
  }
  if (
    !isRecord(value) ||
    value.v !== 1 ||
    typeof value.schoolId !== 'string' ||
    typeof value.id !== 'string' ||
    typeof value.version !== 'number' ||
    !Number.isSafeInteger(value.version) ||
    value.version < 1 ||
    typeof value.at !== 'number' ||
    !Number.isFinite(value.at)
  ) {
    throw bad();
  }
  try {
    validateNuniLostFoundRequest('get', { schoolId: value.schoolId, id: value.id });
  } catch {
    throw bad();
  }
  return { schoolId: value.schoolId, id: value.id, version: value.version, at: value.at };
}

function createHandler(transport: LostFoundTransport): ActionHandler {
  return {
    actionId: 'lost_found_create',
    inputSchema: REPORT_SCHEMA,
    parseArgs: (raw) => reportToJson(parseReport(raw)),
    async preview(args): Promise<ConfirmationPreview> {
      const report = parseReport(args);
      const label = typeLabel(report.type);
      return {
        title: '刊登失物招領',
        effect: `將在失物招領刊登一則${label}「${report.title}」，所有已登入的使用者都看得到；這次只刊登文字，不含照片。`,
        details: [
          detail('類型', label),
          detail('標題', report.title),
          detail('類別', CATEGORY_LABELS[report.category] ?? report.category),
          detail('地點', report.location),
          detail('日期', report.date),
          detail('說明', report.description),
          detail('聯絡方式', report.contactInfo || '（未提供）'),
          detail('提醒', NUNI_LOST_FOUND_CONTACT_NOTE),
          detail('照片', '不含照片，需要的話請之後自行到頁面補上'),
        ],
        tone: 'caution',
      };
    },
    async execute(args, ctx, options) {
      const key = requireKey(options.idempotencyKey);
      const fields = parseReport(args);
      const { item } = await request(transport, ctx, options.signal, 'create', {
        schoolId: ctx.schoolId,
        id: itemIdFrom(key),
        mutationId: mutationIdFrom('lost_found.create', key),
        fields,
      });
      const claims = { v: 1, schoolId: ctx.schoolId, id: item.id, version: item.version, at: ctx.now() };
      return { result: summarize(item), undoToken: JSON.stringify(claims) };
    },
    async undo(undoToken, ctx) {
      const claims = parseUndoClaims(undoToken);
      if (claims.schoolId !== ctx.schoolId) {
        throw new ExecutionError({ code: 'undo_token_invalid', message: '復原憑證無效' });
      }
      if (ctx.now() - claims.at > UNDO_WINDOW_MS) {
        throw new ExecutionError({ code: 'undo_expired', message: '已超過可復原的時間' });
      }
      await withDeadline(ctx, async (signal) => {
        let item: NuniLostFoundItem;
        try {
          item = (await request(transport, ctx, signal, 'get', { schoolId: ctx.schoolId, id: claims.id })).item;
        } catch (error) {
          // Already gone: nothing is left to undo.
          if (error instanceof ExecutionError && error.code === 'not_found') return;
          throw error;
        }
        if (!item.isOwner || item.status !== 'open' || item.version !== claims.version) {
          throw new ExecutionError({
            code: 'undo_state_changed',
            message: '這則刊登之後已被修改，所以不能復原',
          });
        }
        await request(transport, ctx, signal, 'remove', {
          schoolId: ctx.schoolId,
          id: claims.id,
          expectedVersion: claims.version,
          mutationId: mutationIdFrom('lost_found.create.undo', `${claims.id}:${claims.version}`),
        });
      });
    },
  };
}

// ── resolve ──────────────────────────────────────────────────────────────────

function resolveHandler(transport: LostFoundTransport): ActionHandler {
  return {
    actionId: 'lost_found_resolve',
    inputSchema: TARGET_SCHEMA,
    parseArgs: (raw) => targetToJson(parseTarget(raw)),
    async preview(args, ctx): Promise<ConfirmationPreview> {
      const target = parseTarget(args);
      const item = await withDeadline(ctx, (signal) => loadOwnItem(transport, ctx, signal, target));
      const done = item.status === 'resolved';
      return {
        title: '結案失物招領',
        effect: done
          ? `你刊登的${typeLabel(item.type)}「${item.title}」已經結案，這次不會再變更。`
          : `將把你刊登的${typeLabel(item.type)}「${item.title}」標示為已結案，並清除公開的聯絡方式。`,
        details: [...itemDetails(item), detail('提醒', '結案後會清除聯絡方式')],
        tone: 'caution',
      };
    },
    async execute(args, ctx, options) {
      const key = requireKey(options.idempotencyKey);
      const target = parseTarget(args);
      let version = target.expectedVersion;
      if (version === undefined) {
        const current = await loadOwnItem(transport, ctx, options.signal, target);
        if (current.status === 'resolved') {
          return { result: { ...summarize(current), alreadyResolved: true } };
        }
        version = current.version;
      }
      const { item } = await request(transport, ctx, options.signal, 'resolve', {
        schoolId: ctx.schoolId,
        id: target.id,
        expectedVersion: version,
        mutationId: mutationIdFrom('lost_found.resolve', key),
      });
      return { result: summarize(item) };
    },
  };
}

// ── withdraw ─────────────────────────────────────────────────────────────────

function withdrawHandler(transport: LostFoundTransport): ActionHandler {
  return {
    actionId: 'lost_found_withdraw',
    inputSchema: TARGET_SCHEMA,
    parseArgs: (raw) => targetToJson(parseTarget(raw)),
    async preview(args, ctx): Promise<ConfirmationPreview> {
      const target = parseTarget(args);
      const item = await withDeadline(ctx, (signal) => loadOwnItem(transport, ctx, signal, target));
      return {
        title: '撤下失物招領',
        effect: `將永久撤下你刊登的${typeLabel(item.type)}「${item.title}」，撤下後無法復原。`,
        details: [...itemDetails(item), detail('提醒', '撤下後別人就看不到這則，也沒辦法再還原')],
        tone: 'caution',
      };
    },
    async execute(args, ctx, options) {
      const key = requireKey(options.idempotencyKey);
      const target = parseTarget(args);
      const version =
        target.expectedVersion ?? (await loadOwnItem(transport, ctx, options.signal, target)).version;
      await request(transport, ctx, options.signal, 'remove', {
        schoolId: ctx.schoolId,
        id: target.id,
        expectedVersion: version,
        mutationId: mutationIdFrom('lost_found.withdraw', key),
      });
      return { result: { id: target.id, removed: true } };
    },
  };
}

/** Returns [] unless the domain flag is exactly 'true'. */
export function createLostFoundHandlers(env: Env, deps: LostFoundHandlerDeps = {}): ActionHandler[] {
  if (env[LOST_FOUND_FLAG] !== 'true') return [];
  const transport = deps.transport ?? defaultTransport;
  return [createHandler(transport), resolveHandler(transport), withdrawHandler(transport)];
}

/** The one factory registered in DOMAIN_HANDLER_FACTORIES for this domain. */
export function lostFoundHandlerFactory(env: Env): ActionHandler[] {
  return createLostFoundHandlers(env);
}
