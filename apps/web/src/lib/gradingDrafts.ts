/**
 * Per-device grading drafts (保存評分草稿). A draft is never published: publishing still goes
 * through `publishSubmissionGrade`, and a published grade clears the draft.
 */
const PREFIX = 'campus-one:grading-draft:v1:';

export type GradingDraftScope = {
  uid: string;
  schoolId: string;
  courseId: string;
  assignmentId: string;
};

export type GradingDraft = { score: string; feedback: string; savedAt: string };

export class GradingDraftStorageError extends Error {
  constructor() {
    super('無法在這台裝置保存草稿，已保留畫面內容。');
    this.name = 'GradingDraftStorageError';
  }
}

function storageKey(scope: GradingDraftScope) {
  return (
    PREFIX +
    [scope.uid, scope.schoolId, scope.courseId, scope.assignmentId]
      .map((part) => encodeURIComponent(part))
      .join(':')
  );
}

function storage(): Storage | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage;
  } catch {
    return null;
  }
}

function isDraft(value: unknown): value is GradingDraft {
  const row = value as GradingDraft | null;
  return (
    !!row &&
    typeof row.score === 'string' &&
    typeof row.feedback === 'string' &&
    typeof row.savedAt === 'string'
  );
}

/** Drafts of one assignment, keyed by student uid. Unreadable data reads as no drafts. */
export function readGradingDrafts(scope: GradingDraftScope): Record<string, GradingDraft> {
  const raw = storage()?.getItem(storageKey(scope));
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    return Object.fromEntries(
      Object.entries(parsed).filter((entry): entry is [string, GradingDraft] => isDraft(entry[1])),
    );
  } catch {
    return {};
  }
}

function write(scope: GradingDraftScope, drafts: Record<string, GradingDraft>) {
  const store = storage();
  if (!store) throw new GradingDraftStorageError();
  try {
    if (Object.keys(drafts).length) store.setItem(storageKey(scope), JSON.stringify(drafts));
    else store.removeItem(storageKey(scope));
  } catch {
    throw new GradingDraftStorageError();
  }
}

export function saveGradingDraft(
  scope: GradingDraftScope,
  studentUid: string,
  draft: Omit<GradingDraft, 'savedAt'>,
  now = new Date(),
): GradingDraft {
  const saved = { ...draft, savedAt: now.toISOString() };
  write(scope, { ...readGradingDrafts(scope), [studentUid]: saved });
  return saved;
}

export function clearGradingDraft(scope: GradingDraftScope, studentUid: string) {
  const drafts = readGradingDrafts(scope);
  if (!(studentUid in drafts)) return;
  delete drafts[studentUid];
  try {
    write(scope, drafts);
  } catch {
    // A stale draft is harmless: the published grade is what students see.
  }
}

/** Score validation for the rubric panel: 0..max, at most two decimals; no silent clamping. */
export function scoreError(value: string, max: number): string {
  const text = value.trim();
  if (!text) return '請輸入分數。';
  const score = Number(text);
  if (!Number.isFinite(score) || !/^\d+(\.\d{1,2})?$/.test(text)) {
    return '分數請輸入數字，最多兩位小數。';
  }
  if (score < 0 || score > max) return `分數需介於 0 到 ${max}。`;
  return '';
}
