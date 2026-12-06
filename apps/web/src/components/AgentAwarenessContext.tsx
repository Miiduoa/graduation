'use client';

import { createContext, useContext } from 'react';
import { agentAwarenessScopeKey, type AgentAwarenessScope } from '@/lib/agentAwarenessClient';
import type { AgentAwarenessState } from '@/lib/useAgentAwareness';

export const AgentAwarenessContext = createContext<AgentAwarenessState | null>(null);

export function useOptionalAgentAwareness(scope: AgentAwarenessScope | null): AgentAwarenessState | null {
  const value = useContext(AgentAwarenessContext);
  return scope && value?.scopeKey === agentAwarenessScopeKey(scope) ? value : null;
}
