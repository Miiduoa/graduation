'use client';

import { createContext, useContext } from 'react';
import type { useAssistantFollowthrough, AssistantFollowthroughScope } from '@/lib/useAssistantFollowthrough';

export const AssistantFollowthroughContext = createContext<ReturnType<typeof useAssistantFollowthrough> | null>(null);

/** Observations never cross an account, session or campus boundary. */
export function useOptionalAssistantFollowthrough(scope: AssistantFollowthroughScope) {
  const value = useContext(AssistantFollowthroughContext);
  const key = JSON.stringify([scope.context, scope.accountId, scope.schoolId]);
  return value?.scopeKey === key ? value : null;
}
