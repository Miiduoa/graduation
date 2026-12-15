// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { validateCatalog } from '../registry';
import type { ActionDefinition, ActionRole } from '../registry';
import { MemoryAuditSink, createLogAuditSink } from './audit';
import { hashArgs, verifyConfirmation } from './confirmation';
import { executePlan, undoAction } from './executor';
import type { ExecutorDeps, UndoDeps } from './executor';
import { MemoryIdempotencyStore } from './idempotency';
import { RateLimiter } from './rateLimit';
import { ExecutionError } from './types';
import type {
  ActionHandler,
  ConfirmationPreview,
  JsonObject,
  Plan,
  ProgressEvent,
  RunContext,
} from './types';

const SECRET = 'executor-test-secret';
const AUDIT_SECRET = 'executor-audit-secret';
const USER_ID = 'user-123';
const SESSION = 'platform-session-secret';
const START = 1_700_000_000_000;

const PERSONAL_FLAG = 'CAMPUS_ASSISTANT_AGENT_PERSONAL_WRITES_ENABLED';
const CLUB_FLAG = 'CAMPUS_ASSISTANT_AGENT_CLUB_WRITES_ENABLED';
const ENV_ON = {
  CAMPUS_ASSISTANT_AGENT_ENABLED: 'true',
  [PERSONAL_FLAG]: 'true',
  [CLUB_FLAG]: 'true',
};

const eventAction: ActionDefinition = {
  id: 'personal_event_create',
  domain: 'personal',
  title: '新增個人行程',
  roles: ['student'],
  risk: 'R1',
  status: 'agent',
  toolName: 'propose_personal_event',
  site: 'bff',
  uiApi: 'personal-import API',
  idempotency: 'mutationId',
  undo: { kind: 'inverse', via: 'personal-import remove', windowMinutes: 10 },
  requiresConfirmation: false,
  flag: PERSONAL_FLAG,
};

const readAction: ActionDefinition = {
  id: 'personal_schedule_read',
  domain: 'personal',
  title: '查詢課表',
  roles: ['student'],
  risk: 'R0',
  status: 'agent',
  toolName: 'get_schedule',
  site: 'bff',
  uiApi: 'timetable API',
  idempotency: 'none',
  undo: { kind: 'none', reason: '唯讀動作' },
  requiresConfirmation: false,
  flag: PERSONAL_FLAG,
};

const postAction: ActionDefinition = {
  id: 'club_post_publish',
  domain: 'club',
  title: '發布社團貼文',
  roles: ['club_admin'],
  risk: 'R2',
  status: 'agent',
  toolName: 'propose_club_post',
  site: 'bff',
  uiApi: 'postToGroup',
  idempotency: 'derived',
  undo: { kind: 'none', reason: '貼文送出後無法收回' },
  requiresConfirmation: true,
  flag: CLUB_FLAG,
};

const suggestAction: ActionDefinition = {
  id: 'ordering_food_prepare',
  domain: 'ordering',
  title: '備好餐點訂單',
  roles: ['student'],
  risk: 'R1',
  status: 'suggest',
  toolName: 'propose_food_order',
  site: 'bff',
  uiApi: 'createNuniFoodClient',
  idempotency: 'none',
  undo: { kind: 'none', reason: '只提供建議' },
  requiresConfirmation: false,
  flag: 'CAMPUS_ASSISTANT_AGENT_ORDERING_ENABLED',
};

const neverAction: ActionDefinition = {
  id: 'account_delete',
  domain: 'account',
  title: '刪除帳號',
  roles: ['student'],
  risk: 'R3',
  status: 'never',
  site: 'bff',
  uiApi: 'deletionStatus',
  idempotency: 'none',
  undo: { kind: 'none', reason: '不可逆' },
  requiresConfirmation: true,
};

const CATALOG = [eventAction, readAction, postAction, suggestAction, neverAction];

async function collect(source: AsyncIterable<ProgressEvent>): Promise<ProgressEvent[]> {
  const events: ProgressEvent[] = [];
  for await (const event of source) events.push(event);
  return events;
}

const typesOf = (events: ProgressEvent[]) => events.map((event) => event.type);

function pick<T extends ProgressEvent['type']>(
  events: ProgressEvent[],
  type: T,
): Extract<ProgressEvent, { type: T }> {
  const found = events.find((event): event is Extract<ProgressEvent, { type: T }> => event.type === type);
  if (!found) throw new Error(`missing ${type} event`);
  return found;
}

function makeHandler(actionId: string, execute?: ActionHandler['execute'], withPreview = true) {
  const impl: ActionHandler['execute'] = execute ?? (async () => ({ result: { done: actionId } }));
  const executeFn = vi.fn(impl);
  const previewFn = vi.fn(
    async (args: JsonObject, _ctx: RunContext): Promise<ConfirmationPreview> => ({
      title: '預覽',
      effect: '將執行一個測試動作。',
      details: [{ label: '內容', value: JSON.stringify(args) }],
      tone: 'neutral',
    }),
  );
  const handler: ActionHandler = withPreview
    ? { actionId, execute: executeFn, preview: previewFn }
    : { actionId, execute: executeFn };
  return { handler, execute: executeFn, preview: previewFn };
}

type SetupOptions = {
  env?: Record<string, string | undefined>;
  roles?: ActionRole[];
  limiter?: RateLimiter;
  eventExecute?: ActionHandler['execute'];
  postPreview?: boolean;
  extraHandlers?: ActionHandler[];
};

function setup(options: SetupOptions = {}) {
  const clock = { t: START };
  const now = () => clock.t;
  const event = makeHandler('personal_event_create', options.eventExecute);
  const read = makeHandler('personal_schedule_read');
  const post = makeHandler('club_post_publish', undefined, options.postPreview ?? true);
  const handlers = new Map<string, ActionHandler>(
    [event, read, post].map((entry) => [entry.handler.actionId, entry.handler] as const),
  );
  for (const extra of options.extraHandlers ?? []) handlers.set(extra.actionId, extra);
  const audit = new MemoryAuditSink(AUDIT_SECRET);
  const ctx: RunContext = {
    userId: USER_ID,
    schoolId: 'school-1',
    roles: options.roles ?? ['student', 'club_admin'],
    session: SESSION,
    env: options.env ?? ENV_ON,
    now,
  };
  const deps: ExecutorDeps = {
    handlers,
    secret: SECRET,
    store: new MemoryIdempotencyStore({ now }),
    limiter: options.limiter ?? new RateLimiter({ now }),
    audit,
    catalog: CATALOG,
  };
  return { clock, ctx, deps, audit, event, read, post };
}

const eventStep = (stepId = 's1', args: JsonObject = { title: '讀書會' }) => ({
  stepId,
  actionId: 'personal_event_create',
  args,
});
const postStep = (stepId = 's1', args: JsonObject = { text: '大家好' }) => ({
  stepId,
  actionId: 'club_post_publish',
  args,
});

describe('test catalog', () => {
  it('is a valid catalog', () => {
    expect(validateCatalog(CATALOG)).toEqual([]);
  });
});

describe('executePlan gating', () => {
  it('executes nothing when the master flag is off', async () => {
    const { ctx, deps, event, audit } = setup({ env: { [PERSONAL_FLAG]: 'true' } });
    const events = await collect(executePlan({ runId: 'run-1', steps: [eventStep()] }, ctx, deps));
    expect(typesOf(events)).toEqual(['run_failed']);
    expect(pick(events, 'run_failed').code).toBe('agent_disabled');
    expect(event.execute).not.toHaveBeenCalled();
    expect(audit.records).toHaveLength(0);
  });

  it('only treats the literal string "true" as on', async () => {
    const { ctx, deps, event } = setup({ env: { ...ENV_ON, CAMPUS_ASSISTANT_AGENT_ENABLED: '1' } });
    const events = await collect(executePlan({ runId: 'run-1', steps: [eventStep()] }, ctx, deps));
    expect(pick(events, 'run_failed').code).toBe('agent_disabled');
    expect(event.execute).not.toHaveBeenCalled();
  });

  it('refuses an action whose own flag is off', async () => {
    const { ctx, deps, event } = setup({ env: { CAMPUS_ASSISTANT_AGENT_ENABLED: 'true' } });
    const events = await collect(executePlan({ runId: 'run-1', steps: [eventStep()] }, ctx, deps));
    expect(pick(events, 'step_failed').code).toBe('flag_off');
    expect(event.execute).not.toHaveBeenCalled();
  });

  it('refuses when the user roles do not intersect the action roles', async () => {
    const { ctx, deps, event } = setup({ roles: ['teacher'] });
    const events = await collect(executePlan({ runId: 'run-1', steps: [eventStep()] }, ctx, deps));
    expect(pick(events, 'step_failed').code).toBe('role_denied');
    expect(event.execute).not.toHaveBeenCalled();
  });

  it('refuses unknown actions', async () => {
    const { ctx, deps } = setup();
    const plan: Plan = { runId: 'run-1', steps: [{ stepId: 's1', actionId: 'does_not_exist', args: {} }] };
    const events = await collect(executePlan(plan, ctx, deps));
    expect(pick(events, 'step_failed').code).toBe('unknown_action');
    expect(typesOf(events).at(-1)).toBe('run_failed');
  });

  it('refuses actions that are not delegated to the agent', async () => {
    const { ctx, deps } = setup({
      extraHandlers: [
        makeHandler('ordering_food_prepare').handler,
        makeHandler('account_delete').handler,
      ],
    });
    for (const actionId of ['ordering_food_prepare', 'account_delete']) {
      const events = await collect(
        executePlan({ runId: `run-${actionId}`, steps: [{ stepId: 's1', actionId, args: {} }] }, ctx, deps),
      );
      expect(pick(events, 'step_failed').code).toBe('action_unavailable');
    }
  });

  it('refuses agent actions that have no registered handler', async () => {
    const { ctx, deps } = setup();
    const events = await collect(
      executePlan({ runId: 'run-1', steps: [eventStep()] }, ctx, { ...deps, handlers: new Map() }),
    );
    expect(pick(events, 'step_failed').code).toBe('handler_missing');
  });
});

describe('plan validation', () => {
  it('rejects duplicate step ids, forward dependencies and oversized plans', async () => {
    const { ctx, deps, read } = setup();
    const readStep = (stepId: string, dependsOn?: string[]) => ({
      stepId,
      actionId: 'personal_schedule_read',
      args: {},
      ...(dependsOn ? { dependsOn } : {}),
    });
    const duplicate = await collect(
      executePlan({ runId: 'run-1', steps: [readStep('s1'), readStep('s1')] }, ctx, deps),
    );
    const forward = await collect(
      executePlan({ runId: 'run-2', steps: [readStep('s1', ['s2']), readStep('s2')] }, ctx, deps),
    );
    const selfRef = await collect(executePlan({ runId: 'run-3', steps: [readStep('s1', ['s1'])] }, ctx, deps));
    const tooMany = await collect(
      executePlan(
        { runId: 'run-4', steps: Array.from({ length: 13 }, (_unused, i) => readStep(`s${i + 1}`)) },
        ctx,
        deps,
      ),
    );
    const badId = await collect(executePlan({ runId: 'run-5', steps: [readStep('__proto__')] }, ctx, deps));
    for (const events of [duplicate, forward, selfRef, tooMany, badId]) {
      expect(typesOf(events)).toEqual(['run_failed']);
      expect(pick(events, 'run_failed').code).toBe('invalid_plan');
    }
    expect(read.execute).not.toHaveBeenCalled();
  });

  it('allows up to 12 steps and honours dependsOn', async () => {
    const { ctx, deps, read } = setup();
    const steps = Array.from({ length: 12 }, (_unused, i) => ({
      stepId: `s${i + 1}`,
      actionId: 'personal_schedule_read',
      args: { n: i },
      ...(i > 0 ? { dependsOn: [`s${i}`] } : {}),
    }));
    const events = await collect(executePlan({ runId: 'run-1', steps }, ctx, deps));
    expect(typesOf(events).at(-1)).toBe('run_finished');
    expect(read.execute).toHaveBeenCalledTimes(12);
  });
});

describe('confirmation', () => {
  it('pauses an R2 step with a signed card and never calls execute', async () => {
    const { ctx, deps, post } = setup();
    const args = { text: '大家好' };
    const events = await collect(executePlan({ runId: 'run-1', steps: [postStep('s1', args)] }, ctx, deps));
    expect(typesOf(events)).toEqual(['run_started', 'step_started', 'step_needs_confirmation', 'run_paused']);
    expect(post.execute).not.toHaveBeenCalled();
    expect(post.preview).toHaveBeenCalledTimes(1);

    const card = pick(events, 'step_needs_confirmation').card;
    expect(card).toMatchObject({ runId: 'run-1', stepId: 's1', actionId: 'club_post_publish', risk: 'R2' });
    expect(card.preview.effect).toBeTruthy();
    expect(
      verifyConfirmation(
        card.token,
        { userId: USER_ID, runId: 'run-1', stepId: 's1', actionId: 'club_post_publish', argsHash: hashArgs(args) },
        SECRET,
        START,
      ),
    ).toEqual({ ok: true });

    const paused = pick(events, 'run_paused');
    expect(paused.cursor).toBe(0);
    expect(paused.state.completed).toEqual({});
  });

  it('fails closed for R2 actions whose handler has no preview', async () => {
    const { ctx, deps, post } = setup({ postPreview: false });
    const events = await collect(executePlan({ runId: 'run-1', steps: [postStep()] }, ctx, deps));
    expect(pick(events, 'step_failed').code).toBe('missing_preview');
    expect(post.execute).not.toHaveBeenCalled();
  });

  it('resumes with a valid token and executes exactly once without redoing completed steps', async () => {
    const { ctx, deps, event, post } = setup();
    const plan: Plan = { runId: 'run-1', steps: [eventStep('s1'), postStep('s2')] };
    const first = await collect(executePlan(plan, ctx, deps));
    expect(typesOf(first)).toEqual([
      'run_started',
      'step_started',
      'step_succeeded',
      'step_started',
      'step_needs_confirmation',
      'run_paused',
    ]);
    const card = pick(first, 'step_needs_confirmation').card;
    const paused = pick(first, 'run_paused');
    expect(paused.cursor).toBe(1);
    expect(Object.keys(paused.state.completed)).toEqual(['s1']);

    const second = await collect(
      executePlan(plan, ctx, { ...deps, resumeFrom: paused.state, confirmations: { s2: card.token } }),
    );
    expect(typesOf(second)).toEqual(['run_started', 'step_started', 'step_succeeded', 'run_finished']);
    expect(pick(second, 'run_started').resumed).toBe(true);
    expect(pick(second, 'run_finished').completed).toBe(2);
    expect(event.execute).toHaveBeenCalledTimes(1);
    expect(post.execute).toHaveBeenCalledTimes(1);
    expect(post.execute.mock.calls[0]?.[2].idempotencyKey).toBeTruthy();
  });

  it('does not spend rate budget while waiting for confirmation', async () => {
    const { clock, ctx, deps, post } = setup({
      limiter: new RateLimiter({ now: () => START, rules: { R2: { limit: 1, windowMs: 60_000 } } }),
    });
    void clock;
    const plan: Plan = { runId: 'run-1', steps: [postStep()] };
    const paused = await collect(executePlan(plan, ctx, deps));
    const card = pick(paused, 'step_needs_confirmation').card;
    const resumed = await collect(executePlan(plan, ctx, { ...deps, confirmations: { s1: card.token } }));
    expect(typesOf(resumed).at(-1)).toBe('run_finished');
    expect(post.execute).toHaveBeenCalledTimes(1);
  });

  it('rejects a token when the arguments changed after the card was issued', async () => {
    const { ctx, deps, post } = setup();
    const issued = await collect(
      executePlan({ runId: 'run-1', steps: [postStep('s1', { text: '原本的內容' })] }, ctx, deps),
    );
    const card = pick(issued, 'step_needs_confirmation').card;
    const events = await collect(
      executePlan({ runId: 'run-1', steps: [postStep('s1', { text: '被改過的內容' })] }, ctx, {
        ...deps,
        confirmations: { s1: card.token },
      }),
    );
    expect(pick(events, 'step_failed')).toMatchObject({ code: 'confirmation_mismatch', retryable: false });
    expect(typesOf(events).at(-1)).toBe('run_failed');
    expect(post.execute).not.toHaveBeenCalled();
  });

  it('rejects an expired token as retryable', async () => {
    const { clock, ctx, deps, post } = setup();
    const plan: Plan = { runId: 'run-1', steps: [postStep()] };
    const card = pick(await collect(executePlan(plan, ctx, deps)), 'step_needs_confirmation').card;
    clock.t += 5 * 60 * 1000 + 1;
    const events = await collect(executePlan(plan, ctx, { ...deps, confirmations: { s1: card.token } }));
    expect(pick(events, 'step_failed')).toMatchObject({ code: 'confirmation_expired', retryable: true });
    expect(post.execute).not.toHaveBeenCalled();
  });

  it('rejects tampered, malformed and other-user tokens', async () => {
    const { ctx, deps, post } = setup();
    const plan: Plan = { runId: 'run-1', steps: [postStep()] };
    const card = pick(await collect(executePlan(plan, ctx, deps)), 'step_needs_confirmation').card;
    const tampered = card.token.slice(0, -1) + (card.token.endsWith('A') ? 'B' : 'A');

    const badSignature = await collect(executePlan(plan, ctx, { ...deps, confirmations: { s1: tampered } }));
    expect(pick(badSignature, 'step_failed').code).toBe('confirmation_bad_signature');

    const malformed = await collect(executePlan(plan, ctx, { ...deps, confirmations: { s1: 'not-a-token' } }));
    expect(pick(malformed, 'step_failed').code).toBe('confirmation_malformed');

    const otherUser = await collect(
      executePlan(plan, { ...ctx, userId: 'other-user' }, { ...deps, confirmations: { s1: card.token } }),
    );
    expect(pick(otherUser, 'step_failed').code).toBe('confirmation_mismatch');

    expect(post.execute).not.toHaveBeenCalled();
  });

  it('ignores a model-supplied "confirmed" argument', async () => {
    const { ctx, deps, post } = setup();
    const args = { text: '確認', confirmed: true, approved: true, userConfirmed: 'yes' };
    const events = await collect(executePlan({ runId: 'run-1', steps: [postStep('s1', args)] }, ctx, deps));
    expect(typesOf(events)).toContain('step_needs_confirmation');
    expect(typesOf(events).at(-1)).toBe('run_paused');
    expect(post.execute).not.toHaveBeenCalled();
  });
});

describe('idempotency', () => {
  it('returns step_replayed with the stored result and does not execute again', async () => {
    const { ctx, deps, event } = setup();
    const plan: Plan = { runId: 'run-1', steps: [eventStep()] };
    const first = await collect(executePlan(plan, ctx, deps));
    const second = await collect(executePlan(plan, ctx, deps));
    expect(typesOf(first)).toEqual(['run_started', 'step_started', 'step_succeeded', 'run_finished']);
    expect(typesOf(second)).toEqual(['run_started', 'step_started', 'step_replayed', 'run_finished']);
    expect(pick(second, 'step_replayed').result).toEqual(pick(first, 'step_succeeded').result);
    expect(event.execute).toHaveBeenCalledTimes(1);
  });

  it('passes the same idempotency key on a retry of the same step', async () => {
    let calls = 0;
    const { ctx, deps, event } = setup({
      eventExecute: async () => {
        calls += 1;
        if (calls === 1) {
          throw new ExecutionError({ code: 'upstream_unavailable', message: '服務暫時無法使用', retryable: true });
        }
        return { result: { id: 'evt-1' } };
      },
    });
    const plan: Plan = { runId: 'run-1', steps: [eventStep()] };
    const failed = await collect(executePlan(plan, ctx, deps));
    await collect(executePlan(plan, ctx, { ...deps, resumeFrom: pick(failed, 'run_failed').state }));
    const keys = event.execute.mock.calls.map((call) => call[2].idempotencyKey);
    expect(keys).toHaveLength(2);
    expect(keys[0]).toBeTruthy();
    expect(keys[0]).toBe(keys[1]);
  });

  it('passes no key for R0 actions', async () => {
    const { ctx, deps, read } = setup();
    await collect(
      executePlan({ runId: 'run-1', steps: [{ stepId: 's1', actionId: 'personal_schedule_read', args: {} }] }, ctx, deps),
    );
    expect(read.execute.mock.calls[0]?.[2].idempotencyKey).toBeUndefined();
  });
});

describe('rate limiting', () => {
  it('fails a step once the budget is spent', async () => {
    const limiter = new RateLimiter({ now: () => START, rules: { R1: { limit: 1, windowMs: 60_000 } } });
    const { ctx, deps, event } = setup({ limiter });
    const events = await collect(
      executePlan({ runId: 'run-1', steps: [eventStep('s1', { title: 'a' }), eventStep('s2', { title: 'b' })] }, ctx, deps),
    );
    expect(pick(events, 'step_failed')).toMatchObject({ stepId: 's2', code: 'rate_limited', retryable: true });
    expect(event.execute).toHaveBeenCalledTimes(1);
  });
});

describe('failures and resuming', () => {
  it('turns a handler failure into a resumable run_failed', async () => {
    let calls = 0;
    const { ctx, deps, event, read } = setup({
      eventExecute: async () => {
        calls += 1;
        if (calls === 1) {
          throw new ExecutionError({ code: 'upstream_unavailable', message: '服務暫時無法使用', retryable: true });
        }
        return { result: { id: 'evt-1' } };
      },
    });
    const plan: Plan = {
      runId: 'run-1',
      steps: [eventStep('s1'), { stepId: 's2', actionId: 'personal_schedule_read', args: {} }],
    };
    const first = await collect(executePlan(plan, ctx, deps));
    expect(typesOf(first)).toEqual(['run_started', 'step_started', 'step_failed', 'run_failed']);
    expect(pick(first, 'step_failed')).toMatchObject({ code: 'upstream_unavailable', retryable: true });
    const failed = pick(first, 'run_failed');
    expect(failed.state.cursor).toBe(0);
    expect(failed.state.completed).toEqual({});

    const second = await collect(executePlan(plan, ctx, { ...deps, resumeFrom: failed.state }));
    expect(typesOf(second)).toEqual([
      'run_started',
      'step_started',
      'step_succeeded',
      'step_started',
      'step_succeeded',
      'run_finished',
    ]);
    expect(event.execute).toHaveBeenCalledTimes(2);
    expect(read.execute).toHaveBeenCalledTimes(1);
  });

  it('hides raw error text from unclassified handler errors', async () => {
    const { ctx, deps } = setup({
      eventExecute: async () => {
        throw new Error('db password=hunter2');
      },
    });
    const events = await collect(executePlan({ runId: 'run-1', steps: [eventStep()] }, ctx, deps));
    const failed = pick(events, 'step_failed');
    expect(failed.code).toBe('handler_error');
    expect(failed.retryable).toBe(false);
    expect(JSON.stringify(events)).not.toContain('hunter2');
  });

  it('refuses to resume with a different plan or run id', async () => {
    const { ctx, deps, event } = setup();
    const plan: Plan = { runId: 'run-1', steps: [eventStep('s1', { title: 'a' })] };
    const failed = await collect(
      executePlan(plan, ctx, { ...deps, handlers: new Map() }),
    );
    const state = pick(failed, 'run_failed').state;
    const changed: Plan = { runId: 'run-1', steps: [eventStep('s1', { title: 'b' })] };
    const events = await collect(executePlan(changed, ctx, { ...deps, resumeFrom: state }));
    expect(pick(events, 'run_failed').code).toBe('resume_mismatch');
    expect(event.execute).not.toHaveBeenCalled();
  });

  it('times out a handler that never finishes', async () => {
    const { ctx, deps } = setup({ eventExecute: () => new Promise(() => undefined) });
    const events = await collect(
      executePlan({ runId: 'run-1', steps: [eventStep()] }, ctx, { ...deps, stepTimeoutMs: 20 }),
    );
    expect(pick(events, 'step_failed')).toMatchObject({ code: 'timeout', retryable: true });
    expect(typesOf(events).at(-1)).toBe('run_failed');
  });
});

describe('abort signal', () => {
  it('does not start when already aborted', async () => {
    const { ctx, deps, event } = setup();
    const controller = new AbortController();
    controller.abort();
    const events = await collect(
      executePlan({ runId: 'run-1', steps: [eventStep()] }, ctx, { ...deps, signal: controller.signal }),
    );
    expect(typesOf(events)).toEqual(['run_started', 'run_failed']);
    expect(pick(events, 'run_failed').code).toBe('aborted');
    expect(event.execute).not.toHaveBeenCalled();
  });

  it('interrupts a running handler', async () => {
    const controller = new AbortController();
    let markStarted: () => void = () => undefined;
    const started = new Promise<void>((resolve) => {
      markStarted = resolve;
    });
    const { ctx, deps } = setup({
      eventExecute: (_args, _ctx, { signal }) =>
        new Promise((_resolve, reject) => {
          markStarted();
          signal.addEventListener('abort', () => reject(new Error('stopped')), { once: true });
        }),
    });
    const running = collect(
      executePlan({ runId: 'run-1', steps: [eventStep()] }, ctx, { ...deps, signal: controller.signal }),
    );
    await started;
    controller.abort();
    const events = await running;
    expect(pick(events, 'step_failed')).toMatchObject({ code: 'aborted', retryable: true });
    expect(typesOf(events).at(-1)).toBe('run_failed');
  });
});

describe('audit', () => {
  it('records every decision without raw user id, session or arguments', async () => {
    const logs: { event: string; fields: Record<string, unknown> }[] = [];
    const audit = createLogAuditSink((event, fields) => void logs.push({ event, fields }), {
      actorSecret: AUDIT_SECRET,
    });
    const { ctx, deps } = setup();
    const plan: Plan = {
      runId: 'run-1',
      steps: [eventStep('s1', { note: 'SENSITIVE_ARG_VALUE' }), postStep('s2', { text: 'SENSITIVE_ARG_VALUE' })],
    };
    await collect(executePlan(plan, ctx, { ...deps, audit }));
    expect(logs.map((entry) => entry.event)).toEqual(['assistant.action', 'assistant.action']);
    expect(logs.map((entry) => entry.fields.outcome)).toEqual(['ok', 'pending']);
    const text = JSON.stringify(logs);
    expect(text).not.toContain(USER_ID);
    expect(text).not.toContain(SESSION);
    expect(text).not.toContain('SENSITIVE_ARG_VALUE');
  });

  it('marks confirmed steps and denials', async () => {
    const { ctx, deps, audit } = setup();
    const plan: Plan = { runId: 'run-1', steps: [postStep()] };
    const card = pick(await collect(executePlan(plan, ctx, deps)), 'step_needs_confirmation').card;
    await collect(executePlan(plan, ctx, { ...deps, confirmations: { s1: card.token } }));
    await collect(executePlan({ runId: 'run-2', steps: [eventStep()] }, { ...ctx, roles: ['teacher'] }, deps));
    expect(audit.records.map((record) => [record.outcome, record.confirmed, record.errorCode])).toEqual([
      ['pending', false, undefined],
      ['ok', true, undefined],
      ['denied', false, 'role_denied'],
    ]);
  });
});

describe('undoAction', () => {
  function undoSetup() {
    const undo = vi.fn(async (_token: string, _ctx: RunContext) => undefined);
    const handler: ActionHandler = {
      actionId: 'personal_event_create',
      execute: async () => ({ result: { id: 'evt-1' }, undoToken: 'inner-1' }),
      undo,
    };
    const base = setup({ extraHandlers: [handler] });
    const undoDeps: UndoDeps = {
      handlers: base.deps.handlers,
      secret: SECRET,
      store: base.deps.store,
      audit: base.deps.audit,
      catalog: CATALOG,
    };
    return { ...base, undo, undoDeps };
  }

  async function runAndGetToken(base: ReturnType<typeof undoSetup>): Promise<string> {
    const events = await collect(executePlan({ runId: 'run-1', steps: [eventStep()] }, base.ctx, base.deps));
    const token = pick(events, 'step_succeeded').undoToken;
    if (!token) throw new Error('expected an undo token');
    return token;
  }

  it('undoes inside the window, once', async () => {
    const base = undoSetup();
    const token = await runAndGetToken(base);
    expect(token).not.toContain('inner-1');
    expect(await undoAction('personal_event_create', token, base.ctx, base.undoDeps)).toEqual({
      ok: true,
      replayed: false,
    });
    expect(await undoAction('personal_event_create', token, base.ctx, base.undoDeps)).toEqual({
      ok: true,
      replayed: true,
    });
    expect(base.undo).toHaveBeenCalledTimes(1);
    expect(base.undo.mock.calls[0]?.[0]).toBe('inner-1');
    expect(base.audit.records.map((record) => record.outcome).slice(-2)).toEqual(['undone', 'replay']);
  });

  it('refuses after the undo window', async () => {
    const base = undoSetup();
    const token = await runAndGetToken(base);
    base.clock.t += 10 * 60_000 + 1;
    expect(await undoAction('personal_event_create', token, base.ctx, base.undoDeps)).toMatchObject({
      ok: false,
      code: 'undo_expired',
    });
    expect(base.undo).not.toHaveBeenCalled();
  });

  it('refuses another user and forged tokens', async () => {
    const base = undoSetup();
    const token = await runAndGetToken(base);
    const other = { ...base.ctx, userId: 'other-user' };
    expect(await undoAction('personal_event_create', token, other, base.undoDeps)).toMatchObject({
      ok: false,
      code: 'undo_token_invalid',
    });
    expect(await undoAction('personal_event_create', 'forged', base.ctx, base.undoDeps)).toMatchObject({
      ok: false,
      code: 'undo_token_invalid',
    });
    expect(base.undo).not.toHaveBeenCalled();
  });

  it('refuses actions or handlers without undo support', async () => {
    const base = undoSetup();
    expect(await undoAction('club_post_publish', 'x', base.ctx, base.undoDeps)).toMatchObject({
      ok: false,
      code: 'undo_unsupported',
    });
    const noUndo = setup();
    const deps: UndoDeps = {
      handlers: noUndo.deps.handlers,
      secret: SECRET,
      store: noUndo.deps.store,
      audit: noUndo.deps.audit,
      catalog: CATALOG,
    };
    expect(await undoAction('personal_event_create', 'x', noUndo.ctx, deps)).toMatchObject({
      ok: false,
      code: 'undo_unsupported',
    });
  });

  it('reports a failing undo handler without leaking its message', async () => {
    const base = undoSetup();
    const token = await runAndGetToken(base);
    base.undo.mockRejectedValueOnce(new Error('internal path /srv/secret'));
    const result = await undoAction('personal_event_create', token, base.ctx, base.undoDeps);
    expect(result).toMatchObject({ ok: false, code: 'undo_failed' });
    expect(JSON.stringify(result)).not.toContain('/srv/secret');
  });

  it('does not issue an undo token for actions without inverse undo', async () => {
    const base = setup({
      extraHandlers: [
        { actionId: 'club_post_publish', execute: async () => ({ result: { id: 1 }, undoToken: 'inner' }), preview: async () => ({ title: 't', effect: 'e', details: [], tone: 'neutral' }) },
      ],
    });
    const plan: Plan = { runId: 'run-1', steps: [postStep()] };
    const card = pick(await collect(executePlan(plan, base.ctx, base.deps)), 'step_needs_confirmation').card;
    const events = await collect(
      executePlan(plan, base.ctx, { ...base.deps, confirmations: { s1: card.token } }),
    );
    expect(pick(events, 'step_succeeded').undoToken).toBeUndefined();
  });
});

describe('argument parsing', () => {
  function parsingPost(parseArgs: (raw: unknown) => JsonObject) {
    const execute = vi.fn(async (args: JsonObject) => ({ result: { posted: args.text ?? null } }));
    const preview = vi.fn(
      async (args: JsonObject): Promise<ConfirmationPreview> => ({
        title: '預覽',
        effect: String(args.text),
        details: [],
        tone: 'neutral',
      }),
    );
    const handler: ActionHandler = {
      actionId: 'club_post_publish',
      inputSchema: { type: 'object' },
      parseArgs,
      execute,
      preview,
    };
    return { handler, execute, preview };
  }

  const trimText = (raw: unknown): JsonObject => {
    const text = (raw as { text?: unknown }).text;
    if (typeof text !== 'string' || !text.trim()) {
      throw new ExecutionError({ code: 'invalid_args', message: '貼文內容不可空白' });
    }
    return { text: text.trim() };
  };

  it('rejects arguments that fail parseArgs before preview, confirmation or execute', async () => {
    const post = parsingPost(trimText);
    const { ctx, deps, audit } = setup({ extraHandlers: [post.handler] });
    const events = await collect(
      executePlan({ runId: 'run-1', steps: [postStep('s1', { text: '   ' })] }, ctx, deps),
    );
    expect(typesOf(events)).toEqual(['run_started', 'step_started', 'step_failed', 'run_failed']);
    expect(pick(events, 'step_failed')).toMatchObject({
      code: 'invalid_args',
      retryable: false,
      message: '貼文內容不可空白',
    });
    expect(post.preview).not.toHaveBeenCalled();
    expect(post.execute).not.toHaveBeenCalled();
    expect(audit.records.at(-1)).toMatchObject({ outcome: 'denied', errorCode: 'invalid_args' });
  });

  it('maps unexpected parser errors and non-object results to invalid_args without leaking text', async () => {
    const throwing = parsingPost(() => {
      throw new Error('internal path /srv/secret');
    });
    const first = setup({ extraHandlers: [throwing.handler] });
    const events = await collect(executePlan({ runId: 'run-1', steps: [postStep()] }, first.ctx, first.deps));
    expect(pick(events, 'step_failed')).toMatchObject({ code: 'invalid_args', message: '步驟參數不正確' });
    expect(JSON.stringify(events)).not.toContain('/srv/secret');

    const arrayResult = parsingPost(() => [] as unknown as JsonObject);
    const second = setup({ extraHandlers: [arrayResult.handler] });
    const again = await collect(executePlan({ runId: 'run-2', steps: [postStep()] }, second.ctx, second.deps));
    expect(pick(again, 'step_failed').code).toBe('invalid_args');
    expect(arrayResult.execute).not.toHaveBeenCalled();
  });

  it('hashes, previews and executes the parsed value', async () => {
    const post = parsingPost(trimText);
    const { ctx, deps } = setup({ extraHandlers: [post.handler] });
    const issued = await collect(
      executePlan({ runId: 'run-1', steps: [postStep('s1', { text: '  大家好  ' })] }, ctx, deps),
    );
    const card = pick(issued, 'step_needs_confirmation').card;
    expect(post.preview.mock.calls[0]?.[0]).toEqual({ text: '大家好' });
    expect(
      verifyConfirmation(
        card.token,
        {
          userId: USER_ID,
          runId: 'run-1',
          stepId: 's1',
          actionId: 'club_post_publish',
          argsHash: hashArgs({ text: '大家好' }),
        },
        SECRET,
        START,
      ),
    ).toEqual({ ok: true });

    // A raw variant that parses to the same value is bound by the same confirmation.
    const events = await collect(
      executePlan({ runId: 'run-1', steps: [postStep('s1', { text: '大家好' })] }, ctx, {
        ...deps,
        confirmations: { s1: card.token },
      }),
    );
    expect(typesOf(events).at(-1)).toBe('run_finished');
    expect(post.execute).toHaveBeenCalledTimes(1);
    expect(post.execute.mock.calls[0]?.[0]).toEqual({ text: '大家好' });
  });

  it('honours the run context signal when the executor has none', async () => {
    const { ctx, deps, event } = setup();
    const controller = new AbortController();
    controller.abort();
    const events = await collect(
      executePlan({ runId: 'run-1', steps: [eventStep()] }, { ...ctx, signal: controller.signal }, deps),
    );
    expect(typesOf(events)).toEqual(['run_started', 'run_failed']);
    expect(pick(events, 'run_failed').code).toBe('aborted');
    expect(event.execute).not.toHaveBeenCalled();
  });
});
