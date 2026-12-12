import { expect, it } from 'vitest';
import { readLoan, renewalResult } from './libraryModel';

const row = {
  userId: 'alice',
  schoolId: 'pu',
  bookId: 'book-1',
  bookTitle: '資料庫',
  borrowedAt: { toDate: () => new Date('2026-12-04T11:00:00.000Z') },
  dueAt: { toDate: () => new Date('2026-12-18T11:00:00.000Z') },
  status: 'borrowed',
  renewCount: 0,
};

it('matches the expectedLoanVersion from the renewal transaction and detects changed terms', () => {
  const loan = readLoan('a', row, 'alice', 'pu')!;
  // Fixture generated with backend/functions/agent/libraryLoanSource.libraryLoanVersion.
  expect(loan.version).toBe('50a5c64c7d9d20486a7663a63f50d9c493c1c9eefa3e26c55fd53d41ad720dfc');
  for (const change of [{ bookTitle: '校史' }, { renewCount: 1 }, { dueAt: row.borrowedAt }]) {
    expect(readLoan('a', { ...row, ...change }, 'alice', 'pu')?.version).not.toBe(loan.version);
  }
});

it('omits unrelated or returned loans and blocks unreviewable targets', () => {
  for (const change of [{ userId: 'bob' }, { schoolId: 'nthu' }, { status: 'returned' }]) {
    expect(readLoan('a', { ...row, ...change }, 'alice', 'pu')).toBeNull();
  }
  for (const change of [
    { renewCount: 2 },
    { renewCount: '1' },
    { status: 'overdue' },
    { dueAt: 'unknown' },
  ]) {
    expect(readLoan('a', { ...row, ...change }, 'alice', 'pu')?.blocked).toBeTruthy();
  }
});

it('does not declare success for an unverified due date or renewal count', () => {
  const loan = readLoan('a', row, 'alice', 'pu')!;
  const valid = { success: true, newDueAt: '2026-12-25T11:00:00.000Z', renewCount: 1 };
  expect(renewalResult(loan, valid).status).toBe('confirmed');
  for (const change of [
    { success: false },
    { renewCount: 2 },
    { newDueAt: '2027-01-03T00:00:00.000Z' },
    { newDueAt: undefined },
  ]) {
    expect(renewalResult(loan, { ...valid, ...change }).status).toBe('unknown');
  }
});
