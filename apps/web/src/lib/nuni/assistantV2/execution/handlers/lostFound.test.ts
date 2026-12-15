// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NuniError } from '@campus/shared/src/nuni';
import { getAction } from '../../registry';
import { AGENT_MASTER_FLAG, executePlan, undoAction } from '../executor';
import { MemoryIdempotencyStore } from '../idempotency';
import { RateLimiter } from '../rateLimit';
import type { AuditSink } from '../audit';
import { ExecutionError } from '../types';
import type { ActionHandler, JsonObject, Plan, ProgressEvent, RunContext } from '../types';
import { createHandlerRegistry, DOMAIN_HANDLER_FACTORIES } from './index';
import {
  LOST_FOUND_FLAG,
  createLostFoundHandlers,
  lostFoundHandlerFactory,
} from './lostFound';
import type { LostFoundTransport } from './lostFound';

const serverMock = vi.hoisted(() => ({
  fetchJson: vi.fn(),
  apiOrigin: vi.fn(() => 'https://api.example.test'),
}));
vi.mock('../../../server', () => serverMock);

const SESSION = `ps_${'A'.repeat(43)}`;
const ITEM_ID = 'plf_11111111-1111-4111-8111-111111111111';
const OTHER_ITEM_ID = 'plf_22222222-2222-4222-8222-222222222222';
const NOW_ISO = '2026-12-16T00:00:00.000Z';
const START = 1_800_000_000_000;
const MINUTE = 60_000;
const SECRET = 'test-secret';
const FIREBASE_TOKEN = 'firebase-token-must-never-leak';

const REPORT: JsonObject = {
  type: 'lost',
  title: '黑色錢包',
  description: '昨天在圖書館三樓遺失，裡面有學生證',
  category: 'wallet',
  location: '圖書館三樓',
  date: '2026-12-10',
};

type StoredItem = {
  id: string;
  schoolId: string;
  type: string;
  title: string;
  description: string;
  category: string;
  location: string;
  date: string;
  contactInfo: string;
  status: 'open' | 'resolved';
  version: number;
  createdAt: string;
  updatedAt: string;
  resolvedAt: string | null;
  isOwner: boolean;
};

type Call = {
  action: string;
  input: Record<string, unknown>;
  session: string;
  signal: AbortSignal;
};

/** In-memory stand-in for the platform lost-and-found API, including mutationId replay. */
function createServer() {
  const items = new Map<string, StoredItem>();
  const replies = new Map<string, unknown>();
  const failures: { action: string; error: unknown }[] = [];
  const calls: Call[] = [];
  const state = { writes: 0 };

  const transport: LostFoundTransport = async (action, input, call) => {
    calls.push({ action, input: structuredClone(input), session: call.session, signal: call.signal });
    const failure = failures.findIndex((entry) => entry.action === action);
    if (failure >= 0) throw failures.splice(failure, 1)[0].error;

    const replayKey = typeof input.mutationId === 'string' ? `${action}:${input.mutationId}` : undefined;
    if (replayKey !== undefined && replies.has(replayKey)) return structuredClone(replies.get(replayKey));

    const id = String(input.id);
    const schoolId = String(input.schoolId);
    const current = items.get(id);
    let reply: unknown;
    if (action === 'create') {
      if (current) throw new NuniError(409, 'CONFLICT');
      const fields = input.fields as Record<string, string>;
      const created = {
        ...fields,
        contactInfo: fields.contactInfo ?? '',
        id,
        schoolId,
        status: 'open',
        version: 1,
        createdAt: NOW_ISO,
        updatedAt: NOW_ISO,
        resolvedAt: null,
        isOwner: true,
      } as StoredItem;
      items.set(id, created);
      state.writes += 1;
      reply = { item: { ...created } };
    } else if (action === 'get') {
      if (!current) throw new NuniError(404, 'NOT_FOUND');
      return { item: { ...current } };
    } else if (action === 'resolve') {
      if (!current) throw new NuniError(404, 'NOT_FOUND');
      if (current.version !== input.expectedVersion) throw new NuniError(409, 'CONFLICT');
      current.status = 'resolved';
      current.contactInfo = '';
      current.version += 1;
      current.resolvedAt = NOW_ISO;
      current.updatedAt = NOW_ISO;
      state.writes += 1;
      reply = { item: { ...current } };
    } else if (action === 'remove') {
      if (!current) throw new NuniError(404, 'NOT_FOUND');
      if (current.version !== input.expectedVersion) throw new NuniError(409, 'CONFLICT');
      items.delete(id);
      state.writes += 1;
      reply = { removed: true, id, schoolId };
    } else {
      throw new NuniError(404, 'NOT_FOUND');
    }
    if (replayKey !== undefined) replies.set(replayKey, structuredClone(reply));
    return reply;
  };

  return {
    transport,
    items,
    calls,
    get writes() {
      return state.writes;
    },
    callsTo: (action: string) => calls.filter((call) => call.action === action),
    fail: (action: string, error: unknown) => failures.push({ action, error }),
    seed(overrides: Partial<StoredItem> = {}): StoredItem {
      const item: StoredItem = {
        id: ITEM_ID,
        schoolId: 'ntu',
        type: 'lost',
        title: '黑色錢包',
        description: '昨天在圖書館遺失',
        category: 'wallet',
        location: '圖書館',
        date: '2026-12-10',
        contactInfo: 'line: abc',
        status: 'open',
        version: 1,
        createdAt: NOW_ISO,
        updatedAt: NOW_ISO,
        resolvedAt: null,
        isOwner: true,
        ...overrides,
      };
      items.set(item.id, item);
      return item;
    },
  };
}

let now = START;

function makeCtx(overrides: Partial<RunContext> = {}): RunContext {
  return {
    userId: 'user-1',
    schoolId: 'ntu',
    roles: ['student'],
    session: SESSION,
    env: { [AGENT_MASTER_FLAG]: 'true', [LOST_FOUND_FLAG]: 'true' },
    now: () => now,
    credentials: { firebaseIdToken: FIREBASE_TOKEN },
    ...overrides,
  };
}

function setup() {
  const server = createServer();
  const list = createLostFoundHandlers({ [LOST_FOUND_FLAG]: 'true' }, { transport: server.transport });
  const byId = new Map(list.map((handler) => [handler.actionId, handler] as const));
  const handler = (id: string): ActionHandler => {
    const found = byId.get(id);
    if (!found) throw new Error(`missing handler ${id}`);
    return found;
  };
  return { server, list, byId, handler };
}

function exec(handler: ActionHandler, args: JsonObject, key: string | undefined = 'key-1', ctx = makeCtx()) {
  return handler.execute(args, ctx, { idempotencyKey: key, signal: new AbortController().signal });
}

/** Calls execute with a genuinely undefined idempotency key (exec's default would fill one in). */
function execNoKey(handler: ActionHandler, args: JsonObject, ctx = makeCtx()) {
  return handler.execute(args, ctx, { idempotencyKey: undefined, signal: new AbortController().signal });
}

function parse(handler: ActionHandler, raw: unknown): JsonObject {
  return (handler.parseArgs as (raw: unknown) => JsonObject)(raw);
}

function invalidArgs(handler: ActionHandler, raw: unknown) {
  try {
    parse(handler, raw);
  } catch (error) {
    expect(error).toBeInstanceOf(ExecutionError);
    expect((error as ExecutionError).code).toBe('invalid_args');
    return;
  }
  throw new Error('expected invalid_args');
}

async function collect(stream: AsyncGenerator<ProgressEvent, void, undefined>): Promise<ProgressEvent[]> {
  const events: ProgressEvent[] = [];
  for await (const event of stream) events.push(event);
  return events;
}

beforeEach(() => {
  now = START;
  serverMock.fetchJson.mockReset();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('catalog and registration', () => {
  it('uses the catalog flag and declares the delegated actions', () => {
    expect(LOST_FOUND_FLAG).toBe('CAMPUS_ASSISTANT_AGENT_LOST_FOUND_WRITES_ENABLED');
    for (const id of ['lost_found_create', 'lost_found_resolve', 'lost_found_withdraw']) {
      const action = getAction(id);
      expect(action?.status, id).toBe('agent');
      expect(action?.risk, id).toBe('R2');
      expect(action?.flag, id).toBe(LOST_FOUND_FLAG);
      expect(action?.requiresConfirmation, id).toBe(true);
      expect(action?.idempotency, id).toBe('mutationId');
    }
    const undo = getAction('lost_found_create')?.undo;
    expect(undo?.kind).toBe('inverse');
    if (undo?.kind === 'inverse') expect(undo.windowMinutes).toBe(30);
    expect(getAction('lost_found_resolve')?.undo.kind).toBe('none');
    expect(getAction('lost_found_withdraw')?.undo.kind).toBe('none');
  });

  it('returns no handlers unless the flag is exactly true', () => {
    for (const value of [undefined, '', 'TRUE', 'True', '1', 'yes', ' true', 'true ']) {
      expect(createLostFoundHandlers({ [LOST_FOUND_FLAG]: value }), String(value)).toEqual([]);
    }
    expect(createLostFoundHandlers({})).toEqual([]);
    expect(lostFoundHandlerFactory({})).toEqual([]);
  });

  it('registers one factory and builds three valid handlers when on', () => {
    expect(DOMAIN_HANDLER_FACTORIES).toContain(lostFoundHandlerFactory);
    const registry = createHandlerRegistry({ [LOST_FOUND_FLAG]: 'true' });
    expect([...registry.keys()].sort()).toEqual(
      ['lost_found_create', 'lost_found_resolve', 'lost_found_withdraw'].sort(),
    );
    expect(createHandlerRegistry({}).size).toBe(0);
  });

  it('declares bounded, closed input schemas', () => {
    const { list } = setup();
    for (const handler of list) {
      const schema = handler.inputSchema as {
        additionalProperties?: unknown;
        required?: string[];
        properties: Record<string, { type: string; maxLength?: number; enum?: unknown[]; pattern?: string }>;
      };
      expect(schema.additionalProperties, handler.actionId).toBe(false);
      expect(schema.required?.length, handler.actionId).toBeGreaterThan(0);
      for (const [name, property] of Object.entries(schema.properties)) {
        if (property.type === 'string') {
          const bounded = property.maxLength !== undefined || property.enum !== undefined || property.pattern !== undefined;
          expect(bounded, `${handler.actionId}.${name}`).toBe(true);
        }
      }
    }
  });
});

describe('lost_found_create', () => {
  describe('parseArgs', () => {
    it('accepts and normalizes a report', () => {
      const { handler } = setup();
      const parsed = parse(handler('lost_found_create'), { ...REPORT, title: '  黑色錢包 ' });
      expect(parsed).toEqual({ ...REPORT, contactInfo: '' });
      expect(parse(handler('lost_found_create'), parsed)).toEqual(parsed);
      expect(parse(handler('lost_found_create'), { ...REPORT, contactInfo: 'line: abc' }).contactInfo).toBe('line: abc');
    });

    it('rejects malformed reports', () => {
      const { handler } = setup();
      const create = handler('lost_found_create');
      const { title, ...withoutTitle } = REPORT;
      void title;
      for (const raw of [
        null,
        'text',
        [],
        {},
        withoutTitle,
        { ...REPORT, extra: 'x' },
        { ...REPORT, title: '   ' },
        { ...REPORT, title: 'a'.repeat(81) },
        { ...REPORT, description: 'a'.repeat(2001) },
        { ...REPORT, category: 'pets' },
        { ...REPORT, type: 'stolen' },
        { ...REPORT, date: 'not-a-date' },
        { ...REPORT, date: '2026-12-99' },
        { ...REPORT, contactInfo: 'a'.repeat(201) },
        { ...REPORT, title: 123 },
      ]) {
        invalidArgs(create, raw);
      }
    });
  });

  describe('preview', () => {
    it('describes a text-only public listing without calling upstream', async () => {
      const { server, handler } = setup();
      const preview = await handler('lost_found_create').preview!(parse(handler('lost_found_create'), REPORT), makeCtx());
      expect(preview.tone).toBe('caution');
      expect(preview.effect).toContain('黑色錢包');
      expect(preview.effect).toContain('所有已登入');
      expect(preview.effect).toContain('不含照片');
      expect(preview.details).toEqual(
        expect.arrayContaining([
          { label: '類型', value: '遺失物' },
          { label: '標題', value: '黑色錢包' },
          { label: '類別', value: '皮夾' },
          { label: '地點', value: '圖書館三樓' },
          { label: '日期', value: '2026-12-10' },
          { label: '聯絡方式', value: '（未提供）' },
        ]),
      );
      expect(preview.details.some((entry) => entry.label === '照片')).toBe(true);
      expect(server.calls).toHaveLength(0);
    });

    it('shows the contact detail that will become public', async () => {
      const { handler } = setup();
      const args = parse(handler('lost_found_create'), { ...REPORT, type: 'found', contactInfo: 'line: abc' });
      const preview = await handler('lost_found_create').preview!(args, makeCtx());
      expect(preview.details).toContainEqual({ label: '聯絡方式', value: 'line: abc' });
      expect(preview.details).toContainEqual({ label: '類型', value: '撿到的物品' });
    });
  });

  describe('execute', () => {
    it('creates through the platform API with the user session and idempotency-derived ids', async () => {
      const { server, handler } = setup();
      const signal = new AbortController().signal;
      const args = parse(handler('lost_found_create'), REPORT);
      const outcome = await handler('lost_found_create').execute(args, makeCtx(), { idempotencyKey: 'key-1', signal });

      expect(server.calls).toHaveLength(1);
      const [call] = server.calls;
      expect(call.action).toBe('create');
      expect(call.session).toBe(SESSION);
      expect(call.signal).toBe(signal);
      expect(call.input.schoolId).toBe('ntu');
      expect(call.input.id).toMatch(/^plf_[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
      expect(call.input.mutationId).toMatch(/^ast[0-9a-f]{40}$/);
      expect(call.input.fields).toEqual({ ...REPORT, contactInfo: '' });
      expect(JSON.stringify(server.calls)).not.toContain(FIREBASE_TOKEN);
      expect(outcome.result).toEqual({
        id: call.input.id,
        type: 'lost',
        title: '黑色錢包',
        category: 'wallet',
        status: 'open',
        version: 1,
      });
      expect(JSON.stringify(outcome)).not.toContain(FIREBASE_TOKEN);
      expect(typeof outcome.undoToken).toBe('string');
    });

    it('replays with the same key without writing twice', async () => {
      const { server, handler } = setup();
      const args = parse(handler('lost_found_create'), REPORT);
      const first = await exec(handler('lost_found_create'), args, 'key-1');
      const second = await exec(handler('lost_found_create'), args, 'key-1');
      expect(second.result).toEqual(first.result);
      expect(server.writes).toBe(1);
      expect(server.items.size).toBe(1);
      expect(server.calls[0].input.id).toBe(server.calls[1].input.id);
      expect(server.calls[0].input.mutationId).toBe(server.calls[1].input.mutationId);
    });

    it('uses a different record for a different key', async () => {
      const { server, handler } = setup();
      const args = parse(handler('lost_found_create'), REPORT);
      await exec(handler('lost_found_create'), args, 'key-1');
      await exec(handler('lost_found_create'), args, 'key-2');
      expect(server.writes).toBe(2);
      expect(server.items.size).toBe(2);
    });

    it('refuses to write without an idempotency key', async () => {
      const { server, handler } = setup();
      await expect(execNoKey(handler('lost_found_create'), parse(handler('lost_found_create'), REPORT))).rejects.toMatchObject({
        code: 'idempotency_missing',
      });
      expect(server.calls).toHaveLength(0);
    });
  });

  describe('undo', () => {
    async function created() {
      const ctx = setup();
      const outcome = await exec(ctx.handler('lost_found_create'), parse(ctx.handler('lost_found_create'), REPORT));
      const id = String((outcome.result as { id: string }).id);
      return { ...ctx, id, token: outcome.undoToken as string };
    }

    it('withdraws the new listing when it is unchanged', async () => {
      const { server, handler, id, token } = await created();
      await handler('lost_found_create').undo!(token, makeCtx());
      expect(server.items.has(id)).toBe(false);
      const [remove] = server.callsTo('remove');
      expect(remove.input).toMatchObject({ schoolId: 'ntu', id, expectedVersion: 1 });
      expect(remove.input.mutationId).toMatch(/^ast[0-9a-f]{40}$/);
      expect(remove.session).toBe(SESSION);
    });

    it('is a no-op when the listing is already gone', async () => {
      const { server, handler, token } = await created();
      await handler('lost_found_create').undo!(token, makeCtx());
      await handler('lost_found_create').undo!(token, makeCtx());
      expect(server.writes).toBe(2);
      expect(server.callsTo('remove')).toHaveLength(1);
    });

    it('works at the edge of the window but not after it', async () => {
      const first = await created();
      now += 30 * MINUTE;
      await first.handler('lost_found_create').undo!(first.token, makeCtx());
      expect(first.server.items.size).toBe(0);

      const late = await created();
      now += 30 * MINUTE + 1;
      await expect(late.handler('lost_found_create').undo!(late.token, makeCtx())).rejects.toMatchObject({
        code: 'undo_expired',
      });
      expect(late.server.items.size).toBe(1);
      expect(late.server.calls).toHaveLength(1);
    });

    it('refuses when the listing was changed afterwards', async () => {
      const { server, handler, id, token } = await created();
      server.items.get(id)!.version = 2;
      await expect(handler('lost_found_create').undo!(token, makeCtx())).rejects.toMatchObject({
        code: 'undo_state_changed',
      });
      expect(server.callsTo('remove')).toHaveLength(0);
      expect(server.items.has(id)).toBe(true);
    });

    it('refuses when the listing was resolved or is not the user’s own', async () => {
      const resolved = await created();
      const item = resolved.server.items.get(resolved.id)!;
      item.status = 'resolved';
      item.resolvedAt = NOW_ISO;
      item.contactInfo = '';
      await expect(resolved.handler('lost_found_create').undo!(resolved.token, makeCtx())).rejects.toMatchObject({
        code: 'undo_state_changed',
      });
      item.status = 'open';
      item.resolvedAt = null;
      item.isOwner = false;
      await expect(resolved.handler('lost_found_create').undo!(resolved.token, makeCtx())).rejects.toMatchObject({
        code: 'undo_state_changed',
      });
      expect(resolved.server.callsTo('remove')).toHaveLength(0);
    });

    it('rejects forged tokens and tokens from another school', async () => {
      const { server, handler, token } = await created();
      const undo = handler('lost_found_create').undo!;
      for (const bad of [
        'not json',
        '{}',
        JSON.stringify({ v: 2, schoolId: 'ntu', id: ITEM_ID, version: 1, at: START }),
        JSON.stringify({ v: 1, schoolId: 'ntu', id: 'plf_bad', version: 1, at: START }),
        JSON.stringify({ v: 1, schoolId: 'ntu', id: ITEM_ID, version: 0, at: START }),
      ]) {
        await expect(undo(bad, makeCtx()), bad).rejects.toMatchObject({ code: 'undo_token_invalid' });
      }
      await expect(undo(token, makeCtx({ schoolId: 'nccu' }))).rejects.toMatchObject({ code: 'undo_token_invalid' });
      expect(server.callsTo('remove')).toHaveLength(0);
    });
  });
});

describe('lost_found_resolve', () => {
  describe('parseArgs', () => {
    it('accepts a target with or without a version', () => {
      const { handler } = setup();
      const resolve = handler('lost_found_resolve');
      expect(parse(resolve, { id: ITEM_ID })).toEqual({ id: ITEM_ID });
      expect(parse(resolve, { id: ITEM_ID, expectedVersion: 3 })).toEqual({ id: ITEM_ID, expectedVersion: 3 });
    });

    it('rejects malformed targets', () => {
      const { handler } = setup();
      for (const target of ['lost_found_resolve', 'lost_found_withdraw']) {
        for (const raw of [
          null,
          'x',
          [],
          {},
          { id: 'plf_short' },
          { id: ITEM_ID.toUpperCase() },
          { id: ITEM_ID, extra: 1 },
          { id: ITEM_ID, expectedVersion: 0 },
          { id: ITEM_ID, expectedVersion: 1.5 },
          { id: ITEM_ID, expectedVersion: '2' },
          { id: ITEM_ID, expectedVersion: 2_147_483_647 },
        ]) {
          invalidArgs(handler(target), raw);
        }
      }
    });
  });

  describe('preview', () => {
    it('re-reads the item and says contact will be cleared', async () => {
      const { server, handler } = setup();
      server.seed();
      const preview = await handler('lost_found_resolve').preview!({ id: ITEM_ID }, makeCtx());
      expect(preview.tone).toBe('caution');
      expect(preview.effect).toContain('黑色錢包');
      expect(preview.effect).toContain('已結案');
      expect(preview.effect).toContain('清除');
      expect(preview.details).toContainEqual({ label: '目前狀態', value: '刊登中' });
      expect(server.calls.map((call) => call.action)).toEqual(['get']);
      expect(server.calls[0].session).toBe(SESSION);
    });

    it('says so when the item is already resolved', async () => {
      const { server, handler } = setup();
      server.seed({ status: 'resolved', version: 2, contactInfo: '', resolvedAt: NOW_ISO });
      const preview = await handler('lost_found_resolve').preview!({ id: ITEM_ID }, makeCtx());
      expect(preview.effect).toContain('已經結案');
      expect(preview.details).toContainEqual({ label: '目前狀態', value: '已結案' });
    });

    it('fails clearly when the target is gone, not owned, or changed', async () => {
      const { server, handler } = setup();
      const preview = handler('lost_found_resolve').preview!;
      await expect(preview({ id: ITEM_ID }, makeCtx())).rejects.toMatchObject({ code: 'not_found', retryable: false });
      server.seed({ isOwner: false });
      await expect(preview({ id: ITEM_ID }, makeCtx())).rejects.toMatchObject({ code: 'forbidden' });
      server.seed({ isOwner: true, version: 4 });
      await expect(preview({ id: ITEM_ID, expectedVersion: 2 }, makeCtx())).rejects.toMatchObject({ code: 'conflict' });
    });
  });

  describe('execute', () => {
    it('resolves the current version with the user session', async () => {
      const { server, handler } = setup();
      server.seed({ version: 3 });
      const outcome = await exec(handler('lost_found_resolve'), { id: ITEM_ID });
      expect(server.calls.map((call) => call.action)).toEqual(['get', 'resolve']);
      const [resolve] = server.callsTo('resolve');
      expect(resolve.session).toBe(SESSION);
      expect(resolve.input).toMatchObject({ schoolId: 'ntu', id: ITEM_ID, expectedVersion: 3 });
      expect(resolve.input.mutationId).toMatch(/^ast[0-9a-f]{40}$/);
      expect(outcome.result).toMatchObject({ id: ITEM_ID, status: 'resolved', version: 4 });
      expect(outcome.undoToken).toBeUndefined();
      expect(JSON.stringify(server.calls)).not.toContain(FIREBASE_TOKEN);
    });

    it('skips the read when the planned version is given', async () => {
      const { server, handler } = setup();
      server.seed();
      await exec(handler('lost_found_resolve'), { id: ITEM_ID, expectedVersion: 1 });
      expect(server.calls.map((call) => call.action)).toEqual(['resolve']);
    });

    it('does not double-write on replay', async () => {
      const planned = setup();
      planned.server.seed();
      const args = { id: ITEM_ID, expectedVersion: 1 };
      const first = await exec(planned.handler('lost_found_resolve'), args, 'key-1');
      const second = await exec(planned.handler('lost_found_resolve'), args, 'key-1');
      expect(second.result).toEqual(first.result);
      expect(planned.server.writes).toBe(1);
      expect(planned.server.callsTo('resolve')).toHaveLength(2);
      expect(planned.server.callsTo('resolve')[0].input.mutationId).toBe(
        planned.server.callsTo('resolve')[1].input.mutationId,
      );

      const open = setup();
      open.server.seed();
      await exec(open.handler('lost_found_resolve'), { id: ITEM_ID }, 'key-1');
      const again = await exec(open.handler('lost_found_resolve'), { id: ITEM_ID }, 'key-1');
      expect(again.result).toMatchObject({ alreadyResolved: true, status: 'resolved' });
      expect(open.server.writes).toBe(1);
      expect(open.server.callsTo('resolve')).toHaveLength(1);
    });

    it('refuses other people’s items and stale versions', async () => {
      const { server, handler } = setup();
      server.seed({ isOwner: false });
      await expect(exec(handler('lost_found_resolve'), { id: ITEM_ID })).rejects.toMatchObject({ code: 'forbidden' });
      expect(server.callsTo('resolve')).toHaveLength(0);

      server.items.get(ITEM_ID)!.isOwner = true;
      server.items.get(ITEM_ID)!.version = 2;
      await expect(exec(handler('lost_found_resolve'), { id: ITEM_ID, expectedVersion: 1 })).rejects.toMatchObject({
        code: 'conflict',
      });
      expect(server.writes).toBe(0);
    });

    it('requires an idempotency key', async () => {
      const { server, handler } = setup();
      server.seed();
      await expect(execNoKey(handler('lost_found_resolve'), { id: ITEM_ID })).rejects.toMatchObject({
        code: 'idempotency_missing',
      });
      expect(server.calls).toHaveLength(0);
    });
  });

  it('has no undo', () => {
    expect(setup().handler('lost_found_resolve').undo).toBeUndefined();
  });
});

describe('lost_found_withdraw', () => {
  describe('preview', () => {
    it('warns that withdrawing is permanent', async () => {
      const { server, handler } = setup();
      server.seed({ type: 'found', title: '藍色雨傘' });
      const preview = await handler('lost_found_withdraw').preview!({ id: ITEM_ID }, makeCtx());
      expect(preview.tone).toBe('caution');
      expect(preview.effect).toContain('藍色雨傘');
      expect(preview.effect).toContain('撿到的物品');
      expect(preview.effect).toContain('無法復原');
      expect(server.calls.map((call) => call.action)).toEqual(['get']);
    });

    it('fails clearly when the target is gone or not owned', async () => {
      const { server, handler } = setup();
      const preview = handler('lost_found_withdraw').preview!;
      await expect(preview({ id: ITEM_ID }, makeCtx())).rejects.toMatchObject({ code: 'not_found' });
      server.seed({ isOwner: false });
      await expect(preview({ id: ITEM_ID }, makeCtx())).rejects.toMatchObject({ code: 'forbidden' });
    });
  });

  describe('execute', () => {
    it('removes the current version with the user session', async () => {
      const { server, handler } = setup();
      server.seed({ version: 3 });
      const outcome = await exec(handler('lost_found_withdraw'), { id: ITEM_ID });
      expect(server.calls.map((call) => call.action)).toEqual(['get', 'remove']);
      const [remove] = server.callsTo('remove');
      expect(remove.session).toBe(SESSION);
      expect(remove.input).toMatchObject({ schoolId: 'ntu', id: ITEM_ID, expectedVersion: 3 });
      expect(remove.input.mutationId).toMatch(/^ast[0-9a-f]{40}$/);
      expect(outcome.result).toEqual({ id: ITEM_ID, removed: true });
      expect(outcome.undoToken).toBeUndefined();
      expect(server.items.size).toBe(0);
    });

    it('does not double-write on replay', async () => {
      const { server, handler } = setup();
      server.seed();
      const args = { id: ITEM_ID, expectedVersion: 1 };
      await exec(handler('lost_found_withdraw'), args, 'key-1');
      const again = await exec(handler('lost_found_withdraw'), args, 'key-1');
      expect(again.result).toEqual({ id: ITEM_ID, removed: true });
      expect(server.writes).toBe(1);
    });

    it('uses different mutation ids for different keys and actions', async () => {
      const { server, handler } = setup();
      server.seed();
      server.seed({ id: OTHER_ITEM_ID });
      await exec(handler('lost_found_withdraw'), { id: ITEM_ID, expectedVersion: 1 }, 'key-1');
      await exec(handler('lost_found_withdraw'), { id: OTHER_ITEM_ID, expectedVersion: 1 }, 'key-2');
      const [a, b] = server.callsTo('remove');
      expect(a.input.mutationId).not.toBe(b.input.mutationId);
    });

    it('refuses other people’s items and stale versions', async () => {
      const { server, handler } = setup();
      server.seed({ isOwner: false });
      await expect(exec(handler('lost_found_withdraw'), { id: ITEM_ID })).rejects.toMatchObject({ code: 'forbidden' });
      server.items.get(ITEM_ID)!.isOwner = true;
      server.items.get(ITEM_ID)!.version = 2;
      await expect(exec(handler('lost_found_withdraw'), { id: ITEM_ID, expectedVersion: 1 })).rejects.toMatchObject({
        code: 'conflict',
      });
      expect(server.writes).toBe(0);
    });

    it('requires an idempotency key', async () => {
      const { server, handler } = setup();
      server.seed();
      await expect(execNoKey(handler('lost_found_withdraw'), { id: ITEM_ID })).rejects.toMatchObject({
        code: 'idempotency_missing',
      });
      expect(server.calls).toHaveLength(0);
    });
  });

  it('has no undo', () => {
    expect(setup().handler('lost_found_withdraw').undo).toBeUndefined();
  });
});

describe('error mapping', () => {
  const cases: [number, string, boolean][] = [
    [401, 'forbidden', false],
    [403, 'forbidden', false],
    [404, 'not_found', false],
    [409, 'conflict', false],
    [429, 'rate_limited', true],
    [408, 'timeout', true],
    [500, 'upstream_unavailable', true],
    [503, 'upstream_unavailable', true],
    [400, 'invalid_args', false],
    [422, 'invalid_args', false],
    [418, 'upstream_error', false],
  ];

  it.each(cases)('maps upstream %i to %s (retryable %s)', async (status, code, retryable) => {
    const { server, handler } = setup();
    server.fail('create', new NuniError(status, 'UPSTREAM'));
    await expect(exec(handler('lost_found_create'), parse(handler('lost_found_create'), REPORT))).rejects.toMatchObject({
      code,
      retryable,
    });
  });

  it('maps malformed replies to invalid_response', async () => {
    const { handler } = setup();
    const garbage = createLostFoundHandlers({ [LOST_FOUND_FLAG]: 'true' }, { transport: async () => ({ item: 'nope' }) });
    const create = garbage.find((entry) => entry.actionId === 'lost_found_create')!;
    await expect(exec(create, parse(handler('lost_found_create'), REPORT))).rejects.toMatchObject({
      code: 'invalid_response',
      retryable: false,
    });
  });

  it('classifies timeouts and aborts, and never leaks raw error text', async () => {
    const { server, handler } = setup();
    const args = parse(handler('lost_found_create'), REPORT);

    const timeout = new Error('slow');
    timeout.name = 'TimeoutError';
    server.fail('create', timeout);
    await expect(exec(handler('lost_found_create'), args)).rejects.toMatchObject({ code: 'timeout', retryable: true });

    const abort = new Error('stop');
    abort.name = 'AbortError';
    server.fail('create', abort);
    await expect(exec(handler('lost_found_create'), args)).rejects.toMatchObject({ code: 'aborted', retryable: true });

    server.fail('create', new Error(`token=${SESSION} secret`));
    const error = await exec(handler('lost_found_create'), args).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(ExecutionError);
    expect((error as ExecutionError).code).toBe('upstream_error');
    expect((error as ExecutionError).message).not.toContain('secret');
    expect((error as ExecutionError).message).not.toContain(SESSION);
  });

  it('maps errors raised while previewing too', async () => {
    const { server, handler } = setup();
    server.fail('get', new NuniError(500, 'BOOM'));
    await expect(handler('lost_found_resolve').preview!({ id: ITEM_ID }, makeCtx())).rejects.toMatchObject({
      code: 'upstream_unavailable',
      retryable: true,
    });
  });
});

describe('cancellation and timeouts', () => {
  it('passes an already-aborted request signal to the preview read', async () => {
    const { server, handler } = setup();
    server.seed();
    const controller = new AbortController();
    controller.abort();
    await handler('lost_found_resolve').preview!({ id: ITEM_ID }, makeCtx({ signal: controller.signal }));
    expect(server.calls[0].signal.aborted).toBe(true);
  });

  it('gives up on a hanging preview after ten seconds', async () => {
    vi.useFakeTimers();
    const hanging: LostFoundTransport = (_action, _input, call) =>
      new Promise((_resolve, reject) => {
        call.signal.addEventListener('abort', () => {
          const error = new Error('aborted');
          error.name = 'AbortError';
          reject(error);
        });
      });
    const [, resolve] = createLostFoundHandlers({ [LOST_FOUND_FLAG]: 'true' }, { transport: hanging });
    const pending = expect(resolve.preview!({ id: ITEM_ID }, makeCtx())).rejects.toMatchObject({ code: 'aborted' });
    await vi.advanceTimersByTimeAsync(10_000);
    await pending;
  });
});

describe('default transport', () => {
  function useFakeApi() {
    const server = createServer();
    serverMock.fetchJson.mockImplementation(async (url: string, init: RequestInit) =>
      server.transport(
        url.split('/platform/')[1].replace('lost-found/', '') as never,
        JSON.parse(String(init.body)) as Record<string, unknown>,
        { session: 'unused', signal: init.signal as AbortSignal },
      ),
    );
    return server;
  }

  it('posts to the platform lost-found endpoint with the user’s Platform session', async () => {
    useFakeApi();
    const [create] = createLostFoundHandlers({ [LOST_FOUND_FLAG]: 'true' });
    const signal = new AbortController().signal;
    const args = parse(create, REPORT);
    await create.execute(args, makeCtx(), { idempotencyKey: 'key-1', signal });

    expect(serverMock.fetchJson).toHaveBeenCalledTimes(1);
    const [url, init, , options] = serverMock.fetchJson.mock.calls[0] as [string, RequestInit, unknown, object];
    expect(url).toBe('https://api.example.test/v1/auth/platform/lost-found/create');
    expect(init.method).toBe('POST');
    expect(init.signal).toBe(signal);
    expect(init.headers).toMatchObject({
      Authorization: `Platform ${SESSION}`,
      'Content-Type': 'application/json',
    });
    expect(JSON.parse(String(init.body))).toMatchObject({ schoolId: 'ntu', fields: { title: '黑色錢包' } });
    expect(JSON.stringify(serverMock.fetchJson.mock.calls)).not.toContain(FIREBASE_TOKEN);
    expect(options).toHaveProperty('retry');
  });

  it('refuses a malformed session without calling the network', async () => {
    useFakeApi();
    const [create] = createLostFoundHandlers({ [LOST_FOUND_FLAG]: 'true' });
    await expect(
      create.execute(parse(create, REPORT), makeCtx({ session: 'cookie-value' }), {
        idempotencyKey: 'key-1',
        signal: new AbortController().signal,
      }),
    ).rejects.toMatchObject({ code: 'forbidden', retryable: false });
    expect(serverMock.fetchJson).not.toHaveBeenCalled();
  });
});

describe('through the executor', () => {
  function engine() {
    const { server, list } = setup();
    const handlers = new Map(list.map((handler) => [handler.actionId, handler] as const));
    const audit: AuditSink = { record: vi.fn(async () => undefined) };
    const deps = {
      handlers,
      secret: SECRET,
      store: new MemoryIdempotencyStore(),
      limiter: new RateLimiter(),
      audit,
    };
    return { server, deps };
  }

  const plan: Plan = {
    runId: 'run-1',
    steps: [{ stepId: 's1', actionId: 'lost_found_create', args: REPORT }],
  };

  async function pause(deps: ReturnType<typeof engine>['deps']) {
    const events = await collect(executePlan(plan, makeCtx(), deps));
    const card = events.find(
      (event): event is Extract<ProgressEvent, { type: 'step_needs_confirmation' }> =>
        event.type === 'step_needs_confirmation',
    )?.card;
    const paused = events.find(
      (event): event is Extract<ProgressEvent, { type: 'run_paused' }> => event.type === 'run_paused',
    );
    return { events, card, paused };
  }

  it('pauses for confirmation without writing, then resumes to exactly one write', async () => {
    const { server, deps } = engine();
    const { card, paused } = await pause(deps);
    expect(card?.risk).toBe('R2');
    expect(card?.preview.tone).toBe('caution');
    expect(card?.preview.effect).toContain('不含照片');
    expect(paused).toBeDefined();
    expect(server.writes).toBe(0);

    const events = await collect(
      executePlan(plan, makeCtx(), { ...deps, confirmations: { s1: card!.token }, resumeFrom: paused!.state }),
    );
    expect(events.map((event) => event.type)).toEqual([
      'run_started',
      'step_started',
      'step_succeeded',
      'run_finished',
    ]);
    expect(server.writes).toBe(1);
    expect(server.callsTo('create')).toHaveLength(1);
    expect(server.callsTo('create')[0].session).toBe(SESSION);
  });

  it('does not write again when the same confirmed run is repeated', async () => {
    const { server, deps } = engine();
    const { card } = await pause(deps);
    const confirmed = { ...deps, confirmations: { s1: card!.token } };
    await collect(executePlan(plan, makeCtx(), confirmed));
    const again = await collect(executePlan(plan, makeCtx(), confirmed));
    expect(again.some((event) => event.type === 'run_finished')).toBe(true);
    expect(again.some((event) => event.type === 'step_failed')).toBe(false);
    expect(server.writes).toBe(1);
  });

  it('denies the step when the domain flag is off', async () => {
    const { server, deps } = engine();
    const ctx = makeCtx({ env: { [AGENT_MASTER_FLAG]: 'true' } });
    const events = await collect(executePlan(plan, ctx, deps));
    expect(events.find((event) => event.type === 'step_failed')).toMatchObject({ code: 'flag_off' });
    expect(server.calls).toHaveLength(0);
  });

  it('undoes a created listing through the executor’s signed undo token', async () => {
    const { server, deps } = engine();
    const { card } = await pause(deps);
    const events = await collect(executePlan(plan, makeCtx(), { ...deps, confirmations: { s1: card!.token } }));
    const success = events.find(
      (event): event is Extract<ProgressEvent, { type: 'step_succeeded' }> => event.type === 'step_succeeded',
    );
    expect(success?.undoToken).toBeDefined();

    const undoDeps = { handlers: deps.handlers, secret: SECRET, store: deps.store, audit: deps.audit };
    const first = await undoAction('lost_found_create', success!.undoToken!, makeCtx(), undoDeps);
    expect(first).toEqual({ ok: true, replayed: false });
    expect(server.items.size).toBe(0);
    const second = await undoAction('lost_found_create', success!.undoToken!, makeCtx(), undoDeps);
    expect(second).toEqual({ ok: true, replayed: true });
    expect(server.callsTo('remove')).toHaveLength(1);
  });

  it('refuses to undo after the listing changed', async () => {
    const { server, deps } = engine();
    const { card } = await pause(deps);
    const events = await collect(executePlan(plan, makeCtx(), { ...deps, confirmations: { s1: card!.token } }));
    const success = events.find(
      (event): event is Extract<ProgressEvent, { type: 'step_succeeded' }> => event.type === 'step_succeeded',
    );
    [...server.items.values()][0].version = 2;
    const result = await undoAction('lost_found_create', success!.undoToken!, makeCtx(), {
      handlers: deps.handlers,
      secret: SECRET,
      store: deps.store,
      audit: deps.audit,
    });
    expect(result).toMatchObject({ ok: false, code: 'undo_failed' });
    expect(server.items.size).toBe(1);
    expect(server.callsTo('remove')).toHaveLength(0);
  });
});
