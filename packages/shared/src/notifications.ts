export type NotificationPreferences = {
  enabled: boolean;
  announcements: boolean;
  events: boolean;
  groups: boolean;
  assignments: boolean;
  grades: boolean;
  messages: boolean;
  libraryDueWatch: boolean;
  /** Pop-ups this device raises before a class starts. The notification page lists them either way. */
  classReminders: boolean;
  /** Pop-ups when nuni finishes a reply while its window is closed or the app is in the background. */
  assistantReplies: boolean;
  quietHoursEnabled: boolean;
  quietHoursStart: string;
  quietHoursEnd: string;
};

export const libraryDueWatchLabel = '讓 nuni 留意站內借閱到期日';
export const libraryDueWatchDescription = '到期前 24 小時內，nuni 會把提醒送到此帳號的通知匣。';

export const defaultNotificationPreferences: NotificationPreferences = {
  enabled: true,
  announcements: true,
  events: true,
  groups: true,
  assignments: true,
  grades: true,
  messages: true,
  libraryDueWatch: false,
  classReminders: true,
  assistantReplies: true,
  quietHoursEnabled: false,
  quietHoursStart: '22:00',
  quietHoursEnd: '08:00',
};

export function normalizeNotificationPreferences(
  value?: Partial<NotificationPreferences> | null,
): NotificationPreferences {
  return {
    ...defaultNotificationPreferences,
    ...(value ?? {}),
    libraryDueWatch: value?.libraryDueWatch === true,
    classReminders: value?.classReminders !== false,
    assistantReplies: value?.assistantReplies !== false,
  };
}

export const quietHoursTimeKeys = ['quietHoursStart', 'quietHoursEnd'] as const;
export type QuietHoursTimeKey = (typeof quietHoursTimeKeys)[number];

const notificationTimePattern = /^([01]\d|2[0-3]):[0-5]\d$/;

/** A complete 24-hour `HH:MM` time, the only form the notification service accepts. */
export function isValidNotificationTime(value: unknown): value is string {
  return typeof value === 'string' && notificationTimePattern.test(value);
}

/** The known preference values only; unrelated stored fields (such as `updatedAt`) are dropped. */
export function pickNotificationPreferences(
  value?: Partial<NotificationPreferences> | null,
): NotificationPreferences {
  const normalized = normalizeNotificationPreferences(value);
  return {
    enabled: normalized.enabled,
    announcements: normalized.announcements,
    events: normalized.events,
    groups: normalized.groups,
    assignments: normalized.assignments,
    grades: normalized.grades,
    messages: normalized.messages,
    libraryDueWatch: normalized.libraryDueWatch,
    classReminders: normalized.classReminders !== false,
    assistantReplies: normalized.assistantReplies !== false,
    quietHoursEnabled: normalized.quietHoursEnabled,
    quietHoursStart: normalized.quietHoursStart,
    quietHoursEnd: normalized.quietHoursEnd,
  };
}

export type NotificationPreferencePatch = Omit<NotificationPreferences, 'libraryDueWatch'> & { libraryDueWatch?: boolean };

/** Other notification edits must preserve the last explicit watch choice across devices. */
export function notificationPreferencePatch(
  preferences: NotificationPreferences,
  watchEdited: boolean,
): NotificationPreferencePatch {
  const { libraryDueWatch, ...other } = preferences;
  return watchEdited ? { ...other, libraryDueWatch } : other;
}

/** Confirm every submitted field, including explicitly written default values. */
export function confirmsNotificationPreferences(
  receipt: Partial<NotificationPreferences> | null | undefined,
  expected: NotificationPreferencePatch,
): boolean {
  const keys = Object.keys(defaultNotificationPreferences) as Array<keyof NotificationPreferences>;
  return !!receipt && keys.every((key) =>
    (key === 'libraryDueWatch' && expected.libraryDueWatch === undefined) || receipt[key] === expected[key],
  );
}

export type PreparedNotificationPreferences =
  | { ok: true; preferences: NotificationPreferences }
  | { ok: false; invalidTimes: QuietHoursTimeKey[] };

/** Keep valid edits to inactive hours, restoring only unfinished fields from the saved schedule. */
export function prepareNotificationPreferencesForSave(
  draft: Partial<NotificationPreferences>,
  baseline?: Partial<NotificationPreferences> | null,
): PreparedNotificationPreferences {
  const preferences = pickNotificationPreferences(draft);
  if (preferences.enabled && preferences.quietHoursEnabled) {
    const invalidTimes = quietHoursTimeKeys.filter(
      (key) => !isValidNotificationTime(preferences[key]),
    );
    return invalidTimes.length ? { ok: false, invalidTimes } : { ok: true, preferences };
  }
  for (const key of quietHoursTimeKeys) {
    if (isValidNotificationTime(preferences[key])) continue;
    const previous = baseline?.[key];
    preferences[key] = isValidNotificationTime(previous)
      ? previous
      : defaultNotificationPreferences[key];
  }
  return { ok: true, preferences };
}
