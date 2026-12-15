// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { eventRecord } from '../../actions';
import { hash } from '../../contracts';
import type { AuditSink } from '../audit';
import { executePlan, undoAction } from '../executor';
import { MemoryIdempotencyStore } from '../idempotency';
import { RateLimiter } from '../rateLimit';
import { ExecutionError } from '../types';
import type { ActionHandler, JsonObject, ProgressEvent, RunContext } from '../types';
import { createHandlerRegistry } from './index';
import { PERSONAL_WRITES_FLAG, createPersonalHandlerFactory, personalHandlerFactory } from './personal';
import type { PersonalPort } from './personal';

const permission = vi.hoisted(() => ({ require: vi.fn(async (..._args: unknown[]) => undefined) }));
vi.mock('../../contracts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../contracts')>()),
  requireAssistantPermission: permission.require,
}));

const createAdapter = vi.hoisted(() => vi.fn());
vi.mock('../../adapter', () => ({ createAdapter }));

const SCHOOL = 'school-1';
const NOW = Date.parse('2030-01-01T00:00:00+08:00');
const AGENT_FLAG = 'CAMPUS_ASSISTANT_AGENT_ENABLED';
const ENV = { [AGENT_FLAG]: 'true', [PERSONAL_WRITES_FLAG]: 'true' };
const MUTATION_ID = /^av2_[a-f0-9]{32}$/;

const EVENT = { title: '跟組員討論', date: '2030-01-02', allDay: false, startTime: '10:00', endTime: '11:00' };
const BLOCKS = [
  { date: '2030-01-02', startTime: '09:00', endTime: '10:00' },
  { date: '2030-01-03', startTime: '09:00', endTime: '10:00' },
];
const STUDY = { topic: '微積分', blocks: BLOCKS };

type Rec = Record<string, unknown>;

function httpError(status: number, code?: string): Error {
  return Object.assign(new Error(`http ${status}`), { status, ...(code ? { code } : {}) });
}

/** An in-memory personal-imports ledger with revision compare-and-swap. */
function createFake(initial: Rec[] = []) {
  const state = {
    revision: 0,
    schoolId: SCHOOL,
    records: initial,
    onWrite: [] as Array<() => void>,
  };
  const ledger = vi.fn(async () => ({
    schoolId: state.schoolId,
    revision: state.revision,
    records: state.records,
  }));
  const write = vi.fn(async (input: { expectedRevision: number; records: Rec[] }) => {
    const hook = state.onWrite.shift();
    if (hook) hook();
    if (input.expectedRevision !== state.revision) throw httpError(409);
    state.records = input.records;
    state.revision += 1;
    return { revision: state.revision };
  });
  const port = { ledger, write } as unknown as PersonalPort;
  return { state, ledger, write, port };
}

let fake = createFake();
const portFactory = vi.fn(async (_ctx: RunContext, _signal: AbortSignal) => fake.port);

function makeCtx(over: Partial<RunContext> = {}): RunContext {
  return {
    userId: 'user-1',
    schoolId: SCHOOL,
    roles: ['student'],
    session: 'sess-1',
    env: ENV,
    now: () => NOW,
    ...over,
  };
}

function handlerFor(actionId: string): ActionHandler {
  const found = createPersonalHandlerFactory({ port: portFactory })(ENV).find((h) => h.actionId === actionId);
  if (!found) throw new Error(`missing handler ${actionId}`);
  return found;
}

/** Pass `null` as the key to call the handler with no idempotency key (as the executor does for "none"). */
function execute(h: ActionHandler, args: unknown, key: string | null = 'key-1', ctx = makeCtx()) {
  return h.execute(args as JsonObject, ctx, { idempotencyKey: key ?? undefined, signal: new AbortController().signal });
}

async function failure(promise: Promise<unknown>): Promise<ExecutionError> {
  let caught: unknown;
  try {
    await promise;
  } catch (error) {
    caught = error;
  }
  if (!(caught instanceof ExecutionError)) throw new Error('expected an ExecutionError');
  return caught;
}

function parseFailure(fn: () => unknown): ExecutionError {
  let caught: unknown;
  try {
    fn();
  } catch (error) {
    caught = error;
  }
  if (!(caught instanceof ExecutionError)) throw new Error('expected an ExecutionError');
  return caught;
}

function written(callIndex: number): { expectedRevision: number; records: Rec[]; mutationId: string; schoolId: string } {
  return fake.write.mock.calls[callIndex][0] as never;
}

beforeEach(() => {
  fake = createFake();
  portFactory.mockClear();
  createAdapter.mockReset();
  permission.require.mockReset();
  permission.require.mockResolvedValue(undefined);
});

describe('factory and flag', () => {
  it('returns no handlers unless the flag is the literal string true', () => {
    const factory = createPersonalHandlerFactory({ port: portFactory });
    expect(factory({})).toEqual([]);
    for (const value of ['TRUE', '1', 'yes', ' true', '', undefined]) {
      expect(factory({ [PERSONAL_WRITES_FLAG]: value }), String(value)).toEqual([]);
    }
    expect(personalHandlerFactory({})).toEqual([]);
    expect(factory(ENV).map((h) => h.actionId).sort()).toEqual([
      'add_personal_event',
      'plan_study_blocks',
      'remove_personal_event',
    ]);
  });

  it('passes the strict handler registry checks against the real catalog', () => {
    const registry = createHandlerRegistry(ENV, [createPersonalHandlerFactory({ port: portFactory })]);
    expect(registry.size).toBe(3);
    expect(typeof registry.get('add_personal_event')?.undo).toBe('function');
    expect(typeof registry.get('plan_study_blocks')?.undo).toBe('function');
    expect(registry.get('remove_personal_event')?.undo).toBeUndefined();
  });

  it('builds the default adapter from the user session without elevating it', async () => {
    createAdapter.mockReturnValue({ principal: vi.fn(async () => ({})), adapter: fake.port });
    const handler = personalHandlerFactory(ENV).find((h) => h.actionId === 'add_personal_event') as ActionHandler;
    await execute(handler, EVENT);
    expect(createAdapter).toHaveBeenCalledTimes(1);
    expect(createAdapter).toHaveBeenCalledWith({ sessionHandle: 'sess-1' }, SCHOOL, expect.any(AbortSignal));
    expect(fake.write).toHaveBeenCalledTimes(1);
  });
});

describe('add_personal_event', () => {
  const handler = () => handlerFor('add_personal_event');

  it('declares a strict input schema', () => {
    expect(handler().inputSchema).toMatchObject({ type: 'object', additionalProperties: false });
  });

  it('parseArgs accepts timed and all-day events deterministically', () => {
    const parsed = handler().parseArgs!(EVENT);
    expect(parsed).toMatchObject(EVENT);
    expect(handler().parseArgs!(parsed)).toEqual(parsed);
    expect(handler().parseArgs!({ title: '段考', date: '2030-01-05', allDay: true })).toMatchObject({
      title: '段考',
      allDay: true,
    });
  });

  it('parseArgs rejects malformed input with invalid_args', () => {
    for (const raw of [
      null,
      'x',
      [],
      {},
      { title: '只有標題' },
      { ...EVENT, title: '' },
      { ...EVENT, date: 'tomorrow' },
    ]) {
      expect(parseFailure(() => handler().parseArgs!(raw)).code, JSON.stringify(raw)).toBe('invalid_args');
    }
  });

  it('previews the exact effect and reads but never writes', async () => {
    const preview = await handler().preview!(handler().parseArgs!(EVENT), makeCtx());
    expect(preview.title).toBe('新增個人行程');
    expect(preview.effect).toBe(
      '將在你的個人行事曆新增「跟組員討論」（2030-01-02 10:00–11:00），不會發送推播提醒。',
    );
    expect(preview.details).toEqual([
      { label: '標題', value: '跟組員討論' },
      { label: '時間', value: '2030-01-02 10:00–11:00' },
    ]);
    expect(preview.tone).toBe('neutral');
    expect(fake.ledger).toHaveBeenCalled();
    expect(fake.write).not.toHaveBeenCalled();
  });

  it('previews overlaps with existing events and with the timetable', async () => {
    fake = createFake([
      eventRecord(
        { title: '社團會議', date: '2030-01-02', allDay: false, startTime: '10:30', endTime: '11:30' } as never,
        SCHOOL,
        'av2_' + 'a'.repeat(32),
        NOW,
      ) as Rec,
      { kind: 'timetable', id: 't1', weekday: 3, startTime: '10:30', endTime: '11:30', title: '微積分' },
    ]);
    const preview = await handler().preview!(handler().parseArgs!(EVENT), makeCtx());
    const overlap = preview.details.find((d) => d.label === '時間重疊');
    expect(overlap?.value).toContain('社團會議');
    expect(overlap?.value).toContain('課表：微積分');
  });

  it('honours the assistant permission when previewing and executing', async () => {
    permission.require.mockRejectedValue(httpError(403, 'ASSISTANT_PERMISSION_DENIED'));
    const previewError = await failure(handler().preview!(handler().parseArgs!(EVENT), makeCtx()));
    expect(previewError).toMatchObject({ code: 'forbidden', retryable: false });
    expect(previewError.message).toContain('設定');
    const executeError = await failure(execute(handler(), EVENT));
    expect(executeError.code).toBe('forbidden');
    expect(fake.write).not.toHaveBeenCalled();
  });

  it('executes through the user session with a deterministic mutation id and CAS revision', async () => {
    const outcome = await execute(handler(), EVENT, 'key-1');
    expect(portFactory).toHaveBeenCalledWith(
      expect.objectContaining({ session: 'sess-1', schoolId: SCHOOL, userId: 'user-1' }),
      expect.any(AbortSignal),
    );
    expect(fake.write).toHaveBeenCalledTimes(1);
    const call = written(0);
    expect(call.schoolId).toBe(SCHOOL);
    expect(call.expectedRevision).toBe(0);
    expect(call.mutationId).toMatch(MUTATION_ID);
    expect(call.records).toHaveLength(1);
    expect(call.records[0]).toMatchObject({ kind: 'events', title: '跟組員討論', id: call.mutationId });
    expect(outcome.result).toMatchObject({ replayed: false, revision: 1 });
    expect(typeof outcome.undoToken).toBe('string');

    const again = createFake();
    fake = again;
    await execute(handler(), EVENT, 'key-1');
    expect(written(0).mutationId).toBe(call.mutationId);
    fake = createFake();
    await execute(handler(), EVENT, 'key-2');
    expect(written(0).mutationId).not.toBe(call.mutationId);
  });

  it('does not write twice when replayed with the same key', async () => {
    await execute(handler(), EVENT, 'key-1');
    const replay = await execute(handler(), EVENT, 'key-1');
    expect(fake.write).toHaveBeenCalledTimes(1);
    expect(fake.state.records).toHaveLength(1);
    expect(replay.result).toMatchObject({ replayed: true });
    expect(replay.undoToken).toBeUndefined();
  });

  it('refuses to run without an idempotency key', async () => {
    expect((await failure(execute(handler(), EVENT, null))).code).toBe('idempotency_required');
    expect(fake.write).not.toHaveBeenCalled();
  });

  it('re-reads and retries once on a CAS conflict', async () => {
    fake.state.onWrite.push(() => {
      fake.state.revision += 1;
      throw httpError(409);
    });
    const outcome = await execute(handler(), EVENT);
    expect(fake.write).toHaveBeenCalledTimes(2);
    expect(written(0).expectedRevision).toBe(0);
    expect(written(1).expectedRevision).toBe(1);
    expect(fake.state.records).toHaveLength(1);
    expect(outcome.result).toMatchObject({ replayed: false });
  });

  it('gives up with conflict after a second CAS failure', async () => {
    for (let i = 0; i < 2; i++) {
      fake.state.onWrite.push(() => {
        fake.state.revision += 1;
        throw httpError(409);
      });
    }
    expect(await failure(execute(handler(), EVENT))).toMatchObject({ code: 'conflict', retryable: false });
    expect(fake.write).toHaveBeenCalledTimes(2);
  });

  it('treats an already present mutation id as a replay', async () => {
    await execute(handler(), EVENT, 'key-1');
    fake.write.mockClear();
    const other = await execute(handler(), EVENT, 'key-1');
    expect(fake.write).not.toHaveBeenCalled();
    expect(other.result).toMatchObject({ replayed: true });
  });

  it.each([
    [500, 'upstream_unavailable', true],
    [503, 'upstream_unavailable', true],
    [504, 'timeout', true],
    [408, 'timeout', true],
    [429, 'rate_limited', true],
    [401, 'forbidden', false],
    [403, 'forbidden', false],
    [400, 'upstream_rejected', false],
    [422, 'upstream_rejected', false],
  ])('maps upstream status %i to %s (retryable %s)', async (status, code, retryable) => {
    fake.state.onWrite.push(() => {
      throw httpError(status);
    });
    expect(await failure(execute(handler(), EVENT))).toMatchObject({ code, retryable });
  });

  it('maps abort and timeout errors, and unknown errors to handler_error', async () => {
    fake.state.onWrite.push(() => {
      throw Object.assign(new Error('t'), { name: 'TimeoutError' });
    });
    expect(await failure(execute(handler(), EVENT))).toMatchObject({ code: 'timeout', retryable: true });
    fake.state.onWrite.push(() => {
      throw new Error('secret internals');
    });
    const unknown = await failure(execute(handler(), EVENT, 'key-9'));
    expect(unknown).toMatchObject({ code: 'handler_error', retryable: false });
    expect(unknown.message).not.toContain('secret');
  });

  it('honours an already aborted signal', async () => {
    const controller = new AbortController();
    controller.abort();
    const error = await failure(
      handler().execute(EVENT as JsonObject, makeCtx(), { idempotencyKey: 'key-1', signal: controller.signal }),
    );
    expect(error).toMatchObject({ code: 'aborted', retryable: true });
    expect(fake.write).not.toHaveBeenCalled();
  });

  it('rejects a ledger from another school and a failing ledger read', async () => {
    fake.state.schoolId = 'other-school';
    expect((await failure(execute(handler(), EVENT))).code).toBe('forbidden');
    fake = createFake();
    fake.ledger.mockRejectedValueOnce(httpError(502));
    expect(await failure(execute(handler(), EVENT))).toMatchObject({ code: 'upstream_unavailable', retryable: true });
  });

  it('undoes only the record it created, once, and not when the user changed it', async () => {
    const outcome = await execute(handler(), EVENT);
    const token = outcome.undoToken as string;
    const other = eventRecord(
      { title: '別的行程', date: '2030-01-09', allDay: true } as never,
      SCHOOL,
      'av2_' + 'b'.repeat(32),
      NOW,
    ) as Rec;
    fake.state.records = [...fake.state.records, other];
    fake.write.mockClear();

    await handler().undo!(token, makeCtx());
    expect(fake.write).toHaveBeenCalledTimes(1);
    expect(fake.state.records).toEqual([other]);

    await handler().undo!(token, makeCtx());
    expect(fake.write).toHaveBeenCalledTimes(1);
  });

  it('refuses to undo after the user edited the event', async () => {
    const outcome = await execute(handler(), EVENT);
    fake.state.records = fake.state.records.map((record) => ({ ...record, title: '我自己改過' }));
    fake.write.mockClear();
    expect(await failure(handler().undo!(outcome.undoToken as string, makeCtx()))).toMatchObject({
      code: 'conflict',
      retryable: false,
    });
    expect(fake.write).not.toHaveBeenCalled();
    expect(fake.state.records).toHaveLength(1);
  });

  it('refuses malformed or foreign undo tokens and ignores the permission setting', async () => {
    const outcome = await execute(handler(), EVENT);
    for (const token of ['not json', '{}', JSON.stringify({ v: 1, s: SCHOOL, m: [['x', 'y']] })]) {
      expect((await failure(handler().undo!(token, makeCtx()))).code, token).toBe('undo_token_invalid');
    }
    expect((await failure(handler().undo!(outcome.undoToken as string, makeCtx({ schoolId: 'other' })))).code).toBe(
      'undo_token_invalid',
    );
    permission.require.mockRejectedValue(httpError(403, 'ASSISTANT_PERMISSION_DENIED'));
    await handler().undo!(outcome.undoToken as string, makeCtx());
    expect(fake.state.records).toHaveLength(0);
  });

  it('retries the removal once on a CAS conflict while undoing', async () => {
    const outcome = await execute(handler(), EVENT);
    fake.state.onWrite.push(() => {
      fake.state.revision += 1;
      throw httpError(409);
    });
    fake.write.mockClear();
    await handler().undo!(outcome.undoToken as string, makeCtx());
    expect(fake.write).toHaveBeenCalledTimes(2);
    expect(fake.state.records).toHaveLength(0);
  });
});

describe('plan_study_blocks', () => {
  const handler = () => handlerFor('plan_study_blocks');

  it('declares a bounded schema', () => {
    const schema = handler().inputSchema as { additionalProperties: boolean; properties: Rec };
    expect(schema.additionalProperties).toBe(false);
    expect(schema.properties.blocks).toMatchObject({ minItems: 1, maxItems: 8 });
  });

  it('parseArgs normalizes the topic and orders blocks by time', () => {
    const parsed = handler().parseArgs!({ topic: '  微積分 ', blocks: [BLOCKS[1], BLOCKS[0]] });
    expect(parsed).toEqual({ topic: '微積分', blocks: BLOCKS });
    expect(handler().parseArgs!(parsed)).toEqual(parsed);
  });

  it('parseArgs rejects bad topics, block counts, overlaps and unknown keys', () => {
    const nine = Array.from({ length: 9 }, (_, i) => ({
      date: `2030-02-0${i + 1}`,
      startTime: '09:00',
      endTime: '10:00',
    }));
    const cases: unknown[] = [
      null,
      {},
      { blocks: BLOCKS },
      { topic: '', blocks: BLOCKS },
      { topic: '   ', blocks: BLOCKS },
      { topic: 'x'.repeat(61), blocks: BLOCKS },
      { topic: '微積分', blocks: [] },
      { topic: '微積分', blocks: nine },
      { topic: '微積分', blocks: 'nope' },
      { ...STUDY, extra: 1 },
      { topic: '微積分', blocks: [{ ...BLOCKS[0], title: '偷渡' }] },
      { topic: '微積分', blocks: [BLOCKS[0], { date: '2030-01-02', startTime: '09:30', endTime: '10:30' }] },
    ];
    for (const raw of cases) {
      expect(parseFailure(() => handler().parseArgs!(raw)).code, JSON.stringify(raw)).toBe('invalid_args');
    }
  });

  it('previews every block and flags overlaps', async () => {
    fake = createFake([
      eventRecord(
        { title: '打工', date: '2030-01-03', allDay: false, startTime: '09:30', endTime: '10:30' } as never,
        SCHOOL,
        'av2_' + 'c'.repeat(32),
        NOW,
      ) as Rec,
    ]);
    const preview = await handler().preview!(handler().parseArgs!(STUDY), makeCtx());
    expect(preview.title).toBe('排讀書計畫');
    expect(preview.effect).toBe('將在你的個人行事曆新增 2 段「讀書：微積分」的時段，不會發送推播提醒。');
    expect(preview.details.slice(0, 2)).toEqual([
      { label: '第 1 段', value: '2030-01-02 09:00–10:00' },
      { label: '第 2 段', value: '2030-01-03 09:00–10:00' },
    ]);
    expect(preview.details.find((d) => d.label === '時間重疊')?.value).toContain('打工');
    expect(fake.write).not.toHaveBeenCalled();
  });

  it('refuses blocks that already started', async () => {
    const late = makeCtx({ now: () => Date.parse('2030-01-02T09:30:00+08:00') });
    expect((await failure(handler().preview!(handler().parseArgs!(STUDY), late))).code).toBe('event_start_passed');
    expect((await failure(execute(handler(), STUDY, 'key-1', late))).code).toBe('event_start_passed');
    expect(fake.write).not.toHaveBeenCalled();
  });

  it('writes all blocks in one CAS write with distinct deterministic ids', async () => {
    const outcome = await execute(handler(), STUDY, 'key-1');
    expect(portFactory).toHaveBeenCalledWith(expect.objectContaining({ session: 'sess-1' }), expect.any(AbortSignal));
    expect(fake.write).toHaveBeenCalledTimes(1);
    const call = written(0);
    expect(call.expectedRevision).toBe(0);
    expect(call.records).toHaveLength(2);
    const ids = call.records.map((record) => String(record.id));
    expect(new Set(ids).size).toBe(2);
    ids.forEach((id) => expect(id).toMatch(MUTATION_ID));
    expect(call.mutationId).toBe(ids[0]);
    expect(call.records.every((record) => record.title === '讀書：微積分')).toBe(true);
    expect((outcome.result as { added: unknown[] }).added).toHaveLength(2);
    expect(typeof outcome.undoToken).toBe('string');
  });

  it('does not double-write on replay', async () => {
    await execute(handler(), STUDY, 'key-1');
    const replay = await execute(handler(), STUDY, 'key-1');
    expect(fake.write).toHaveBeenCalledTimes(1);
    expect(fake.state.records).toHaveLength(2);
    expect(replay.result).toMatchObject({ replayed: true });
    expect(replay.undoToken).toBeUndefined();
  });

  it('retries once on a CAS conflict and maps upstream errors', async () => {
    fake.state.onWrite.push(() => {
      fake.state.revision += 1;
      throw httpError(409);
    });
    await execute(handler(), STUDY, 'key-1');
    expect(fake.write).toHaveBeenCalledTimes(2);
    expect(fake.state.records).toHaveLength(2);

    fake = createFake();
    fake.state.onWrite.push(() => {
      throw httpError(500);
    });
    expect(await failure(execute(handler(), STUDY, 'key-2'))).toMatchObject({
      code: 'upstream_unavailable',
      retryable: true,
    });
    fake.state.onWrite.push(() => {
      throw httpError(403);
    });
    expect(await failure(execute(handler(), STUDY, 'key-3'))).toMatchObject({ code: 'forbidden', retryable: false });
  });

  it('undoes every block it created and refuses when any block changed', async () => {
    const first = await execute(handler(), STUDY, 'key-1');
    await handler().undo!(first.undoToken as string, makeCtx());
    expect(fake.state.records).toHaveLength(0);

    fake = createFake();
    const second = await execute(handler(), STUDY, 'key-2');
    fake.state.records = fake.state.records.map((record, index) =>
      index === 1 ? { ...record, endTime: '12:00' } : record,
    );
    fake.write.mockClear();
    expect(await failure(handler().undo!(second.undoToken as string, makeCtx()))).toMatchObject({ code: 'conflict' });
    expect(fake.write).not.toHaveBeenCalled();
    expect(fake.state.records).toHaveLength(2);
  });
});

describe('remove_personal_event', () => {
  const handler = () => handlerFor('remove_personal_event');

  async function addOne(): Promise<string> {
    const outcome = await execute(handlerFor('add_personal_event'), EVENT, 'seed-key');
    return (outcome.result as { added: { mutationId: string }[] }).added[0].mutationId;
  }

  it('has no undo and a strict schema', () => {
    expect(handler().undo).toBeUndefined();
    expect(handler().inputSchema).toMatchObject({ additionalProperties: false, required: ['mutationId'] });
  });

  it('parseArgs accepts only assistant mutation ids', () => {
    const id = 'av2_' + 'd'.repeat(32);
    expect(handler().parseArgs!({ mutationId: id })).toEqual({ mutationId: id });
    for (const raw of [null, {}, { mutationId: 'abc' }, { mutationId: 1 }, { mutationId: id, extra: 1 }, { mutationId: id.toUpperCase() }]) {
      expect(parseFailure(() => handler().parseArgs!(raw)).code, JSON.stringify(raw)).toBe('invalid_args');
    }
  });

  it('previews exactly which event will go and fails when it is gone', async () => {
    const mutationId = await addOne();
    const preview = await handler().preview!({ mutationId }, makeCtx());
    expect(preview.title).toBe('移除個人行程');
    expect(preview.effect).toBe('將從你的個人行事曆移除「跟組員討論」（2030-01-02 10:00–11:00）。');
    expect(preview.details).toEqual([
      { label: '標題', value: '跟組員討論' },
      { label: '時間', value: '2030-01-02 10:00–11:00' },
    ]);
    const gone = await failure(handler().preview!({ mutationId: 'av2_' + 'e'.repeat(32) }, makeCtx()));
    expect(gone.code).toBe('target_gone');
  });

  it('removes only the targeted record, via CAS, using the user session', async () => {
    const mutationId = await addOne();
    const keep = eventRecord(
      { title: '保留', date: '2030-01-09', allDay: true } as never,
      SCHOOL,
      'av2_' + 'f'.repeat(32),
      NOW,
    ) as Rec;
    fake.state.records = [...fake.state.records, keep];
    fake.write.mockClear();
    portFactory.mockClear();

    const outcome = await execute(handler(), { mutationId }, 'rm-key');
    expect(portFactory).toHaveBeenCalledWith(expect.objectContaining({ session: 'sess-1' }), expect.any(AbortSignal));
    expect(fake.write).toHaveBeenCalledTimes(1);
    expect(written(0).expectedRevision).toBe(1);
    expect(written(0).mutationId).toMatch(MUTATION_ID);
    expect(fake.state.records).toEqual([keep]);
    expect(outcome.result).toMatchObject({ mutationId, removed: true, alreadyGone: false });
    expect(outcome.undoToken).toBeUndefined();
  });

  it('does not write again on replay', async () => {
    const mutationId = await addOne();
    await execute(handler(), { mutationId }, 'rm-key');
    fake.write.mockClear();
    const replay = await execute(handler(), { mutationId }, 'rm-key');
    expect(fake.write).not.toHaveBeenCalled();
    expect(replay.result).toMatchObject({ removed: false, alreadyGone: true });
  });

  it('refuses events the assistant did not create', async () => {
    const id = 'av2_' + '1'.repeat(32);
    const manual = { ...(eventRecord(EVENT as never, SCHOOL, id, NOW) as Rec), source: { name: '手動匯入' } };
    fake = createFake([manual]);
    expect((await failure(handler().preview!({ mutationId: id }, makeCtx()))).code).toBe('not_assistant_event');
    expect((await failure(execute(handler(), { mutationId: id }, 'rm-key'))).code).toBe('not_assistant_event');
    expect(fake.write).not.toHaveBeenCalled();
    expect(fake.state.records).toHaveLength(1);
  });

  it('retries once on conflict and maps upstream errors', async () => {
    const mutationId = await addOne();
    fake.state.onWrite.push(() => {
      fake.state.revision += 1;
      throw httpError(409);
    });
    fake.write.mockClear();
    await execute(handler(), { mutationId }, 'rm-key');
    expect(fake.write).toHaveBeenCalledTimes(2);
    expect(fake.state.records).toHaveLength(0);

    fake = createFake();
    const again = await addOne();
    fake.state.onWrite.push(() => {
      throw httpError(429);
    });
    expect(await failure(execute(handler(), { mutationId: again }, 'rm-key-2'))).toMatchObject({
      code: 'rate_limited',
      retryable: true,
    });
  });
});

describe('executor integration', () => {
  type Deps = Parameters<typeof executePlan>[2];

  const audit = { record: vi.fn(async () => undefined) } as unknown as AuditSink;
  let store: MemoryIdempotencyStore;
  let limiter: RateLimiter;

  beforeEach(() => {
    store = new MemoryIdempotencyStore();
    limiter = new RateLimiter();
  });

  const handlers = () => createHandlerRegistry(ENV, [createPersonalHandlerFactory({ port: portFactory })]);
  const deps = (extra: Partial<Deps> = {}): Deps => ({
    handlers: handlers(),
    secret: 'test-secret',
    store,
    limiter,
    audit,
    ...extra,
  });
  const plan = (args: unknown = EVENT) => ({
    runId: 'run-1',
    steps: [{ stepId: 's1', actionId: 'add_personal_event', args: args as JsonObject }],
  });

  async function collect(gen: AsyncGenerator<ProgressEvent, void, undefined>): Promise<ProgressEvent[]> {
    const out: ProgressEvent[] = [];
    for await (const event of gen) out.push(event);
    return out;
  }
  const find = <T extends ProgressEvent['type']>(events: ProgressEvent[], type: T) =>
    events.find((event) => event.type === type) as Extract<ProgressEvent, { type: T }> | undefined;

  it('pauses for confirmation, then resumes to exactly one upstream write', async () => {
    const paused = await collect(executePlan(plan(), makeCtx(), deps()));
    expect(paused.map((e) => e.type)).toEqual(['run_started', 'step_started', 'step_needs_confirmation', 'run_paused']);
    expect(fake.write).not.toHaveBeenCalled();
    const card = find(paused, 'step_needs_confirmation')!.card;
    expect(card.risk).toBe('R1');
    expect(card.preview.effect).toContain('跟組員討論');
    const state = find(paused, 'run_paused')!.state;

    const done = await collect(
      executePlan(plan(), makeCtx(), deps({ confirmations: { s1: card.token }, resumeFrom: state })),
    );
    expect(done.map((e) => e.type)).toEqual(['run_started', 'step_started', 'step_succeeded', 'run_finished']);
    expect(fake.write).toHaveBeenCalledTimes(1);
    expect(fake.state.records).toHaveLength(1);

    const again = await collect(executePlan(plan(), makeCtx(), deps({ confirmations: { s1: card.token } })));
    expect(find(again, 'step_replayed')).toBeDefined();
    expect(fake.write).toHaveBeenCalledTimes(1);
  });

  it('rejects a confirmation for different arguments', async () => {
    const paused = await collect(executePlan(plan(), makeCtx(), deps()));
    const card = find(paused, 'step_needs_confirmation')!.card;
    const events = await collect(
      executePlan(plan({ ...EVENT, title: '偷換內容' }), makeCtx(), deps({ confirmations: { s1: card.token } })),
    );
    expect(find(events, 'run_failed')?.code).toMatch(/^confirmation_/);
    expect(fake.write).not.toHaveBeenCalled();
  });

  it('refuses when the domain flag is off', async () => {
    const ctx = makeCtx({ env: { [AGENT_FLAG]: 'true' } });
    const events = await collect(executePlan(plan(), ctx, deps()));
    expect(find(events, 'run_failed')?.code).toBe('flag_off');
    expect(fake.write).not.toHaveBeenCalled();
  });

  it('undoes through the executor inside the window, once, and refuses expired or changed state', async () => {
    const paused = await collect(executePlan(plan(), makeCtx(), deps()));
    const token = find(paused, 'step_needs_confirmation')!.card.token;
    const done = await collect(executePlan(plan(), makeCtx(), deps({ confirmations: { s1: token } })));
    const undoToken = find(done, 'step_succeeded')!.undoToken as string;
    expect(typeof undoToken).toBe('string');
    const undoDeps = { handlers: handlers(), secret: 'test-secret', store, audit };

    const expired = await undoAction(
      'add_personal_event',
      undoToken,
      makeCtx({ now: () => NOW + 11 * 60_000 }),
      undoDeps,
    );
    expect(expired).toMatchObject({ ok: false, code: 'undo_expired' });
    expect(fake.state.records).toHaveLength(1);

    const saved = fake.state.records;
    fake.state.records = saved.map((record) => ({ ...record, title: '我改過了' }));
    const changed = await undoAction('add_personal_event', undoToken, makeCtx({ now: () => NOW + 60_000 }), undoDeps);
    expect(changed).toMatchObject({ ok: false, code: 'undo_failed' });
    expect(fake.state.records).toHaveLength(1);

    fake.state.records = saved;
    const ok = await undoAction('add_personal_event', undoToken, makeCtx({ now: () => NOW + 60_000 }), undoDeps);
    expect(ok).toEqual({ ok: true, replayed: false });
    expect(fake.state.records).toHaveLength(0);
    const twice = await undoAction('add_personal_event', undoToken, makeCtx({ now: () => NOW + 60_000 }), undoDeps);
    expect(twice).toEqual({ ok: true, replayed: true });
    expect(hash(fake.state.records)).toBe(hash([]));
  });
});
