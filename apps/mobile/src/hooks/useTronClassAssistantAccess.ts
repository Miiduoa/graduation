import { useMemo } from 'react';
import { useNativeTronClassAccess } from './useNativeTronClassAccess';
import { isTronClassDataFetchEnabled } from '../services/tronClassDataEnabled';
import { readTronClassCoursework, shareTronClassSync } from '../services/tronClassCourseworkStore';
import { tronClassAssistantConnection, type TronClassAssistantConnection } from '../services/tronClassAssistantAnswer';
import type { TronClassSnapshot } from '../services/tronClassIntegrationTypes';

export type TronClassAssistantAccess = {
  /** `platform:<platformAccountId>` or `firebase:<uid>`, resolved like every other TronClass screen. */
  owner: string;
  /** The connection last published on the device (by any screen); never a network call. */
  connection: () => TronClassAssistantConnection;
  /** The fresh all-course snapshot in memory, or one status check and school read; null if unavailable. */
  read: () => Promise<TronClassSnapshot | null>;
};

/**
 * The assistant's view of the student's 靜宜玩課雲 coursework. It shares the
 * owner, connection and in-memory snapshot of `useTronClassCoursework`, but
 * opening the assistant contacts nothing: the binding is checked and the school
 * read only when the student sends a TronClass question.
 */
export function useTronClassAssistantAccess(): TronClassAssistantAccess | null {
  const enabled = isTronClassDataFetchEnabled();
  const { access, owner } = useNativeTronClassAccess();
  const client = enabled ? access?.client ?? null : null;
  return useMemo(() => client ? {
    owner,
    connection: () => tronClassAssistantConnection(readTronClassCoursework(owner).connection),
    read: async () => {
      if (!client.isCurrent()) return null;
      const stored = readTronClassCoursework(owner).snapshot;
      if (stored) return stored;
      try {
        // Publishes the connection (and any remembered-login reconnect) to the shared store.
        const connection = await client.status();
        const revision = connection.revision;
        if (!client.isCurrent() || tronClassAssistantConnection(connection) !== 'connected' || !revision) return null;
        // Joins a read already in flight for this binding; the result is shared with Today and the calendar.
        const snapshot = await shareTronClassSync(owner, revision, () => client.sync(revision));
        return client.isCurrent() ? snapshot : null;
      } catch {
        return null;
      }
    },
  } : null, [client, owner]);
}
