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

/** A notification identifies a record. Only a fresh loan owned by this account supplies its details. */
export async function readLibraryLoanNotice(
  uid: string,
  selectedSchoolId: string | null,
  sourceSchoolId: unknown,
  loanId: unknown,
  read: (schoolId: string, loanId: string) => Promise<Record<string, unknown> | undefined>,
): Promise<string> {
  if (
    !uid ||
    !validId(sourceSchoolId) ||
    !validId(loanId) ||
    toPublicSchoolId(sourceSchoolId) !== toPublicSchoolId(selectedSchoolId)
  )
    return libraryLoanNoticeUnavailable;
  const row = await read(sourceSchoolId, loanId);
  if (!row || row.userId !== uid || (row.schoolId != null && row.schoolId !== sourceSchoolId))
    return libraryLoanNoticeUnavailable;
  const title = [row.bookTitle, row.title, row.bookId].find(
    (value): value is string => typeof value === 'string' && value.trim().length > 0,
  );
  const subject = title ? '《' + title + '》' : '這筆借閱';
  if (row.status === 'returned') return subject + '已歸還。';
  if (!['active', 'borrowed', 'overdue', 'renewed'].includes(String(row.status ?? 'borrowed'))) {
    return subject + '的借閱狀態尚待確認。';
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
  return date
    ? subject + '的還書期限為 ' + date + '（台北時間）。'
    : subject + '目前未記錄可核對的還書期限。';
}
