import { useMemo } from 'react';
import { useNativeTronClassAccess } from './useNativeTronClassAccess';
import { isTronClassDataFetchEnabled } from '../services/tronClassDataEnabled';
import {
  readTronClassAnnouncements,
  readTronClassCoursework,
  shareTronClassAnnouncements,
  shareTronClassSync,
} from '../services/tronClassCourseworkStore';
import { tronClassAssistantConnection, type TronClassAssistantConnection } from '../services/tronClassAssistantAnswer';
import type { NativeTronClassClient } from '../services/tronClassIntegration';
import type { TronClassAnnouncementDigest, TronClassSnapshot } from '../services/tronClassIntegrationTypes';

export type TronClassAssistantAccess = {
  /** `platform:<platformAccountId>` or `firebase:<uid>`, resolved like every other TronClass screen. */
  owner: string;
  /** The connection last published on the device (by any screen); never a network call. */
  connection: () => TronClassAssistantConnection;
  /** The fresh all-course snapshot in memory, or one status check and school read; null if unavailable. */
  read: () => Promise<TronClassSnapshot | null>;
  /** The fresh announcement digest in memory, or one status check and school read; null if unavailable. */
  readAnnouncements: () => Promise<TronClassAnnouncementDigest | null>;
};

/** Checks the binding (publishing it, and any remembered-login reconnect), then runs one shared read. */
async function readLive<T>(client: NativeTronClassClient, stored: () => T | null,
  start: (revision: string) => Promise<T>): Promise<T | null> {
  if (!client.isCurrent()) return null;
  const current = stored();
  if (current) return current;
  try {
    const connection = await client.status();
    const revision = connection.revision;
    if (!client.isCurrent() || tronClassAssistantConnection(connection) !== 'connected' || !revision) return null;
    const value = await start(revision);
    return client.isCurrent() ? value : null;
  } catch {
    return null;
  }
}

/**
 * The assistant's view of the student's 靜宜玩課雲 coursework and announcements.
 * It shares the owner, connection and in-memory data of the Today and calendar
 * views, but opening the assistant contacts nothing: the binding is checked
 * and the school read only when the student sends a TronClass question.
 */
export function useTronClassAssistantAccess(): TronClassAssistantAccess | null {
  const enabled = isTronClassDataFetchEnabled('student-workspace');
  const { access, owner } = useNativeTronClassAccess();
  const client = enabled ? access?.client ?? null : null;
  return useMemo(() => client ? {
    owner,
    connection: () => tronClassAssistantConnection(readTronClassCoursework(owner).connection),
    // Each read joins one already in flight for this binding; results are shared with Today and the calendar.
    read: () => readLive(client, () => readTronClassCoursework(owner).snapshot,
      (revision) => shareTronClassSync(owner, revision, () => client.sync(revision))),
    readAnnouncements: () => readLive(client, () => readTronClassAnnouncements(owner),
      (revision) => shareTronClassAnnouncements(owner, revision, () => client.announcements(revision))),
  } : null, [client, owner]);
}
