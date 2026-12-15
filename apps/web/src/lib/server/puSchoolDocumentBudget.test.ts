// @vitest-environment node
import { Timestamp } from 'firebase-admin/firestore';
import { describe, expect, it, vi } from 'vitest';
import { decodePuOfficialCreditAudit } from '@campus/shared/src/puOfficialCreditAudit';
import { officialAuditFixture } from '../../test/puOfficialCreditAudit';
import { decodePuTimetableSnapshot, PU_TIMETABLE_MAX_ROWS } from '../puTimetable';
import { encodePuOfficialCreditAuditStorage, PU_OFFICIAL_CREDIT_AUDIT_STORAGE_MAX_BYTES } from './puOfficialCreditAuditStorage';
import {
  estimatePuSchoolDocumentBytes,
  fitsPuSchoolDocument,
  PU_SCHOOL_DOCUMENT_BUDGET_BYTES,
  PU_SCHOOL_DOCUMENT_MAX_BYTES,
  PU_SCHOOL_DOCUMENT_RESERVE_BYTES,
} from './puSchoolDocumentBudget';

const PATH = '_campusLoginHandoffs/timetable_' + 'a'.repeat(64);
const NOW = Date.parse('2026-12-15T02:00:00.000Z');

describe('complete school document capacity', () => {
  it('matches the 147-byte document in the official Firestore storage example', () => {
    expect(estimatePuSchoolDocumentBytes('users/jeff/tasks/my_task_id', {
      type: 'Personal', done: false, priority: 1, description: 'Learn Cloud Firestore',
    })).toBe(147);
  });

  it('counts UTF-8 path, key and value bytes, including supplementary characters', () => {
    expect(estimatePuSchoolDocumentBytes('學校/合成', { 課名: '資料庫🧪' })).toBe(83);
    const empty = estimatePuSchoolDocumentBytes(PATH, {});
    expect(estimatePuSchoolDocumentBytes(PATH, {
      rows: [{ name: '合成' }, { name: '甲' }], info: { credit: 3 }, flags: [true, false, null], empty: [],
    }) - empty).toBe(157);
  });

  it('counts stored Date and actual read-back SDK Timestamp metadata at eight bytes each', () => {
    const empty = estimatePuSchoolDocumentBytes(PATH, {});
    const dates = { createdAt: new Date(NOW), expiresAt: new Date(NOW + 600_000) };
    const timestamps = { createdAt: Timestamp.fromDate(dates.createdAt), expiresAt: Timestamp.fromDate(dates.expiresAt) };
    expect(estimatePuSchoolDocumentBytes(PATH, dates)).toBe(empty + 36);
    expect(estimatePuSchoolDocumentBytes(PATH, timestamps)).toBe(empty + 36);
    expect(fitsPuSchoolDocument(PATH, timestamps)).toBe(true);
  });

  it('budgets cookie values and all metadata while reserving room for a later claim', () => {
    const template = {
      ownerKey: 'platform:synthetic-owner', studentId: '410000001', purpose: 'timetable-login',
      cookies: { portal: '' }, createdAt: new Date(NOW), expiresAt: new Date(NOW + 600_000),
    };
    const remaining = PU_SCHOOL_DOCUMENT_BUDGET_BYTES - estimatePuSchoolDocumentBytes(PATH, template);
    const atBudget = { ...template, cookies: { portal: 'x'.repeat(remaining) } };
    expect(estimatePuSchoolDocumentBytes(PATH, atBudget)).toBe(PU_SCHOOL_DOCUMENT_BUDGET_BYTES);
    expect(fitsPuSchoolDocument(PATH, atBudget)).toBe(true);
    expect(fitsPuSchoolDocument(PATH, { ...atBudget, cookies: { portal: atBudget.cookies.portal + 'x' } })).toBe(false);
    expect(fitsPuSchoolDocument(PATH, { ...atBudget, cookies: { ...atBudget.cookies, MYPU: 'synthetic' } })).toBe(false);

    const claimed = { ...atBudget, claimedUid: 'u'.repeat(128) };
    expect(estimatePuSchoolDocumentBytes(PATH, claimed)).toBe(PU_SCHOOL_DOCUMENT_BUDGET_BYTES + 140);
    expect(fitsPuSchoolDocument(PATH, claimed)).toBe(false);
    expect(fitsPuSchoolDocument(PATH, claimed, { reserveBytes: 0 })).toBe(true);
    expect(PU_SCHOOL_DOCUMENT_MAX_BYTES - PU_SCHOOL_DOCUMENT_BUDGET_BYTES).toBe(PU_SCHOOL_DOCUMENT_RESERVE_BYTES);
  });

  it('detects map and numeric overhead that a JSON-byte-only limit misses', () => {
    for (const value of [
      { rows: Array.from({ length: 33_000 }, () => ({})) },
      { values: Array.from({ length: 140_000 }, () => 0) },
    ]) {
      expect(Buffer.byteLength(JSON.stringify(value), 'utf8')).toBeLessThan(PU_SCHOOL_DOCUMENT_BUDGET_BYTES);
      expect(estimatePuSchoolDocumentBytes(PATH, value)).toBeGreaterThan(PU_SCHOOL_DOCUMENT_MAX_BYTES);
      expect(fitsPuSchoolDocument(PATH, value)).toBe(false);
    }
  });

  it('rejects the combined valid large timetable and audit while each complete source still fits', () => {
    const report = officialAuditFixture({
      fetchedAt: new Date(NOW).toISOString(),
      generalEducation: [{ id: 'gradeGenNew', title: '合成通識', availability: 'available', text: '', tables: [
        { caption: '合成大表', columns: ['合成文字'], rows: Array.from({ length: 60 }, () => ['合'.repeat(3_500)]) },
      ] }],
    });
    expect(decodePuOfficialCreditAudit(report)).toEqual(report);
    const officialCreditAudit = encodePuOfficialCreditAuditStorage(report);
    expect(Buffer.byteLength(JSON.stringify(officialCreditAudit), 'utf8')).toBeLessThan(PU_OFFICIAL_CREDIT_AUDIT_STORAGE_MAX_BYTES);
    const courses = Array.from({ length: PU_TIMETABLE_MAX_ROWS }, (_, index) => ({
      code: '課'.repeat(97) + String(index).padStart(3, '0'), name: '程'.repeat(300), credit: 3, meetings: [],
    }));
    const snapshot = decodePuTimetableSnapshot({
      kind: 'pu-timetable', ownerUid: 'pu-410000001', schoolId: 'pu', revision: 'b'.repeat(32),
      expiresAt: new Date(NOW + 600_000).toISOString(), fetchedAt: new Date(NOW).toISOString(),
      semester: '1151', courses, partial: true,
    });
    expect(snapshot?.courses).toEqual(courses);
    const result = {
      cookies: { portal: 'synthetic-private-school-cookie' }, fetchedAt: NOW,
      timetable: { success: true, semester: snapshot!.semester, courses: snapshot!.courses, partial: snapshot!.partial },
    };
    const metadata = {
      version: 1, purpose: 'timetable-login', ownerKey: 'platform:pa_00000000-0000-4000-8000-000000000001', bindingRevision: 'b'.repeat(32),
      studentId: '410000001', createdAt: new Date(NOW), expiresAt: new Date(NOW + 600_000), timetableRevision: 'c'.repeat(32),
    };
    const audit = { officialCreditAudit, mypuCookies: { MYPU: 'synthetic-private-mypu-cookie' } };
    const combined = { ...metadata, result: { ...result, ...audit } };
    const original = structuredClone(combined);
    expect(fitsPuSchoolDocument(PATH, { ...metadata, result })).toBe(true);
    expect(fitsPuSchoolDocument(PATH, { ...metadata, result: audit })).toBe(true);
    expect(estimatePuSchoolDocumentBytes(PATH, combined)).toBeGreaterThan(PU_SCHOOL_DOCUMENT_MAX_BYTES);
    expect(fitsPuSchoolDocument(PATH, combined)).toBe(false);
    expect(combined).toEqual(original);
  });

  it.each([
    ['undefined', undefined], ['non-finite number', Number.NaN], ['infinity', Infinity], ['bigint', BigInt(1)],
    ['symbol', Symbol('synthetic')], ['function', () => 'synthetic'], ['unknown class', new Map()],
    ['bytes outside the school schema', new Uint8Array(2)], ['invalid Date', new Date(Number.NaN)],
    ['Date outside Firestore range', new Date('+010000-01-01T00:00:00.000Z')],
    ['directly nested arrays', [['synthetic']]], ['sparse array', new Array(1)],
  ])('fails closed for %s instead of underestimating an unsupported value', (_label, value) => {
    expect(estimatePuSchoolDocumentBytes(PATH, { value })).toBe(Infinity);
    expect(fitsPuSchoolDocument(PATH, { value })).toBe(false);
  });

  it('rejects cycles and accessors without executing them, and permits repeated ordinary maps', () => {
    const cyclic: Record<string, unknown> = {};
    cyclic.self = cyclic;
    expect(fitsPuSchoolDocument(PATH, cyclic)).toBe(false);
    const getter = vi.fn(() => 'synthetic');
    const accessor = Object.defineProperty({}, 'value', { get: getter, enumerable: true });
    expect(fitsPuSchoolDocument(PATH, accessor)).toBe(false);
    expect(getter).not.toHaveBeenCalled();
    const repeated = { name: 'synthetic' };
    expect(estimatePuSchoolDocumentBytes(PATH, { rows: [repeated, repeated] }))
      .toBe(estimatePuSchoolDocumentBytes(PATH, { rows: [{ ...repeated }, { ...repeated }] }));
  });

  it('bounds nesting, path/key bytes, and invalid reserve settings', () => {
    let nested: unknown = 'synthetic';
    for (let index = 0; index < 20; index += 1) nested = { value: nested };
    expect(fitsPuSchoolDocument(PATH, { nested })).toBe(true);
    expect(fitsPuSchoolDocument(PATH, { nested: { value: nested } })).toBe(false);
    for (const path of ['', 'collection', '/collection/document', 'collection//document', `collection/${'合'.repeat(501)}`])
      expect(fitsPuSchoolDocument(path, {})).toBe(false);
    expect(fitsPuSchoolDocument(PATH, { ['合'.repeat(501)]: 'synthetic' })).toBe(false);
    for (const reserveBytes of [-1, 0.5, Number.NaN, Infinity, PU_SCHOOL_DOCUMENT_MAX_BYTES + 1])
      expect(fitsPuSchoolDocument(PATH, {}, { reserveBytes })).toBe(false);
  });
});
