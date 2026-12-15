import {
  decodePuOfficialCreditAudit,
  type PuOfficialAuditSection,
  type PuOfficialAuditTable,
  type PuOfficialCreditAudit,
  type PuOfficialGeneralEducationSection,
  type PuOfficialGraduationCondition,
} from '@campus/shared/src/puOfficialCreditAudit';

type StoredTable = Omit<PuOfficialAuditTable, 'rows'> & { rows: Array<{ cells: string[] }> };
type StoredSection = Omit<PuOfficialAuditSection, 'tables'> & { tables: StoredTable[] };
type StoredGeneralEducation = Omit<PuOfficialGeneralEducationSection, 'tables'> & { tables: StoredTable[] };
type StoredGraduationCondition = Omit<PuOfficialGraduationCondition, 'tables'> & { tables: StoredTable[] };
type StoredReport = Omit<PuOfficialCreditAudit, 'generalEducation' | 'graduationConditions' | 'minorDoubleMajor' | 'programs'> & {
  generalEducation: StoredGeneralEducation[];
  graduationConditions: Omit<PuOfficialCreditAudit['graduationConditions'], 'rows'> & { rows: StoredGraduationCondition[] };
  minorDoubleMajor: StoredSection;
  programs: StoredSection;
};

/** Private persistence format. The callable/display contract keeps string[][] rows. */
export type PuOfficialCreditAuditStorage = {
  kind: 'pu-official-credit-audit-storage';
  version: 1;
  report: StoredReport;
};

// Leave room for document metadata, the cookie jar, and the login timetable.
export const PU_OFFICIAL_CREDIT_AUDIT_STORAGE_MAX_BYTES = 750_000;
type Data = Record<string, unknown>;
const object = (value: unknown): value is Data => !!value && typeof value === 'object' && !Array.isArray(value);
const fitsStorage = (value: unknown) =>
  Buffer.byteLength(JSON.stringify(value), 'utf8') <= PU_OFFICIAL_CREDIT_AUDIT_STORAGE_MAX_BYTES;

function encodeTables(tables: PuOfficialAuditTable[]): StoredTable[] {
  return tables.map(table => ({ ...table, rows: table.rows.map(cells => ({ cells: [...cells] })) }));
}

/** Validate before storing, so no extension fields or unbounded source data reach Firestore. */
export function encodePuOfficialCreditAuditStorage(value: PuOfficialCreditAudit): PuOfficialCreditAuditStorage {
  const report = decodePuOfficialCreditAudit(value);
  if (!report) throw new TypeError('Invalid official credit audit');
  const stored: PuOfficialCreditAuditStorage = {
    kind: 'pu-official-credit-audit-storage', version: 1,
    report: {
      ...report,
      generalEducation: report.generalEducation.map(section => ({ ...section, tables: encodeTables(section.tables) })),
      graduationConditions: { ...report.graduationConditions, rows: report.graduationConditions.rows.map(row => ({
        ...row, tables: encodeTables(row.tables),
      })) },
      minorDoubleMajor: { ...report.minorDoubleMajor, tables: encodeTables(report.minorDoubleMajor.tables) },
      programs: { ...report.programs, tables: encodeTables(report.programs.tables) },
    },
  };
  if (!fitsStorage(stored)) throw new RangeError('Official credit audit exceeds storage limit');
  return stored;
}

function decodeTables(value: unknown): unknown[] {
  if (!Array.isArray(value)) throw new TypeError('Invalid stored audit tables');
  return value.map(table => {
    if (!object(table) || !Array.isArray(table.rows)) throw new TypeError('Invalid stored audit table');
    return { ...table, rows: table.rows.map(row => {
      if (!object(row) || Object.keys(row).length !== 1 || !Object.hasOwn(row, 'cells') || !Array.isArray(row.cells))
        throw new TypeError('Invalid stored audit row');
      return [...row.cells];
    }) };
  });
}

function decodeSection(value: unknown): Data {
  if (!object(value)) throw new TypeError('Invalid stored audit section');
  // Retain all keys for the shared strict decoder to reject unknown extensions.
  return { ...value, tables: decodeTables(value.tables) };
}

/** Accept only this versioned storage format, then reapply the public contract's bounds. */
export function decodePuOfficialCreditAuditStorage(value: unknown): PuOfficialCreditAudit | null {
  try {
    if (!object(value) || Object.keys(value).length !== 3 ||
        Object.keys(value).some(key => !['kind', 'version', 'report'].includes(key)) ||
        value.kind !== 'pu-official-credit-audit-storage' || value.version !== 1 ||
        !object(value.report) || !fitsStorage(value)) return null;
    const report = value.report;
    if (!Array.isArray(report.generalEducation) || !object(report.graduationConditions) ||
        !Array.isArray(report.graduationConditions.rows)) return null;
    return decodePuOfficialCreditAudit({
      ...report,
      generalEducation: report.generalEducation.map(decodeSection),
      graduationConditions: { ...report.graduationConditions, rows: report.graduationConditions.rows.map(decodeSection) },
      minorDoubleMajor: decodeSection(report.minorDoubleMajor),
      programs: decodeSection(report.programs),
    });
  } catch {
    return null;
  }
}
