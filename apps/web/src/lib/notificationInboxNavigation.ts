import type { NotificationListMode } from '@campus/shared/src/notificationListFilter';

export function notificationInboxView(value?: string | null): NotificationListMode | null {
  return value === 'unread' || value === 'all' ? value : null;
}

export function notificationInboxPath(view: NotificationListMode | null): string {
  return view ? `/messages?view=${view}` : '/messages';
}
