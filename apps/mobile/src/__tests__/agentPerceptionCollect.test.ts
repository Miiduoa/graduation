import type { PersonalImportRecord } from '@campus/shared';
import { buildAgentWorld, diffAgentWorlds, type AgentWorldPart } from '@campus/shared/src/agentPerception';
import { dormStorageKey } from '@campus/shared/src/dormitory';
import type { InboxTask } from '../data/types';
import {
  agentCourseworkUntil,
  agentReadAt,
  collectDeviceParts,
  courseworkSignals,
  createAgentCourseworkMemory,
  freshestParts,
  loadAgentAnnouncementReading,
  partsFromReadings,
  watchesNeedAnnouncements,
} from '../services/agentPerception/collect';
import { agentMindIdentityFromScope, type AgentMindIdentity } from '../services/agentPerception/identity';
import {
  publishAgentAnnouncementReading,
  publishAgentCourseworkReading,
  publishAgentUnreadReading,
  resetAgentReadings,
} from '../services/agentPerception/readings';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
// Monday, 2026-11-02 08:00 Taipei (academic year 115, first semester).
const now = Date.parse('2026-11-02T08:00:00+08:00');

const identity = (owner: string, schoolId = 'pu') => agentMindIdentityFromScope({ owner, schoolId }) as AgentMindIdentity;
const firebase = identity('firebase:U1');
const nuni = identity('nuni:A1');
const guest = identity('guest:device');

const classRow = (schoolId: string, title = '合成課程'): PersonalImportRecord => ({
  id: `class-${schoolId}-${title}`,
  batchId: 'batch',
  importedAt: '',
  kind: 'timetable',
  schoolId,
  academicYear: '115',
  semester: '1',
  title,
  dayOfWeek: 1,
  startTime: '09:00',
  endTime: '12:00',
  location: '原教室',
  source: { type: 'paste', line: 1, rawText: '合成來源' },
});

const ledger = (records: PersonalImportRecord[]) => async () => ({ records, batches: [], version: 1 }) as never;
const noTimetable = async () => null;
const noDorm = async () => null;

const part = (parts: AgentWorldPart[], domain: string) => parts.find((item) => item.domain === domain);

const task = (id: string, dueAt: number | null, extra: Partial<InboxTask> = {}): InboxTask => ({
  id,
  kind: 'assignment',
  groupId: 'g1',
  groupName: '合成課',
  title: `作業 ${id}`,
  subtitle: '',
  priority: 1,
  dueAt: dueAt === null ? null : new Date(dueAt),
  ...extra,
});

beforeEach(() => {
  resetAgentReadings({ listeners: true });
});

describe('device sources', () => {
  test('rows filed under another alias of the campus become this campus, other campuses are dropped', async () => {
    const parts = await collectDeviceParts({
      identity: identity('firebase:U1', 'tw-pu'),
      now,
      firebaseUid: 'U1',
      loadImports: ledger([classRow('pu', '別名課程'), classRow('nccu', '他校課程')]),
      loadOfflineTimetable: noTimetable,
      readDorm: noDorm,
    });
    const classes = part(parts, 'class');
    expect(classes?.status).toBe('ready');
    expect(classes?.signals.map((signal) => signal.title)).toContain('別名課程');
    expect(classes?.signals.map((signal) => signal.title)).not.toContain('他校課程');
  });

  test('the timetable is read a week ahead, so a class on Saturday is known on Monday', async () => {
    const saturday = { ...classRow('pu', '週六課程'), id: 'class-sat', dayOfWeek: 6 };
    const parts = await collectDeviceParts({
      identity: firebase,
      now,
      firebaseUid: 'U1',
      loadImports: ledger([classRow('pu'), saturday]),
      loadOfflineTimetable: noTimetable,
      readDorm: noDorm,
    });
    const classes = part(parts, 'class');
    expect(classes?.status).toBe('ready');
    const found = classes?.signals.find((signal) => signal.title === '週六課程');
    expect(found?.startsAt).toBe(Date.parse('2026-11-07T09:00:00+08:00'));
    // One meeting per class inside the seven days from today, none of the week after.
    expect(classes?.signals.map((signal) => signal.title).sort()).toEqual(['合成課程', '週六課程']);
  });

  test('a corrupt offline timetable is unavailable, never an empty timetable', async () => {
    const parts = await collectDeviceParts({
      identity: firebase,
      now,
      firebaseUid: 'U1',
      loadImports: ledger([]),
      loadOfflineTimetable: async () => {
        throw new Error('儲存的課表無法讀取');
      },
      readDorm: noDorm,
    });
    expect(part(parts, 'class')).toEqual({ domain: 'class', status: 'unavailable', signals: [] });
    // The calendar is its own store and still reads.
    expect(part(parts, 'calendar')?.status).toBe('ready');
  });

  test('a corrupt offline timetable next to imported classes is partial, not complete', async () => {
    const parts = await collectDeviceParts({
      identity: firebase,
      now,
      firebaseUid: 'U1',
      loadImports: ledger([classRow('pu')]),
      loadOfflineTimetable: async () => {
        throw new Error('corrupt');
      },
      readDorm: noDorm,
    });
    expect(part(parts, 'class')?.status).toBe('partial');
    expect(part(parts, 'class')?.note).toBe('manual_unreadable');
  });

  test('unreadable personal imports make class and calendar unavailable', async () => {
    const parts = await collectDeviceParts({
      identity: firebase,
      now,
      firebaseUid: 'U1',
      loadImports: async () => {
        throw new Error('locked');
      },
      loadOfflineTimetable: noTimetable,
      readDorm: noDorm,
    });
    expect(part(parts, 'class')?.status).toBe('unavailable');
    expect(part(parts, 'calendar')?.status).toBe('unavailable');
  });

  test('the offline timetable is read under the uid, the nuni owner, or "local" for a guest', async () => {
    const owners: string[] = [];
    const loadOfflineTimetable = async (owner: string) => {
      owners.push(owner);
      return null;
    };
    for (const who of [firebase, nuni, guest]) {
      await collectDeviceParts({ identity: who, now, firebaseUid: null, loadImports: ledger([]), loadOfflineTimetable, readDorm: noDorm });
    }
    expect(owners).toEqual(['U1', 'nuni:A1', 'local']);
  });

  test('the dormitory notebook is read under the dormitory owner of the identity', async () => {
    const keys: string[] = [];
    const readDorm = async (key: string) => {
      keys.push(key);
      return null;
    };
    for (const who of [firebase, nuni, guest]) {
      await collectDeviceParts({ identity: who, now, firebaseUid: null, loadImports: ledger([]), loadOfflineTimetable: noTimetable, readDorm });
    }
    expect(keys).toEqual([
      dormStorageKey('firebase:U1', 'pu'),
      dormStorageKey('platform:A1', 'pu'),
      dormStorageKey('guest', 'pu'),
    ]);
  });

  test('a corrupt dormitory notebook is unavailable; one that vanished after being seen is missing', async () => {
    const base = { identity: firebase, now, firebaseUid: 'U1', loadImports: ledger([]), loadOfflineTimetable: noTimetable };
    const corrupt = await collectDeviceParts({ ...base, readDorm: async () => '{not json' });
    expect(part(corrupt, 'dormitory')?.status).toBe('unavailable');
    const ok = await collectDeviceParts({ ...base, readDorm: async () => JSON.stringify({ parcels: [], laundryEndAt: now + HOUR }) });
    expect(part(ok, 'dormitory')?.status).toBe('ready');
    const neverOpened = await collectDeviceParts({ ...base, readDorm: noDorm });
    expect(part(neverOpened, 'dormitory')).toBeUndefined();
    const previous = buildAgentWorld({ schoolId: 'pu', now, parts: ok });
    const vanished = await collectDeviceParts({ ...base, readDorm: noDorm, previous });
    expect(part(vanished, 'dormitory')?.status).toBe('missing');
  });
});

describe('readings', () => {
  const reading = (ownerKey: string, tasks: InboxTask[], schoolId = 'pu') => ({
    ownerKey,
    schoolId,
    checkedAt: now - 1000,
    complete: true,
    value: { tasks },
  });

  test("coursework and unread count of the identity's own sign-in are used", () => {
    publishAgentCourseworkReading(reading('firebase:U1', [task('a', now + DAY)]), now);
    publishAgentUnreadReading({ ownerKey: 'firebase:U1', schoolId: 'pu', checkedAt: now, complete: false, value: { count: 3 } }, now);
    const parts = partsFromReadings(firebase, 'U1', now);
    expect(part(parts, 'coursework')?.status).toBe('ready');
    expect(part(parts, 'coursework')?.signals).toHaveLength(1);
    expect(part(parts, 'notification')?.status).toBe('partial');
    expect(part(parts, 'notification')?.signals[0]?.href).toBe('/messages?view=unread');
  });

  test('a reading made under another owner or campus is dropped', () => {
    publishAgentCourseworkReading(reading('firebase:OTHER', [task('a', now + DAY)]), now);
    publishAgentUnreadReading({ ownerKey: 'firebase:OTHER', schoolId: 'pu', checkedAt: now, complete: true, value: { count: 3 } }, now);
    expect(part(partsFromReadings(firebase, 'U1', now), 'coursework')).toBeUndefined();
    expect(part(partsFromReadings(firebase, 'U1', now), 'notification')).toBeUndefined();
    // The engine's own read of another campus is dropped too.
    const own = { coursework: reading('firebase:U1', [task('a', now + DAY)], 'nccu') };
    expect(part(partsFromReadings(firebase, 'U1', now, own), 'coursework')).toBeUndefined();
  });

  test('coursework of a signed-in uid other than the mind owner is not used', () => {
    publishAgentCourseworkReading(reading('firebase:U2', [task('a', now + DAY)]), now);
    const parts = partsFromReadings(firebase, 'U2', now);
    expect(part(parts, 'coursework')?.status).toBe('missing');
    expect(part(parts, 'coursework')?.signals).toEqual([]);
  });

  test('nuni and guest minds report coursework and unread as missing; the phone has no feedback source', () => {
    publishAgentCourseworkReading(reading('firebase:U1', [task('a', now + DAY)]), now);
    for (const who of [nuni, guest]) {
      const parts = partsFromReadings(who, 'U1', now);
      expect(part(parts, 'coursework')?.status).toBe('missing');
      expect(part(parts, 'notification')?.status).toBe('missing');
      expect(part(parts, 'feedback')?.status).toBe('missing');
    }
    expect(part(partsFromReadings(nuni, null, now), 'coursework')?.note).toBe('needs_school_login');
    expect(part(partsFromReadings(firebase, 'U1', now), 'feedback')?.status).toBe('missing');
  });

  test('announcements are public but bound to the campus', () => {
    publishAgentAnnouncementReading(
      { ownerKey: '*', schoolId: 'pu', checkedAt: now - 1000, complete: true, value: { rows: [{ id: 'n1', title: '停水通知', publishedAt: '2026-11-01' }] } },
      now,
    );
    expect(part(partsFromReadings(guest, null, now), 'announcement')?.signals).toHaveLength(1);
    expect(part(partsFromReadings(identity('guest:device', 'nccu'), null, now), 'announcement')).toBeUndefined();
  });

  test('of the bus and the engine own reading, the newer by a trustworthy clock wins', () => {
    publishAgentCourseworkReading(reading('firebase:U1', [task('bus', now + DAY)]), now);
    const ownNewer = { coursework: { ...reading('firebase:U1', [task('own', now + DAY)]), checkedAt: now } };
    expect(part(partsFromReadings(firebase, 'U1', now, ownNewer), 'coursework')?.signals[0]?.title).toBe('作業 own');
    // Dated an hour ahead: stamped by a clock since put back; how old it is cannot be told.
    const ownFuture = { coursework: { ...reading('firebase:U1', [task('own', now + DAY)]), checkedAt: now + HOUR } };
    expect(part(partsFromReadings(firebase, 'U1', now, ownFuture), 'coursework')?.signals[0]?.title).toBe('作業 bus');
  });
});

describe('the coursework window', () => {
  const sunday = Date.parse('2026-11-08T23:59:59.999+08:00');

  test('the part says how far the window reaches; work due on the day it ends part-way waits for a later read', () => {
    const result = courseworkSignals(
      [
        task('near', now + 6 * DAY),
        task('sunday', sunday),
        task('monday', sunday + 1),
        task('edge', now + 7 * DAY - HOUR),
        task('undated', null),
        task('live', now + DAY, { kind: 'live' }),
        task('quiz', now + DAY, { kind: 'quiz' }),
      ],
      true,
      { now, checkedAt: now },
    );
    // Read on Monday 08:00: the source lists what is due until next Monday 08:00; Sunday is the last whole day.
    expect(result.until).toBe(sunday);
    expect(result.signals.map((signal) => signal.title).sort()).toEqual(['作業 near', '作業 quiz', '作業 sunday', '作業 undated']);
    expect(result.signals.find((signal) => signal.title === '作業 quiz')?.kind).toBe('quiz');
  });

  test('the window ends on the last whole Taipei day inside seven days of the read, less the slack', () => {
    expect(agentCourseworkUntil(now)).toBe(sunday);
    // Stamped just after midnight, the read itself began before midnight: Sunday is not claimed.
    expect(agentCourseworkUntil(Date.parse('2026-11-02T00:05:00+08:00'))).toBe(sunday - DAY);
    expect(agentCourseworkUntil(Date.parse('2026-11-02T00:09:59.998+08:00'))).toBe(sunday - DAY);
    expect(agentCourseworkUntil(Date.parse('2026-11-02T00:09:59.999+08:00'))).toBe(sunday);
    expect(agentCourseworkUntil(Date.parse('2026-11-02T23:59:00+08:00'))).toBe(sunday);
    expect(agentCourseworkUntil(Date.parse('2026-11-03T00:10:00+08:00'))).toBe(sunday + DAY);
    // The window follows the read, not the pass that uses it.
    expect(courseworkSignals([], true, { now: now + 30 * HOUR, checkedAt: now }).until).toBe(sunday);
  });

  test('an item that slides into the window on a later day is not new; one missing inside the earlier window is', () => {
    const world = (at: number, tasks: InboxTask[]) =>
      buildAgentWorld({ schoolId: 'pu', now: at, parts: [courseworkSignals(tasks, true, { now: at, checkedAt: at })] });
    const tuesday = now + DAY;
    const before = world(now, [task('a', now + 2 * DAY)]);
    expect(before.coverage.coursework?.until).toBe(sunday);
    // "report" is due next Monday noon: outside Monday's window, inside Tuesday's.
    const after = world(tuesday, [task('a', now + 2 * DAY), task('report', sunday + 12 * HOUR), task('quiz', now + 3 * DAY)]);
    expect(after.coverage.coursework?.until).toBe(sunday + DAY);
    const added = diffAgentWorlds(before, after).flatMap((change) => (change.type === 'added' ? [change.signal.title] : []));
    expect(added).toEqual(['作業 quiz']);
    expect(after.signals.map((signal) => signal.title)).toContain('作業 report');
  });

  test('work that fell behind the 7-day window is carried for 36 hours, not reported as done', () => {
    const memory = createAgentCourseworkMemory();
    const old = task('old', now - 6.9 * DAY);
    courseworkSignals([old, task('done', now + DAY)], true, { now, checkedAt: now, memory });
    // A day later the source no longer lists either: "old" aged out, "done" was handed in.
    const later = now + DAY;
    const next = courseworkSignals([], true, { now: later, checkedAt: later, memory });
    expect(next.signals.map((signal) => signal.title)).toEqual(['作業 old']);
    expect(next.signals[0]?.state).toBe('open');
    const muchLater = now + 37 * HOUR;
    expect(courseworkSignals([], true, { now: muchLater, checkedAt: muchLater, memory }).signals).toEqual([]);
  });

  test('a partial list is partial', () => {
    expect(courseworkSignals([task('a', now + DAY)], false, { now, checkedAt: now }).status).toBe('partial');
  });
});

describe('clocks', () => {
  test('a reading dated more than a minute ahead counts as never read', () => {
    expect(agentReadAt(now + 30_000, now)).toBe(now + 30_000);
    expect(agentReadAt(now + 61_000, now)).toBe(0);
    expect(agentReadAt(now - HOUR, now)).toBe(now - HOUR);
  });

  test('a future-dated network part is never the freshest copy; a future-dated stored copy gives way', () => {
    const fresh: AgentWorldPart = { domain: 'coursework', status: 'ready', checkedAt: now - 1000, signals: [] };
    const future: AgentWorldPart = { domain: 'coursework', status: 'ready', checkedAt: now + HOUR, signals: [] };
    expect(freshestParts([future], null, now)).toEqual([]);
    const storedFuture = buildAgentWorld({ schoolId: 'pu', now: now + HOUR, parts: [future] });
    expect(freshestParts([fresh], storedFuture, now)).toEqual([fresh]);
    const storedNewer = buildAgentWorld({ schoolId: 'pu', now, parts: [{ ...fresh, checkedAt: now - 10 }] });
    expect(freshestParts([fresh], storedNewer, now)).toEqual([]);
    // Device parts are never filtered.
    const device: AgentWorldPart = { domain: 'class', status: 'ready', checkedAt: now + HOUR, signals: [] };
    expect(freshestParts([device], storedNewer, now)).toEqual([device]);
  });
});

test('announcements are read on our own only while a watch could match one', () => {
  expect(watchesNeedAnnouncements([])).toBe(false);
  expect(watchesNeedAnnouncements({ watches: [{ domains: ['announcement'] } as never] })).toBe(true);
  expect(watchesNeedAnnouncements([{ domains: [] } as never])).toBe(true);
  expect(watchesNeedAnnouncements([{ domains: ['coursework'] } as never])).toBe(false);
});

test('a feed whose every source is down is an error, not an empty campus', async () => {
  const down = async () => ({ announcements: [], sources: [{ sourceId: 's', office: 'o', status: 'unavailable' as const, message: '' }], allUnavailable: true });
  await expect(loadAgentAnnouncementReading('pu', () => now, down)).rejects.toThrow();
  const fine = async () => ({
    announcements: [{ id: 'n1', title: '公告', body: '', publishedAt: '2026-11-01' }],
    sources: [{ sourceId: 's', office: 'o', status: 'healthy' as const, message: '' }],
    allUnavailable: false,
  });
  const reading = await loadAgentAnnouncementReading('pu', () => now, fine as never);
  expect(reading).toMatchObject({ ownerKey: '*', schoolId: 'pu', checkedAt: now, complete: true });
  expect(reading?.value.rows).toHaveLength(1);
});
