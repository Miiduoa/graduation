'use client';

import { useCallback, useMemo, useSyncExternalStore } from 'react';
import {
  assistantReplyRows,
  courseworkNotificationRows,
  deviceNotificationBadgeCount,
  deviceNotificationRows,
  sortNotificationRows,
  type NotificationCenterRow,
} from '@campus/shared/src/notificationCenter';
import { useOptionalAgentPerception } from '@/components/agentPerception/AgentPerceptionContext';
import { usePersonalImportScope } from './usePersonalImports';
import {
  EMPTY_ASSISTANT_REPLY_NOTICES,
  EMPTY_COURSEWORK_READ,
  markAssistantRepliesRead,
  markCourseworkNoticesRead,
  readAssistantReplyNotices,
  readCourseworkNoticesRead,
  subscribeNotificationCenter,
  useInboxUnread,
  type NotificationCenterScope,
} from './notificationCenterStore';

export * from './notificationCenterStore';

export type NotificationCenter = {
  scope: NotificationCenterScope;
  rows: NotificationCenterRow[];
  unreadCount: number;
  /**
   * What the bell counts from this device: unread replies and new noticed items worth a badge.
   * Open coursework that nothing has raised yet is listed but not counted, like a background note.
   */
  badgeCount: number;
  markRead(row: NotificationCenterRow): void;
  markAllRead(): void;
  /** The user followed the row's link. */
  open(row: NotificationCenterRow): void;
};

export function useNotificationCenter(): NotificationCenter {
  return useNotificationCenterFor(usePersonalImportScope().scope.owner);
}

export function useNotificationCenterFor(owner: string): NotificationCenter {
  const stableScope = useMemo(() => ({ owner }), [owner]);
  const perception = useOptionalAgentPerception();
  const notices = useSyncExternalStore(
    subscribeNotificationCenter,
    () => readAssistantReplyNotices(stableScope),
    () => EMPTY_ASSISTANT_REPLY_NOTICES,
  );
  const workRead = useSyncExternalStore(
    subscribeNotificationCenter,
    () => readCourseworkNoticesRead(stableScope),
    () => EMPTY_COURSEWORK_READ,
  );
  const active = perception?.active;
  const deviceRows = useMemo(() => (active ? deviceNotificationRows(active) : []), [active]);
  // Open coursework read on this device, from the same switch and clock as the noticed items.
  const world = perception?.enabled ? perception.state?.world ?? null : null;
  const clock = perception?.now ?? 0;
  const workRows = useMemo(
    () => courseworkNotificationRows(world, clock, { read: workRead, insights: active }),
    [world, clock, workRead, active],
  );
  const rows = useMemo(
    () => sortNotificationRows([...deviceRows, ...workRows, ...assistantReplyRows(notices)]),
    [deviceRows, workRows, notices],
  );
  const deviceBadge = useMemo(() => deviceNotificationBadgeCount(active ?? []), [active]);
  const markSeen = perception?.markSeen;
  const openInsight = perception?.open;
  const markRead = useCallback(
    (row: NotificationCenterRow) => {
      if (row.source === 'assistant') markAssistantRepliesRead(stableScope, [row.sourceId]);
      else if (row.source === 'coursework') markCourseworkNoticesRead(stableScope, [row.sourceId]);
      else markSeen?.([row.sourceId]);
    },
    [markSeen, stableScope],
  );
  const markAllRead = useCallback(() => {
    markAssistantRepliesRead(stableScope);
    const work = workRows.filter((row) => !row.read).map((row) => row.sourceId);
    if (work.length) markCourseworkNoticesRead(stableScope, work);
    const ids = deviceRows.filter((row) => !row.read).map((row) => row.sourceId);
    if (ids.length) markSeen?.(ids);
  }, [deviceRows, workRows, markSeen, stableScope]);
  const open = useCallback(
    (row: NotificationCenterRow) => {
      if (row.source === 'assistant') markAssistantRepliesRead(stableScope, [row.sourceId]);
      else if (row.source === 'coursework') markCourseworkNoticesRead(stableScope, [row.sourceId]);
      else openInsight?.(row.sourceId);
    },
    [openInsight, stableScope],
  );
  return {
    scope: stableScope,
    rows,
    unreadCount: rows.filter((row) => !row.read).length,
    badgeCount: deviceBadge + notices.filter((row) => !row.read).length,
    markRead,
    markAllRead,
    open,
  };
}

/** The bell's count: unread inbox rows last read in this tab, plus this device's unread notices. */
export function useNotificationBellCount(owner: string): number {
  const center = useNotificationCenterFor(owner);
  return center.badgeCount + useInboxUnread(owner);
}
