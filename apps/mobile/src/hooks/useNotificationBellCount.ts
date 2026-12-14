import { useMemo } from 'react';
import { deviceNotificationBadgeCount } from '@campus/shared/src/notificationCenter';
import { useAssistantReplyNotices } from '../services/assistantReplyNotices';
import { useOptionalAgentPerception } from '../state/agentPerceptionContext';
import { useOptionalNotifications } from '../state/notifications';

/**
 * The bell's number: unread inbox rows, plus what this phone noticed that is worth a badge and
 * nuni's unread replies (the rows useNotificationCenter adds to the notification page). Kept apart
 * from that hook so the top bar does not load navigation.
 */
export function useNotificationBellCount(): number {
  const inbox = useOptionalNotifications()?.unreadCount ?? 0;
  const perception = useOptionalAgentPerception();
  const identity = perception?.identity ?? null;
  const owner = identity && identity.kind !== 'guest' ? identity.owner : '';
  const notices = useAssistantReplyNotices(owner);
  const active = perception?.active;
  const device = useMemo(() => deviceNotificationBadgeCount(active ?? []), [active]);
  return inbox + device + notices.filter((row) => !row.read).length;
}
