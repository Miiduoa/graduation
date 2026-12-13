'use client';

import { useCallback, useMemo, useSyncExternalStore } from 'react';
import {
  DEVICE_NOTIFICATION_TYPES,
  assistantReplyRows,
  deviceNotificationRows,
  sortNotificationRows,
  type NotificationCenterRow,
} from '@campus/shared/src/notificationCenter';
import { useOptionalAgentPerception } from '@/components/agentPerception/AgentPerceptionContext';
import { usePersonalImportScope } from './usePersonalImports';
import {
  EMPTY_ASSISTANT_REPLY_NOTICES,
  markAssistantRepliesRead,
  readAssistantReplyNotices,
  subscribeNotificationCenter,
  useInboxUnread,
  type NotificationCenterScope,
} from './notificationCenterStore';

export * from './notificationCenterStore';

export type NotificationCenter = {
  scope: NotificationCenterScope;
  rows: NotificationCenterRow[];
  unreadCount: number;
  /** What the bell counts from this device: unread replies and new noticed items worth a badge. */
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
  const active = perception?.active;
  const deviceRows = useMemo(() => (active ? deviceNotificationRows(active) : []), [active]);
  const rows = useMemo(
    () => sortNotificationRows([...deviceRows, ...assistantReplyRows(notices)]),
    [deviceRows, notices],
  );
  const deviceBadge = useMemo(
    () =>
      (active ?? []).filter(
        (record) => record.state === 'new' && record.level !== 'fyi' && !!DEVICE_NOTIFICATION_TYPES[record.kind],
      ).length,
    [active],
  );
  const markSeen = perception?.markSeen;
  const openInsight = perception?.open;
  const markRead = useCallback(
    (row: NotificationCenterRow) => {
      if (row.source === 'assistant') markAssistantRepliesRead(stableScope, [row.sourceId]);
      else markSeen?.([row.sourceId]);
    },
    [markSeen, stableScope],
  );
  const markAllRead = useCallback(() => {
    markAssistantRepliesRead(stableScope);
    const ids = deviceRows.filter((row) => !row.read).map((row) => row.sourceId);
    if (ids.length) markSeen?.(ids);
  }, [deviceRows, markSeen, stableScope]);
  const open = useCallback(
    (row: NotificationCenterRow) => {
      if (row.source === 'assistant') markAssistantRepliesRead(stableScope, [row.sourceId]);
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
