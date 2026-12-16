if (typeof window !== 'undefined') throw new Error('Server only');

import { createHash } from 'node:crypto';
import { validatePersonalImportSyncRecords } from '@campus/shared/src/imports/sync';
import { eventInterval, eventRecord } from '../../actions';
import { eventArgs, hash, requireAssistantPermission } from '../../contracts';
import type { Adapter, EventArgs, Ledger } from '../../contracts';
import type { PlatformSession } from '../../../server';
import { ExecutionError } from '../types';
import type {
  ActionHandler,
  ConfirmationPreview,
  ExecuteOptions,
  ExecuteOutcome,
  JsonObject,
  JsonSchema,
  RunContext,
} from '../types';
import type { HandlerFactory } from './index';

export const PERSONAL_WRITES_FLAG = 'CAMPUS_ASSISTANT_AGENT_PERSONAL_WRITES_ENABLED';

/** Same marker the confirmed-event path writes, so assistant-created events can be told apart. */
const ASSISTANT_SOURCE_NAME = '助理確認';
const MAX_STUDY_BLOCKS = 8;
const STUDY_TOPIC_MAX = 60;
const PREVIEW_TIMEOUT_MS = 10_000;
const UNDO_TIMEOUT_MS = 15_000;
const MUTATION_ID_PATTERN = /^av2_[a-f0-9]{32}$/;
const HASH_PATTERN = /^[a-f0-9]{64}$/;
const EVENT_KEYS = ['title', 'date', 'endDate', 'allDay', 'startTime', 'endTime'] as const;

type LedgerRecord = Ledger['records'][number];

/** The slice of the platform adapter these handlers need. */
export type PersonalPort = Pick<Adapter, 'ledger' | 'write'> & Partial<Pick<Adapter, 'permissions'>>;
export type PersonalPortFactory = (ctx: RunContext, signal: AbortSignal) => Promise<PersonalPort>;
export type PersonalHandlerDeps = { port?: PersonalPortFactory };

/** Builds the adapter from the user's own Platform session; nothing is elevated or swapped. */
const defaultPort: PersonalPortFactory = async (ctx, signal) => {
  const { createAdapter } = await import('../../adapter');
  const session = { sessionHandle: ctx.session } as unknown as PlatformSession;
  const created = createAdapter(session, ctx.schoolId, signal);
  await created.principal();
  return created.adapter;
};

// ───────────────────────── errors ─────────────────────────

function invalidArgs(message = '行程資料格式不正確'): ExecutionError {
  return new ExecutionError({ code: 'invalid_args', message });
}

function statusOf(error: unknown): number | undefined {
  const status = (error as { status?: unknown } | null)?.status;
  return typeof status === 'number' ? status : undefined;
}

function mapError(error: unknown): ExecutionError {
  if (error instanceof ExecutionError) return error;
  const info = error as { name?: unknown; code?: unknown } | null;
  const code = typeof info?.code === 'string' ? info.code : '';
  const status = statusOf(error);
  if (info?.name === 'AbortError' || code === 'ABORTED' || status === 499) {
    return new ExecutionError({ code: 'aborted', message: '已取消執行', retryable: true });
  }
  if (
    info?.name === 'TimeoutError' || status === 504 || status === 408 ||
    code === 'DEADLINE_EXCEEDED' || code === 'TOOL_TIMEOUT'
  ) {
    return new ExecutionError({ code: 'timeout', message: '動作逾時未完成', retryable: true });
  }
  if (status === 401 || status === 403) {
    return new ExecutionError({
      code: 'forbidden',
      message: code.startsWith('ASSISTANT_PERMISSION')
        ? '你尚未開啟助理的行事曆操作權限，請到設定調整'
        : '沒有權限執行這個動作，請重新登入後再試',
    });
  }
  if (status === 409) {
    return new ExecutionError({ code: 'conflict', message: '行事曆剛被更新，請重新確認後再試' });
  }
  if (status === 429) {
    return new ExecutionError({ code: 'rate_limited', message: '操作太頻繁，請稍後再試', retryable: true });
  }
  if (status !== undefined && status >= 500) {
    return new ExecutionError({ code: 'upstream_unavailable', message: '行事曆服務暫時無法使用', retryable: true });
  }
  if (status !== undefined) {
    return new ExecutionError({ code: 'upstream_rejected', message: '行事曆服務無法接受這個操作' });
  }
  return new ExecutionError({ code: 'handler_error', message: '動作執行失敗' });
}

// ───────────────────────── helpers ─────────────────────────

function toJson(value: unknown): JsonObject {
  return JSON.parse(JSON.stringify(value)) as JsonObject;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function exactKeys(raw: unknown, allowed: readonly string[]): Record<string, unknown> {
  if (!isPlainObject(raw) || Object.keys(raw).some((key) => !allowed.includes(key))) throw invalidArgs();
  return raw;
}

function parseEvent(raw: unknown): EventArgs {
  try {
    return eventArgs(raw);
  } catch {
    throw invalidArgs();
  }
}

function parseStudy(raw: unknown): { topic: string; events: EventArgs[] } {
  const value = exactKeys(raw, ['topic', 'blocks']);
  if (typeof value.topic !== 'string') throw invalidArgs('請提供讀書主題');
  const topic = value.topic.trim();
  if (!topic || topic.length > STUDY_TOPIC_MAX) throw invalidArgs(`讀書主題需為 1 到 ${STUDY_TOPIC_MAX} 個字`);
  if (!Array.isArray(value.blocks) || value.blocks.length < 1 || value.blocks.length > MAX_STUDY_BLOCKS) {
    throw invalidArgs(`讀書時段需為 1 到 ${MAX_STUDY_BLOCKS} 段`);
  }
  const events = value.blocks.map((block) => {
    const b = exactKeys(block, ['date', 'startTime', 'endTime']);
    return parseEvent({ title: `讀書：${topic}`, date: b.date, allDay: false, startTime: b.startTime, endTime: b.endTime });
  });
  events.sort((a, b) => eventInterval(a)[0] - eventInterval(b)[0]);
  for (let i = 1; i < events.length; i++) {
    if (eventInterval(events[i - 1])[1] > eventInterval(events[i])[0]) throw invalidArgs('讀書時段彼此重疊');
  }
  return { topic, events };
}

function studyArgs(topic: string, events: EventArgs[]): JsonObject {
  return toJson({
    topic,
    blocks: events.map((e) => ({ date: e.date, startTime: e.startTime, endTime: e.endTime })),
  });
}

function describeWhen(event: EventArgs): string {
  if (event.allDay) {
    return event.endDate ? `${event.date} 至 ${event.endDate}（整天）` : `${event.date}（整天）`;
  }
  return event.endDate
    ? `${event.date} ${event.startTime} 至 ${event.endDate} ${event.endTime}`
    : `${event.date} ${event.startTime}–${event.endTime}`;
}

/** Deterministic per idempotency key (which is itself per run and step) and event index. */
function mutationIds(key: string | undefined, count: number): string[] {
  if (!key) throw new ExecutionError({ code: 'idempotency_required', message: '缺少防重複執行憑證，已停止' });
  return Array.from({ length: count }, (_, index) =>
    'av2_' + createHash('sha256').update(`personal-event\0${key}\0${index}`).digest('hex').slice(0, 32));
}

function derivedId(kind: string, seed: string): string {
  return 'av2_' + createHash('sha256').update(`${kind}\0${seed}`).digest('hex').slice(0, 32);
}

function previewSignal(ctx: RunContext): AbortSignal {
  const timeout = AbortSignal.timeout(PREVIEW_TIMEOUT_MS);
  return ctx.signal ? AbortSignal.any([ctx.signal, timeout]) : timeout;
}

function undoSignal(ctx: RunContext): AbortSignal {
  const timeout = AbortSignal.timeout(UNDO_TIMEOUT_MS);
  return ctx.signal ? AbortSignal.any([ctx.signal, timeout]) : timeout;
}

async function openPort(
  factory: PersonalPortFactory,
  ctx: RunContext,
  signal: AbortSignal,
  checkPermission: boolean,
): Promise<PersonalPort> {
  signal.throwIfAborted();
  const port = await factory(ctx, signal);
  // The user's own assistant permission setting is honoured on every read and write.
  if (checkPermission) await requireAssistantPermission(port as Adapter, 'createPersonalEvent');
  return port;
}

async function readLedger(port: PersonalPort, ctx: RunContext, signal: AbortSignal): Promise<Ledger> {
  signal.throwIfAborted();
  const ledger = await port.ledger();
  signal.throwIfAborted();
  if (ledger.schoolId !== ctx.schoolId) {
    throw new ExecutionError({ code: 'forbidden', message: '行事曆資料不屬於目前的學校' });
  }
  if (!Number.isSafeInteger(ledger.revision) || ledger.revision < 0 || !Array.isArray(ledger.records)) {
    throw new ExecutionError({ code: 'invalid_response', message: '行事曆回應格式不正確', retryable: true });
  }
  return ledger;
}

function recordText(record: LedgerRecord, key: string): string | undefined {
  const value = (record as unknown as Record<string, unknown>)[key];
  return typeof value === 'string' ? value : undefined;
}

function existingEvent(record: LedgerRecord): EventArgs | undefined {
  if (record.kind !== 'events') return undefined;
  const source = record as unknown as Record<string, unknown>;
  const picked: Record<string, unknown> = {};
  for (const key of EVENT_KEYS) if (source[key] !== undefined) picked[key] = source[key];
  try {
    return eventArgs(picked);
  } catch {
    return undefined;
  }
}

function isAssistantEvent(record: LedgerRecord): boolean {
  const source = (record as unknown as { source?: { name?: unknown } }).source;
  return record.kind === 'events' && MUTATION_ID_PATTERN.test(String(record.id)) &&
    source?.name === ASSISTANT_SOURCE_NAME;
}

/** Best effort: weekly class slots in the ledger that carry a weekday and HH:mm times. */
function timetableOverlap(record: LedgerRecord, event: EventArgs): string | undefined {
  if (record.kind === 'events' || event.allDay || event.endDate) return undefined;
  const source = record as unknown as Record<string, unknown>;
  const { weekday, startTime, endTime } = source;
  if (typeof weekday !== 'number' || typeof startTime !== 'string' || typeof endTime !== 'string') return undefined;
  const day = new Date(Date.parse(`${event.date}T12:00:00+08:00`)).getUTCDay();
  if (weekday !== day && !(day === 0 && weekday === 7)) return undefined;
  if (!(startTime < String(event.endTime) && String(event.startTime) < endTime)) return undefined;
  return recordText(record, 'title') ?? recordText(record, 'name') ?? recordText(record, 'courseName') ?? '課表上的課';
}

function findConflicts(ledger: Ledger, events: readonly EventArgs[]): string[] {
  const found = new Set<string>();
  for (const event of events) {
    const [start, end] = eventInterval(event);
    for (const record of ledger.records) {
      const other = existingEvent(record);
      if (other) {
        const [otherStart, otherEnd] = eventInterval(other);
        if (start < otherEnd && otherStart < end) found.add(`「${other.title}」（${describeWhen(other)}）`);
        continue;
      }
      const slot = timetableOverlap(record, event);
      if (slot) found.add(`課表：${slot}`);
    }
  }
  return [...found];
}

function assertNotPassed(events: readonly EventArgs[], now: number): void {
  if (events.some((event) => eventInterval(event)[0] <= now)) {
    throw new ExecutionError({ code: 'event_start_passed', message: '這個時段已經過了，請重新安排' });
  }
}

function conflictDetails(conflicts: string[]): { label: string; value: string }[] {
  return conflicts.length
    ? [{ label: '時間重疊', value: conflicts.slice(0, 3).join('、') + (conflicts.length > 3 ? ' 等' : '') }]
    : [];
}

// ───────────────────────── ledger writes ─────────────────────────

async function appendEvents(
  port: PersonalPort,
  ctx: RunContext,
  events: readonly EventArgs[],
  ids: readonly string[],
  signal: AbortSignal,
): Promise<{ ledger: Ledger; replayed: boolean }> {
  const iat = ctx.now();
  for (let attempt = 0; ; attempt++) {
    const ledger = await readLedger(port, ctx, signal);
    const present = new Set(ledger.records.map((record) => String(record.id)));
    const missing = ids.map((id, index) => ({ id, index })).filter(({ id }) => !present.has(id));
    // Already there under this mutation id (possibly written by another machine): a replay.
    if (missing.length === 0) return { ledger, replayed: true };
    const rows = missing.map(({ id, index }) => eventRecord(events[index], ctx.schoolId, id, iat));
    const records = validatePersonalImportSyncRecords([...ledger.records, ...rows], ctx.schoolId);
    signal.throwIfAborted();
    try {
      await port.write({ schoolId: ctx.schoolId, expectedRevision: ledger.revision, records, mutationId: ids[0] });
      break;
    } catch (error) {
      if (attempt === 0 && statusOf(error) === 409) continue;
      throw error;
    }
  }
  const verified = await readLedger(port, ctx, signal);
  const present = new Set(verified.records.map((record) => String(record.id)));
  if (!ids.every((id) => present.has(id))) {
    throw new ExecutionError({ code: 'unverified', message: '無法確認行程已寫入，請稍後再試', retryable: true });
  }
  return { ledger: verified, replayed: false };
}

type UndoClaim = { v: 1; s: string; m: [string, string][] };

function issueUndo(ledger: Ledger, ids: readonly string[], schoolId: string): string {
  const claim: UndoClaim = {
    v: 1,
    s: schoolId,
    m: ids.map((id) => {
      const record = ledger.records.find((row) => row.id === id);
      return [id, hash(record)] as [string, string];
    }),
  };
  return JSON.stringify(claim);
}

function parseUndo(inner: string, ctx: RunContext): Map<string, string> {
  const invalid = () => new ExecutionError({ code: 'undo_token_invalid', message: '復原憑證無效' });
  let claim: unknown;
  try {
    claim = JSON.parse(inner);
  } catch {
    throw invalid();
  }
  if (!isPlainObject(claim) || claim.v !== 1 || claim.s !== ctx.schoolId || !Array.isArray(claim.m) ||
      claim.m.length < 1 || claim.m.length > MAX_STUDY_BLOCKS) throw invalid();
  const out = new Map<string, string>();
  for (const entry of claim.m) {
    if (!Array.isArray(entry) || entry.length !== 2 || !MUTATION_ID_PATTERN.test(String(entry[0])) ||
        !HASH_PATTERN.test(String(entry[1]))) throw invalid();
    out.set(String(entry[0]), String(entry[1]));
  }
  return out;
}

async function removeRecords(
  port: PersonalPort,
  ctx: RunContext,
  ids: readonly string[],
  signal: AbortSignal,
  seed: string,
  expected?: ReadonlyMap<string, string>,
  accept?: (record: LedgerRecord) => void,
): Promise<{ removed: string[]; revision: number }> {
  const idSet = new Set(ids);
  for (let attempt = 0; ; attempt++) {
    const ledger = await readLedger(port, ctx, signal);
    const targets = ledger.records.filter((record) => idSet.has(String(record.id)));
    if (targets.length === 0) return { removed: [], revision: ledger.revision };
    for (const record of targets) {
      accept?.(record);
      const before = expected?.get(String(record.id));
      if (before !== undefined && hash(record) !== before) {
        throw new ExecutionError({ code: 'conflict', message: '這筆行程之後被你修改過，為避免誤刪已停止復原' });
      }
    }
    const records = validatePersonalImportSyncRecords(
      ledger.records.filter((record) => !idSet.has(String(record.id))),
      ctx.schoolId,
    );
    signal.throwIfAborted();
    try {
      await port.write({
        schoolId: ctx.schoolId,
        expectedRevision: ledger.revision,
        records,
        mutationId: derivedId('personal-remove', seed),
      });
    } catch (error) {
      if (attempt === 0 && statusOf(error) === 409) continue;
      throw error;
    }
    const verified = await readLedger(port, ctx, signal);
    if (verified.records.some((record) => idSet.has(String(record.id)))) {
      throw new ExecutionError({ code: 'unverified', message: '無法確認行程已移除，請稍後再試', retryable: true });
    }
    return { removed: targets.map((record) => String(record.id)), revision: verified.revision };
  }
}

async function undoAdded(factory: PersonalPortFactory, inner: string, ctx: RunContext): Promise<void> {
  try {
    const signal = undoSignal(ctx);
    const expected = parseUndo(inner, ctx);
    // Undo is not permission-gated: turning a setting off must never block taking an action back.
    const port = await openPort(factory, ctx, signal, false);
    await removeRecords(port, ctx, [...expected.keys()], signal, inner, expected);
  } catch (error) {
    throw mapError(error);
  }
}

// ───────────────────────── schemas ─────────────────────────

const DATE_PATTERN = '^\\d{4}-\\d{2}-\\d{2}$';
const TIME_PATTERN = '^([01]\\d|2[0-3]):[0-5]\\d$';

const EVENT_SCHEMA: JsonSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['title', 'date', 'allDay'],
  properties: {
    title: { type: 'string', minLength: 1, maxLength: 120 },
    date: { type: 'string', pattern: DATE_PATTERN },
    endDate: { type: 'string', pattern: DATE_PATTERN },
    allDay: { type: 'boolean' },
    startTime: { type: 'string', pattern: TIME_PATTERN },
    endTime: { type: 'string', pattern: TIME_PATTERN },
  },
};

const STUDY_SCHEMA: JsonSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['topic', 'blocks'],
  properties: {
    topic: { type: 'string', minLength: 1, maxLength: STUDY_TOPIC_MAX },
    blocks: {
      type: 'array',
      minItems: 1,
      maxItems: MAX_STUDY_BLOCKS,
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['date', 'startTime', 'endTime'],
        properties: {
          date: { type: 'string', pattern: DATE_PATTERN },
          startTime: { type: 'string', pattern: TIME_PATTERN },
          endTime: { type: 'string', pattern: TIME_PATTERN },
        },
      },
    },
  },
};

const REMOVE_SCHEMA: JsonSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['mutationId'],
  properties: { mutationId: { type: 'string', pattern: '^av2_[a-f0-9]{32}$' } },
};

// ───────────────────────── handlers ─────────────────────────

function finishAdd(
  events: readonly EventArgs[],
  ids: readonly string[],
  written: { ledger: Ledger; replayed: boolean },
  schoolId: string,
): ExecuteOutcome {
  return {
    result: {
      added: events.map((event, index) => ({ mutationId: ids[index], ...event })),
      revision: written.ledger.revision,
      replayed: written.replayed,
    },
    ...(written.replayed ? {} : { undoToken: issueUndo(written.ledger, ids, schoolId) }),
  };
}

function addEventHandler(factory: PersonalPortFactory): ActionHandler {
  return {
    actionId: 'add_personal_event',
    inputSchema: EVENT_SCHEMA,
    parseArgs: (raw) => toJson(parseEvent(raw)),
    async preview(args, ctx): Promise<ConfirmationPreview> {
      try {
        const event = parseEvent(args);
        const signal = previewSignal(ctx);
        const port = await openPort(factory, ctx, signal, true);
        const ledger = await readLedger(port, ctx, signal);
        return {
          title: '新增個人行程',
          effect: `將在你的個人行事曆新增「${event.title}」（${describeWhen(event)}），不會發送推播提醒。`,
          details: [
            { label: '標題', value: event.title },
            { label: '時間', value: describeWhen(event) },
            ...conflictDetails(findConflicts(ledger, [event])),
          ],
          tone: 'neutral',
        };
      } catch (error) {
        throw mapError(error);
      }
    },
    async execute(args, ctx, options: ExecuteOptions): Promise<ExecuteOutcome> {
      try {
        const event = parseEvent(args);
        const ids = mutationIds(options.idempotencyKey, 1);
        const port = await openPort(factory, ctx, options.signal, true);
        const written = await appendEvents(port, ctx, [event], ids, options.signal);
        return finishAdd([event], ids, written, ctx.schoolId);
      } catch (error) {
        throw mapError(error);
      }
    },
    undo: (undoToken, ctx) => undoAdded(factory, undoToken, ctx),
  };
}

function studyBlocksHandler(factory: PersonalPortFactory): ActionHandler {
  return {
    actionId: 'plan_study_blocks',
    inputSchema: STUDY_SCHEMA,
    parseArgs: (raw) => {
      const { topic, events } = parseStudy(raw);
      return studyArgs(topic, events);
    },
    async preview(args, ctx): Promise<ConfirmationPreview> {
      try {
        const { topic, events } = parseStudy(args);
        assertNotPassed(events, ctx.now());
        const signal = previewSignal(ctx);
        const port = await openPort(factory, ctx, signal, true);
        const ledger = await readLedger(port, ctx, signal);
        return {
          title: '排讀書計畫',
          effect: `將在你的個人行事曆新增 ${events.length} 段「讀書：${topic}」的時段，不會發送推播提醒。`,
          details: [
            ...events.map((event, index) => ({ label: `第 ${index + 1} 段`, value: describeWhen(event) })),
            ...conflictDetails(findConflicts(ledger, events)),
          ],
          tone: 'neutral',
        };
      } catch (error) {
        throw mapError(error);
      }
    },
    async execute(args, ctx, options: ExecuteOptions): Promise<ExecuteOutcome> {
      try {
        const { events } = parseStudy(args);
        assertNotPassed(events, ctx.now());
        const ids = mutationIds(options.idempotencyKey, events.length);
        const port = await openPort(factory, ctx, options.signal, true);
        const written = await appendEvents(port, ctx, events, ids, options.signal);
        return finishAdd(events, ids, written, ctx.schoolId);
      } catch (error) {
        throw mapError(error);
      }
    },
    undo: (undoToken, ctx) => undoAdded(factory, undoToken, ctx),
  };
}

function parseRemoveId(raw: unknown): string {
  const value = exactKeys(raw, ['mutationId']);
  if (typeof value.mutationId !== 'string' || !MUTATION_ID_PATTERN.test(value.mutationId)) {
    throw invalidArgs('找不到要移除的行程編號');
  }
  return value.mutationId;
}

function assertAssistantEvent(record: LedgerRecord): void {
  if (!isAssistantEvent(record)) {
    throw new ExecutionError({ code: 'not_assistant_event', message: '只能移除由助理建立的行程' });
  }
}

function removeEventHandler(factory: PersonalPortFactory): ActionHandler {
  return {
    actionId: 'remove_personal_event',
    inputSchema: REMOVE_SCHEMA,
    parseArgs: (raw) => ({ mutationId: parseRemoveId(raw) }),
    async preview(args, ctx): Promise<ConfirmationPreview> {
      try {
        const mutationId = parseRemoveId(args);
        const signal = previewSignal(ctx);
        const port = await openPort(factory, ctx, signal, true);
        const ledger = await readLedger(port, ctx, signal);
        const record = ledger.records.find((row) => row.id === mutationId);
        if (!record) throw new ExecutionError({ code: 'target_gone', message: '找不到這筆行程，可能已經被移除' });
        assertAssistantEvent(record);
        const event = existingEvent(record);
        const title = event?.title ?? recordText(record, 'title') ?? '這筆行程';
        const when = event ? describeWhen(event) : '時間未知';
        return {
          title: '移除個人行程',
          effect: `將從你的個人行事曆移除「${title}」（${when}）。`,
          details: [
            { label: '標題', value: title },
            { label: '時間', value: when },
          ],
          tone: 'neutral',
        };
      } catch (error) {
        throw mapError(error);
      }
    },
    async execute(args, ctx, options: ExecuteOptions): Promise<ExecuteOutcome> {
      try {
        const mutationId = parseRemoveId(args);
        const port = await openPort(factory, ctx, options.signal, true);
        const done = await removeRecords(
          port, ctx, [mutationId], options.signal, options.idempotencyKey ?? mutationId, undefined, assertAssistantEvent,
        );
        return {
          result: { mutationId, removed: done.removed.length > 0, alreadyGone: done.removed.length === 0, revision: done.revision },
        };
      } catch (error) {
        throw mapError(error);
      }
    },
  };
}

/** Returns no handlers unless the domain flag is the literal string 'true'. */
export function createPersonalHandlerFactory(deps: PersonalHandlerDeps = {}): HandlerFactory {
  const port = deps.port ?? defaultPort;
  return (env) =>
    env[PERSONAL_WRITES_FLAG] === 'true'
      ? [addEventHandler(port), studyBlocksHandler(port), removeEventHandler(port)]
      : [];
}

export const personalHandlerFactory: HandlerFactory = createPersonalHandlerFactory();
