import { useEffect } from 'react';
import { AppState } from 'react-native';
import { usePersonalImportScope } from '../state/personalImportScope';
import { loadPersonalImports, subscribePersonalImports } from '../services/personalImports';
import { loadPersonalTimetable, personalTimetableRecords } from '../services/personalTimetable';
import { refreshClassReminders } from '../services/classReminders';
import { notificationPopupAllowed } from '@campus/shared/src/notificationCenter';
import {
  cachedNotificationPreferences,
  defaultNotificationPreferences,
  type NotificationPreferences,
} from '../services/notifications';
import { subscribeTimetableChanges } from '../widgets/timetableChanges';

export function useClassReminders() {
  const scope = usePersonalImportScope();
  const owner = scope?.owner;
  const schoolId = scope?.schoolId;
  useEffect(() => {
    if (!owner || !schoolId || owner === 'guest:device') {
      void refreshClassReminders(null).catch(() => undefined);
      return;
    }
    const uid = owner.startsWith('firebase:') ? owner.slice(9) : null;
    let live = true;
    let latest = 0;
    const refresh = async () => {
      const mine = ++latest;
      // The account's 通知設定 (all notifications, 上課提醒 and quiet hours) decide this phone's class
      // reminders too. A read that fails counts as off; only the newest read is acted on.
      let preferences: NotificationPreferences | null;
      try {
        preferences = uid
          ? ((await cachedNotificationPreferences(uid, schoolId)) ?? defaultNotificationPreferences)
          : defaultNotificationPreferences;
      } catch {
        preferences = null;
      }
      if (!live || mine !== latest) return;
      if (!preferences || !preferences.enabled || preferences.classReminders === false) {
        return refreshClassReminders(null).catch(() => undefined);
      }
      const settings = preferences;
      return refreshClassReminders(JSON.stringify({ owner, schoolId }), async () => {
        const [ledger, timetable] = await Promise.all([
          loadPersonalImports({ owner, schoolId }),
          loadPersonalTimetable(
            owner.startsWith('firebase:') ? owner.slice(9) : null,
            schoolId,
            owner.startsWith('nuni:') ? owner : undefined,
          ),
        ]);
        return { records: personalTimetableRecords(timetable, ledger.records), schoolId };
      }, undefined, (remindAt) => notificationPopupAllowed(settings, 'classReminders', remindAt)).catch(() => undefined);
    };
    void refresh();
    const imports = subscribePersonalImports(({ scope: changed }) => {
      if (changed.owner === owner && changed.schoolId === schoolId) void refresh();
    });
    const manual = subscribeTimetableChanges(() => void refresh());
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') void refresh();
    });
    return () => {
      live = false;
      imports();
      manual();
      subscription.remove();
      void refreshClassReminders(null).catch(() => undefined);
    };
  }, [owner, schoolId]);
}
