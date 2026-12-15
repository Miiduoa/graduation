// @vitest-environment node
import { Firestore } from 'firebase-admin/firestore';
import { describe, expect, it } from 'vitest';
import { decodePuOfficialCreditAudit, type PuOfficialAuditSection, type PuOfficialAuditTable } from '@campus/shared/src/puOfficialCreditAudit';
import { officialAuditFixture } from '../../test/puOfficialCreditAudit';
import {
  decodePuOfficialCreditAuditStorage,
  encodePuOfficialCreditAuditStorage,
  PU_OFFICIAL_CREDIT_AUDIT_STORAGE_MAX_BYTES,
  type PuOfficialCreditAuditStorage,
} from './puOfficialCreditAuditStorage';

const table = (caption: string): PuOfficialAuditTable => ({
  caption, columns: ['合成項目', '合成數值'], rows: [['合成甲', '2.5'], ['合成乙', '']],
});
const section = (title: string): PuOfficialAuditSection => ({
  availability: 'available', title, text: '合成說明', tables: [table(title)],
});
function reportWithAllTables() {
  return officialAuditFixture({
    generalEducation: [{ id: 'gradeGenNew', ...section('合成通識') }],
    graduationConditions: { availability: 'available', title: '合成畢業條件', rows: [{
      number: '1', name: '合成條件', description: '', status: 'unknown', statusText: '審核結果：',
      reviewUnit: '合成單位', tables: [table('合成條件說明')],
    }] },
    minorDoubleMajor: section('合成輔雙'),
    programs: section('合成學程'),
  });
}
function storedTables(value: PuOfficialCreditAuditStorage) {
  return [
    ...value.report.generalEducation.flatMap(section => section.tables),
    ...value.report.graduationConditions.rows.flatMap(row => row.tables),
    ...value.report.minorDoubleMajor.tables,
    ...value.report.programs.tables,
  ];
}
function directlyNestedArrays(value: unknown, path = '$'): string[] {
  if (Array.isArray(value)) return value.flatMap((item, index) => [
    ...(Array.isArray(item) ? [`${path}[${index}]`] : []), ...directlyNestedArrays(item, `${path}[${index}]`),
  ]);
  if (value && typeof value === 'object') return Object.entries(value).flatMap(([key, item]) => directlyNestedArrays(item, `${path}.${key}`));
  return [];
}

describe('official credit audit Firestore storage', () => {
  it('round-trips every table location through a strict private envelope without changing the wire report', () => {
    const report = reportWithAllTables();
    const original = structuredClone(report);
    const encoded = encodePuOfficialCreditAuditStorage(report);
    expect(encoded).toMatchObject({ kind: 'pu-official-credit-audit-storage', version: 1 });
    expect(storedTables(encoded)).toHaveLength(4);
    for (const stored of storedTables(encoded)) expect(stored.rows).toEqual([
      { cells: ['合成甲', '2.5'] }, { cells: ['合成乙', ''] },
    ]);
    const restored = decodePuOfficialCreditAuditStorage(JSON.parse(JSON.stringify(encoded)));
    expect(restored).toEqual(report);
    expect(decodePuOfficialCreditAudit(restored)).toEqual(report);
    expect(decodePuOfficialCreditAudit(encoded)).toBeNull();
    expect(decodePuOfficialCreditAuditStorage(report)).toBeNull();
    expect(report).toEqual(original);
    storedTables(encoded)[0].rows[0].cells[0] = '已修改合成副本';
    expect(report).toEqual(original);
    expect(restored).toEqual(original);
  });

  it('keeps tab, line feed and carriage return in cells and rejects other ASCII controls', () => {
    const allowed = reportWithAllTables();
    allowed.generalEducation[0].tables[0].rows[0][0] = '合成甲\t第二欄\n第三行\r';
    expect(decodePuOfficialCreditAudit(allowed)).toEqual(allowed);
    expect(decodePuOfficialCreditAuditStorage(encodePuOfficialCreditAuditStorage(allowed))).toEqual(allowed);
    for (const char of ['\u0000', '\u0008', '\u000b', '\u000c', '\u000e', '\u001f', '\u007f']) {
      const report = reportWithAllTables();
      report.generalEducation[0].tables[0].rows[0][0] = `合成甲${char}`;
      expect(decodePuOfficialCreditAudit(report)).toBeNull();
    }
  });

  it('removes all directly nested arrays before the real Firestore SDK validates canonical and handoff writes', async () => {
    const report = reportWithAllTables();
    expect(directlyNestedArrays(report)).toEqual([
      '$.generalEducation[0].tables[0].rows[0]', '$.generalEducation[0].tables[0].rows[1]',
      '$.graduationConditions.rows[0].tables[0].rows[0]', '$.graduationConditions.rows[0].tables[0].rows[1]',
      '$.minorDoubleMajor.tables[0].rows[0]', '$.minorDoubleMajor.tables[0].rows[1]',
      '$.programs.tables[0].rows[0]', '$.programs.tables[0].rows[1]',
    ]);
    const encoded = encodePuOfficialCreditAuditStorage(report);
    expect(directlyNestedArrays(encoded)).toEqual([]);
    // This installed SDK defers the nested-array restriction for ordinary set
    // until backend validation. Keep the structural assertion above as well as
    // its real, synchronous SDK validation; never commit or use a network here.
    const db = new Firestore({ projectId: 'synthetic-official-credit-audit-storage' });
    try {
      expect(() => db.batch().set(db.doc('_puSessions/synthetic'), {
        ownerUid: 'synthetic-owner', officialCreditAudit: encoded,
      })).not.toThrow();
      expect(() => db.batch().set(db.doc('_campusLoginHandoffs/synthetic'), {
        result: { officialCreditAudit: encoded, mypuCookies: { MYPU: 'synthetic-private-cookie' } },
      })).not.toThrow();
    } finally {
      await db.terminate();
    }
    expect(decodePuOfficialCreditAuditStorage(encoded)).toEqual(report);
  });

  it('rejects invalid wire input instead of storing a partial projection with extension fields', () => {
    const report = Object.assign(reportWithAllTables(), { rawHtml: '<p>synthetic private source</p>' });
    expect(() => encodePuOfficialCreditAuditStorage(report)).toThrow(TypeError);
  });

  const corruptions: Array<[string, (stored: PuOfficialCreditAuditStorage) => void]> = [
    ['envelope version', stored => { Object.assign(stored, { version: 2 }); }],
    ['envelope kind', stored => { Object.assign(stored, { kind: 'pu-official-credit-audit' }); }],
    ['envelope extension', stored => { Object.assign(stored, { password: 'synthetic' }); }],
    ['report extension', stored => { Object.assign(stored.report, { rawHtml: 'synthetic' }); }],
    ['section extension', stored => { Object.assign(stored.report.generalEducation[0], { url: 'synthetic' }); }],
    ['table extension', stored => { Object.assign(storedTables(stored)[0], { sourceHtml: 'synthetic' }); }],
    ['row extension', stored => { Object.assign(storedTables(stored)[0].rows[0], { extra: 'synthetic' }); }],
    ['raw matrix row', stored => { Object.assign(storedTables(stored)[0], { rows: [['synthetic']] }); }],
    ['missing cells', stored => { Object.assign(storedTables(stored)[0], { rows: [{}] }); }],
    ['non-string cell', stored => { Object.assign(storedTables(stored)[0].rows[0], { cells: [2.5] }); }],
    ['nested cell', stored => { Object.assign(storedTables(stored)[0].rows[0], { cells: [['synthetic']] }); }],
    ['empty row', stored => { storedTables(stored)[0].rows[0].cells = []; }],
    ['oversized cell', stored => { storedTables(stored)[0].rows[0].cells = ['x'.repeat(8_001)]; }],
    ['too many rows', stored => { storedTables(stored)[0].rows = Array.from({ length: 501 }, () => ({ cells: ['synthetic'] })); }],
    ['unknown status', stored => { Object.assign(stored.report.requiredCourses.rows[0], { status: 'green' }); }],
    ['non-numeric credits', stored => { Object.assign(stored.report, { earnedCreditsSubtotal: '100' }); }],
    ['missing section', stored => { Object.assign(stored.report, { programs: undefined }); }],
  ];
  it.each(corruptions)('rejects corrupt storage: %s', (_name, corrupt) => {
    const encoded = encodePuOfficialCreditAuditStorage(reportWithAllTables());
    corrupt(encoded);
    expect(decodePuOfficialCreditAuditStorage(encoded)).toBeNull();
  });

  it.each([0, 1, 2, 3])('strictly validates row wrappers at table location %i', index => {
    const encoded = encodePuOfficialCreditAuditStorage(reportWithAllTables());
    Object.assign(storedTables(encoded)[index].rows[0], { rawHtml: 'synthetic' });
    expect(decodePuOfficialCreditAuditStorage(encoded)).toBeNull();
  });

  it('bounds the encoded envelope in UTF-8 bytes below the wire maximum', () => {
    const report = reportWithAllTables();
    const rows = Array.from({ length: 65 }, () => ['合'.repeat(3_900)]);
    report.generalEducation[0].tables[0] = { caption: '合成大表', columns: ['合成文字'], rows };
    expect(decodePuOfficialCreditAudit(report)).not.toBeNull();
    expect(() => encodePuOfficialCreditAuditStorage(report)).toThrow(RangeError);

    const encoded = encodePuOfficialCreditAuditStorage(reportWithAllTables());
    encoded.report.generalEducation[0].tables[0] = {
      caption: '合成大表', columns: ['合成文字'], rows: rows.map(cells => ({ cells })),
    };
    const serialized = JSON.stringify(encoded);
    expect(serialized.length).toBeLessThan(PU_OFFICIAL_CREDIT_AUDIT_STORAGE_MAX_BYTES);
    expect(Buffer.byteLength(serialized, 'utf8')).toBeGreaterThan(PU_OFFICIAL_CREDIT_AUDIT_STORAGE_MAX_BYTES);
    expect(decodePuOfficialCreditAuditStorage(encoded)).toBeNull();
  });

  it('rejects malformed or cyclic envelopes without throwing', () => {
    for (const value of [null, [], {}, 'synthetic', { kind: 'pu-official-credit-audit-storage', version: 1 }])
      expect(decodePuOfficialCreditAuditStorage(value)).toBeNull();
    const cyclic = encodePuOfficialCreditAuditStorage(reportWithAllTables());
    Object.assign(cyclic.report, { programs: cyclic });
    expect(decodePuOfficialCreditAuditStorage(cyclic)).toBeNull();
  });
});
