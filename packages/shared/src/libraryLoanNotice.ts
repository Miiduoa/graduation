import { toPublicSchoolId } from './schoolIds';
import { formatTaipeiDateTime } from './taipeiTime';

export const libraryLoanNoticeTitle = '站內借閱紀錄';
export const libraryLoanNoticeUnavailable = '無法核對這筆站內借閱，請確認登入帳號與校園後再試。';

function validId(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    value.length <= 128 &&
    !value.includes('/') &&
    value !== '.' &&
    value !== '..'
  );
}

export type LibraryLoanStatus =
  | { kind: 'due'; book: string | null; due: string }
  | { kind: 'returned'; book: string | null }
  | { kind: 'due-missing'; book: string | null }
  | { kind: 'status-unknown'; book: string | null }
  | { kind: 'unavailable' };

/** A notification identifies a record. Only a fresh loan owned by this account supplies its details. */
export async function readLibraryLoanStatus(
  uid: string,
  selectedSchoolId: string | null,
  sourceSchoolId: unknown,
  loanId: unknown,
  read: (schoolId: string, loanId: string) => Promise<Record<string, unknown> | undefined>,
): Promise<LibraryLoanStatus> {
  if (
    !uid ||
    !validId(sourceSchoolId) ||
    !validId(loanId) ||
    toPublicSchoolId(sourceSchoolId) !== toPublicSchoolId(selectedSchoolId)
  )
    return { kind: 'unavailable' };
  const row = await read(sourceSchoolId, loanId);
  if (!row || row.userId !== uid || (row.schoolId != null && row.schoolId !== sourceSchoolId))
    return { kind: 'unavailable' };
  const book =
    [row.bookTitle, row.title, row.bookId].find(
      (value): value is string => typeof value === 'string' && value.trim().length > 0,
    ) ?? null;
  if (row.status === 'returned') return { kind: 'returned', book };
  if (!['active', 'borrowed', 'overdue', 'renewed'].includes(String(row.status ?? 'borrowed'))) {
    return { kind: 'status-unknown', book };
  }
  const due = row.dueAt ?? row.dueDate;
  const instant: unknown =
    due && typeof due === 'object' && 'toDate' in due && typeof due.toDate === 'function'
      ? due.toDate()
      : due;
  const date =
    typeof instant === 'string' || typeof instant === 'number' || instant instanceof Date
      ? formatTaipeiDateTime(instant, { seconds: false })
      : '';
  return date ? { kind: 'due', book, due: date } : { kind: 'due-missing', book };
}

/** One-sentence form (notification body, screen-reader summary). */
export function libraryLoanStatusMessage(status: LibraryLoanStatus): string {
  if (status.kind === 'unavailable') return libraryLoanNoticeUnavailable;
  const subject = status.book ? '《' + status.book + '》' : '這筆借閱';
  if (status.kind === 'returned') return subject + '已歸還。';
  if (status.kind === 'status-unknown') return subject + '的借閱狀態尚待確認。';
  if (status.kind === 'due-missing') return subject + '目前未記錄可核對的還書期限。';
  return subject + '的還書期限為 ' + status.due + '（台北時間）。';
}

/** Page title per state (SV971–SV974). */
export function libraryLoanStatusTitle(status: LibraryLoanStatus): string {
  if (status.kind === 'unavailable') return '無法核對站內借閱';
  if (status.kind === 'returned') return '這筆站內借閱已歸還';
  if (status.kind === 'due-missing') return '借閱期限尚待確認';
  if (status.kind === 'status-unknown') return '借閱狀態尚待確認';
  return libraryLoanNoticeTitle;
}

/** Summary rows: 書籍 plus 還書期限 / 狀態 / 期限. */
export function libraryLoanStatusRows(
  status: LibraryLoanStatus,
): { label: string; value: string; tone?: 'warning' }[] {
  if (status.kind === 'unavailable') return [];
  const book = { label: '書籍', value: status.book ?? '—' };
  if (status.kind === 'returned') return [book, { label: '狀態', value: '已歸還' }];
  if (status.kind === 'due') return [book, { label: '還書期限', value: status.due + '（台北時間）' }];
  if (status.kind === 'status-unknown') return [book, { label: '狀態', value: '待確認', tone: 'warning' }];
  return [book, { label: '期限', value: '待確認', tone: 'warning' }];
}

export async function readLibraryLoanNotice(
  uid: string,
  selectedSchoolId: string | null,
  sourceSchoolId: unknown,
  loanId: unknown,
  read: (schoolId: string, loanId: string) => Promise<Record<string, unknown> | undefined>,
): Promise<string> {
  return libraryLoanStatusMessage(
    await readLibraryLoanStatus(uid, selectedSchoolId, sourceSchoolId, loanId, read),
  );
}
