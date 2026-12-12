import { NuniError, nuniId, nuniRecord } from '@campus/shared/src/nuni';

export type NativeAccountLoginMethod = 'google' | 'apple' | 'tronclass';
export type NativeGoogleLinkStatus = {
  platformAccountId: string;
  currentMethod: NativeAccountLoginMethod;
  methods: NativeAccountLoginMethod[];
  googleLink: 'available' | 'linked' | 'reauth-required' | 'restricted' | 'unavailable';
};
export type NativeGoogleLinkTransaction = Readonly<{
  transactionId: string;
  nonce: string;
  clientId: string;
  expiresAt: number;
}>;

const methods: NativeAccountLoginMethod[] = ['google', 'apple', 'tronclass'];
const linkStates = ['available', 'linked', 'reauth-required', 'restricted', 'unavailable'];
const exactKeys = (row: Record<string, unknown>, keys: string[]) =>
  Object.keys(row).length === keys.length && Object.keys(row).every(key => keys.includes(key));
const invalid = (): never => { throw new NuniError(502, 'INVALID_RESPONSE'); };

/** The account inventory is independent of how this device originally signed in. */
export function parseNativeGoogleLinkStatus(value: unknown, accountId: string): NativeGoogleLinkStatus {
  const row = nuniRecord(value);
  if (!exactKeys(row, ['platformAccountId', 'currentMethod', 'methods', 'googleLink']) ||
    nuniId(row.platformAccountId, 'pa') !== accountId ||
    !methods.includes(row.currentMethod as NativeAccountLoginMethod) || !Array.isArray(row.methods) ||
    row.methods.length < 1 || row.methods.length > 3 || new Set(row.methods).size !== row.methods.length ||
    row.methods.some(method => !methods.includes(method)) || !row.methods.includes(row.currentMethod) ||
    typeof row.googleLink !== 'string' || !linkStates.includes(row.googleLink)) return invalid();
  const hasGoogle = row.methods.includes('google');
  if ((row.googleLink === 'linked' && !hasGoogle) || (hasGoogle && !['linked', 'unavailable'].includes(row.googleLink))) return invalid();
  return {
    platformAccountId: accountId, currentMethod: row.currentMethod as NativeAccountLoginMethod,
    methods: methods.filter(method => (row.methods as unknown[]).includes(method)),
    googleLink: row.googleLink as NativeGoogleLinkStatus['googleLink'],
  };
}

/** Dedicated gl_ contract. Ordinary Google sign-in's pt_ parser remains unchanged. */
export function parseNativeGoogleLinkTransaction(value: unknown, startedAt: number, sessionExpiry: number): NativeGoogleLinkTransaction {
  const row = nuniRecord(value);
  if (!exactKeys(row, ['transactionId', 'nonce', 'clientId', 'issuer', 'authorizationEndpoint', 'tokenEndpoint', 'expiresInSeconds', 'scopes']) ||
    typeof row.transactionId !== 'string' || !/^gl_[A-Za-z0-9_-]{43}$/.test(row.transactionId) ||
    typeof row.nonce !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(row.nonce) ||
    typeof row.clientId !== 'string' || !/^[A-Za-z0-9._-]{1,240}\.apps\.googleusercontent\.com$/.test(row.clientId) ||
    row.issuer !== 'https://accounts.google.com' || row.authorizationEndpoint !== 'https://accounts.google.com/o/oauth2/v2/auth' ||
    row.tokenEndpoint !== 'https://oauth2.googleapis.com/token' ||
    typeof row.expiresInSeconds !== 'number' || !Number.isInteger(row.expiresInSeconds) ||
    row.expiresInSeconds < 1 || row.expiresInSeconds > 300 ||
    !Array.isArray(row.scopes) || row.scopes.length !== 3 || new Set(row.scopes).size !== 3 ||
    row.scopes.some(scope => !['openid', 'email', 'profile'].includes(scope)) ||
    !Number.isFinite(startedAt) || !Number.isFinite(sessionExpiry)) return invalid();
  return Object.freeze({ transactionId: row.transactionId, nonce: row.nonce, clientId: row.clientId,
    expiresAt: Math.min(startedAt + row.expiresInSeconds * 1000, sessionExpiry) });
}

export function createNativeGoogleAccountLink(access: {
  accountId: string;
  context: string;
  expiresAt: number;
  isCurrent(): boolean;
  request(path: string, context: string, input?: Record<string, unknown>): Promise<unknown>;
  now?: () => number;
}) {
  const now = access.now ?? Date.now;
  const issued = new Set<NativeGoogleLinkTransaction>();
  let writeLock: symbol | null = null;
  const check = () => {
    if (!access.isCurrent() || access.expiresAt <= now()) throw new NuniError(409, 'SESSION_CHANGED');
  };
  const call = async (action: 'status' | 'start' | 'complete' | 'cancel', input?: Record<string, unknown>) => {
    check();
    const result = await access.request(`account-links/google/${action}`, access.context, input);
    check();
    return result;
  };
  async function write<T>(operation: () => Promise<T>): Promise<T> {
    check();
    if (writeLock) throw new NuniError(409, 'GOOGLE_LINK_BUSY');
    const token = Symbol('google-link');
    writeLock = token;
    try { return await operation(); }
    finally { if (writeLock === token) writeLock = null; }
  }
  const consume = (transaction: NativeGoogleLinkTransaction) => {
    check();
    if (!issued.delete(transaction) || transaction.expiresAt <= now()) throw new NuniError(409, 'GOOGLE_LINK_TRANSACTION_EXPIRED');
  };
  return {
    async status() { return parseNativeGoogleLinkStatus(await call('status'), access.accountId); },
    async start() {
      return write(async () => {
        const startedAt = now();
        const transaction = parseNativeGoogleLinkTransaction(await call('start', {}), startedAt, access.expiresAt);
        if (transaction.expiresAt <= now()) throw new NuniError(409, 'GOOGLE_LINK_TRANSACTION_EXPIRED');
        issued.clear(); issued.add(transaction);
        return transaction;
      });
    },
    async complete(transaction: NativeGoogleLinkTransaction, idToken: string) {
      return write(async () => {
        if (typeof idToken !== 'string' || idToken.length < 32 || idToken.length > 16_384 ||
          !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(idToken)) throw new NuniError(422, 'GOOGLE_LINK_INVALID_CREDENTIAL');
        consume(transaction);
        const row = nuniRecord(await call('complete', { transactionId: transaction.transactionId, nonce: transaction.nonce, idToken }));
        if (!exactKeys(row, ['platformAccountId', 'status']) || nuniId(row.platformAccountId, 'pa') !== access.accountId ||
          !['linked', 'already-linked'].includes(String(row.status))) return invalid();
        return row.status as 'linked' | 'already-linked';
      });
    },
    async cancel(transaction: NativeGoogleLinkTransaction) {
      return write(async () => {
        consume(transaction);
        const row = nuniRecord(await call('cancel', { transactionId: transaction.transactionId, nonce: transaction.nonce }));
        if (!exactKeys(row, ['status']) || !['cancelled', 'not-pending'].includes(String(row.status))) return invalid();
        return row.status as 'cancelled' | 'not-pending';
      });
    },
  };
}

export type NativeGoogleAccountLinkClient = ReturnType<typeof createNativeGoogleAccountLink>;
