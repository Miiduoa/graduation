import { createContext, useContext } from 'react';
import type { AgentPerceptionValue } from '../services/agentPerception/types';

export type { AgentPerceptionValue } from '../services/agentPerception/types';

/**
 * The "nuni 注意到" context. The provider that fills it is AgentPerceptionProvider in
 * ./agentPerception.tsx; components and the notification tap bridge import the hooks from here.
 */
export const AgentPerceptionContext = createContext<AgentPerceptionValue | null>(null);
AgentPerceptionContext.displayName = 'AgentPerceptionContext';

/** Null where the provider is not mounted, so surfaces that can live without it keep working. */
export function useOptionalAgentPerception(): AgentPerceptionValue | null {
  return useContext(AgentPerceptionContext);
}

/** For surfaces that only exist under the provider. Throws outside it. */
export function useAgentPerception(): AgentPerceptionValue {
  const value = useContext(AgentPerceptionContext);
  if (!value) throw new Error('useAgentPerception must be used inside AgentPerceptionProvider');
  return value;
}
