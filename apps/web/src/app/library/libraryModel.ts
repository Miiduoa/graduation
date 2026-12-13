import { sha256 } from 'js-sha256';

export type Loan = {
  id: string;
  title: string;
  dueAt?: string;
  renewCount: number;
  version: string;
  blocked?: string;
};

export type Renewal =
  | { loan: Loan; status: 'confirmed'; newDueAt: string }
  | { loan: Loan; status: 'rejected' | 'unknown'; reason: string };

function timestamp(value: unknown): string | undefined {
  if (
    !value ||
    typeof value !== 'object' ||
    !('toDate' in value) ||
    typeof value.toDate !== 'function'
  )
    return;
  const date: unknown = value.toDate();
  if (date instanceof Date && Number.isFinite(date.getTime())) return date.toISOString();
}

/** Only accept canonical borrower documents. Mirror rows under users/ are client-writable. */
export function readLoan(
  id: string,
  row: Record<string, unknown>,
  uid: string,
  schoolId: string,
): Loan | null {
  if (
    !id ||
    id.length > 128 ||
    id.includes('/') ||
    row.userId !== uid ||
    (row.schoolId != null && row.schoolId !== schoolId) ||
    row.status === 'returned'
  )
    return null;

  const title = row.bookTitle ?? row.title;
  const dueAt = timestamp(row.dueAt);
  const renewCount = typeof row.renewCount === 'number' ? row.renewCount : 0;
  // Match backend/functions/agent/libraryLoanSource.js exactly. The transaction checks
  // this snapshot again after reading the current borrower and membership.
  const version = sha256(
    JSON.stringify({
      bookId: row.bookId ?? undefined,
      bookTitle: title ?? undefined,
      borrowedAt: timestamp(row.borrowedAt),
      dueAt,
      status: row.status,
      renewCount,
    }),
  );
  const book = [title, row.bookId].find((v): v is string => typeof v === 'string' && !!v.trim());
  let blocked: string | undefined;
  if (row.status === 'overdue') blocked = '已逾期';
  else if (row.status !== 'active' && row.status !== 'borrowed') blocked = '狀態待核對';
  else if (
    !dueAt ||
    !book ||
    !Number.isSafeInteger(renewCount) ||
    renewCount < 0 ||
    (row.renewCount != null && typeof row.renewCount !== 'number')
  )
    blocked = '資料待核對';
  else if (renewCount >= 2) blocked = '已達續借上限';

  return { id, title: book || '未提供書名', dueAt, renewCount, version, blocked };
}

export function renewalResult(
  loan: Loan,
  receipt: {
    success?: boolean;
    newDueAt?: string;
    renewCount?: number;
  },
): Renewal {
  if (
    receipt.success === true &&
    loan.dueAt &&
    typeof receipt.newDueAt === 'string' &&
    receipt.renewCount === loan.renewCount + 1 &&
    Date.parse(receipt.newDueAt) === Date.parse(loan.dueAt) + 7 * 86_400_000
  ) {
    return { loan, status: 'confirmed', newDueAt: receipt.newDueAt };
  }
  return { loan, status: 'unknown', reason: '回覆不完整' };
}

export function renewalError(loan: Loan, error: unknown): Renewal {
  const code = error && typeof error === 'object' && 'code' in error ? error.code : null;
  switch (code) {
    case 'functions/permission-denied':
    case 'functions/unauthenticated':
      return { loan, status: 'rejected', reason: '請核對 TronClass 帳號' };
    case 'functions/not-found':
    case 'functions/failed-precondition':
      return { loan, status: 'rejected', reason: '請重新核對借閱' };
    default:
      return { loan, status: 'unknown', reason: '尚未收到回覆' };
  }
}
