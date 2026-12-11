import type { AssistantCalendarReceipt } from '@campus/shared/src/assistantExecution';
import type { PersonalImportScope } from './personalImports';
import { enableTimedPersonalEventReminder, readPersonalEventReminderReceipt } from './personalEventReminders';
import { computePersonalEventReminderTrigger, timedPreference,
  type PersonalEventReminderStatus, type TimedLeadMinutes } from './personalEventReminderModel';

export type NativeAssistantReminder = {
  leadMinutes: TimedLeadMinutes;
  status: PersonalEventReminderStatus | 'review' | 'not_set' | 'changed' | 'unknown' | 'blocked';
  /** No continuation remains after expiry or a verified change to the user's preference. */
  settled?: 'elapsed' | 'changed';
  checkedAt?: string;
  scheduledTriggerAt?: number;
  message?: string;
};

/** A continuation can only execute an already reviewed, durably authorized reminder. */
export async function nativeAssistantReminderOutcome(
  receipt: AssistantCalendarReceipt, scope: PersonalImportScope, leadMinutes: TimedLeadMinutes,
  active: () => boolean, execute: boolean,
): Promise<NativeAssistantReminder> {
  const check = () => { if (!active()) throw new Error('帳號或校園已變更。'); };
  check();
  const trigger = computePersonalEventReminderTrigger(receipt.record, timedPreference(leadMinutes), new Date());
  if (trigger.ok === false) return { leadMinutes, status: trigger.reason === 'elapsed' ? 'elapsed' : 'blocked',
    ...(trigger.reason === 'elapsed' ? { settled: 'elapsed' as const } : {}), checkedAt: new Date().toISOString() };
  try {
    let read = await readPersonalEventReminderReceipt(scope, receipt.record, leadMinutes, active); check();
    if (execute && ['not_set', 'pending', 'error', 'permission_needed', 'limit_deferred'].includes(read.status)) {
      await enableTimedPersonalEventReminder(scope, receipt.record, leadMinutes, active); check();
      read = await readPersonalEventReminderReceipt(scope, receipt.record, leadMinutes, active); check();
    }
    // `changed` alone can also mean a concurrent OS/journal read. Retire only
    // an explicitly disabled or different preference, never an uncertain read.
    const changedPreference = read.status === 'changed' && read.entry && (!read.entry.preference.enabled ||
      read.entry.preference.mode !== 'timed' || read.entry.preference.leadMinutes !== leadMinutes);
    return { leadMinutes, status: read.status, checkedAt: new Date().toISOString(),
      ...(read.status === 'elapsed' ? { settled: 'elapsed' as const } : changedPreference ? { settled: 'changed' as const } : {}),
      ...(read.status === 'scheduled' ? { scheduledTriggerAt: trigger.triggerAt.getTime() } : {}) };
  } catch {
    check();
    return { leadMinutes, status: 'unknown', checkedAt: new Date().toISOString(), message: '尚未核對此裝置的提醒，請重新核對。' };
  }
}

export function nativeAssistantReminderCopy(reminder: NativeAssistantReminder): string {
  const when = reminder.leadMinutes === 0 ? '開始時' : `提前 ${reminder.leadMinutes} 分鐘`;
  switch (reminder.status) {
    case 'review': return `確認後先建立雲端行程，再在此裝置${when}提醒。`;
    case 'scheduled': return `已核對此裝置${when}的提醒。`;
    case 'permission_needed': return '行程已建立；此裝置的通知權限尚未開啟，提醒未完成。';
    case 'elapsed': return '行程已建立；提醒時間已過，提醒未完成。';
    case 'unsupported': return '行程已建立；此環境無法排程裝置提醒。';
    case 'changed': return '行程或提醒設定已變更，請查看原行程的提醒設定。';
    case 'corrupt_blocked': return '行程已建立；此裝置的提醒紀錄無法核對。';
    case 'limit_deferred': return '行程已建立；此裝置可排程的提醒數量已滿，提醒未完成。';
    case 'blocked': return '提醒尚未執行，請先核對原行程。';
    case 'unknown': return reminder.message || '尚未核對此裝置的提醒。';
    default: return '行程已建立，裝置提醒尚未完成。';
  }
}
