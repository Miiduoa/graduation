'use client';

import { useMemo } from 'react';
import { useNuniSession } from '@/features/nuni/Session';
import { TronClassAgentAccess } from '@/features/tronclass/TronClassAgentAccess';
import { createTronClassAgentClient } from '@/lib/tronClassAgentClient';

/**
 * The assistant reads TronClass courses only after this per-connection grant.
 * Settings shows the same switch as the TronClass page, so people can find it
 * where the assistant points them. Nothing is turned on here by default.
 */
export function TronClassAssistantAccess() {
  const auth = useNuniSession();
  const context = auth.session?.context;
  const accountId = auth.session?.platformAccountId;
  const client = useMemo(
    () => (context ? createTronClassAgentClient({ kind: 'platform', context }) : null),
    [context],
  );
  if (auth.loading || auth.pendingLogout || auth.error || !client || !accountId) return null;
  return (
    <div id="tronclass-assistant-access">
      <TronClassAgentAccess key={`${accountId}:${context}`} client={client} />
    </div>
  );
}
