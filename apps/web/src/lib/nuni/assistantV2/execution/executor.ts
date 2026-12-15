if (typeof window !== 'undefined') throw new Error('Server only');

import { ACTION_CATALOG, isActionFlagOn } from '../registry';
import type { ActionDefinition } from '../registry';
import type { AuditInput, AuditOutcome, AuditSink } from './audit';
import { hashArgs, issueConfirmation, issueUndoToken, verifyConfirmation, verifyUndoToken } from './confirmation';
import { deriveIdempotencyKey } from './idempotency';
import type { IdempotencyStore } from './idempotency';
import type { RateLimiter } from './rateLimit';
import { ExecutionError } from './types';
import type {
  ActionHandler,
  ConfirmationPreview,
  ExecuteOutcome,
  JsonObject,
  Plan,
  PlanStep,
  ProgressEvent,
  RunContext,
  RunState,
} from './types';

export const AGENT_MASTER_FLAG = 'CAMPUS_ASSISTANT_AGENT_ENABLED';
export const MAX_PLAN_STEPS = 12;
export const DEFAULT_STEP_TIMEOUT_MS = 20_000;

const STEP_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
const CODE_PATTERN = /^[A-Za-z][A-Za-z0-9_]{0,63}$/;

/** Only the literal string 'true' turns the master flag on. */
export function isAgentEnabled(env: Readonly<Record<string, string | undefined>>): boolean {
  return env[AGENT_MASTER_FLAG] === 'true';
}

export type ExecutorDeps = {
  handlers: ReadonlyMap<string, ActionHandler>;
  /** Signs confirmation and undo tokens. */
  secret: string;
  store: IdempotencyStore;
  limiter: Pick<RateLimiter, 'check' | 'consume'>;
  audit: AuditSink;
  /** User-submitted confirmation tokens by stepId. The only way a step can be confirmed. */
  confirmations?: Readonly<Record<string, string>>;
  resumeFrom?: RunState;
  signal?: AbortSignal;
  /** Defaults to ACTION_CATALOG. */
  catalog?: readonly ActionDefinition[];
  /** Defaults to 20 seconds. */
  stepTimeoutMs?: number;
};

type StepVerdict = 'next' | 'stop';
type StepGenerator = AsyncGenerator<ProgressEvent, StepVerdict, undefined>;

type StepScope = {
  ctx: RunContext;
  deps: ExecutorDeps;
  state: RunState;
  byId: ReadonlyMap<string, ActionDefinition>;
  timeoutMs: number;
  snapshot: () => RunState;
  signal: AbortSignal | undefined;
};

function hasOwn(target: object, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(target, key);
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function cloneArgs(args: JsonObject): JsonObject {
  return JSON.parse(JSON.stringify(args)) as JsonObject;
}

/** Runs the handler's own validator. The parsed value is what gets hashed, previewed and executed. */
function parseStepArgs(handler: ActionHandler, raw: JsonObject): JsonObject {
  if (handler.parseArgs === undefined) return cloneArgs(raw);
  const parsed: unknown = handler.parseArgs(cloneArgs(raw));
  if (!isPlainObject(parsed)) {
    throw new ExecutionError({ code: 'invalid_args', message: '步驟參數不正確' });
  }
  return cloneArgs(parsed as JsonObject);
}

function validatePlan(plan: Plan): string | undefined {
  if (!isPlainObject(plan) || typeof plan.runId !== 'string' || !STEP_ID_PATTERN.test(plan.runId)) {
    return '執行編號格式不正確';
  }
  if (!Array.isArray(plan.steps)) return '計畫缺少步驟清單';
  if (plan.steps.length > MAX_PLAN_STEPS) return `計畫最多只能有 ${MAX_PLAN_STEPS} 個步驟`;
  const seen = new Set<string>();
  for (const step of plan.steps) {
    if (!isPlainObject(step) || typeof step.stepId !== 'string' || !STEP_ID_PATTERN.test(step.stepId)) {
      return '步驟編號格式不正確';
    }
    if (seen.has(step.stepId)) return '步驟編號重複';
    if (typeof step.actionId !== 'string' || step.actionId.length === 0) return '步驟缺少動作';
    if (!isPlainObject(step.args)) return '步驟參數格式不正確';
    if (step.dependsOn !== undefined && !Array.isArray(step.dependsOn)) return '步驟相依設定不正確';
    for (const dependency of step.dependsOn ?? []) {
      if (typeof dependency !== 'string' || !seen.has(dependency)) return '步驟只能相依於前面的步驟';
    }
    seen.add(step.stepId);
  }
  return undefined;
}

async function safeRecord(sink: AuditSink, input: AuditInput): Promise<void> {
  try {
    await sink.record(input);
  } catch {
    // Best effort: a failing audit sink must not turn a finished write into a failed run.
  }
}

function classifyError(error: unknown): { code: string; message: string; retryable: boolean } {
  if (error instanceof ExecutionError) {
    return {
      code: CODE_PATTERN.test(error.code) ? error.code : 'handler_error',
      message: error.message.slice(0, 200) || '動作執行失敗',
      retryable: error.retryable,
    };
  }
  // Raw error text may carry sensitive data; never forward it.
  return { code: 'handler_error', message: '動作執行失敗', retryable: false };
}

function defaultPreview(action: ActionDefinition): ConfirmationPreview {
  return {
    title: action.title,
    effect: `將執行「${action.title}」。`,
    details: [],
    tone: 'neutral',
  };
}

async function runWithTimeout<T>(
  run: (signal: AbortSignal) => Promise<T>,
  parent: AbortSignal | undefined,
  timeoutMs: number,
  retryableOnTimeout: boolean,
): Promise<T> {
  const aborted = () => new ExecutionError({ code: 'aborted', message: '已取消執行', retryable: true });
  if (parent?.aborted) throw aborted();
  const controller = new AbortController();
  const handles: { timer?: ReturnType<typeof setTimeout>; onAbort?: () => void } = {};
  const interrupted = new Promise<never>((_resolve, reject) => {
    handles.timer = setTimeout(() => {
      reject(new ExecutionError({ code: 'timeout', message: '動作逾時未完成', retryable: retryableOnTimeout }));
      controller.abort();
    }, timeoutMs);
    handles.onAbort = () => {
      reject(aborted());
      controller.abort();
    };
    parent?.addEventListener('abort', handles.onAbort, { once: true });
  });
  try {
    return await Promise.race([run(controller.signal), interrupted]);
  } finally {
    if (handles.timer !== undefined) clearTimeout(handles.timer);
    if (handles.onAbort) parent?.removeEventListener('abort', handles.onAbort);
  }
}

async function* executeStep(scope: StepScope, step: PlanStep, index: number): StepGenerator {
  const { ctx, deps, state } = scope;
  const runId = state.runId;
  const action = scope.byId.get(step.actionId);
  let argsHash = hashArgs(step.args);
  const startedAt = ctx.now();
  let confirmed = false;

  const record = (outcome: AuditOutcome, errorCode?: string): Promise<void> =>
    safeRecord(deps.audit, {
      userId: ctx.userId,
      runId,
      stepId: step.stepId,
      actionId: step.actionId,
      risk: action?.risk ?? 'unknown',
      outcome,
      argsHash,
      confirmed,
      durationMs: ctx.now() - startedAt,
      ...(errorCode !== undefined ? { errorCode } : {}),
    });

  async function* fail(
    code: string,
    message: string,
    retryable: boolean,
    outcome: 'denied' | 'failed',
  ): StepGenerator {
    await record(outcome, code);
    yield {
      type: 'step_failed',
      runId,
      stepId: step.stepId,
      actionId: step.actionId,
      code,
      message,
      retryable,
    };
    yield { type: 'run_failed', runId, code, message, state: scope.snapshot() };
    return 'stop';
  }

  yield { type: 'step_started', runId, stepId: step.stepId, actionId: step.actionId };

  if (!isAgentEnabled(ctx.env)) {
    return yield* fail('flag_off', '助理代理功能目前未開啟', false, 'denied');
  }
  if (!action) return yield* fail('unknown_action', '找不到這個動作', false, 'denied');
  if (action.status !== 'agent') {
    return yield* fail('action_unavailable', '這個動作目前不開放由助理執行', false, 'denied');
  }
  const handler = deps.handlers.get(action.id);
  if (!handler) return yield* fail('handler_missing', '這個動作尚未接上執行程式', false, 'denied');
  if (!isActionFlagOn(action, ctx.env)) {
    return yield* fail('flag_off', '這個動作的功能尚未開啟', false, 'denied');
  }
  if (!ctx.roles.some((role) => action.roles.includes(role))) {
    return yield* fail('role_denied', '你的身分無法使用這個動作', false, 'denied');
  }
  for (const dependency of step.dependsOn ?? []) {
    if (!hasOwn(state.completed, dependency)) {
      return yield* fail('dependency_unmet', '前面的步驟尚未完成', false, 'denied');
    }
  }

  // Parse before any preview, confirmation or execution; only the parsed value is trusted.
  let args: JsonObject;
  try {
    args = parseStepArgs(handler, step.args);
  } catch (error) {
    const message =
      error instanceof ExecutionError && error.code === 'invalid_args' && error.message
        ? error.message.slice(0, 200)
        : '步驟參數不正確';
    return yield* fail('invalid_args', message, false, 'denied');
  }
  argsHash = hashArgs(args);

  // Non-consuming gate first, so a step waiting for confirmation spends no budget.
  const gate = deps.limiter.check(ctx.userId, action.risk, action.id);
  if (!gate.allowed) {
    return yield* fail('rate_limited', '操作太頻繁，請稍後再試', true, 'denied');
  }

  if (action.requiresConfirmation) {
    const token =
      deps.confirmations !== undefined && hasOwn(deps.confirmations, step.stepId)
        ? deps.confirmations[step.stepId]
        : undefined;
    if (token === undefined) {
      if (handler.preview === undefined && (action.risk === 'R2' || action.risk === 'R3')) {
        return yield* fail('missing_preview', '此動作缺少確認預覽，已停止', false, 'denied');
      }
      let preview: ConfirmationPreview;
      try {
        preview = handler.preview ? await handler.preview(cloneArgs(args), ctx) : defaultPreview(action);
      } catch {
        return yield* fail('preview_failed', '無法產生確認預覽', true, 'failed');
      }
      const card = {
        runId,
        stepId: step.stepId,
        actionId: action.id,
        risk: action.risk,
        preview: { ...preview, tone: action.risk === 'R3' ? ('caution' as const) : preview.tone },
        token: issueConfirmation(
          {
            userId: ctx.userId,
            runId,
            stepId: step.stepId,
            actionId: action.id,
            argsHash,
            issuedAt: ctx.now(),
          },
          deps.secret,
        ),
      };
      await record('pending');
      yield { type: 'step_needs_confirmation', runId, stepId: step.stepId, card };
      yield { type: 'run_paused', runId, cursor: index, state: scope.snapshot() };
      return 'stop';
    }
    const verdict = verifyConfirmation(
      token,
      { userId: ctx.userId, runId, stepId: step.stepId, actionId: action.id, argsHash },
      deps.secret,
      ctx.now(),
    );
    if (!verdict.ok) {
      return yield* fail(
        `confirmation_${verdict.error}`,
        verdict.error === 'expired' ? '確認已逾時，請重新確認' : '確認內容無效，已停止',
        verdict.error === 'expired',
        'denied',
      );
    }
    confirmed = true;
  }

  const key = deriveIdempotencyKey(action.idempotency, {
    userId: ctx.userId,
    actionId: action.id,
    argsHash,
    runId,
    stepId: step.stepId,
  });
  if (key !== undefined) {
    let hit;
    try {
      hit = await deps.store.get(key);
    } catch {
      return yield* fail('idempotency_unavailable', '暫時無法確認是否已執行，已停止', true, 'failed');
    }
    if (hit) {
      state.completed[step.stepId] = hit.result;
      state.cursor = index + 1;
      await record('replay');
      yield {
        type: 'step_replayed',
        runId,
        stepId: step.stepId,
        actionId: action.id,
        result: hit.result,
        ...(hit.undoToken !== undefined ? { undoToken: hit.undoToken } : {}),
      };
      return 'next';
    }
  }

  const spend = deps.limiter.consume(ctx.userId, action.risk, action.id);
  if (!spend.allowed) return yield* fail('rate_limited', '操作太頻繁，請稍後再試', true, 'denied');

  let outcome: ExecuteOutcome;
  try {
    outcome = await runWithTimeout(
      (signal) => handler.execute(cloneArgs(args), ctx, { idempotencyKey: key, signal }),
      scope.signal,
      scope.timeoutMs,
      action.risk === 'R0' || key !== undefined,
    );
  } catch (error) {
    const failure = classifyError(error);
    return yield* fail(failure.code, failure.message, failure.retryable, 'failed');
  }

  const undoToken =
    outcome.undoToken !== undefined && action.undo.kind === 'inverse'
      ? issueUndoToken(
          {
            userId: ctx.userId,
            actionId: action.id,
            runId,
            stepId: step.stepId,
            argsHash,
            inner: outcome.undoToken,
            issuedAt: ctx.now(),
          },
          deps.secret,
        )
      : undefined;

  if (key !== undefined) {
    try {
      await deps.store.set(key, { result: outcome.result, ...(undoToken !== undefined ? { undoToken } : {}) });
    } catch {
      // The write already happened; run state still records it as completed.
    }
  }
  state.completed[step.stepId] = outcome.result;
  state.cursor = index + 1;
  await record('ok');
  yield {
    type: 'step_succeeded',
    runId,
    stepId: step.stepId,
    actionId: action.id,
    result: outcome.result,
    ...(undoToken !== undefined ? { undoToken } : {}),
  };
  return 'next';
}

/**
 * Executes a plan one step at a time. The model only proposes plans; confirmation, flags,
 * roles, rate limits, idempotency and audit are all decided here, deterministically.
 * Pausing for confirmation or failing yields a serializable RunState that can be resumed.
 */
export async function* executePlan(
  plan: Plan,
  ctx: RunContext,
  deps: ExecutorDeps,
): AsyncGenerator<ProgressEvent, void, undefined> {
  const state: RunState = { runId: plan.runId, plan, cursor: 0, completed: {} };
  const snapshot = (): RunState => ({
    runId: state.runId,
    plan: state.plan,
    cursor: state.cursor,
    completed: { ...state.completed },
  });
  const stop = (code: string, message: string): ProgressEvent => ({
    type: 'run_failed',
    runId: plan.runId,
    code,
    message,
    state: snapshot(),
  });

  const invalid = validatePlan(plan);
  if (invalid !== undefined) {
    yield stop('invalid_plan', invalid);
    return;
  }
  if (!deps.secret) {
    yield stop('misconfigured', '伺服器設定不完整');
    return;
  }
  if (!isAgentEnabled(ctx.env)) {
    yield stop('agent_disabled', '助理代理功能目前未開啟');
    return;
  }

  const prior = deps.resumeFrom;
  if (prior !== undefined) {
    if (
      prior.runId !== plan.runId ||
      !isPlainObject(prior.completed) ||
      hashArgs(prior.plan) !== hashArgs(plan)
    ) {
      yield stop('resume_mismatch', '無法接續這個執行紀錄');
      return;
    }
    // The plan passed in is authoritative; only carry over results for known steps.
    for (const step of plan.steps) {
      if (hasOwn(prior.completed, step.stepId)) state.completed[step.stepId] = prior.completed[step.stepId];
    }
  }

  yield { type: 'run_started', runId: plan.runId, totalSteps: plan.steps.length, resumed: prior !== undefined };

  const catalog = deps.catalog ?? ACTION_CATALOG;
  const scope: StepScope = {
    ctx,
    deps,
    state,
    byId: new Map(catalog.map((action) => [action.id, action] as const)),
    timeoutMs: deps.stepTimeoutMs ?? DEFAULT_STEP_TIMEOUT_MS,
    snapshot,
    signal: deps.signal ?? ctx.signal,
  };

  for (const [index, step] of plan.steps.entries()) {
    if (hasOwn(state.completed, step.stepId)) continue;
    state.cursor = index;
    if (scope.signal?.aborted) {
      yield stop('aborted', '已取消執行');
      return;
    }
    const verdict = yield* executeStep(scope, step, index);
    if (verdict === 'stop') return;
  }

  state.cursor = plan.steps.length;
  yield { type: 'run_finished', runId: plan.runId, completed: Object.keys(state.completed).length };
}

export type UndoDeps = {
  handlers: ReadonlyMap<string, ActionHandler>;
  secret: string;
  store: IdempotencyStore;
  audit: AuditSink;
  catalog?: readonly ActionDefinition[];
};

export type UndoResult =
  | { ok: true; replayed: boolean }
  | { ok: false; code: string; message: string };

/**
 * Reverses a completed action inside its undo window using the same handler family.
 * Deliberately not gated by feature flags: switching a flag off must never block undoing.
 * Undoing twice with the same token is a no-op (replayed).
 */
export async function undoAction(
  actionId: string,
  undoToken: string,
  ctx: RunContext,
  deps: UndoDeps,
): Promise<UndoResult> {
  const startedAt = ctx.now();
  const action = (deps.catalog ?? ACTION_CATALOG).find((candidate) => candidate.id === actionId);
  let runId = 'undo';
  let stepId = 'undo';
  let argsHash = hashArgs(null);

  const audit = (outcome: AuditOutcome, errorCode?: string) =>
    safeRecord(deps.audit, {
      userId: ctx.userId,
      runId,
      stepId,
      actionId,
      risk: action?.risk ?? 'unknown',
      outcome,
      argsHash,
      confirmed: false,
      durationMs: ctx.now() - startedAt,
      ...(errorCode !== undefined ? { errorCode } : {}),
    });
  const refuse = async (code: string, message: string): Promise<UndoResult> => {
    await audit('denied', code);
    return { ok: false, code, message };
  };

  const handler = deps.handlers.get(actionId);
  if (!action || action.undo.kind !== 'inverse' || !handler?.undo) {
    return refuse('undo_unsupported', '這個動作無法復原');
  }
  if (!ctx.roles.some((role) => action.roles.includes(role))) {
    return refuse('role_denied', '你的身分無法使用這個動作');
  }
  const claims = verifyUndoToken(undoToken, { userId: ctx.userId, actionId }, deps.secret);
  if (!claims.ok) return refuse('undo_token_invalid', '復原憑證無效');
  runId = claims.runId;
  stepId = claims.stepId;
  argsHash = claims.argsHash;

  if (ctx.now() - claims.issuedAt > action.undo.windowMinutes * 60_000) {
    return refuse('undo_expired', '已超過可復原的時間');
  }

  const undoKey = `undo:${hashArgs(undoToken)}`;
  try {
    if (await deps.store.get(undoKey)) {
      await audit('replay');
      return { ok: true, replayed: true };
    }
  } catch {
    return refuse('idempotency_unavailable', '暫時無法確認是否已復原');
  }

  try {
    await handler.undo(claims.inner, ctx);
  } catch (error) {
    const failure = classifyError(error);
    await audit('failed', failure.code);
    return { ok: false, code: 'undo_failed', message: failure.message };
  }
  try {
    await deps.store.set(undoKey, { result: true });
  } catch {
    // Already undone; the handler's own idempotency covers a repeat.
  }
  await audit('undone');
  return { ok: true, replayed: false };
}
