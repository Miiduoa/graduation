'use client';

import type { AgentAnnouncementRow } from '@campus/shared/src/agentSources';
import type { TodaySnapshot } from '@campus/shared/src/todaySnapshot';

/**
 * Readings a page has already loaded for itself, handed to the assistant so it
 * notices the same facts without asking the network for them again.
 *
 * Module-level and in-memory only: a reading is tied to the identity that
 * loaded it and is ignored by any other, and nothing is persisted from here.
 */
export type AgentTodayReading = {
  /** Same identity key the home snapshot uses; a reading is never shown to another one. */
  ownerKey: string;
  snapshot: Pick<TodaySnapshot, 'tasks' | 'recentFeedback' | 'unreadCount' | 'sources'>;
};
export type AgentAnnouncementReading = { schoolId: string; at: number; rows: AgentAnnouncementRow[] };

/** How many announcements a reading keeps: enough for a watch to catch up after days away. */
export const AGENT_ANNOUNCEMENT_ROWS = 120;

/** Only the public fields a watch can match on; bodies and links stay on the page. */
export function agentAnnouncementRows(
  rows: ReadonlyArray<{
    id: string;
    title: string;
    publishedAt?: string | null;
    summary?: string | null;
    office?: string | null;
    source?: string | null;
    category?: string | null;
  }>,
): AgentAnnouncementRow[] {
  return rows.slice(0, AGENT_ANNOUNCEMENT_ROWS).map((row) => ({
    id: row.id,
    title: row.title,
    publishedAt: row.publishedAt ?? null,
    summary: row.summary ?? null,
    office: row.office ?? null,
    source: row.source ?? null,
    category: row.category ?? null,
  }));
}

/** Campuses whose announcement reading is kept; a campus switch usually goes back and forth between two. */
const ANNOUNCEMENT_CAMPUSES = 4;

let today: AgentTodayReading | null = null;
/**
 * One reading per campus, newest campus last. A page's late answer for the campus the user just
 * left must not evict the reading of the campus now selected.
 */
const announcements = new Map<string, AgentAnnouncementReading>();
const listeners = new Set<() => void>();

function notify() {
  for (const listener of [...listeners]) {
    try {
      listener();
    } catch {
      // One listener must not stop the others.
    }
  }
}

export function agentTodayOwnerKey(session: {
  context: string | null;
  accountId: string | null;
  uid: string | null;
}): string | null {
  return session.context && session.accountId
    ? `nuni:${session.context}:${session.accountId}:school:${session.uid ?? ''}`
    : session.uid
      ? `school:${session.uid}`
      : null;
}

export function publishAgentTodayReading(reading: AgentTodayReading | null): void {
  if (today === reading) return;
  today = reading;
  notify();
}

export function publishAgentAnnouncements(reading: AgentAnnouncementReading): void {
  announcements.delete(reading.schoolId);
  announcements.set(reading.schoolId, reading);
  while (announcements.size > ANNOUNCEMENT_CAMPUSES) {
    const oldest = announcements.keys().next().value;
    if (oldest === undefined) break;
    announcements.delete(oldest);
  }
  notify();
}

export function readAgentTodayReading(ownerKey: string | null): AgentTodayReading | null {
  return ownerKey && today?.ownerKey === ownerKey ? today : null;
}

export function readAgentAnnouncements(schoolId: string): AgentAnnouncementReading | null {
  return announcements.get(schoolId) ?? null;
}

export function subscribeAgentReadings(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Test seam: forget everything a previous test published. */
export function resetAgentReadings(): void {
  today = null;
  announcements.clear();
  listeners.clear();
}
