import { parseAssistantCalendarEvent, parseAssistantCalendarReceipt, type AssistantCalendarReceipt } from '@campus/shared/src/assistantExecution';
import { exclusiveAllDayEnd } from '@campus/shared/src/imports/eventCalendar';
import { PERSONAL_IMPORT_BACKUP_MAX_RECORDS } from '@campus/shared/src/imports/backup';
import { personalImportKey } from '@campus/shared/src/imports/records';
import { parsePersonalImportSyncState, personalImportRecordsEqual } from '@campus/shared/src/imports/sync';
import type { PersonalImportRecord } from '@campus/shared/src/imports/types';
import { mutatePersonalImportLedger, snapshotPersonalImports, type PersonalImportScope } from './personalImports';

function check(active: () => boolean) { if (!active()) throw new Error('帳號或校園已變更。'); }
function range(event: Pick<PersonalImportRecord, 'allDay' | 'date' | 'endDate' | 'startTime' | 'endTime'>) {
  const endDate = event.allDay ? exclusiveAllDayEnd(event.date!, event.endDate) : event.endDate || event.date;
  return [Date.parse(`${event.date}T${event.allDay ? '00:00' : event.startTime}:00+08:00`),
    Date.parse(`${endDate}T${event.allDay ? '00:00' : event.endTime}:00+08:00`)] as const;
}
export async function assertNativeAssistantCalendarReady(raw: unknown, scope: PersonalImportScope, active: () => boolean) {
  check(active);
  const event = parseAssistantCalendarEvent(raw), ledger = await snapshotPersonalImports(scope);
  check(active);
  if (ledger.sync?.pending) throw new Error('請先核對尚未完成的個人資料同步，再確認這筆行程。');
  const [start, end] = range(event);
  if (ledger.records.some(row => {
    if (row.kind !== 'events') return false;
    const [otherStart, otherEnd] = range(row);
    return start < otherEnd && end > otherStart;
  })) throw new Error('這個時段與手機上的個人行程重疊，請先查看行事曆。');
}

function verifiedReceipt(raw: AssistantCalendarReceipt, scope: PersonalImportScope) {
  const event = { title: raw.record.title, date: raw.record.date, allDay: raw.record.allDay,
    ...Object.fromEntries(['endDate', 'startTime', 'endTime', 'location'].flatMap(key => {
      const value = raw.record[key as keyof typeof raw.record];
      return value === undefined ? [] : [[key, value]];
    })) };
  return parseAssistantCalendarReceipt(raw, { schoolId: scope.schoolId, mutationId: raw.mutationId, event, storage: 'synced' });
}

/** Status reads must not emit ledger changes that could wake the reminder worker. */
export async function readNativeAssistantCalendarReceipt(raw: AssistantCalendarReceipt,
  scope: PersonalImportScope, active: () => boolean) {
  check(active);
  const receipt = verifiedReceipt(raw, scope), ledger = await snapshotPersonalImports(scope);
  check(active);
  if (ledger.sync?.pending || !personalImportRecordsEqual(ledger.records.filter(row => row.id === receipt.record.id), [receipt.record]))
    throw new Error('雲端已核對行程；此裝置尚未核對相同行程，請更新此裝置的行程。');
}

/** Mirror one verified cloud row. This never uploads a second write or enables sync. */
export async function mirrorNativeAssistantCalendarReceipt(raw: AssistantCalendarReceipt,
  scope: PersonalImportScope, active: () => boolean) {
  const receipt = verifiedReceipt(raw, scope);
  const record = receipt.record, revision = receipt.revision!;
  await mutatePersonalImportLedger(scope, active, ledger => {
    check(active);
    const sync = ledger.sync ?? { enabled: false, base: null };
    if (sync.pending) throw new Error('雲端已核對行程；這台手機仍有未完成的同步，請先處理同步結果。');
    const existing = ledger.records.find(row => row.id === record.id);
    const previous = sync.acknowledged?.find(item => item.record.id === record.id);
    const base = sync.base?.records.find(row => row.id === record.id);
    if ((existing && !personalImportRecordsEqual([existing], [record])) ||
        ledger.records.some(row => row.id !== record.id && personalImportKey(row) === personalImportKey(record)) ||
        (!existing && (previous || base))) throw new Error('手機上的行程已變更，已保留原資料；請重新核對。');
    if ((sync.base?.revision === revision && (!base || !personalImportRecordsEqual([base], [record]))) ||
        (!existing && sync.base && sync.base.revision > revision) ||
        (previous && previous.revision >= revision && !personalImportRecordsEqual([previous.record], [record])))
      throw new Error('手機已有較新的行程資料，請重新核對雲端回執。');
    if (!existing && (ledger.records.length >= PERSONAL_IMPORT_BACKUP_MAX_RECORDS ||
      (sync.acknowledged?.length ?? 0) >= PERSONAL_IMPORT_BACKUP_MAX_RECORDS))
      throw new Error('手機行程已達保存上限；雲端回執仍保留。');
    const nextSync = !sync.base || sync.base.revision < revision
      ? parsePersonalImportSyncState({ ...sync, acknowledged: [
          ...(sync.acknowledged ?? []).filter(item => item.record.id !== record.id),
          previous && previous.revision > revision ? previous : { record, revision },
        ] }, scope.schoolId) : sync;
    return { ledger: { ...ledger, records: existing ? ledger.records : [...ledger.records, record], sync: nextSync }, result: undefined };
  });
  check(active);
  const saved = await snapshotPersonalImports(scope);
  check(active);
  if (!personalImportRecordsEqual(saved.records.filter(row => row.id === record.id), [record]))
    throw new Error('雲端已核對，但尚未確認這台手機已保存相同行程。');
}
