import {
  collection,
  doc,
  getDocFromServer,
  getDocsFromServer,
  limit,
  orderBy,
  query,
} from 'firebase/firestore';
import { toPublicSchoolId } from '@campus/shared/src/schoolIds';
import { parseTaipeiInstant } from '@campus/shared/src/taipeiTime';
import { getAuth, getDb, isEmulatorTestEnv, isFirebaseConfigured } from '@/lib/firebase';

export const historyLimit = 100;

export type WalletScope = { userId: string; schoolId: string };
export type Transaction = {
  id: string;
  title: string;
  type: 'expense' | 'refund' | 'topup';
  status: 'completed' | 'pending' | 'failed' | 'cancelled';
  amount: number;
  createdAt: Date | null;
  merchant: string;
};
export type Dashboard = {
  balance: number | null;
  pending: number | null;
  transactions: Transaction[];
};

// Match the app release switch and school allowlist. A missing web configuration stays closed.
export function walletEnabled(schoolId: string | null) {
  if (
    process.env.NEXT_PUBLIC_FEATURE_PAYMENTS !== 'true' ||
    !schoolId ||
    !/^[a-zA-Z0-9_-]+$/.test(schoolId) ||
    ['all', 'personal', 'tw-demo-uni', 'unavailable-campus'].includes(schoolId)
  )
    return false;
  return (process.env.NEXT_PUBLIC_RELEASED_SCHOOL_IDS ?? '')
    .split(',')
    .some((id) => toPublicSchoolId(id.trim()) === schoolId);
}

export function walletOwner({ userId, schoolId }: WalletScope) {
  if (
    !walletEnabled(schoolId) ||
    !isFirebaseConfigured() ||
    isEmulatorTestEnv() ||
    !userId ||
    userId.includes('/') ||
    userId.trim() !== userId ||
    /^demo[-_]/.test(userId)
  )
    return null;
  const user = getAuth()?.currentUser;
  return user && !user.isAnonymous && user.uid === userId ? user : null;
}

function validateScope(row: Record<string, unknown>, scope: WalletScope) {
  if (
    row.currency !== 'TWD' ||
    (row.userId !== undefined && row.userId !== scope.userId) ||
    (row.uid !== undefined && row.uid !== scope.userId) ||
    (row.schoolId !== undefined && row.schoolId !== scope.schoolId)
  )
    throw new Error('Invalid wallet record');
}

function amount(value: unknown) {
  if (
    typeof value !== 'number' ||
    !Number.isFinite(value) ||
    Math.abs(value) > Number.MAX_SAFE_INTEGER
  )
    throw new Error('Invalid amount');
  return value;
}

function transactionTime(value: unknown): Date | null {
  let millis: number | null = null;
  if (value instanceof Date || typeof value === 'string' || typeof value === 'number')
    millis = parseTaipeiInstant(value);
  else if (value && typeof value === 'object') {
    const timestamp = value as {
      toMillis?: () => number;
      toDate?: () => Date;
      seconds?: number;
      _seconds?: number;
    };
    const seconds = timestamp.seconds ?? timestamp._seconds;
    if (typeof timestamp.toMillis === 'function') millis = timestamp.toMillis();
    else if (typeof timestamp.toDate === 'function') millis = timestamp.toDate().getTime();
    else if (typeof seconds === 'number') millis = seconds * 1000;
  }
  if (millis === null || !Number.isFinite(millis)) return null;
  const date = new Date(millis);
  return Number.isFinite(date.getTime()) ? date : null;
}

function transaction(id: string, row: Record<string, unknown>, scope: WalletScope): Transaction {
  validateScope(row, scope);
  const type = row.type === 'payment' ? 'expense' : row.type;
  const status = row.status;
  if (
    (type !== 'expense' && type !== 'topup' && type !== 'refund') ||
    (status !== 'completed' &&
      status !== 'pending' &&
      status !== 'failed' &&
      status !== 'cancelled')
  )
    throw new Error('Invalid transaction');
  const signed = Math.abs(amount(row.amount)) * (type === 'expense' ? -1 : 1);
  return {
    id,
    type,
    status,
    amount: signed,
    title:
      typeof row.description === 'string' && row.description.trim()
        ? row.description.trim()
        : '交易',
    merchant: typeof row.merchantName === 'string' ? row.merchantName.trim() : '',
    createdAt: transactionTime(row.createdAt),
  };
}

export async function loadWallet(scope: WalletScope): Promise<Dashboard> {
  const owner = walletOwner(scope);
  if (!owner) throw new Error('Wallet unavailable');
  const db = getDb();
  const path = ['users', scope.userId, 'schools', scope.schoolId] as const;
  const [wallet, history] = await Promise.all([
    getDocFromServer(doc(db, ...path, 'wallet', 'balance')),
    getDocsFromServer(
      query(
        collection(db, ...path, 'transactions'),
        orderBy('createdAt', 'desc'),
        limit(historyLimit),
      ),
    ),
  ]);
  if (
    walletOwner(scope) !== owner ||
    wallet.metadata.fromCache ||
    history.metadata.fromCache ||
    wallet.metadata.hasPendingWrites ||
    history.metadata.hasPendingWrites
  )
    throw new Error('Wallet unavailable');
  let balance = null;
  let pending = null;
  if (wallet.exists()) {
    const data = wallet.data();
    validateScope(data, scope);
    balance = amount(data.available);
    pending = data.pending == null ? null : amount(data.pending);
    if (balance < 0 || (pending !== null && pending < 0)) throw new Error('Invalid balance');
  }
  return {
    balance,
    pending,
    transactions: history.docs.map((entry) => transaction(entry.id, entry.data(), scope)),
  };
}

export function formatAmount(value: number, signed = false) {
  const prefix = signed ? (value < 0 ? '−' : '+') : '';
  return prefix + 'NT$' + Math.abs(value).toLocaleString('zh-TW', { maximumFractionDigits: 3 });
}

export function paymentCsv(rows: Transaction[]) {
  const quote = (value: string | number) => {
    const text = String(value);
    const escaped =
      typeof value === 'string' && /^[\s\u0000-\u001f]*[=+@\-\t\r\n]/.test(text.normalize('NFKC'))
        ? "'" + text
        : text;
    return '"' + escaped.replaceAll('"', '""') + '"';
  };
  return (
    '\uFEFF' +
    [
      ['交易編號', '項目', '金額（TWD）', '狀態', '時間', '地點'],
      ...rows.map((row) => [
        row.id,
        row.title,
        row.amount,
        row.status,
        row.createdAt?.toISOString() ?? '',
        row.merchant,
      ]),
    ]
      .map((row) => row.map(quote).join(','))
      .join('\r\n')
  );
}
