import { randomUUID } from 'node:crypto';
import type { NextRequest } from 'next/server';
import { NuniError } from '@campus/shared/src/nuni';
import {
  boundedJson,
  errorResponse,
  jsonResponse,
  nuniEnabled,
  requireSameOrigin,
  requireSession,
  type PlatformSession,
} from './server';
import { createAdapter } from './assistantV2/adapter';
import { id, object, text, V2Error, type Model } from './assistantV2/contracts';
import { ACTION_CATALOG } from './assistantV2/registry';
import type { ActionDefinition, ActionRisk, ActionRole } from './assistantV2/registry';
import type { AuditSink } from './assistantV2/execution/audit';
import { executePlan, isAgentEnabled, MAX_PLAN_STEPS, undoAction } from './assistantV2/execution/executor';
import type { ExecutorDeps } from './assistantV2/execution/executor';
import type { IdempotencyStore } from './assistantV2/execution/idempotency';
import { availableActions, planFromQuestion } from './assistantV2/execution/planner';
import type { PlanDrop } from './assistantV2/execution/planner';
import type { RateLimiter } from './assistantV2/execution/rateLimit';
import { openRunState, sealRunState } from './assistantV2/execution/runToken';
import type { RunTokenBinding } from './assistantV2/execution/runToken';
import { executionRuntime, plannerModel, withPlannerSession } from './assistantV2/execution/runtime';
import { streamRun } from './assistantV2/execution/sse';
import { ExecutionError } from './assistantV2/execution/types';
import type {
  ActionHandler,
  JsonObject,
  Plan,
  PlanStep,
  ProgressEvent,
  RunContext,
  RunCredentials,
} from './assistantV2/execution/types';

const RUN_ACTIONS = new Set(['capability', 'start', 'resume', 'undo']);
const RUN_TIMEOUT_MS = 55_000;
/** Mirrors handler.ts: capability checks the principal against the default school. */
const CAPABILITY_SCHOOL = 'pu';
const SCHOOL_PATTERN = /^[a-z0-9][a-z0-9-]{0,79}$/;
const STEP_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
const FIREBASE_TOKEN_PATTERN = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*$/;
const MAX_FIREBASE_TOKEN_LENGTH = 4096;
const MAX_CARD_TOKEN_LENGTH = 16_384;
const BODY_KEYS: Record<string, string[]> = {
  start: ['schoolId', 'consent', 'question', 'steps'],
  resume: ['schoolId', 'runToken', 'confirmations'],
  undo: ['schoolId', 'actionId', 'undoToken'],
};
const UNDO_STATUS = new Map<string, number>([
  ['undo_unsupported', 422],
  ['role_denied', 403],
  ['undo_token_invalid', 403],
  ['undo_expired', 410],
  ['idempotency_unavailable', 503],
  ['undo_failed', 502],
]);
const SSE_HEADERS = {
  'Content-Type': 'text/event-stream; charset=utf-8',
  'Cache-Control': 'no-store, private, no-transform',
  Vary: 'Cookie, X-Campus-Session, Accept',
  'Referrer-Policy': 'no-referrer',
  'X-Accel-Buffering': 'no',
};

export type AssistantRunDeps = {
  catalog: readonly ActionDefinition[];
  handlers: ReadonlyMap<string, ActionHandler>;
  store: IdempotencyStore;
  limiter: Pick<RateLimiter, 'check' | 'consume'>;
  planLimiter: Pick<RateLimiter, 'consume'>;
  audit: AuditSink;
  source: (session: PlatformSession, schoolId: string, signal: AbortSignal) => { principal(): Promise<unknown> };
  model: () => Model;
  withModelSession: <T>(work: () => Promise<T>, options: { deadlineAt: number; signal: AbortSignal }) => Promise<T>;
  now: () => number;
};

type PlannedEvent = {
  type: 'run_planned';
  runId: string;
  steps: { stepId: string; actionId: string; title: string; risk: ActionRisk | 'unknown'; requiresConfirmation: boolean }[];
  dropped: PlanDrop[];
  reply?: string;
};
type SealedPause = { type: 'run_paused'; runId: string; cursor: number; runToken: string };
type SealedFailure = { type: 'run_failed'; runId: string; code: string; message: string; runToken?: string };
/** What leaves the server. Raw RunState is always replaced by a sealed runToken. */
export type OutboundRunEvent =
  | Exclude<ProgressEvent, { type: 'run_paused' | 'run_failed' }>
  | SealedPause
  | SealedFailure
  | PlannedEvent;

/**
 * Strictly parses the NuniPrincipal and derives the run identity and roles.
 * Every signed-in platform account is a baseline 'student' (member-level actions; the upstream
 * API's own ACL remains the authority for every write). 'platform_admin' is added only for
 * platform operators. Teacher, club_admin, merchant and school_admin are deliberately not granted
 * here: they need workspace/club/store membership checks that belong to later domains.
 */
export function principalContext(principal: unknown): { userId: string; roles: ActionRole[] } {
  if (!principal || typeof principal !== 'object' || Array.isArray(principal)) {
    throw new NuniError(502, 'INVALID_RESPONSE');
  }
  const { platformAccountId, isPlatformOperator } = principal as Record<string, unknown>;
  if (typeof platformAccountId !== 'string' || !platformAccountId) {
    throw new NuniError(502, 'INVALID_RESPONSE');
  }
  const roles: ActionRole[] = ['student'];
  if (isPlatformOperator === true) roles.push('platform_admin');
  return { userId: platformAccountId, roles };
}

function schoolIdFrom(raw: unknown): string {
  const value = id(raw);
  if (!SCHOOL_PATTERN.test(value) || value === 'personal') throw new NuniError(422, 'INVALID_INPUT');
  return value;
}

function firebaseCredentials(request: NextRequest): RunCredentials | undefined {
  const value = request.headers.get('x-campus-firebase-token');
  if (value === null) return undefined;
  if (!value || value.length > MAX_FIREBASE_TOKEN_LENGTH || !FIREBASE_TOKEN_PATTERN.test(value)) {
    throw new NuniError(400, 'INVALID_INPUT');
  }
  return { firebaseIdToken: value };
}

function parseSteps(raw: unknown): PlanStep[] {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > MAX_PLAN_STEPS) throw new NuniError(422, 'INVALID_INPUT');
  return raw.map((item, index) => {
    const value = object(item, ['actionId', 'args']);
    return { stepId: `s${index + 1}`, actionId: id(value.actionId), args: object(value.args) as JsonObject };
  });
}

function parseConfirmations(raw: unknown): Record<string, string> {
  if (raw === undefined) return {};
  const value = object(raw);
  const entries = Object.entries(value);
  if (entries.length > MAX_PLAN_STEPS) throw new NuniError(422, 'INVALID_INPUT');
  const out: Record<string, string> = {};
  for (const [stepId, token] of entries) {
    if (!STEP_ID_PATTERN.test(stepId) || typeof token !== 'string' || !token || token.length > MAX_CARD_TOKEN_LENGTH) {
      throw new NuniError(422, 'INVALID_INPUT');
    }
    out[stepId] = token;
  }
  return out;
}

async function runContext(
  deps: AssistantRunDeps,
  session: PlatformSession,
  schoolId: string,
  signal: AbortSignal,
  credentials: RunCredentials | undefined,
): Promise<RunContext> {
  const { userId, roles } = principalContext(await deps.source(session, schoolId, signal).principal());
  return {
    userId,
    schoolId,
    roles,
    session: session.sessionHandle,
    env: process.env,
    now: deps.now,
    signal,
    ...(credentials ? { credentials } : {}),
  };
}

function sealEvent(
  event: Extract<ProgressEvent, { type: 'run_paused' | 'run_failed' }>,
  binding: RunTokenBinding,
  secret: string,
  now: number,
): SealedPause | SealedFailure {
  let runToken: string;
  try {
    runToken = sealRunState(event.state, binding, secret, now);
  } catch {
    return { type: 'run_failed', runId: event.runId, code: 'run_state_too_large', message: '執行紀錄過大，無法接續，請重新開始。' };
  }
  if (event.type === 'run_paused') return { type: 'run_paused', runId: event.runId, cursor: event.cursor, runToken };
  return { type: 'run_failed', runId: event.runId, code: event.code, message: event.message, runToken };
}

async function* outbound(
  source: AsyncIterable<ProgressEvent>,
  binding: RunTokenBinding,
  secret: string,
  now: () => number,
): AsyncGenerator<OutboundRunEvent, void, undefined> {
  for await (const event of source) {
    if (event.type === 'run_paused' || event.type === 'run_failed') yield sealEvent(event, binding, secret, now());
    else yield event;
  }
}

async function* prepend(
  first: OutboundRunEvent,
  rest?: AsyncIterable<OutboundRunEvent>,
): AsyncGenerator<OutboundRunEvent, void, undefined> {
  yield first;
  if (rest) yield* rest;
}

async function respond(
  request: NextRequest,
  signal: AbortSignal,
  events: AsyncIterable<OutboundRunEvent>,
): Promise<Response> {
  if (request.headers.get('accept')?.toLowerCase().includes('text/event-stream')) {
    // streamRun only reads each event's type and serializes it; sealed events keep that shape.
    const body = streamRun(events as unknown as AsyncIterable<ProgressEvent>, { signal });
    return new Response(body, { status: 200, headers: SSE_HEADERS });
  }
  const collected: OutboundRunEvent[] = [];
  for await (const event of events) collected.push(event);
  return jsonResponse({ events: collected });
}

function failureResponse(error: unknown): Response {
  if (error instanceof V2Error) {
    const response = errorResponse(new NuniError(error.status, error.code));
    if (error.retryAfter) response.headers.set('Retry-After', String(error.retryAfter));
    return response;
  }
  if (error instanceof ExecutionError) {
    const status = error.code === 'run_token_expired' ? 410 : error.code === 'run_token_invalid' ? 403 : 422;
    return errorResponse(new NuniError(status, error.code.toUpperCase()));
  }
  return errorResponse(error);
}

/** Testing seam: the same handler with injected registry, adapter, model and runtime. */
export function handleAssistantRunWith(resolveDeps: (secret: string) => AssistantRunDeps) {
  return async function handle(
    request: NextRequest,
    action: string,
    admittedNativeSession?: PlatformSession,
  ): Promise<Response> {
    const requestId = randomUUID();
    const started = Date.now();
    const stage = RUN_ACTIONS.has(action) ? action : 'unknown';
    try {
      if (
        !nuniEnabled() ||
        process.env.CAMPUS_ASSISTANT_ENABLED !== 'true' ||
        process.env.CAMPUS_ASSISTANT_V2_ENABLED !== 'true' ||
        !RUN_ACTIONS.has(action)
      )
        throw new NuniError(404, 'NOT_FOUND');
      // Undo stays reachable when only the agent flag is off: turning the agent off must never
      // strand a reversible write inside its undo window.
      if (action !== 'undo' && !isAgentEnabled(process.env)) throw new NuniError(404, 'NOT_FOUND');
      if (request.method !== (action === 'capability' ? 'GET' : 'POST'))
        throw new NuniError(405, 'METHOD_NOT_ALLOWED');
      if (request.nextUrl.search) throw new NuniError(400, 'INVALID_INPUT');
      if (!admittedNativeSession && request.method !== 'GET') requireSameOrigin(request);
      const session = admittedNativeSession ?? requireSession(request);
      const secret = process.env.BFF_SESSION_SECRET?.trim() || '';
      if (secret.length < 32) throw new NuniError(500, 'CONFIGURATION_REQUIRED');
      const credentials = firebaseCredentials(request);
      const deps = resolveDeps(secret);
      const signal = AbortSignal.any([request.signal, AbortSignal.timeout(RUN_TIMEOUT_MS)]);
      const executorDeps = (): ExecutorDeps => ({
        handlers: deps.handlers,
        secret,
        store: deps.store,
        limiter: deps.limiter,
        audit: deps.audit,
        catalog: deps.catalog,
        signal,
      });

      if (action === 'capability') {
        const ctx = await runContext(deps, session, CAPABILITY_SCHOOL, signal, credentials);
        return jsonResponse({
          enabled: true,
          actions: availableActions(ctx, deps.handlers, deps.catalog).map((entry) => ({
            id: entry.id,
            title: entry.title,
            risk: entry.risk,
            requiresConfirmation: entry.requiresConfirmation,
          })),
        });
      }

      const raw = object(await boundedJson(request, action === 'undo' ? 16384 : 65536), BODY_KEYS[action]);
      const schoolId = schoolIdFrom(raw.schoolId);

      if (action === 'undo') {
        const actionId = id(raw.actionId);
        if (typeof raw.undoToken !== 'string' || !raw.undoToken || raw.undoToken.length > MAX_CARD_TOKEN_LENGTH)
          throw new NuniError(422, 'INVALID_INPUT');
        const ctx = await runContext(deps, session, schoolId, signal, credentials);
        const result = await undoAction(actionId, raw.undoToken, ctx, {
          handlers: deps.handlers,
          secret,
          store: deps.store,
          audit: deps.audit,
          catalog: deps.catalog,
        });
        if (result.ok) return jsonResponse(result);
        return jsonResponse({ error: result.code.toUpperCase(), message: result.message }, UNDO_STATUS.get(result.code) ?? 409);
      }

      if (action === 'resume') {
        const confirmations = parseConfirmations(raw.confirmations);
        const ctx = await runContext(deps, session, schoolId, signal, credentials);
        const binding = { userId: ctx.userId, schoolId };
        const state = openRunState(raw.runToken, binding, secret, deps.now());
        return await respond(
          request,
          signal,
          outbound(
            executePlan(state.plan, ctx, { ...executorDeps(), resumeFrom: state, confirmations }),
            binding,
            secret,
            deps.now,
          ),
        );
      }

      // start
      const hasQuestion = Object.hasOwn(raw, 'question');
      if (hasQuestion === Object.hasOwn(raw, 'steps')) throw new NuniError(422, 'INVALID_INPUT');
      if (raw.consent !== undefined && typeof raw.consent !== 'boolean') throw new NuniError(422, 'INVALID_INPUT');
      let question = '';
      let steps: PlanStep[] | undefined;
      if (hasQuestion) {
        question = text(raw.question, 1000);
        if (raw.consent !== true) throw new NuniError(422, 'CONSENT_REQUIRED');
      } else {
        steps = parseSteps(raw.steps);
      }
      const ctx = await runContext(deps, session, schoolId, signal, credentials);
      const binding = { userId: ctx.userId, schoolId };

      let plan: Plan;
      let dropped: PlanDrop[] = [];
      let reply: string | undefined;
      if (steps) {
        plan = { runId: randomUUID(), steps };
      } else {
        const budget = deps.planLimiter.consume(ctx.userId, 'R0');
        if (!budget.allowed) throw new V2Error(429, 'LOCAL_ACCOUNT_LIMIT', Math.max(1, Math.ceil(budget.retryAfterMs / 1000)));
        const planned = await deps.withModelSession(
          () =>
            planFromQuestion({
              question,
              ctx,
              handlers: deps.handlers,
              catalog: deps.catalog,
              complete: deps.model(),
              signal,
            }),
          { deadlineAt: started + RUN_TIMEOUT_MS, signal },
        );
        plan = planned.plan;
        dropped = planned.dropped;
        reply = planned.reply;
      }

      const byId = new Map(deps.catalog.map((entry) => [entry.id, entry] as const));
      const intro: PlannedEvent = {
        type: 'run_planned',
        runId: plan.runId,
        steps: plan.steps.map((step) => {
          const entry = byId.get(step.actionId);
          return {
            stepId: step.stepId,
            actionId: step.actionId,
            title: entry?.title ?? step.actionId,
            risk: entry?.risk ?? 'unknown',
            requiresConfirmation: entry?.requiresConfirmation ?? true,
          };
        }),
        dropped,
        ...(reply !== undefined ? { reply } : {}),
      };
      if (plan.steps.length === 0) return await respond(request, signal, prepend(intro));
      return await respond(
        request,
        signal,
        prepend(intro, outbound(executePlan(plan, ctx, executorDeps()), binding, secret, deps.now)),
      );
    } catch (error) {
      const response = failureResponse(error);
      let errorClass = 'UNEXPECTED';
      if (error instanceof NuniError || error instanceof V2Error) errorClass = error.code;
      else if (error instanceof ExecutionError) errorClass = error.code.toUpperCase();
      console.info(
        JSON.stringify({
          event: 'assistant.run.failed',
          version: 2,
          stage,
          requestId,
          status: response.status,
          errorClass,
          durationMs: Date.now() - started,
        }),
      );
      return response;
    }
  };
}

function defaultDeps(secret: string): AssistantRunDeps {
  const runtime = executionRuntime(secret);
  return {
    catalog: ACTION_CATALOG,
    handlers: runtime.handlers,
    store: runtime.store,
    limiter: runtime.limiter,
    planLimiter: runtime.planLimiter,
    audit: runtime.audit,
    source: (session, schoolId, signal) => createAdapter(session, schoolId, signal),
    model: plannerModel,
    withModelSession: withPlannerSession,
    now: Date.now,
  };
}

const handleDefault = handleAssistantRunWith(defaultDeps);

/** Native callers are admitted only by the dedicated bearer route; web keeps cookie/CSRF checks. */
export function handleAssistantRun(
  request: NextRequest,
  action: string,
  admittedNativeSession?: PlatformSession,
): Promise<Response> {
  return handleDefault(request, action, admittedNativeSession);
}
