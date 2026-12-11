import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AgentWorld, AgentWorldPart } from '@campus/shared/src/agentPerception';
import type { AgentWatch } from '@campus/shared/src/agentWatch';
import { dormStorageKey } from '@campus/shared/src/dormitory';
import type { ClassException, PersonalImportRecord } from '@campus/shared/src/imports/types';
import {
  classExceptionOriginal,
  classMeetingKey,
  manualClassRecords,
} from '@campus/shared/src/timetable/classExceptions';
import { cleanMeta, type PersonalCourse } from '@campus/shared';

// Never touch a real Firebase app; the timetable store imports it at module level.
vi.mock('@/lib/firebase', () => ({
  getAuth: () => null,
  getDb: () => ({}),
  getFunctionsInstance: () => ({}),
  getCloudFunctionUrl: (name: string) => `/api/fn/${name}`,
  isFirebaseConfigured: () => false,
}));
// The device stores stay real by default (so a storage-format drift fails here);
// individual tests replace them only to force a throw or to inspect arguments.
vi.mock('@/lib/personalImports', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/personalImports')>();
  return { ...actual, readPersonalImports: vi.fn(actual.readPersonalImports) };
});
vi.mock('@/lib/timetable/store', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/timetable/store')>();
  return { ...actual, readPersonalTimetableOnDevice: vi.fn(actual.readPersonalTimetableOnDevice) };
});
const network = vi.hoisted(() => ({
  browserRequest: vi.fn(),
  loadNuniHomeData: vi.fn(),
  loadHomeData: vi.fn(),
  loadRecentAnnouncements: vi.fn(),
}));
vi.mock('@/features/nuni/Session', () => ({ browserRequest: network.browserRequest }));
vi.mock('@/lib/nuniHomeOverview', () => ({ loadNuniHomeData: network.loadNuniHomeData }));
vi.mock('@/lib/homeOverview', () => ({ loadHomeData: network.loadHomeData }));
vi.mock('@/app/announcements/publicAnnouncements', () => ({
  loadRecentAnnouncements: network.loadRecentAnnouncements,
}));

import { personalImportsStorageKey, readPersonalImports } from '@/lib/personalImports';
import { readPersonalTimetableOnDevice } from '@/lib/timetable/store';
import {
  AGENT_ANNOUNCEMENT_ROWS,
  agentAnnouncementRows,
  publishAgentTodayReading,
  readAgentTodayReading,
  resetAgentReadings,
  type AgentTodayReading,
} from './readings';
import {
  AGENT_ACCOUNT_DOMAINS,
  agentIdentityReader,
  agentIdentityTodayKey,
  agentSourceCheckedAt,
  collectDeviceParts,
  AGENT_CLOCK_SLACK_MS,
  agentReadAt,
  freshestParts,
  loadAgentAnnouncementReading,
  loadAgentTodayReading,
  partFromAnnouncements,
  partsFromTodayReading,
  watchesNeedAnnouncements,
  type AgentPerceptionIdentity,
} from './collect';

// Monday morning in Taipei, first semester of ROC year 115.
const NOW = new Date('2026-12-07T09:55:00+08:00').getTime();
const SECOND = 1_000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;
const SCHOOL = 'pu';

function identity(patch: Partial<AgentPerceptionIdentity> & { owner?: string; schoolId?: string } = {}): AgentPerceptionIdentity {
  const { owner = 'platform:acc-1', schoolId = SCHOOL, ...rest } = patch;
  return { scope: { owner, schoolId }, uid: null, accountId: 'acc-1', context: 'ctx-1', ...rest };
}

const course: PersonalCourse = {
  id: 'c-1',
  name: '資料庫系統',
  day: 1,
  start: 2,
  end: 3,
  teacher: '王老師',
  room: '任垣305',
  color: 'blue',
};

function manualTimetable(courses: PersonalCourse[] = [course], classExceptions?: ClassException[], meta = {}) {
  return {
    courses,
    meta: cleanMeta(meta),
    shareWithFriends: true,
    updatedAt: '2026-11-01T00:00:00.000Z',
    schoolId: SCHOOL,
    ...(classExceptions ? { classExceptions } : {}),
  };
}

/** Same key and JSON the timetable editor writes. */
function storeManualTimetable(ownerKey: string, value: unknown) {
  localStorage.setItem(`campus-one-personal-timetable:${ownerKey}:${SCHOOL}`, JSON.stringify(value));
}

function importRecord(patch: Partial<PersonalImportRecord>): PersonalImportRecord {
  return {
    id: 'r-1',
    batchId: 'b-1',
    importedAt: '2026-11-01T00:00:00.000Z',
    kind: 'timetable',
    schoolId: SCHOOL,
    academicYear: '115',
    semester: '1',
    title: '演算法',
    teacher: '李老師',
    location: '主顧101',
    dayOfWeek: 2,
    startTime: '13:10',
    endTime: '15:00',
    source: { type: 'paste', line: 1, rawText: '' },
    ...patch,
  } as PersonalImportRecord;
}

/** Same key and ledger shape the import center writes. */
function storeImports(owner: string, records: PersonalImportRecord[]) {
  localStorage.setItem(
    personalImportsStorageKey({ owner, schoolId: SCHOOL }),
    JSON.stringify({ version: 1, records }),
  );
}

function part(parts: AgentWorldPart[], domain: string) {
  return parts.find((item) => item.domain === domain);
}

function world(coverage: AgentWorld['coverage']): AgentWorld {
  return { version: 1, schoolId: SCHOOL, capturedAt: NOW, coverage, signals: [] };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  localStorage.clear();
  resetAgentReadings();
});

afterEach(() => {
  vi.mocked(readPersonalImports).mockReset();
  vi.mocked(readPersonalTimetableOnDevice).mockReset();
  for (const mock of Object.values(network)) mock.mockReset();
  vi.restoreAllMocks();
  vi.useRealTimers();
  localStorage.clear();
  resetAgentReadings();
});

describe('collectDeviceParts: classes and calendar', () => {
  it('reads the hand-entered timetable from the real device store and reports this week as ready', () => {
    storeManualTimetable('platform:acc-1', manualTimetable());
    const parts = collectDeviceParts(identity(), NOW);
    const classes = part(parts, 'class')!;
    expect(classes.status).toBe('ready');
    expect(classes.checkedAt).toBe(NOW);
    expect(classes.signals.length).toBeGreaterThan(0);
    expect(classes.signals.every((signal) => signal.title === '資料庫系統')).toBe(true);
    // Monday 2026-12-07, period 2 at pu.
    expect(classes.signals.some((signal) => signal.startsAt! >= NOW - 2 * HOUR && signal.startsAt! < NOW + 2 * HOUR)).toBe(true);
    expect(part(parts, 'calendar')).toMatchObject({ status: 'ready', signals: [] });
  });

  it('merges imported classes with hand-entered ones from the real stores', () => {
    storeImports('platform:acc-1', [importRecord({})]);
    // Same term label as the import, so both belong to the week being described.
    storeManualTimetable('platform:acc-1', manualTimetable([course], undefined, { year: '115', semester: '1' }));
    const classes = part(collectDeviceParts(identity(), NOW), 'class')!;
    const titles = new Set(classes.signals.map((signal) => signal.title));
    expect(titles).toEqual(new Set(['演算法', '資料庫系統']));
  });

  it('applies a one-off cancellation stored with the hand-entered timetable', () => {
    const original = classExceptionOriginal(manualClassRecords(manualTimetable())[0]);
    const cancel: ClassException = {
      id: 'x-1',
      courseKey: classMeetingKey(original),
      originalDate: '2026-12-07',
      kind: 'cancel',
      createdAt: '2026-12-01T00:00:00.000Z',
      original,
    };
    storeManualTimetable('platform:acc-1', manualTimetable([course], [cancel]));
    const classes = part(collectDeviceParts(identity(), NOW), 'class')!;
    const today = classes.signals.filter((signal) => signal.startsAt! < NOW + DAY && signal.startsAt! > NOW - DAY);
    expect(today).toHaveLength(1);
    expect(today[0]).toMatchObject({ state: 'cancelled', title: '資料庫系統' });
    expect(classes.signals.some((signal) => signal.state === 'active')).toBe(false);
  });

  it('reads a guest timetable under the "local" owner, as the timetable page stores it', () => {
    storeManualTimetable('local', manualTimetable());
    const parts = collectDeviceParts(identity({ owner: 'guest', accountId: null, context: null }), NOW);
    expect(part(parts, 'class')!.signals.length).toBeGreaterThan(0);
    expect(readPersonalTimetableOnDevice).toHaveBeenCalledWith(SCHOOL, 'local');
  });

  it('passes a signed-in owner through unchanged to the timetable store', () => {
    collectDeviceParts(identity({ owner: 'platform:acc-1' }), NOW);
    expect(readPersonalTimetableOnDevice).toHaveBeenCalledWith(SCHOOL, 'platform:acc-1');
  });

  it('turns stored personal events into calendar signals from the real import store', () => {
    storeImports('platform:acc-1', [
      importRecord({ id: 'e-1', kind: 'events', title: '社團迎新', date: '2026-12-08', startTime: '18:00', endTime: '20:00', dayOfWeek: undefined }),
    ]);
    const calendar = part(collectDeviceParts(identity(), NOW), 'calendar')!;
    expect(calendar.status).toBe('ready');
    expect(calendar.signals).toHaveLength(1);
    expect(calendar.signals[0]).toMatchObject({
      title: '社團迎新',
      startsAt: new Date('2026-12-08T18:00:00+08:00').getTime(),
    });
  });

  it('reports a corrupt import ledger as unavailable for both classes and calendar, never as empty', () => {
    localStorage.setItem(personalImportsStorageKey({ owner: 'platform:acc-1', schoolId: SCHOOL }), '{not json');
    storeManualTimetable('platform:acc-1', manualTimetable());
    const parts = collectDeviceParts(identity(), NOW);
    expect(part(parts, 'class')).toEqual({ domain: 'class', status: 'unavailable', signals: [] });
    expect(part(parts, 'calendar')).toEqual({ domain: 'calendar', status: 'unavailable', signals: [] });
  });

  it('reports unavailable classes and calendar when the import store throws', () => {
    vi.mocked(readPersonalImports).mockImplementation(() => {
      throw new Error('blocked');
    });
    const parts = collectDeviceParts(identity(), NOW);
    expect(part(parts, 'class')!.status).toBe('unavailable');
    expect(part(parts, 'calendar')!.status).toBe('unavailable');
    expect(readPersonalTimetableOnDevice).not.toHaveBeenCalled();
  });

  it('keeps imported classes as partial with a note when the hand-entered timetable is corrupt', () => {
    storeImports('platform:acc-1', [importRecord({})]);
    localStorage.setItem(`campus-one-personal-timetable:platform:acc-1:${SCHOOL}`, '{broken');
    const parts = collectDeviceParts(identity(), NOW);
    const classes = part(parts, 'class')!;
    expect(classes).toMatchObject({ status: 'partial', note: 'manual_unreadable', checkedAt: NOW });
    expect(classes.signals.map((signal) => signal.title)).toContain('演算法');
    // The calendar does not depend on the manual timetable.
    expect(part(parts, 'calendar')!.status).toBe('ready');
  });

  it('reports classes as unavailable when the hand-entered timetable is corrupt and imports hold no classes', () => {
    localStorage.setItem(`campus-one-personal-timetable:platform:acc-1:${SCHOOL}`, '{broken');
    const classes = part(collectDeviceParts(identity(), NOW), 'class')!;
    expect(classes).toEqual({ domain: 'class', status: 'unavailable', signals: [] });
  });

  it('reports classes as unavailable when the timetable store throws and imports hold no classes', () => {
    vi.mocked(readPersonalTimetableOnDevice).mockImplementation(() => {
      throw new Error('blocked');
    });
    expect(part(collectDeviceParts(identity(), NOW), 'class')!.status).toBe('unavailable');
  });

  it('reports a device without any timetable as missing, not as an empty ready week', () => {
    const classes = part(collectDeviceParts(identity(), NOW), 'class')!;
    expect(classes.status).toBe('missing');
    expect(classes.signals).toEqual([]);
  });

  it('reports every device part as unavailable when localStorage itself throws', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new DOMException('denied', 'SecurityError');
    });
    const parts = collectDeviceParts(identity({ uid: 'u-1' }), NOW);
    expect(parts.map((item) => [item.domain, item.status])).toEqual([
      ['class', 'unavailable'],
      ['calendar', 'unavailable'],
      ['dormitory', 'unavailable'],
    ]);
  });
});

describe('collectDeviceParts: dormitory notebook', () => {
  const notebook = {
    version: 1,
    parcels: [{ id: 'p-1', title: '網購包裹', pickupPoint: '宿舍收發室', dueDate: '2026-12-10', collected: false, createdAt: NOW - DAY }],
    laundryEndAt: NOW + 30 * 60_000,
  };

  it.each([
    ['a school account', { uid: 'u-1', accountId: 'acc-1' }, 'firebase:u-1'],
    ['a platform account only', { uid: null, accountId: 'acc-1' }, 'platform:acc-1'],
    ['a guest', { uid: null, accountId: null, context: null, owner: 'guest' }, 'guest'],
  ])('reads the notebook of %s under the owner the dormitory page uses', (_label, patch, owner) => {
    localStorage.setItem(dormStorageKey(owner, SCHOOL), JSON.stringify(notebook));
    const dormitory = part(collectDeviceParts(identity(patch), NOW), 'dormitory')!;
    expect(dormitory.status).toBe('ready');
    expect(dormitory.checkedAt).toBe(NOW);
    expect(dormitory.signals.map((signal) => signal.title).sort()).toEqual(['洗衣', '網購包裹'].sort());
  });

  it('never reads another owner\'s notebook', () => {
    localStorage.setItem(dormStorageKey('platform:acc-1', SCHOOL), JSON.stringify(notebook));
    // Signed in to a school account, the page files the notebook under firebase:<uid>.
    expect(part(collectDeviceParts(identity({ uid: 'u-1' }), NOW), 'dormitory')).toBeUndefined();
  });

  it('says nothing about a dormitory that was never opened', () => {
    expect(part(collectDeviceParts(identity(), NOW), 'dormitory')).toBeUndefined();
    expect(part(collectDeviceParts(identity(), NOW, world({})), 'dormitory')).toBeUndefined();
  });

  it('clears a previously covered notebook that is gone with missing/no_notebook', () => {
    const previous = world({ dormitory: { status: 'ready', checkedAt: NOW - HOUR, note: '' } });
    expect(part(collectDeviceParts(identity(), NOW, previous), 'dormitory')).toEqual({
      domain: 'dormitory',
      status: 'missing',
      note: 'no_notebook',
      signals: [],
    });
  });

  it('reports an unparsable notebook as unavailable', () => {
    localStorage.setItem(dormStorageKey('platform:acc-1', SCHOOL), '{oops');
    expect(part(collectDeviceParts(identity(), NOW), 'dormitory')).toEqual({
      domain: 'dormitory',
      status: 'unavailable',
      signals: [],
    });
  });

  it('reports the notebook as unavailable when only its storage read throws', () => {
    const real = Storage.prototype.getItem;
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(function (this: Storage, key: string) {
      if (key.startsWith('campus.dormitory.v1:')) throw new DOMException('denied', 'SecurityError');
      return real.call(this, key);
    });
    const parts = collectDeviceParts(identity(), NOW);
    expect(part(parts, 'dormitory')!.status).toBe('unavailable');
    expect(part(parts, 'class')!.status).not.toBe('unavailable');
  });

  it('has no dormitory part for the personal (no campus) scope', () => {
    localStorage.setItem(dormStorageKey('platform:acc-1', 'personal'), JSON.stringify(notebook));
    const previous = world({ dormitory: { status: 'ready', checkedAt: NOW - HOUR, note: '' } });
    const parts = collectDeviceParts(identity({ schoolId: 'personal' }), NOW, previous);
    expect(part(parts, 'dormitory')).toBeUndefined();
  });
});

describe('partsFromTodayReading', () => {
  const reading = (ownerKey: string): AgentTodayReading => ({
    ownerKey,
    snapshot: {
      tasks: [],
      recentFeedback: [],
      unreadCount: 2,
      sources: [{ source: 'school', loading: false, error: null, partialError: null, updatedAt: new Date(NOW).toISOString() }],
    },
  });

  it('reports coursework and feedback as not connected when signed out', () => {
    const parts = partsFromTodayReading(identity({ accountId: null, context: null, uid: null }), reading('school:u-1'));
    expect(parts).toEqual([
      { domain: 'coursework', status: 'missing', note: 'not_connected', signals: [] },
      { domain: 'feedback', status: 'missing', note: 'not_connected', signals: [] },
    ]);
  });

  it('returns nothing without a reading, so the carried picture is kept', () => {
    expect(partsFromTodayReading(identity({ uid: 'u-1' }), null)).toEqual([]);
  });

  it('never uses a reading published by another identity', () => {
    const me = identity({ accountId: null, context: null, uid: 'u-1' });
    expect(partsFromTodayReading(me, reading('school:u-2'))).toEqual([]);
    // Same school uid, but the reading was made with a platform session attached.
    expect(partsFromTodayReading(me, reading('nuni:ctx-1:acc-1:school:u-1'))).toEqual([]);
  });

  it('uses a reading of the same identity', () => {
    const me = identity({ accountId: null, context: null, uid: 'u-1' });
    expect(agentIdentityTodayKey(me)).toBe('school:u-1');
    const parts = partsFromTodayReading(me, reading('school:u-1'));
    expect(parts.map((item) => [item.domain, item.status])).toEqual([
      ['coursework', 'ready'],
      ['feedback', 'ready'],
      ['notification', 'ready'],
    ]);
    expect(part(parts, 'notification')!.checkedAt).toBe(NOW);
  });
});

describe('partFromAnnouncements', () => {
  const rows = (count: number) =>
    Array.from({ length: count }, (_, index) => ({
      id: `a-${index}`,
      title: `公告 ${index}`,
      publishedAt: new Date(NOW - (index + 1) * HOUR).toISOString(),
    }));

  it('ignores a reading of another school', () => {
    expect(partFromAnnouncements(identity(), { schoolId: 'ncku', at: NOW, rows: rows(3) }, NOW)).toEqual([]);
    expect(partFromAnnouncements(identity(), null, NOW)).toEqual([]);
  });

  it('turns at most 100 announcements into signals, stamped with the reading time', () => {
    const [announcement] = partFromAnnouncements(identity(), { schoolId: SCHOOL, at: NOW - 5 * 60_000, rows: rows(130) }, NOW);
    expect(announcement.domain).toBe('announcement');
    expect(announcement.status).toBe('ready');
    expect(announcement.checkedAt).toBe(NOW - 5 * 60_000);
    expect(announcement.signals).toHaveLength(100);
    // Newest first, so the cut drops the oldest.
    expect(announcement.signals[0].title).toBe('公告 0');
  });
});

describe('freshestParts', () => {
  const coursework = (status: AgentWorldPart['status'], checkedAt?: number): AgentWorldPart => ({
    domain: 'coursework',
    status,
    checkedAt,
    signals: [],
  });

  it('keeps every part when nothing is stored yet', () => {
    const parts = [coursework('ready', NOW - DAY), coursework('unavailable')];
    expect(freshestParts(parts, null)).toEqual(parts);
  });

  it('always keeps device domains, whatever is stored', () => {
    const stored = world({
      class: { status: 'ready', checkedAt: NOW, note: '' },
      calendar: { status: 'ready', checkedAt: NOW, note: '' },
      dormitory: { status: 'ready', checkedAt: NOW, note: '' },
    });
    const parts: AgentWorldPart[] = [
      { domain: 'class', status: 'ready', checkedAt: NOW - DAY, signals: [] },
      { domain: 'calendar', status: 'unavailable', signals: [] },
      { domain: 'dormitory', status: 'missing', note: 'no_notebook', signals: [] },
    ];
    expect(freshestParts(parts, stored)).toEqual(parts);
  });

  it.each([
    // [stored status, stored checkedAt, part, kept]
    ['ready', NOW, coursework('ready', NOW - 1), false],
    ['ready', NOW, coursework('ready', NOW), true],
    ['ready', NOW, coursework('ready', NOW + 1), true],
    ['partial', NOW, coursework('partial', NOW - 1), false],
    ['partial', NOW, coursework('ready', NOW + 1), true],
    ['ready', NOW, coursework('ready'), false],
    ['ready', NOW, coursework('missing'), true],
    ['ready', NOW, coursework('off'), true],
    ['ready', NOW, coursework('unavailable'), false],
    ['partial', NOW, coursework('unavailable'), false],
    ['unavailable', NOW, coursework('ready', NOW - DAY), true],
    ['missing', NOW, coursework('ready', NOW - DAY), true],
    ['unavailable', NOW, coursework('unavailable'), true],
  ] as const)('stored %s at %s vs part %o -> kept %s', (status, checkedAt, incoming, kept) => {
    const stored = world({ coursework: { status, checkedAt, note: '' } });
    expect(freshestParts([incoming], stored)).toEqual(kept ? [incoming] : []);
  });

  it('keeps a network part the stored picture has never covered', () => {
    const incoming: AgentWorldPart = { domain: 'announcement', status: 'ready', checkedAt: 1, signals: [] };
    expect(freshestParts([incoming], world({}))).toEqual([incoming]);
  });

  it('judges each network domain against its own stored coverage', () => {
    const stored = world({
      coursework: { status: 'ready', checkedAt: NOW, note: '' },
      notification: { status: 'ready', checkedAt: NOW - DAY, note: '' },
    });
    const parts: AgentWorldPart[] = [
      coursework('ready', NOW - HOUR),
      { domain: 'notification', status: 'ready', checkedAt: NOW - HOUR, signals: [] },
    ];
    expect(freshestParts(parts, stored).map((item) => item.domain)).toEqual(['notification']);
  });
});

describe('readings dated by a clock that was since put back', () => {
  const coursework = (status: AgentWorldPart['status'], checkedAt?: number): AgentWorldPart => ({
    domain: 'coursework',
    status,
    checkedAt,
    signals: [],
  });

  it.each([
    [NOW - HOUR, NOW - HOUR],
    [NOW, NOW],
    // Two tabs read the same clock a moment apart.
    [NOW + 500, NOW + 500],
    [NOW + AGENT_CLOCK_SLACK_MS, NOW + AGENT_CLOCK_SLACK_MS],
    [NOW + AGENT_CLOCK_SLACK_MS + 1, 0],
    [NOW + 8 * HOUR, 0],
    [0, 0],
    [-5, 0],
    [Number.NaN, 0],
    [Number.POSITIVE_INFINITY, 0],
    [null, 0],
    [undefined, 0],
  ])('agentReadAt(%s) -> %s', (at, expected) => {
    expect(agentReadAt(at, NOW)).toBe(expected);
  });

  it('a properly dated reading replaces a stored one dated in the future', () => {
    const stored = world({ coursework: { status: 'ready', checkedAt: NOW + 8 * HOUR, note: '' } });
    const incoming = coursework('ready', NOW - MINUTE);
    expect(freshestParts([incoming], stored, NOW)).toEqual([incoming]);
    // Without the time of the pass there is nothing to judge the stored date against.
    expect(freshestParts([incoming], stored)).toEqual([]);
  });

  it('a reading dated in the future is left out: how old it really is cannot be told', () => {
    const stored = world({ coursework: { status: 'ready', checkedAt: NOW - HOUR, note: '' } });
    expect(freshestParts([coursework('ready', NOW + 8 * HOUR)], stored, NOW)).toEqual([]);
    expect(freshestParts([coursework('partial', NOW + 8 * HOUR)], null, NOW)).toEqual([]);
    expect(freshestParts([coursework('ready', NOW + 8 * HOUR)], world({}), NOW)).toEqual([]);
  });

  it('what a part says without a date is kept as before', () => {
    const stored = world({ coursework: { status: 'ready', checkedAt: NOW + 8 * HOUR, note: '' } });
    expect(freshestParts([coursework('missing')], stored, NOW)).toEqual([coursework('missing')]);
    expect(freshestParts([coursework('unavailable')], stored, NOW)).toEqual([]);
  });

  it('device sources are stamped by the pass itself and always kept', () => {
    const parts: AgentWorldPart[] = [{ domain: 'class', status: 'ready', checkedAt: NOW, signals: [] }];
    const stored = world({ class: { status: 'ready', checkedAt: NOW + 8 * HOUR, note: '' } });
    expect(freshestParts(parts, stored, NOW)).toEqual(parts);
  });

  it('a moment of difference between two tabs is not a clock change', () => {
    const stored = world({ coursework: { status: 'ready', checkedAt: NOW + 500, note: '' } });
    expect(freshestParts([coursework('ready', NOW - SECOND)], stored, NOW)).toEqual([]);
    expect(freshestParts([coursework('ready', NOW + 800)], stored, NOW)).toEqual([coursework('ready', NOW + 800)]);
  });

  it('agentSourceCheckedAt reports a stored future date as never read when given the time', () => {
    const stored = world({ coursework: { status: 'ready', checkedAt: NOW + 8 * HOUR, note: '' } });
    expect(agentSourceCheckedAt(stored, 'coursework', NOW)).toBe(0);
    expect(agentSourceCheckedAt(stored, 'coursework')).toBe(NOW + 8 * HOUR);
  });
});

describe('agentSourceCheckedAt and watchesNeedAnnouncements', () => {
  it('returns the last successful read time and 0 otherwise', () => {
    const stored = world({
      coursework: { status: 'ready', checkedAt: NOW - HOUR, note: '' },
      feedback: { status: 'partial', checkedAt: NOW - 2 * HOUR, note: '' },
      notification: { status: 'unavailable', checkedAt: NOW, note: '' },
      announcement: { status: 'ready', checkedAt: null, note: '' },
    });
    expect(agentSourceCheckedAt(stored, 'coursework')).toBe(NOW - HOUR);
    expect(agentSourceCheckedAt(stored, 'feedback')).toBe(NOW - 2 * HOUR);
    expect(agentSourceCheckedAt(stored, 'notification')).toBe(0);
    expect(agentSourceCheckedAt(stored, 'announcement')).toBe(0);
    expect(agentSourceCheckedAt(stored, 'class')).toBe(0);
    expect(agentSourceCheckedAt(null, 'coursework')).toBe(0);
  });

  it('asks for announcements only while a watch could match one', () => {
    const watch = (domains: AgentWatch['domains']) => ({ domains }) as unknown as AgentWatch;
    expect(watchesNeedAnnouncements([])).toBe(false);
    expect(watchesNeedAnnouncements([watch(['coursework', 'class'])])).toBe(false);
    expect(watchesNeedAnnouncements([watch(['coursework']), watch(['announcement'])])).toBe(true);
    // A watch without domains listens everywhere.
    expect(watchesNeedAnnouncements([watch([])])).toBe(true);
  });
});

describe('loadAgentTodayReading', () => {
  const home = (title: string, unreadCount = 0) => ({
    unreadCount,
    courses: [{ id: 'course-1', name: '資料庫系統', role: 'student' }],
    tasks: [{ id: `t-${title}`, courseId: 'course-1', courseName: '資料庫系統', title, dueAt: new Date(NOW + DAY).toISOString() }],
    recentFeedback: [],
  });

  it('returns null and reads nothing when signed out', async () => {
    await expect(loadAgentTodayReading(identity({ accountId: null, context: null, uid: null }))).resolves.toBeNull();
    expect(network.loadNuniHomeData).not.toHaveBeenCalled();
    expect(network.loadHomeData).not.toHaveBeenCalled();
  });

  it('reads both accounts and keeps the platform source first even when the school answers first', async () => {
    let finishPlatform: (value: unknown) => void = () => {};
    network.loadNuniHomeData.mockReturnValue(new Promise((resolve) => (finishPlatform = resolve)));
    network.loadHomeData.mockResolvedValue(home('學校作業', 3));
    const pending = loadAgentTodayReading(identity({ uid: 'u-1' }));
    await vi.waitFor(() => expect(network.loadHomeData).toHaveBeenCalledWith('u-1'));
    finishPlatform(home('平台作業'));
    const reading = (await pending)!;
    expect(reading.ownerKey).toBe('nuni:ctx-1:acc-1:school:u-1');
    expect(reading.snapshot.sources.map((source) => source.source)).toEqual(['nuni', 'school']);
    expect(reading.snapshot.sources.every((source) => source.error === null)).toBe(true);
    expect(reading.snapshot.tasks.map((task) => task.title).sort()).toEqual(['學校作業', '平台作業'].sort());
    expect(reading.snapshot.unreadCount).toBe(3);
  });

  it('sends platform requests with the session context and the platform account', async () => {
    network.loadNuniHomeData.mockImplementation(async (transport: (path: string, input?: unknown) => unknown, accountId: string) => {
      await transport('/home', { method: 'GET' });
      expect(accountId).toBe('acc-1');
      return home('平台作業');
    });
    network.browserRequest.mockResolvedValue({});
    await loadAgentTodayReading(identity());
    expect(network.browserRequest).toHaveBeenCalledWith('/home', 'ctx-1', { method: 'GET' });
    expect(network.loadHomeData).not.toHaveBeenCalled();
  });

  it('records a failing school read as an error source instead of hiding the platform data or reporting nothing due', async () => {
    network.loadNuniHomeData.mockResolvedValue(home('平台作業'));
    network.loadHomeData.mockRejectedValue(new Error('permission-denied'));
    const me = identity({ uid: 'u-1' });
    const reading = (await loadAgentTodayReading(me))!;
    expect(reading.snapshot.tasks.map((task) => task.title)).toEqual(['平台作業']);
    expect(reading.snapshot.sources).toEqual([
      expect.objectContaining({ source: 'nuni', error: null, updatedAt: new Date(NOW).toISOString() }),
      expect.objectContaining({ source: 'school', error: 'unavailable', updatedAt: null }),
    ]);
    // Downstream the picture is partial, never a clean "nothing due".
    const parts = partsFromTodayReading(me, reading);
    expect(part(parts, 'coursework')!.status).toBe('partial');
    // The shared adapter now reports the failed inbox read as unavailable, so the last count is
    // carried rather than zeroed (agentSources.ts changed after this test was first written).
    expect(part(parts, 'notification')).toEqual({ domain: 'notification', status: 'unavailable', signals: [] });
  });

  it('records a failing platform read (including a failed module load) without hiding the school data', async () => {
    network.loadNuniHomeData.mockRejectedValue(new Error('network'));
    network.loadHomeData.mockResolvedValue(home('學校作業', 1));
    const reading = (await loadAgentTodayReading(identity({ uid: 'u-1' })))!;
    expect(reading.snapshot.sources.map((source) => [source.source, source.error])).toEqual([
      ['nuni', 'unavailable'],
      ['school', null],
    ]);
    expect(reading.snapshot.tasks.map((task) => task.title)).toEqual(['學校作業']);
  });

  it('reports both sources as errors when both reads fail, which downstream means unavailable', async () => {
    network.loadNuniHomeData.mockRejectedValue(new Error('a'));
    network.loadHomeData.mockRejectedValue(new Error('b'));
    const me = identity({ uid: 'u-1' });
    const reading = (await loadAgentTodayReading(me))!;
    expect(reading.snapshot.tasks).toEqual([]);
    expect(reading.snapshot.sources.every((source) => source.error === 'unavailable')).toBe(true);
    expect(part(partsFromTodayReading(me, reading), 'coursework')!.status).toBe('unavailable');
  });

  it('keeps a partial task read as a partial error on its source', async () => {
    network.loadHomeData.mockResolvedValue({ ...home('學校作業'), tasksError: 'some courses failed' });
    const me = identity({ accountId: null, context: null, uid: 'u-1' });
    const reading = (await loadAgentTodayReading(me))!;
    expect(reading.ownerKey).toBe('school:u-1');
    expect(reading.snapshot.sources).toEqual([expect.objectContaining({ source: 'school', partialError: 'some courses failed' })]);
    expect(network.loadNuniHomeData).not.toHaveBeenCalled();
    expect(part(partsFromTodayReading(me, reading), 'coursework')!.status).toBe('partial');
  });
});

describe('loadAgentAnnouncementReading', () => {
  it.each(['', 'personal'])('reads nothing for school id %j', async (schoolId) => {
    await expect(loadAgentAnnouncementReading(schoolId)).resolves.toBeNull();
    await expect(loadAgentAnnouncementReading(schoolId, true)).resolves.toBeNull();
    expect(network.loadRecentAnnouncements).not.toHaveBeenCalled();
  });

  it('asks for 30 rows normally and keeps only the public fields', async () => {
    network.loadRecentAnnouncements.mockResolvedValue([
      { id: 'a-1', title: '停水通知', body: '全文', originalUrl: 'https://example.edu/a', publishedAt: '2026-12-06T00:00:00.000Z', office: '總務處' },
    ]);
    const reading = await loadAgentAnnouncementReading(SCHOOL);
    expect(network.loadRecentAnnouncements).toHaveBeenCalledWith(SCHOOL, 30);
    expect(reading).toEqual({
      schoolId: SCHOOL,
      at: NOW,
      rows: [{ id: 'a-1', title: '停水通知', publishedAt: '2026-12-06T00:00:00.000Z', summary: null, office: '總務處', source: null, category: null }],
    });
  });

  it('asks for the wider window when catching up', async () => {
    network.loadRecentAnnouncements.mockResolvedValue([]);
    await loadAgentAnnouncementReading(SCHOOL, true);
    expect(network.loadRecentAnnouncements).toHaveBeenCalledWith(SCHOOL, AGENT_ANNOUNCEMENT_ROWS);
    expect(AGENT_ANNOUNCEMENT_ROWS).toBe(120);
  });

  it('lets a rejected read propagate so the engine can retry', async () => {
    network.loadRecentAnnouncements.mockRejectedValue(new Error('unavailable'));
    await expect(loadAgentAnnouncementReading(SCHOOL)).rejects.toThrow('unavailable');
  });
});

describe('attack: deadlines are read on the Taipei clock', () => {
  const TODAY_END = new Date('2026-12-07T23:59:59+08:00').getTime();
  const school = [{ source: 'school' as const, loading: false, error: null, partialError: null, updatedAt: new Date(NOW).toISOString() }];
  const me = identity({ accountId: null, context: null, uid: 'u-1' });
  const task = (dueAt: string | null, dueMs: number | null) => ({
    canonicalId: `school:task:assignment:c-1:${dueAt}`,
    source: 'school' as const,
    sourceId: `t-${dueAt}`,
    courseId: 'c-1',
    courseName: '資料庫系統',
    kind: 'assignment' as const,
    title: '期末報告',
    dueAt,
    dueMs,
    urgency: 'upcoming' as const,
    acceptsLate: false,
    href: '/course/c-1',
  });
  const dueOf = (dueAt: string | null, dueMs: number | null) => {
    const reading: AgentTodayReading = {
      ownerKey: 'school:u-1',
      snapshot: { tasks: [task(dueAt, dueMs)], recentFeedback: [], unreadCount: 0, sources: school },
    };
    return part(partsFromTodayReading(me, reading), 'coursework')!.signals[0]?.dueAt;
  };

  it('treats a date-only deadline as the end of that Taipei day, so work due today is not reported overdue at 09:55', () => {
    // What a producer using Date.parse would hand over: a bare date read as UTC midnight (08:00 Taipei).
    const utcMidnight = Date.parse('2026-12-07');
    expect(utcMidnight).toBeLessThan(NOW);
    const due = dueOf('2026-12-07', utcMidnight);
    expect(due).toBe(TODAY_END);
    expect(due).toBeGreaterThan(NOW);
  });

  it('reads a zone-less date-time as Taipei wall time whatever zone the browser is in', () => {
    // A browser in UTC would have read 10:00 as 18:00 Taipei.
    expect(dueOf('2026-12-08T10:00', Date.parse('2026-12-08T10:00:00Z'))).toBe(new Date('2026-12-08T10:00:00+08:00').getTime());
  });

  it('keeps an explicit instant exactly as written', () => {
    const iso = '2026-12-08T15:59:00.000Z';
    expect(dueOf(iso, Date.parse(iso))).toBe(Date.parse(iso));
  });

  it('never turns an impossible date into another day; the snapshot value is kept', () => {
    expect(dueOf('2026-02-30', null)).toBeNull();
    expect(dueOf(null, null)).toBeNull();
  });

  it('applies the same rule to our own read, where the school store hands back a bare date', async () => {
    network.loadHomeData.mockResolvedValue({
      unreadCount: 0,
      courses: [{ id: 'c-1', name: '資料庫系統', role: 'student' }],
      tasks: [{ id: 't-1', courseId: 'c-1', courseName: '資料庫系統', title: '期末報告', dueAt: '2026-12-07' }],
      recentFeedback: [],
    });
    const reading = (await loadAgentTodayReading(me))!;
    const [signal] = part(partsFromTodayReading(me, reading), 'coursework')!.signals;
    expect(signal.dueAt).toBe(TODAY_END);
  });
});

describe('attack: an inbox count never outlives the school login it came from', () => {
  const platformOnly = identity({ uid: null });
  const platformReading: AgentTodayReading = {
    ownerKey: 'nuni:ctx-1:acc-1:school:',
    snapshot: {
      tasks: [],
      recentFeedback: [],
      unreadCount: 0,
      sources: [{ source: 'nuni', loading: false, error: null, partialError: null, updatedAt: new Date(NOW).toISOString() }],
    },
  };

  it('reports the inbox as not connected for a platform-only session, with or without a reading', () => {
    const notConnected = { domain: 'notification', status: 'missing', note: 'not_connected', signals: [] };
    expect(partsFromTodayReading(platformOnly, null)).toEqual([notConnected]);
    const parts = partsFromTodayReading(platformOnly, platformReading);
    expect(parts.map((item) => [item.domain, item.status])).toEqual([
      ['coursework', 'ready'],
      ['feedback', 'ready'],
      ['notification', 'missing'],
    ]);
  });

  it('replaces the count stored while a school login was attached once that login is gone', () => {
    // Same platform scope; the school account signed out since the last pass.
    const stored = world({ notification: { status: 'ready', checkedAt: NOW - 10 * 60_000, note: '' } });
    const kept = freshestParts(partsFromTodayReading(platformOnly, null), stored);
    expect(part(kept, 'notification')).toMatchObject({ status: 'missing', note: 'not_connected' });
  });

  it('still says nothing about the inbox for a school login whose reading has not arrived', () => {
    expect(partsFromTodayReading(identity({ uid: 'u-1' }), null)).toEqual([]);
  });
});

describe('agentIdentityReader', () => {
  it('is the same for a new session of the same accounts, and differs with either account', () => {
    const both = agentIdentityReader(identity({ uid: 'u-1' }));
    expect(agentIdentityReader(identity({ uid: 'u-1', context: 'ctx-2' }))).toBe(both);
    expect(agentIdentityReader(identity({ uid: null }))).not.toBe(both);
    expect(agentIdentityReader(identity({ uid: 'u-2' }))).not.toBe(both);
    expect(agentIdentityReader(identity({ uid: 'u-1', accountId: 'acc-2' }))).not.toBe(both);
    expect(agentIdentityReader(identity({ uid: 'u-1', accountId: null, context: null }))).not.toBe(both);
  });

  it('cannot be made to collide by ids that contain the separator', () => {
    expect(agentIdentityReader(identity({ accountId: 'a","b', uid: 'c' }))).not.toBe(
      agentIdentityReader(identity({ accountId: 'a', uid: 'b","c' })),
    );
  });

  it('names a guest too, so its copy is never mistaken for an account\'s', () => {
    const guest = agentIdentityReader(identity({ uid: null, accountId: null, context: null }));
    expect(guest).toBeTruthy();
    expect(guest.length).toBeLessThanOrEqual(200);
  });

  it('covers exactly the sources read with a sign-in', () => {
    expect([...AGENT_ACCOUNT_DOMAINS].sort()).toEqual(['coursework', 'feedback', 'notification']);
  });
});

describe('attack: the readings bus never hands one identity another one\'s facts', () => {
  const reading = (ownerKey: string): AgentTodayReading => ({
    ownerKey,
    snapshot: {
      tasks: [],
      recentFeedback: [],
      unreadCount: 7,
      sources: [{ source: 'school', loading: false, error: null, partialError: null, updatedAt: new Date(NOW).toISOString() }],
    },
  });

  it('after an account switch the next identity sees nothing of the previous one\'s reading, even on the first pass', () => {
    const alice = identity({ accountId: null, context: null, uid: 'alice' });
    const bob = identity({ accountId: null, context: null, uid: 'bob' });
    publishAgentTodayReading(reading(agentIdentityTodayKey(alice)!));
    expect(partsFromTodayReading(bob, readAgentTodayReading(agentIdentityTodayKey(bob)))).toEqual([]);
    // Signed out in between: reported as not connected, not as alice's 7 unread.
    const guest = identity({ owner: 'guest', accountId: null, context: null, uid: null });
    const parts = partsFromTodayReading(guest, readAgentTodayReading(agentIdentityTodayKey(guest)));
    expect(parts.every((item) => item.status === 'missing' && item.signals.length === 0)).toBe(true);
  });

  it('does not use a platform+school reading once the school login is dropped from the session', () => {
    publishAgentTodayReading(reading('nuni:ctx-1:acc-1:school:u-1'));
    const parts = partsFromTodayReading(identity({ uid: null }), readAgentTodayReading('nuni:ctx-1:acc-1:school:'));
    expect(part(parts, 'coursework')).toBeUndefined();
    expect(part(parts, 'notification')!.status).toBe('missing');
  });
});

describe('attack: dormitory notebook ownership across sign-in and sign-out', () => {
  const notebook = { version: 1, parcels: [{ id: 'p-9', title: '別人的包裹', pickupPoint: '收發室', collected: false, createdAt: NOW }] };

  it('a guest never reads the notebook of an account that used this device, and the account never reads the guest\'s', () => {
    localStorage.setItem(dormStorageKey('firebase:u-1', SCHOOL), JSON.stringify(notebook));
    const guest = identity({ owner: 'guest', uid: null, accountId: null, context: null });
    expect(part(collectDeviceParts(guest, NOW), 'dormitory')).toBeUndefined();
    localStorage.clear();
    localStorage.setItem(dormStorageKey('guest', SCHOOL), JSON.stringify(notebook));
    expect(part(collectDeviceParts(identity({ uid: 'u-1' }), NOW), 'dormitory')).toBeUndefined();
  });

  it('clears the school login\'s parcels when it signs out but the platform scope stays', () => {
    localStorage.setItem(dormStorageKey('firebase:u-1', SCHOOL), JSON.stringify(notebook));
    const before = part(collectDeviceParts(identity({ uid: 'u-1' }), NOW), 'dormitory')!;
    expect(before.signals).toHaveLength(1);
    const previous = world({ dormitory: { status: 'ready', checkedAt: NOW, note: '' } });
    expect(part(collectDeviceParts(identity({ uid: null }), NOW, previous), 'dormitory')).toMatchObject({
      status: 'missing',
      signals: [],
    });
  });
});

describe('attack: announcement rows from a page', () => {
  it('drops rows without a date, far in the future or older than the window, and counts a duplicate id once', () => {
    const rows = agentAnnouncementRows([
      { id: 'a-1', title: '停水通知', publishedAt: '2026-12-07T08:00:00+08:00' },
      { id: 'a-1', title: '停水通知（重複）', publishedAt: '2026-12-07T08:00:00+08:00' },
      { id: 'a-2', title: '沒有日期', publishedAt: '' },
      { id: 'a-3', title: '沒有日期 null', publishedAt: null },
      { id: 'a-4', title: '下個月的公告', publishedAt: '2027-01-07T08:00:00+08:00' },
      { id: 'a-5', title: '去年的公告', publishedAt: '2025-12-07T08:00:00+08:00' },
      // A bare date is a Taipei day, as the feed writes it.
      { id: 'a-6', title: '期末考週', publishedAt: '2026-12-07' },
    ]);
    const [announcement] = partFromAnnouncements(identity(), { schoolId: SCHOOL, at: NOW, rows }, NOW);
    expect(announcement.signals.map((signal) => signal.title)).toEqual(['停水通知', '期末考週']);
    expect(announcement.signals[1].publishedAt).toBe(new Date('2026-12-07T00:00:00+08:00').getTime());
  });

  it('stamps a reading with when it was read, not with the newest announcement in it', () => {
    const rows = agentAnnouncementRows([{ id: 'a-1', title: '停水通知', publishedAt: '2026-12-07T09:50:00+08:00' }]);
    const [announcement] = partFromAnnouncements(identity(), { schoolId: SCHOOL, at: NOW - 3 * HOUR, rows }, NOW);
    expect(announcement.checkedAt).toBe(NOW - 3 * HOUR);
    // A tab holding this old reading must not overwrite a newer check stored by another tab.
    const stored = world({ announcement: { status: 'ready', checkedAt: NOW - HOUR, note: '' } });
    expect(freshestParts([announcement], stored)).toEqual([]);
  });
});
