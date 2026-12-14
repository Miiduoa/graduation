import { useCallback, useMemo } from 'react';
import {
  assistantReplyRows,
  deviceNotificationBadgeCount,
  deviceNotificationRows,
  sortNotificationRows,
  type NotificationCenterRow,
} from '@campus/shared/src/notificationCenter';
import { rootNavigateAssistant, rootNavigateNested, rootNavigateNested2 } from '../app/rootNavigation';
import { agentRouteForHref } from '../services/agentPerception/routes';
import { markAssistantRepliesRead, useAssistantReplyNotices } from '../services/assistantReplyNotices';
import { useOptionalAgentPerception } from '../state/agentPerceptionContext';

export type NotificationCenter = {
  /** Whose rows these are; empty for a guest or while the account is unresolved. */
  owner: string;
  /** What this phone noticed (classes, coursework, orders…) and nuni's finished replies, newest first. */
  rows: NotificationCenterRow[];
  unreadCount: number;
  /** For the bell: unread replies plus unseen noticed things that are not background notes. */
  badgeCount: number;
  markRead(row: NotificationCenterRow): void;
  markAllRead(): void;
  /** Go where the row points and count it as read. False when navigation failed. */
  open(row: NotificationCenterRow): boolean;
};

const EMPTY_ROWS: NotificationCenterRow[] = [];

/**
 * The rows this phone adds to the notification page beside the account inbox, for the identity of
 * "nuni 注意到" (usePersonalImportScope). Port of apps/web src/lib/notificationCenter.ts.
 */
export function useNotificationCenter(): NotificationCenter {
  const perception = useOptionalAgentPerception();
  const identity = perception?.identity ?? null;
  const owner = identity && identity.kind !== 'guest' ? identity.owner : '';
  const schoolId = identity?.schoolId ?? '';
  const notices = useAssistantReplyNotices(owner);
  const active = perception?.active;
  const deviceRows = useMemo(() => (active?.length ? deviceNotificationRows(active) : EMPTY_ROWS), [active]);
  const rows = useMemo(
    () => sortNotificationRows([...deviceRows, ...assistantReplyRows(notices)]),
    [deviceRows, notices],
  );
  const deviceBadge = useMemo(() => deviceNotificationBadgeCount(active ?? []), [active]);
  const markSeen = perception?.markSeen;
  const openInsight = perception?.open;

  const markRead = useCallback(
    (row: NotificationCenterRow) => {
      if (row.source === 'assistant') markAssistantRepliesRead(owner, [row.sourceId]);
      else markSeen?.([row.sourceId]);
    },
    [markSeen, owner],
  );
  const markAllRead = useCallback(() => {
    markAssistantRepliesRead(owner);
    const ids = deviceRows.filter((row) => !row.read).map((row) => row.sourceId);
    if (ids.length) markSeen?.(ids);
  }, [deviceRows, markSeen, owner]);
  const open = useCallback(
    (row: NotificationCenterRow) => {
      try {
        if (row.source === 'assistant') {
          markAssistantRepliesRead(owner, [row.sourceId]);
          rootNavigateAssistant();
          return true;
        }
        openInsight?.(row.sourceId);
        // The notification page lives in the school navigation; a link the phone cannot open
        // lands on the "nuni 注意到" list.
        const route = agentRouteForHref(row.href, { nav: 'school', schoolId });
        if (route.nav !== 'school') return false;
        if (route.nest) rootNavigateNested2(route.tab, route.nest, route.screen, route.params);
        else rootNavigateNested(route.tab, route.screen, route.params);
        return true;
      } catch {
        return false;
      }
    },
    [openInsight, owner, schoolId],
  );

  const unreadNotices = notices.filter((row) => !row.read).length;
  return {
    owner,
    rows,
    unreadCount: rows.filter((row) => !row.read).length,
    badgeCount: deviceBadge + unreadNotices,
    markRead,
    markAllRead,
    open,
  };
}

