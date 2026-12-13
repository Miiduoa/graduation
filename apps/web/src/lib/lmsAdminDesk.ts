/**
 * 教學管理 (D12) helpers: CSV row checks before `bulk_import_course_members`, and the
 * last import receipt kept on this device so the dashboard can show it.
 */

export type MemberImportRow = { line: number; email: string; role: string };
export type MemberImportIssue = { line: number; problem: string };

const EMAIL = /^[^\s@,，]+@[^\s@,，]+\.[^\s@,，]+$/;
const ROLES = new Set(['student', 'assistant', 'teacher']);

/** Parse `email,role` lines; every unusable line becomes a row-level issue (第 N 列). */
export function parseMemberCsv(raw: string): {
  rows: MemberImportRow[];
  issues: MemberImportIssue[];
} {
  const rows: MemberImportRow[] = [];
  const issues: MemberImportIssue[] = [];
  const seen = new Set<string>();
  raw.split(/\r?\n/).forEach((text, index) => {
    const line = index + 1;
    const trimmed = text.trim();
    if (!trimmed) return;
    const parts = trimmed.split(/[,，\t]/).map((part) => part.trim());
    const email = (parts[0] ?? '').toLowerCase();
    const role = (parts[1] || 'student').toLowerCase();
    if (line === 1 && email === 'email') return;
    if (!EMAIL.test(email)) {
      issues.push({ line, problem: '電子郵件格式不完整' });
      return;
    }
    if (!ROLES.has(role)) {
      issues.push({ line, problem: '角色需為 student、assistant 或 teacher' });
      return;
    }
    if (seen.has(email)) {
      issues.push({ line, problem: '與前面的資料列重複' });
      return;
    }
    seen.add(email);
    rows.push({ line, email, role });
  });
  return { rows, issues };
}

export type LastImport = {
  fileName: string;
  courseTitle: string;
  inserted: number | null;
  skipped: number | null;
  issues: MemberImportIssue[];
  finishedAt: string;
};

const LAST_IMPORT_KEY = 'campus-one:lms-last-import:v1';

function storage(): Storage | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage;
  } catch {
    return null;
  }
}

export function readLastImport(owner: string): LastImport | null {
  const raw = storage()?.getItem(`${LAST_IMPORT_KEY}:${owner}`);
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as LastImport;
    return typeof value?.fileName === 'string' && Array.isArray(value.issues) ? value : null;
  } catch {
    return null;
  }
}

/** Saved only after the server answered the import call. */
export function saveLastImport(owner: string, value: LastImport) {
  try {
    storage()?.setItem(`${LAST_IMPORT_KEY}:${owner}`, JSON.stringify(value));
  } catch {
    // The dashboard then shows no import record; the import itself already happened.
  }
}

export function receiptCount(data: unknown, key: 'inserted' | 'skipped'): number | null {
  const value = (data as Record<string, unknown> | null)?.[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}
