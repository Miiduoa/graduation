import 'server-only';
import { createDefaultAgentAwarenessRuntime } from '@/lib/nuni/agentAwarenessRuntime';
import type { AgentAwarenessBatchResult } from '@/lib/nuni/agentAwarenessService';

export const AGENT_AWARENESS_WORKER_INTERVAL_MS = 30_000;
const BATCH_TIMEOUT_MS = 45_000;
type Batch = (signal: AbortSignal) => Promise<AgentAwarenessBatchResult>;
type State = { stopped: boolean; stop(): void };
const host = globalThis as typeof globalThis & { __agentAwarenessWorker?: State };

/** Started by Node instrumentation, independent of any browser tab or user session. */
export function startAgentAwarenessScheduler(
  env: Record<string, string | undefined> = process.env,
  run?: Batch,
): boolean {
  if (env.CAMPUS_AGENT_AWARENESS_WORKER_ENABLED !== 'true' || host.__agentAwarenessWorker) return false;
  // Fail configuration before registering a scheduler that cannot make progress.
  const batch = run ?? ((service => (signal: AbortSignal) => service.runBatch({ limit: 6, signal }))(
    createDefaultAgentAwarenessRuntime(env).service));
  let timer: ReturnType<typeof setTimeout> | undefined;
  let active: AbortController | undefined;
  const state: State = { stopped: false, stop() {
    state.stopped = true;
    clearTimeout(timer);
    active?.abort(new DOMException('Worker shutting down', 'AbortError'));
    if (host.__agentAwarenessWorker === state) delete host.__agentAwarenessWorker;
  } };
  host.__agentAwarenessWorker = state;
  const tick = async () => {
    if (state.stopped) return;
    const controller = new AbortController();
    active = controller;
    const timeout = setTimeout(() => controller.abort(new DOMException('Worker batch deadline', 'TimeoutError')), BATCH_TIMEOUT_MS);
    timeout.unref?.();
    try {
      const result = await batch(controller.signal);
      if (result.failed || result.deliveryFailed) console.warn('Agent awareness batch needs retry');
    } catch {
      if (!state.stopped) console.warn('Agent awareness background check unavailable');
    } finally {
      clearTimeout(timeout);
      if (active === controller) active = undefined;
      if (!state.stopped) {
        // Schedule only after completion. Multiple server replicas share durable database leases.
        timer = setTimeout(tick, AGENT_AWARENESS_WORKER_INTERVAL_MS);
        timer.unref?.();
      }
    }
  };
  void Promise.resolve().then(tick);
  return true;
}

export function stopAgentAwarenessScheduler(): void { host.__agentAwarenessWorker?.stop(); }
