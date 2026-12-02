import 'server-only';
import { isTronClassPlatformClosurePoolerDatabaseUrl } from './tronClassPlatformClosureDatabase';
import { readTronClassPlatformClosureConfig, runDefaultTronClassPlatformClosureBatch } from './tronClassPlatformClosure';

export const TRONCLASS_CLOSURE_INTERVAL_MS = 60 * 60_000;
/** Must exceed Neon Free autosuspend (5 minutes, cannot be disabled). */
export const TRONCLASS_CLOSURE_INTERVAL_MIN_MS = 5 * 60_000 + 1;
export const TRONCLASS_CLOSURE_CATCH_UP_STALE_MS = 10 * 60_000;
export const TRONCLASS_CLOSURE_CATCH_UP_TIMEOUT_MS = 15_000;
/** Scheduled ticks wait this long for the other machine's session lock. */
export const TRONCLASS_CLOSURE_PEER_LOCK_WAIT_MS = 10_000;
const JITTER_MS = 5_000;
const FIRST_BATCH_WAIT_MS = 3_000;

type ClosureBatchRun = (lockWaitMs?: number) => Promise<unknown>;
type SchedulerState = {
  lastSuccessfulBatchAt?: number;
  firstBatch?: Promise<void>;
  inFlight?: Promise<boolean>;
  run?: ClosureBatchRun;
  intervalMs?: number;
  started?: boolean;
};

// Next.js instrumentation and route handlers can load separate module instances.
const processState = globalThis as typeof globalThis & {
  __tronClassPlatformClosureScheduler?: SchedulerState;
};

export function readTronClassClosureIntervalMs(
  env: Record<string, string | undefined> = process.env,
): number {
  const raw = env.TRONCLASS_CLOSURE_INTERVAL_MS?.trim();
  if (!raw) return TRONCLASS_CLOSURE_INTERVAL_MS;
  if (!/^[1-9]\d{0,11}$/.test(raw)) return TRONCLASS_CLOSURE_INTERVAL_MS;
  const parsed = Number(raw);
  if (!Number.isSafeInteger(parsed)) return TRONCLASS_CLOSURE_INTERVAL_MS;
  return Math.max(TRONCLASS_CLOSURE_INTERVAL_MIN_MS, parsed);
}

export function tronClassClosureFreshnessWindowMs(
  intervalMs: number = TRONCLASS_CLOSURE_INTERVAL_MS,
): number {
  const interval = Number.isSafeInteger(intervalMs) && intervalMs >= TRONCLASS_CLOSURE_INTERVAL_MIN_MS
    ? intervalMs : TRONCLASS_CLOSURE_INTERVAL_MS;
  // Ready while the last success is at most 2× the poll interval old, so hourly
  // batches keep the app ready. Deletion residual is still at most one interval
  // (~60 minutes at the default); connect-time catch-up can drain sooner.
  return interval * 2;
}

export function isTronClassPlatformClosureSchedulerReady(): boolean {
  const state = processState.__tronClassPlatformClosureScheduler;
  const last = state?.lastSuccessfulBatchAt;
  if (!state || last === undefined) return false;
  const age = Date.now() - last;
  return age >= 0 && age <= tronClassClosureFreshnessWindowMs(state.intervalMs);
}

export async function waitForTronClassPlatformClosureFirstBatch(): Promise<void> {
  const firstBatch = processState.__tronClassPlatformClosureScheduler?.firstBatch;
  if (!firstBatch) return;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      firstBatch,
      new Promise<void>(resolve => { timer = setTimeout(resolve, FIRST_BATCH_WAIT_MS); }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

function hasFailedEvents(result: unknown): boolean {
  if (!result || typeof result !== 'object' || !('failed' in result)) return false;
  const pending = (value: unknown) => typeof value !== 'number' || !Number.isFinite(value) || value !== 0;
  const { failed, retrying } = result as { failed: unknown; retrying?: unknown };
  return pending(failed) || ('retrying' in result && pending(retrying));
}

function isSkippedBatch(result: unknown): boolean {
  return !!result && typeof result === 'object' && 'skipped' in result &&
    (result as { skipped: unknown }).skipped === true;
}

function defaultBatchRun(
  env: Record<string, string | undefined>,
): ClosureBatchRun {
  return (lockWaitMs = 0) => runDefaultTronClassPlatformClosureBatch(env, { lockWaitMs });
}

function schedulerState(): SchedulerState {
  return processState.__tronClassPlatformClosureScheduler
    ?? (processState.__tronClassPlatformClosureScheduler = {});
}

function enqueueBatch(state: SchedulerState, lockWaitMs = 0): Promise<boolean> {
  if (state.inFlight) return state.inFlight;
  const run = state.run ?? defaultBatchRun(process.env);
  const work = (async () => {
    try {
      // A batch that left any closure event for retry is not a success: new
      // platform bindings stay closed until cleanup actually completes again.
      // The default batch already logs the generalized failure.
      const result = await run(lockWaitMs);
      if (isSkippedBatch(result) || hasFailedEvents(result)) return false;
      state.lastSuccessfulBatchAt = Date.now();
      return true;
    } catch {
      console.warn('TronClass platform account cleanup failed');
      return false;
    }
  })();
  state.inFlight = work;
  void work.finally(() => { if (state.inFlight === work) delete state.inFlight; });
  return work;
}

export async function ensureTronClassPlatformClosureCatchUp(
  env: Record<string, string | undefined> = process.env,
  run?: ClosureBatchRun,
): Promise<boolean> {
  if (!readTronClassPlatformClosureConfig(env)) return false;
  const state = schedulerState();
  if (!state.run) state.run = run ?? defaultBatchRun(env);
  if (state.intervalMs === undefined) state.intervalMs = readTronClassClosureIntervalMs(env);
  const last = state.lastSuccessfulBatchAt;
  if (last !== undefined) {
    const age = Date.now() - last;
    if (age >= 0 && age <= TRONCLASS_CLOSURE_CATCH_UP_STALE_MS) return true;
  }
  const work = enqueueBatch(state, TRONCLASS_CLOSURE_CATCH_UP_TIMEOUT_MS);
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const timedOut = await Promise.race([
      work.then(() => false as const),
      new Promise<true>(resolve => {
        timer = setTimeout(() => resolve(true), TRONCLASS_CLOSURE_CATCH_UP_TIMEOUT_MS);
        timer.unref();
      }),
    ]);
    if (timedOut) return false;
    return await work;
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

export function startTronClassPlatformClosureScheduler(
  env: Record<string, string | undefined> = process.env,
  run: ClosureBatchRun = defaultBatchRun(env),
) {
  const existing = processState.__tronClassPlatformClosureScheduler;
  if (existing?.started) {
    console.info('TronClass platform closure scheduler skipped: already started');
    return false;
  }
  if (!readTronClassPlatformClosureConfig(env)) {
    if (env.TRONCLASS_PLATFORM_CLOSURE_WORKER_ENABLED === 'true') {
      const databaseUrl = env.TRONCLASS_PLATFORM_CLOSURE_DATABASE_URL?.trim();
      console.warn(databaseUrl && isTronClassPlatformClosurePoolerDatabaseUrl(databaseUrl)
        ? 'TronClass platform account cleanup requires a direct database host'
        : 'TronClass platform account cleanup configuration is invalid');
    } else {
      console.info('TronClass platform closure scheduler skipped: worker is not configured');
    }
    return false;
  }
  const state = existing ?? {};
  const intervalMs = readTronClassClosureIntervalMs(env);
  state.started = true;
  state.run = run;
  state.intervalMs = intervalMs;
  processState.__tronClassPlatformClosureScheduler = state;
  let firstBatchDone!: () => void;
  state.firstBatch = new Promise<void>(resolve => { firstBatchDone = resolve; })
    .finally(() => { delete state.firstBatch; });
  const schedule = (first = false) => {
    const timer = setTimeout(async () => {
      try { await enqueueBatch(state, TRONCLASS_CLOSURE_PEER_LOCK_WAIT_MS); } finally {
        if (first) firstBatchDone();
        schedule();
      }
      // The first batch runs at once so a cold start can open bindings within
      // the short first-batch wait; later batches are spread by jitter.
    }, first ? 0 : intervalMs + Math.floor(Math.random() * JITTER_MS));
    timer.unref();
  };
  schedule(true);
  console.info('TronClass platform closure scheduler started');
  return true;
}
