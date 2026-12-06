import {
  notificationListFilter,
  matchesNotificationFilter,
  NOTIFICATION_CATEGORIES,
  type NotificationCategory,
} from '@campus/shared/src/notificationListFilter';
import type { AccountNotification } from './privateMessages';
import { listSearchText } from './serviceListNavigation';

export { NOTIFICATION_CATEGORIES };

export type NotificationListFilters = {
  q: string;
  category: NotificationCategory;
  onlyUnread: boolean;
};

export const DEFAULT_NOTIFICATION_FILTERS: NotificationListFilters = {
  q: '',
  category: 'all',
  onlyUnread: false,
};

export function readNotificationListFilters(value: unknown): NotificationListFilters {
  const saved =
    value && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {};
  const category = NOTIFICATION_CATEGORIES.find((item) => item.value === saved.category)?.value;
  return {
    q: typeof saved.q === 'string' ? listSearchText(saved.q) : '',
    category: category ?? 'all',
    onlyUnread: saved.onlyUnread === true,
  };
}

export function filterNotifications(
  rows: readonly AccountNotification[],
  filters: NotificationListFilters,
): AccountNotification[] {
  return notificationListFilter(rows, filters.onlyUnread ? 'unread' : 'all').filter((row) =>
    matchesNotificationFilter(row, filters.q, filters.category),
  );
}
