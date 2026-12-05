import { resolveAgentAwarenessStore, enqueueSqlAgentAwarenessNotification } from './agentAwarenessStore';
import { createAgentAwarenessService } from './agentAwarenessService';
import { createAgentAwarenessSourceCollector } from './agentAwarenessSources';

/** Both the BFF and the long-lived Node worker use the same persistent account domain. */
export function createDefaultAgentAwarenessRuntime(env: Record<string, string | undefined> = process.env) {
  const store = resolveAgentAwarenessStore(env);
  const readSources = createAgentAwarenessSourceCollector({ database: store.database });
  return { store, service: createAgentAwarenessService({ store, readSources,
    // The existing external-delivery host must install the fresh-source guard
    // before this bridge is activated. Source checking and the account inbox
    // remain usable without claiming that an external notification was sent.
    ...(env.CAMPUS_AGENT_AWARENESS_NOTIFICATION_BRIDGE_ENABLED === 'true'
      ? { enqueueNotification: enqueueSqlAgentAwarenessNotification } : {}) }) };
}
export type AgentAwarenessRuntime = ReturnType<typeof createDefaultAgentAwarenessRuntime>;
let runtime: AgentAwarenessRuntime | undefined;
export function agentAwarenessRuntime(): AgentAwarenessRuntime {
  return runtime ??= createDefaultAgentAwarenessRuntime();
}
