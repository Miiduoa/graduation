// @vitest-environment node
import { createHash } from 'node:crypto';
import { Timestamp } from 'firebase-admin/firestore';
import { describe, expect, it, vi } from 'vitest';
import { decodePuOfficialCreditAudit, type PuOfficialCreditAudit } from '@campus/shared/src/puOfficialCreditAudit';
import { createPuOfficialCreditAuditHandler, type PuOfficialCreditAuditSource } from './puOfficialCreditAuditHandler';
import type { PuTimetableFirestore } from './puTimetableHandler';
import { decodePuOfficialCreditAuditState } from '../puOfficialCreditAudit';
import { dispatchFnRequest } from './fnDispatch';
import { decodePuOfficialCreditAuditStorage, encodePuOfficialCreditAuditStorage } from './puOfficialCreditAuditStorage';
import { estimatePuSchoolDocumentBytes, fitsPuSchoolDocument, PU_SCHOOL_DOCUMENT_MAX_BYTES } from './puSchoolDocumentBudget';

const UID = 'pu-410000111';
const STUDENT = '410000111';
const NOW = Date.parse('2026-12-15T02:00:00.000Z');
const REVISION = 'a'.repeat(32);
const REF = `_puSessions/timetable-${createHash('sha256').update(UID).digest('hex')}`;
const auth = { uid: UID, token: { schoolId: 'pu', role: 'student' } };
const section = (title: string) => ({ availability: 'available' as const, title, text: '', tables: [
  { caption: title, columns: ['項目', '狀態'], rows: [[`${title}合成項目`, '已通過']] },
] });
function report(): PuOfficialCreditAudit {
  return { kind: 'pu-official-credit-audit', version: 1, source: 'pu_mypu_grade_review', officialAudit: true,
    studentId: STUDENT, cohortYear: '113', fetchedAt: new Date(NOW).toISOString(), partial: true,
    summaryAvailability: 'available', earnedCreditsSubtotal: 92, requiredGraduationCredits: 130,
    categories: [{ key: 'required', label: '必修', credits: 52 }],
    requiredCourses: { availability: 'available', title: '必修', rows: [{ grade: '4', semester: '1',
      name: '合成專題課程', termAttribute: '上', credits: 2, status: 'in_progress', statusText: '修習中' }] },
    generalEducation: [{ id: 'gradeGenNew', ...section('通識') }],
    graduationConditions: { availability: 'available', title: '畢業條件', rows: [{
      number: '1', name: '外語能力', description: '合成檢核項目', status: 'passed', statusText: '已通過',
      reviewUnit: '語言中心', tables: section('外語能力').tables,
    }] },
    minorDoubleMajor: section('輔系、雙主修'), programs: section('學程') };
}

function copyStoredRecord(data: Record<string, unknown>): Record<string, unknown> {
  const copy = structuredClone(data);
  // Firestore returns Timestamp instances, while structuredClone drops their
  // prototype. Keep these immutable values intact in the persistence double.
  for (const [key, value] of Object.entries(data)) if (value instanceof Timestamp) copy[key] = value;
  return copy;
}

function fixture(connected = true, signal?: AbortSignal) {
  const docs = new Map<string, Record<string, unknown>>([
    [`users/${UID}`, { schoolId: 'pu', studentId: STUDENT, role: 'student' }],
    [`schools/pu/members/${UID}`, { status: 'active', studentId: STUDENT }],
  ]);
  if (connected) docs.set(REF, { ownerUid: UID, studentId: STUDENT, purpose: 'timetable',
    timetableRevision: REVISION, cookies: { ALCAT: 'private-session' }, expiresAt: new Date(NOW + 60_000) });
  const ref = (path: string) => ({ path, get: async () => snapshot(path) });
  function snapshot(path: string) {
    const data = docs.get(path);
    return { exists: !!data, data: () => data ? copyStoredRecord(data) : undefined, ref: ref(path) };
  }
  const db: PuTimetableFirestore = {
    doc: ref,
    collection: path => ({ where: (field, _op, value) => ({ orderBy: () => ({ limit: count => ({
      get: async () => ({ docs: [...docs].filter(([key, data]) => key.startsWith(path + '/') && data[field] === value)
        .slice(0, count).map(([key]) => snapshot(key)) }),
    }) }) }) }),
    async runTransaction(work) {
      const writes: Array<() => void> = [];
      const result = await work({ get: async document => snapshot(document.path),
        set: (document, data) => { writes.push(() => { docs.set(document.path, copyStoredRecord(data)); }); },
        delete: document => { writes.push(() => { docs.delete(document.path); }); } });
      writes.forEach(write => write());
      return result;
    },
  };
  const read = vi.fn<PuOfficialCreditAuditSource['read']>().mockResolvedValue({ report: report(), mypuCookies: { MYPU: 'private-mypu' } });
  const source = { read };
  const handler = createPuOfficialCreditAuditHandler({ db, source, now: () => NOW, signal });
  const call = (data: unknown) => handler({ auth, data });
  const refresh = async () => call({ action: 'refresh', expectedRevision: (await call({ action: 'saved' })).revision });
  return { docs, db, source, read, handler, call, refresh };
}

describe('official school credit audit ownership and saved reads', () => {
  it('opens saved state without contacting school, then persists an explicit refresh under the existing private session', async () => {
    const f = fixture();
    const first = await f.call({ action: 'saved' });
    expect(first).toMatchObject({ connected: true, snapshot: null, ownerUid: UID });
    expect(f.read).not.toHaveBeenCalled();
    const updated = await f.refresh();
    expect(decodePuOfficialCreditAuditState(updated)).toEqual(updated);
    expect(updated.snapshot).toEqual(report());
    expect(f.read).toHaveBeenCalledExactlyOnceWith({ ALCAT: 'private-session' }, STUDENT,
      { signal: undefined, mypuCookies: null });
    expect(await f.call({ action: 'saved' })).toEqual(updated);
    expect(f.read).toHaveBeenCalledTimes(1);
    const stored = f.docs.get(REF)?.officialCreditAudit;
    expect(f.docs.get(REF)).toMatchObject({
      officialCreditAudit: encodePuOfficialCreditAuditStorage(report()), mypuCookies: { MYPU: 'private-mypu' },
    });
    expect(stored).toMatchObject({ kind: 'pu-official-credit-audit-storage', version: 1, report: {
      generalEducation: [{ tables: [{ rows: [{ cells: ['通識合成項目', '已通過'] }] }] }],
      graduationConditions: { rows: [{ tables: [{ rows: [{ cells: ['外語能力合成項目', '已通過'] }] }] }] },
      minorDoubleMajor: { tables: [{ rows: [{ cells: ['輔系、雙主修合成項目', '已通過'] }] }] },
      programs: { tables: [{ rows: [{ cells: ['學程合成項目', '已通過'] }] }] },
    } });
    expect(decodePuOfficialCreditAuditStorage(stored)).toEqual(report());
    expect(JSON.stringify(updated)).not.toMatch(/private-session|private-mypu|cookies|password|identity|pu-official-credit-audit-storage|"cells"/i);
  });

  it('does not invent a connection or read another owner when none exists', async () => {
    const f = fixture(false);
    f.docs.set('_puSessions/other', { ownerUid: 'different', studentId: '499999999', cookies: { x: 'other' }, expiresAt: new Date(NOW + 60_000) });
    expect(await f.call({ action: 'saved' })).toMatchObject({ connected: false, revision: null, snapshot: null });
    await expect(f.call({ action: 'refresh', expectedRevision: REVISION })).rejects.toMatchObject({ details: { code: 'PU_CREDIT_AUDIT_CONNECT_REQUIRED' } });
    expect(f.read).not.toHaveBeenCalled();
  });

  it.each([
    { action: 'saved', studentId: '499999999' }, { action: 'saved', refresh: true },
    { action: 'refresh', expectedRevision: REVISION, url: 'https://example.com' },
    { action: 'refresh', expectedRevision: REVISION, year: '114' }, { action: 'refresh' },
  ])('rejects client-selected scope or implicit refresh: %j', async data => {
    const f = fixture();
    await expect(f.call(data)).rejects.toMatchObject({ code: 'invalid-argument' });
    expect(f.read).not.toHaveBeenCalled();
  });

  it('retains the previous snapshot on temporary upstream failure without reporting refresh success', async () => {
    const f = fixture();
    const previous = await f.refresh();
    const saved = structuredClone(f.docs.get(REF));
    f.read.mockRejectedValueOnce(new Error('untrusted school response containing secrets'));
    await expect(f.refresh()).rejects.toMatchObject({ details: { code: 'PU_CREDIT_AUDIT_UNAVAILABLE' } });
    expect(await f.call({ action: 'saved' })).toEqual(previous);
    expect(f.docs.get(REF)).toEqual(saved);
  });

  it('preserves the saved report when a valid source report exceeds the private storage budget', async () => {
    const f = fixture();
    const previous = await f.refresh();
    const stored = structuredClone(f.docs.get(REF));
    const oversized = report();
    oversized.generalEducation[0].tables[0].rows = Array.from({ length: 100 }, () => ['x'.repeat(7_999)]);
    expect(decodePuOfficialCreditAudit(oversized)).not.toBeNull();
    f.read.mockResolvedValueOnce({ report: oversized, mypuCookies: { MYPU: 'oversized-private-mypu' } });
    await expect(f.refresh()).rejects.toMatchObject({ details: { code: 'PU_CREDIT_AUDIT_UNAVAILABLE' } });
    expect(f.docs.get(REF)).toEqual(stored);
    expect(await f.call({ action: 'saved' })).toEqual(previous);
  });

  it('refreshes a complete session read back with real Firestore Timestamp metadata', async () => {
    const f = fixture();
    const createdAt = Timestamp.fromMillis(NOW - 60_000);
    const expiresAt = Timestamp.fromMillis(NOW + 60_000);
    Object.assign(f.docs.get(REF)!, { createdAt, expiresAt });
    const updated = await f.refresh();
    expect(updated.snapshot).toEqual(report());
    expect(f.docs.get(REF)).toMatchObject({ createdAt, expiresAt });
    expect(f.docs.get(REF)?.createdAt).toBeInstanceOf(Timestamp);
    expect(f.docs.get(REF)?.expiresAt).toBeInstanceOf(Timestamp);
    expect(fitsPuSchoolDocument(REF, f.docs.get(REF))).toBe(true);
    expect(await f.call({ action: 'saved' })).toEqual(updated);
    expect(f.read).toHaveBeenCalledTimes(1);
  });

  it.each(['cookie jar', 'retained metadata'])('preserves the complete session when its %s and a valid audit together exceed the document limit', async part => {
    const f = fixture();
    const previous = await f.refresh();
    Object.assign(f.docs.get(REF)!, {
      createdAt: Timestamp.fromMillis(NOW - 60_000), expiresAt: Timestamp.fromMillis(NOW + 60_000),
      ...(part === 'cookie jar' ? { cookies: { ALCAT: 'x'.repeat(420_000) } }
        : { sourceMetadata: { cachedSummary: '學'.repeat(140_000) } }),
    });
    const stored = copyStoredRecord(f.docs.get(REF)!);
    expect(fitsPuSchoolDocument(REF, stored)).toBe(true);
    const large = report();
    large.generalEducation[0].tables[0].rows = Array.from({ length: 60 }, () => ['學'.repeat(3_500)]);
    const encoded = encodePuOfficialCreditAuditStorage(large);
    expect(decodePuOfficialCreditAuditStorage(encoded)).toEqual(large);
    expect(fitsPuSchoolDocument(REF, { officialCreditAudit: encoded })).toBe(true);
    const mypuCookies = { MYPU: 'large-report-private-mypu' };
    expect(estimatePuSchoolDocumentBytes(REF, { ...stored, officialCreditAudit: encoded, mypuCookies }))
      .toBeGreaterThan(PU_SCHOOL_DOCUMENT_MAX_BYTES);
    f.read.mockResolvedValueOnce({ report: large, mypuCookies });
    await expect(f.refresh()).rejects.toMatchObject({ code: 'unavailable', details: { code: 'PU_CREDIT_AUDIT_UNAVAILABLE' } });
    expect(f.docs.get(REF)).toEqual(stored);
    expect(await f.call({ action: 'saved' })).toEqual(previous);
    expect(f.read).toHaveBeenCalledTimes(2);
  });

  it('rejects a different student report and preserves the existing snapshot', async () => {
    const f = fixture();
    const previous = await f.refresh();
    f.read.mockResolvedValueOnce({ report: { ...report(), studentId: '499999999' }, mypuCookies: { MYPU: 'wrong' } });
    await expect(f.refresh()).rejects.toMatchObject({ details: { code: 'PU_CREDIT_AUDIT_IDENTITY_MISMATCH' } });
    expect(await f.call({ action: 'saved' })).toEqual(previous);
  });

  it.each(['delete', 'replace', 'revoke', 'pending'])('does not publish a late school reply after %s', async change => {
    const f = fixture();
    const previous = await f.refresh();
    f.read.mockImplementationOnce(async () => {
      if (change === 'delete') f.docs.delete(REF);
      if (change === 'replace') f.docs.set(REF, { ...f.docs.get(REF), timetableRevision: 'b'.repeat(32) });
      if (change === 'pending') f.docs.set(REF, { ...f.docs.get(REF), pendingTimetableRevision: 'b'.repeat(32) });
      if (change === 'revoke') f.docs.get(`schools/pu/members/${UID}`)!.status = 'inactive';
      return { report: { ...report(), earnedCreditsSubtotal: 100 }, mypuCookies: { MYPU: 'late' } };
    });
    await expect(f.call({ action: 'refresh', expectedRevision: previous.revision })).rejects.toThrow();
    expect(JSON.stringify(f.docs.get(REF)) ?? '').not.toContain('late');
    expect(decodePuOfficialCreditAuditStorage(f.docs.get(REF)?.officialCreditAudit))
      .not.toEqual(expect.objectContaining({ earnedCreditsSubtotal: 100 }));
  });

  it('clears a saved report when the connection revision changes and rejects the stale refresh', async () => {
    const f = fixture();
    const previous = await f.refresh();
    f.docs.get(REF)!.timetableRevision = 'b'.repeat(32);
    const changed = await f.call({ action: 'saved' });
    expect(changed.revision).not.toBe(previous.revision);
    expect(changed.snapshot).toBeNull();
    await expect(f.call({ action: 'refresh', expectedRevision: previous.revision })).rejects.toMatchObject({ details: { code: 'PU_CREDIT_AUDIT_REVISION_MISMATCH' } });
    expect(f.read).toHaveBeenCalledTimes(1);
  });

  it('requires authentication at the same-origin callable and never reads school for saved state', async () => {
    const f = fixture();
    const request = new Request('https://nuni.tw/api/fn/puOfficialCreditAudit', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ data: { action: 'saved' } }),
    });
    const response = await dispatchFnRequest('puOfficialCreditAudit', request, {
      db: f.db as never, verifyIdToken: vi.fn(), puOfficialCreditAuditSource: f.source,
    });
    expect(response.status).toBe(401);
    expect(f.read).not.toHaveBeenCalled();
  });
});
