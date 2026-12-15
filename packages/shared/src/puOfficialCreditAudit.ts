/** Display data read from MYPU's own grade-review pages, never a locally calculated degree audit. */
export type PuOfficialAuditAvailability = 'available' | 'empty' | 'unavailable';
export type PuOfficialAuditStatus = 'passed' | 'in_progress' | 'missing' | 'waived' | 'failed' | 'unknown';
export type PuOfficialCreditCategoryKey =
  | 'required' | 'elective' | 'externalElective' | 'generalOld' | 'generalNew' | 'micro' | 'minorDouble';

export type PuOfficialAuditTable = {
  caption: string;
  columns: string[];
  rows: string[][];
};
export type PuOfficialAuditSection = {
  availability: PuOfficialAuditAvailability;
  title: string;
  text: string;
  tables: PuOfficialAuditTable[];
};
export type PuOfficialGeneralEducationSection = PuOfficialAuditSection & {
  id: 'gradeGenDetail' | 'gradeGenDims' | 'gradeGenNew' | 'gradeGenNow';
};
export type PuOfficialRequiredCourse = {
  grade: string;
  semester: string;
  name: string;
  termAttribute: string;
  credits: number | null;
  status: PuOfficialAuditStatus;
  /** The school's explicit text/title; an unrecognized or absent result stays unknown. */
  statusText: string;
};
export type PuOfficialGraduationCondition = {
  number: string;
  name: string;
  description: string;
  status: PuOfficialAuditStatus;
  statusText: string;
  reviewUnit: string;
  tables: PuOfficialAuditTable[];
};

export type PuOfficialCreditAudit = {
  kind: 'pu-official-credit-audit';
  version: 1;
  source: 'pu_mypu_grade_review';
  /** Identifies a school-produced trial report, not a decision that the student may graduate. */
  officialAudit: true;
  studentId: string;
  /** The applicable year explicitly selected/provided by MYPU; never inferred from the student number. */
  cohortYear: string | null;
  fetchedAt: string;
  partial: boolean;
  summaryAvailability: 'available' | 'unavailable';
  /** MYPU's 成績及格取得之學分 subtotal; it is not automatically the graduation-recognized total. */
  earnedCreditsSubtotal: number | null;
  requiredGraduationCredits: number | null;
  categories: Array<{
    key: PuOfficialCreditCategoryKey;
    label: string;
    credits: number | null;
    /** A nested micro-credit amount is already included in its parent; do not add it again. */
    includedIn?: 'generalNew';
  }>;
  requiredCourses: {
    availability: PuOfficialAuditAvailability;
    title: string;
    rows: PuOfficialRequiredCourse[];
  };
  /** Preserve each cohort's school heading and table separately. No cross-cohort calculation. */
  generalEducation: PuOfficialGeneralEducationSection[];
  graduationConditions: {
    availability: PuOfficialAuditAvailability;
    title: string;
    rows: PuOfficialGraduationCondition[];
  };
  minorDoubleMajor: PuOfficialAuditSection;
  programs: PuOfficialAuditSection;
};

const CATEGORY_KEYS = new Set<PuOfficialCreditCategoryKey>([
  'required', 'elective', 'externalElective', 'generalOld', 'generalNew', 'micro', 'minorDouble',
]);
const GENERAL_IDS = new Set(['gradeGenDetail', 'gradeGenDims', 'gradeGenNew', 'gradeGenNow']);
const AVAILABILITY = new Set<PuOfficialAuditAvailability>(['available', 'empty', 'unavailable']);
const STATUS = new Set<PuOfficialAuditStatus>(['passed', 'in_progress', 'missing', 'waived', 'failed', 'unknown']);
const MAX_ROWS = 500;
const MAX_TABLES = 40;
const MAX_COLUMNS = 24;
const MAX_CELL = 8_000;
const MAX_TEXT = 40_000;
const MAX_BYTES = 1_000_000;
const object = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);
const only = (value: Record<string, unknown>, keys: readonly string[]) =>
  Object.keys(value).every(key => keys.includes(key));
function hasForbiddenAuditControl(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 8 || code === 11 || code === 12 || (code >= 14 && code <= 31) || code === 127) {
      return true;
    }
  }
  return false;
}
const text = (value: unknown, max = MAX_CELL): value is string =>
  typeof value === 'string' && value.length <= max && !hasForbiddenAuditControl(value);
const credit = (value: unknown): value is number | null => value === null ||
  (typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 10_000 &&
    Math.round(value * 100) / 100 === value);
const availability = (value: unknown): value is PuOfficialAuditAvailability =>
  typeof value === 'string' && AVAILABILITY.has(value as PuOfficialAuditAvailability);
const status = (value: unknown): value is PuOfficialAuditStatus =>
  typeof value === 'string' && STATUS.has(value as PuOfficialAuditStatus);

function instant(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)) return false;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) && new Date(parsed).toISOString() === value;
}

function tables(value: unknown): PuOfficialAuditTable[] | null {
  if (!Array.isArray(value) || value.length > MAX_TABLES) return null;
  const result: PuOfficialAuditTable[] = [];
  let rowCount = 0;
  for (const table of value) {
    if (!object(table) || !only(table, ['caption', 'columns', 'rows']) || !text(table.caption, 500) ||
      !Array.isArray(table.columns) || table.columns.length > MAX_COLUMNS || !table.columns.every(cell => text(cell)) ||
      !Array.isArray(table.rows) || (rowCount += table.rows.length) > MAX_ROWS) return null;
    const rows: string[][] = [];
    for (const row of table.rows) {
      if (!Array.isArray(row) || row.length === 0 || row.length > MAX_COLUMNS || !row.every(cell => text(cell))) return null;
      rows.push([...row]);
    }
    result.push({ caption: table.caption, columns: [...table.columns], rows });
  }
  return result;
}

function section(value: unknown, extra: string[] = []): PuOfficialAuditSection | null {
  if (!object(value) || !only(value, ['availability', 'title', 'text', 'tables', ...extra]) ||
      !availability(value.availability) || !text(value.title, 500) || !text(value.text, MAX_TEXT)) return null;
  const parsed = tables(value.tables);
  if (!parsed || (value.availability !== 'available' && parsed.length > 0) ||
      (value.availability === 'unavailable' && value.text !== '')) return null;
  return { availability: value.availability, title: value.title, text: value.text, tables: parsed };
}

function requiredCourses(value: unknown): PuOfficialCreditAudit['requiredCourses'] | null {
  if (!object(value) || !only(value, ['availability', 'title', 'rows']) || !availability(value.availability) ||
      !text(value.title, 500) || !Array.isArray(value.rows) || value.rows.length > MAX_ROWS ||
      (value.availability !== 'available' && value.rows.length > 0)) return null;
  const rows: PuOfficialRequiredCourse[] = [];
  for (const row of value.rows) {
    if (!object(row) || !only(row, ['grade', 'semester', 'name', 'termAttribute', 'credits', 'status', 'statusText']) ||
        !text(row.grade, 100) || !text(row.semester, 100) || !text(row.name, 500) || !row.name.trim() ||
        !text(row.termAttribute, 500) || !credit(row.credits) || !status(row.status) || !text(row.statusText, 1000)) return null;
    rows.push({ grade: row.grade, semester: row.semester, name: row.name, termAttribute: row.termAttribute,
      credits: row.credits, status: row.status, statusText: row.statusText });
  }
  return { availability: value.availability, title: value.title, rows };
}

function conditions(value: unknown): PuOfficialCreditAudit['graduationConditions'] | null {
  if (!object(value) || !only(value, ['availability', 'title', 'rows']) || !availability(value.availability) ||
      !text(value.title, 500) || !Array.isArray(value.rows) || value.rows.length > MAX_ROWS ||
      (value.availability !== 'available' && value.rows.length > 0)) return null;
  const rows: PuOfficialGraduationCondition[] = [];
  for (const row of value.rows) {
    if (!object(row) || !only(row, ['number', 'name', 'description', 'status', 'statusText', 'reviewUnit', 'tables']) ||
        !text(row.number, 100) || !text(row.name, 500) || !row.name.trim() || !text(row.description, MAX_TEXT) ||
        !status(row.status) || !text(row.statusText, 2000) || !text(row.reviewUnit, 500)) return null;
    const detail = tables(row.tables);
    if (!detail) return null;
    rows.push({ number: row.number, name: row.name, description: row.description, status: row.status,
      statusText: row.statusText, reviewUnit: row.reviewUnit, tables: detail });
  }
  return { availability: value.availability, title: value.title, rows };
}

/** Strict display contract. Authorization and binding checks belong to the owner-bound transport. */
export function decodePuOfficialCreditAudit(value: unknown): PuOfficialCreditAudit | null {
  try {
    if (!object(value) || !only(value, [
      'kind', 'version', 'source', 'officialAudit', 'studentId', 'cohortYear', 'fetchedAt', 'partial',
      'summaryAvailability', 'earnedCreditsSubtotal', 'requiredGraduationCredits', 'categories',
      'requiredCourses', 'generalEducation', 'graduationConditions', 'minorDoubleMajor', 'programs',
    ]) || value.kind !== 'pu-official-credit-audit' || value.version !== 1 ||
      value.source !== 'pu_mypu_grade_review' || value.officialAudit !== true ||
      typeof value.studentId !== 'string' || !/^\d{7,10}$/.test(value.studentId) ||
      !(value.cohortYear === null || (typeof value.cohortYear === 'string' && /^\d{2,3}$/.test(value.cohortYear))) ||
      !instant(value.fetchedAt) || typeof value.partial !== 'boolean' ||
      !['available', 'unavailable'].includes(String(value.summaryAvailability)) ||
      !credit(value.earnedCreditsSubtotal) || !credit(value.requiredGraduationCredits) ||
      !Array.isArray(value.categories) || value.categories.length > CATEGORY_KEYS.size ||
      !Array.isArray(value.generalEducation) || value.generalEducation.length > GENERAL_IDS.size) return null;
    const categories: PuOfficialCreditAudit['categories'] = [];
    const categoryKeys = new Set<string>();
    for (const row of value.categories) {
      if (!object(row) || !only(row, ['key', 'label', 'credits', 'includedIn']) ||
          typeof row.key !== 'string' || !CATEGORY_KEYS.has(row.key as PuOfficialCreditCategoryKey) || categoryKeys.has(row.key) ||
          !text(row.label, 500) || !row.label.trim() || !credit(row.credits) ||
          (row.includedIn !== undefined && (row.key !== 'micro' || row.includedIn !== 'generalNew'))) return null;
      categoryKeys.add(row.key);
      categories.push({ key: row.key as PuOfficialCreditCategoryKey, label: row.label, credits: row.credits,
        ...(row.includedIn === 'generalNew' ? { includedIn: 'generalNew' as const } : {}) });
    }
    if (value.summaryAvailability === 'unavailable' &&
        (categories.length || value.earnedCreditsSubtotal !== null || value.requiredGraduationCredits !== null)) return null;
    const required = requiredCourses(value.requiredCourses);
    const graduation = conditions(value.graduationConditions);
    const minor = section(value.minorDoubleMajor);
    const programs = section(value.programs);
    if (!required || !graduation || !minor || !programs) return null;
    const generalEducation: PuOfficialGeneralEducationSection[] = [];
    const generalIds = new Set<string>();
    for (const row of value.generalEducation) {
      if (!object(row) || typeof row.id !== 'string' || !GENERAL_IDS.has(row.id) || generalIds.has(row.id)) return null;
      const parsed = section(row, ['id']);
      if (!parsed) return null;
      generalIds.add(row.id);
      generalEducation.push({ id: row.id as PuOfficialGeneralEducationSection['id'], ...parsed });
    }
    const result: PuOfficialCreditAudit = {
      kind: 'pu-official-credit-audit', version: 1, source: 'pu_mypu_grade_review', officialAudit: true,
      studentId: value.studentId, cohortYear: value.cohortYear, fetchedAt: value.fetchedAt,
      partial: value.partial || value.cohortYear === null || value.summaryAvailability === 'unavailable' ||
        value.earnedCreditsSubtotal === null || value.requiredGraduationCredits === null ||
        categories.some(row => row.credits === null) || required.availability === 'unavailable' ||
        required.rows.some(row => row.credits === null) || graduation.availability === 'unavailable' ||
        minor.availability === 'unavailable' || programs.availability === 'unavailable' ||
        generalEducation.length === 0 || generalEducation.some(row => row.availability === 'unavailable'),
      summaryAvailability: value.summaryAvailability as PuOfficialCreditAudit['summaryAvailability'],
      earnedCreditsSubtotal: value.earnedCreditsSubtotal, requiredGraduationCredits: value.requiredGraduationCredits,
      categories, requiredCourses: required, generalEducation, graduationConditions: graduation,
      minorDoubleMajor: minor, programs,
    };
    const serialized = JSON.stringify(result);
    if (serialized.length > MAX_BYTES || new TextEncoder().encode(serialized).length > MAX_BYTES) return null;
    return result;
  } catch {
    return null;
  }
}
