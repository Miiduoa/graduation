/**
 * 本棟住宿名冊（Figma R507–R516）共用邏輯：逐列檢查 CSV、判斷寫入後的目前狀態。
 * 伺服器仍會核對帳號與棟別；這裡只先擋下格式問題並逐列列出。
 */
import type { DormResident } from './dormWorkflow';

export type DormResidentImportRow = { studentId: string; building: string; room: string; bed: string };

export type DormResidentCsvProblem = {
  /** 1-based line number in the pasted CSV (header counts as a line). */
  line: number;
  studentId: string;
  field: '格式' | '學號' | '棟別' | '房間' | '床位';
  problem: string;
};

export const DORM_RESIDENT_BATCH_LIMIT = 400;

export function checkDormResidentsCsv(
  csv: string,
  building?: string,
): { rows: DormResidentImportRow[]; problems: DormResidentCsvProblem[] } {
  const lines = csv.replace(/^\uFEFF/, '').split(/\r?\n/);
  const rows: DormResidentImportRow[] = [];
  const problems: DormResidentCsvProblem[] = [];
  const seen = new Set<string>();
  const scope = building?.trim();
  lines.forEach((raw, index) => {
    const line = index + 1;
    const text = raw.trim();
    if (!text) return;
    if (index === 0 && /學號|studentId/.test(text)) return;
    const parts = text.split(',').map((v) => v.trim());
    const studentId = parts[0] ?? '';
    if (parts.length !== 4 || parts.some((v) => /["\n]/.test(v))) {
      problems.push({ line, studentId, field: '格式', problem: '需要學號、棟、房、床四欄' });
      return;
    }
    const [, rowBuilding, room, bed] = parts;
    if (!/^[a-zA-Z0-9_-]{1,50}$/.test(studentId)) {
      problems.push({ line, studentId, field: '學號', problem: '學號格式錯誤' });
      return;
    }
    if (seen.has(studentId)) {
      problems.push({ line, studentId, field: '學號', problem: '名冊內學號重複' });
      return;
    }
    if (!rowBuilding) {
      problems.push({ line, studentId, field: '棟別', problem: '缺少棟別' });
      return;
    }
    if (scope && rowBuilding !== scope) {
      problems.push({ line, studentId, field: '棟別', problem: '不在本棟工作範圍' });
      return;
    }
    if (!room) {
      problems.push({ line, studentId, field: '房間', problem: '缺少房間' });
      return;
    }
    if (!bed) {
      problems.push({ line, studentId, field: '床位', problem: '缺少床位' });
      return;
    }
    seen.add(studentId);
    rows.push({ studentId, building: rowBuilding, room, bed });
  });
  if (!rows.length && !problems.length) {
    problems.push({ line: 1, studentId: '', field: '格式', problem: '沒有可匯入的住宿生' });
  }
  if (rows.length > DORM_RESIDENT_BATCH_LIMIT) {
    problems.push({
      line: 0,
      studentId: '',
      field: '格式',
      problem: `每批最多 ${DORM_RESIDENT_BATCH_LIMIT} 位`,
    });
  }
  return { rows, problems };
}

/**
 * The roster shows this student id: exact, or masked (「***123」) with a matching
 * visible suffix. A bed alone is not enough — it may belong to someone else.
 */
function dormStudentIdMatches(shown: string, studentId: string): boolean {
  if (shown === studentId) return true;
  const visible = shown.replace(/^\*+/, '');
  return visible.length > 0 && visible.length < shown.length && studentId.endsWith(visible);
}

/** Every imported student is now listed in the roster at the imported bed. */
export function dormImportVisible(rows: DormResidentImportRow[], residents: DormResident[]): boolean {
  return rows.every((row) =>
    residents.some(
      (r) =>
        r.building === row.building &&
        r.room === row.room &&
        r.bed === row.bed &&
        dormStudentIdMatches(r.studentId, row.studentId),
    ),
  );
}

/** Case-insensitive name / student-id filter for the roster list (R507). */
export function filterDormResidents(residents: DormResident[], query: string): DormResident[] {
  const q = query.trim().toLowerCase();
  if (!q) return residents;
  return residents.filter(
    (r) => r.name.toLowerCase().includes(q) || r.studentId.toLowerCase().includes(q),
  );
}

/**
 * The removed resident no longer appears in the active roster. Only meaningful when
 * the whole roster is loaded: a paged roster may simply not include them yet.
 */
export function dormRemovalVisible(
  residentId: string,
  residents: DormResident[],
  rosterComplete: boolean,
): boolean {
  return rosterComplete && !residents.some((r) => r.id === residentId);
}
