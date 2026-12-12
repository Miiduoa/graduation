import {
  parseAgentAwarenessMutation,
  type AgentAwarenessMutation,
  type AgentAwarenessSnapshot,
} from '@campus/shared/src/agentAwareness';
import { NuniError } from '@campus/shared/src/nuni';
import {
  AgentAwarenessResultUnknownError,
  isAgentAwarenessScope,
  readAgentAwareness,
  updateAgentAwareness,
  type AgentAwarenessScope,
} from './agentAwarenessClient';

export type AgentAwarenessWriteReadback =
  | { status: 'confirmed'; snapshot: AgentAwarenessSnapshot }
  | {
      status: 'unconfirmed';
      latest: AgentAwarenessSnapshot | null;
      writeError: unknown;
      readError?: unknown;
    };

/**
 * Send exactly one mutation. A failed response may still mean the server wrote
 * it, so the only follow-up is a scoped read. Even matching values/revisions do
 * not identify our mutation: another device may have written the same value.
 * Callers may show `latest`, but must keep the operation unconfirmed and must
 * not replay the mutation or announce success from that read.
 */
export async function writeAgentAwarenessWithReadback(
  scope: AgentAwarenessScope,
  input: AgentAwarenessMutation,
  signal?: AbortSignal,
): Promise<AgentAwarenessWriteReadback> {
  signal?.throwIfAborted();
  const mutation = parseAgentAwarenessMutation(input);
  if (!isAgentAwarenessScope(scope) || mutation.schoolId !== scope.schoolId) {
    throw new NuniError(400, 'INVALID_REQUEST');
  }
  try {
    const snapshot = await updateAgentAwareness(scope, mutation, signal);
    signal?.throwIfAborted();
    return { status: 'confirmed', snapshot };
  } catch (writeError) {
    signal?.throwIfAborted();
    // Rejections and changed sessions stay rejected. A 4xx cannot authorize a
    // follow-up private read; only a lost or invalid response can be reconciled.
    if (writeError instanceof NuniError && writeError.status >= 400 && writeError.status < 500) {
      return { status: 'unconfirmed', latest: null, writeError };
    }
    // The client already performed its one scoped readback.
    if (writeError instanceof AgentAwarenessResultUnknownError) {
      return {
        status: 'unconfirmed',
        latest: writeError.latest,
        writeError: writeError.writeError,
        ...(writeError.readError !== undefined ? { readError: writeError.readError } : {}),
      };
    }
    try {
      const latest = await readAgentAwareness(scope, signal);
      signal?.throwIfAborted();
      return { status: 'unconfirmed', latest, writeError };
    } catch (readError) {
      signal?.throwIfAborted();
      return { status: 'unconfirmed', latest: null, writeError, readError };
    }
  }
}
