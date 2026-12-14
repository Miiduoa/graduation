// @vitest-environment node
import { generateKeyPairSync } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createCampusAssertionVerifier } from '../../../../../deploy/nuni-api/account-linking/campus-login-assertion.mjs';
import {
  createTronClassCampusSignIn, type TronClassCampusSignInDependencies,
} from './tronClassCampusSignIn';
import type { PuCampusGateway, TronClassSession } from './puCampusClient';

vi.mock('server-only', () => ({}));
vi.mock('./firebaseAdmin', () => ({ getFirebaseAdmin: async () => ({ db: {} }) }));
vi.mock('./tronClassRetentionScheduler', () => ({
  isTronClassRetentionSchedulerReady: () => true,
  waitForTronClassRetentionFirstSweep: async () => {},
}));
vi.mock('./tronClassPlatformClosureScheduler', () => ({
  isTronClassPlatformClosureSchedulerReady: () => true,
  waitForTronClassPlatformClosureFirstBatch: async () => {},
  ensureTronClassPlatformClosureCatchUp: async () => true,
}));

const NOW = Date.parse('2026-12-04T00:00:00Z');
const { privateKey, publicKey } = generateKeyPairSync('ed25519');
const KEY_ID = 'cross-runtime-campus-fixture';
const TRANSACTION = { transactionId: `cl_${Buffer.alloc(32, 21).toString('base64url')}`,
  nonce: Buffer.alloc(32, 22).toString('base64url'), expiresInSeconds: 300 };
const HANDLE = `ps_${Buffer.alloc(32, 23).toString('base64url')}`;
const ACCOUNT = 'pa_12345678-1234-1234-1234-123456789abc';
const PASSWORD = 'synthetic-password-for-cross-contract-only';
const REVISION = 'a'.repeat(32);
type AssertionInput = { transactionId: string; nonce: string; assertion: string };

beforeEach(() => {
  for (const [name, value] of Object.entries({
    NUNI_CLASSROOM_ENABLED: 'true', CAMPUS_BACKEND: 'nuni', NUNI_CAMPUS_LOGIN_ENABLED: 'true',
    NUNI_CAMPUS_LOGIN_ASSERTION_PRIVATE_KEY: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    NUNI_CAMPUS_LOGIN_ASSERTION_KEY_ID: KEY_ID, WEB_PUBLIC_ORIGIN: 'https://nuni.tw', NUNI_API_BASE_URL: 'https://api.nuni.tw',
    BFF_SESSION_SECRET: 'synthetic-cross-contract-cookie-secret-material',
    TRONCLASS_SESSION_SECRET: 'synthetic-cross-contract-binding-secret-material',
    TRONCLASS_INTEGRATION_ENABLED: 'true', TRONCLASS_RETENTION_ENABLED: 'true',
    TRONCLASS_PLATFORM_CLOSURE_WORKER_ENABLED: 'true',
    TRONCLASS_PLATFORM_CLOSURE_DATABASE_URL: 'postgresql://fixture:fixture@127.0.0.1:5432/fixture',
    FIREBASE_SERVICE_ACCOUNT_JSON: 'synthetic-rate-limit-material-only',
  })) vi.stubEnv(name, value);
});
afterEach(() => vi.unstubAllEnvs());

function fixture(subject: number, options: { keyId?: string; apiNow?: number } = {}) {
  // This is the real API candidate module, not a copied JWT decoder or a verifier mock.
  const verifier = createCampusAssertionVerifier({ publicKey, keyId: options.keyId ?? KEY_ID,
    now: () => options.apiNow ?? NOW });
  const verified: unknown[] = [];
  let captured: AssertionInput | undefined;
  const source: TronClassSession = { cookies: { session: 'synthetic-authenticated-school-session' },
    userId: subject, userName: '合成測試使用者', role: '',
    identityEvidence: { schoolId: 'pu', issuer: 'https://tronclass.pu.edu.tw', subject: String(subject), source: 'authenticated-profile' } };
  const login = vi.fn<PuCampusGateway['loginTronClass']>(async () => source);
  const request = vi.fn<NonNullable<TronClassCampusSignInDependencies['request']>>(async (path, body) => {
    if (path === 'campus-login/start') return TRANSACTION;
    if (path === 'campus-login/complete') {
      if (!body || typeof body.transactionId !== 'string' || typeof body.nonce !== 'string' || typeof body.assertion !== 'string')
        throw new Error('Web signer did not provide the campus assertion protocol');
      expect(Object.keys(body).sort()).toEqual(['assertion', 'nonce', 'transactionId']);
      captured = { transactionId: body.transactionId, nonce: body.nonce, assertion: body.assertion };
      verified.push(await verifier.verify(captured));
      return { sessionHandle: HANDLE, expiresInSeconds: 180, platformAccountId: ACCOUNT, created: true };
    }
    if (path === 'sessions/current') return { authenticated: true, platformAccountId: ACCOUNT, isPlatformOperator: false };
    if (path === 'campus-login/cancel') return { status: 'cancelled' };
    if (path === 'logout') return { signedOut: true };
    throw new Error('Unexpected cross-contract request');
  });
  const disconnected = { schoolId: 'pu' as const, connected: false, revision: null, account: null,
    userName: null, studentKey: null, expiresAt: null };
  const createBinding = vi.fn<NonNullable<TronClassCampusSignInDependencies['createBinding']>>(() => ({
    getStatus: async () => disconnected,
    connect: async (_owner, input) => ({ ...disconnected, connected: true, revision: REVISION, account: input.account,
      userName: source.userName, expiresAt: new Date(NOW + 3600_000).toISOString() }),
    requireSchoolBinding: async () => { throw new Error('No pre-existing binding in this test'); },
    disconnect: async () => disconnected,
  }));
  return { verifier, verified, request, login, createBinding, get captured() { return captured; },
    signIn: createTronClassCampusSignIn({ login, request, createBinding, now: () => NOW }) };
}

describe('Web signer to the actual platform assertion verifier', () => {
  it.each([
    { account: 's1234567', subject: 57, route: 'student' },
    { account: 'synthetic.staff@pu.edu.tw', subject: 2301, route: 'teacher' },
  ])('accepts the real $route account assertion without granting a campus role', async ({ account, subject }) => {
    const f = fixture(subject);
    const result = await f.signIn({ schoolId: 'pu', account, password: PASSWORD, consent: true, mode: 'sign-in' });
    expect(f.verified).toEqual([{ issuer: 'https://tronclass.pu.edu.tw', subject: String(subject),
      schoolId: 'pu', source: 'authenticated-profile' }]);
    expect(f.login).toHaveBeenCalledWith(account, PASSWORD, expect.objectContaining({ requireCampusIdentityEvidence: true }));
    // 不從輸入的帳號猜學生或老師（$route 只是測試名稱），身分看 TronClass 回傳的資料。
    expect(f.login.mock.calls[0]?.[2]).not.toHaveProperty('route');
    expect(result).toMatchObject({ platformAccountId: ACCOUNT, created: true, session: { sessionHandle: HANDLE, expiresAt: NOW + 180_000 } });
    const proof = f.captured!;
    const [header, claims] = proof.assertion.split('.');
    expect(JSON.parse(Buffer.from(header, 'base64url').toString('utf8'))).toEqual({ alg: 'EdDSA', typ: 'JWT', kid: KEY_ID });
    expect(JSON.parse(Buffer.from(claims, 'base64url').toString('utf8'))).toEqual({
      iss: 'https://nuni.tw', aud: 'nuni-platform-campus-login', sub: String(subject), schoolId: 'pu',
      sourceIssuer: 'https://tronclass.pu.edu.tw', source: 'authenticated-profile',
      jti: TRANSACTION.transactionId, nonce: TRANSACTION.nonce, iat: NOW / 1000, exp: NOW / 1000 + 60,
    });
    await expect(f.verifier.verify({ ...proof, nonce: Buffer.alloc(32, 24).toString('base64url') }))
      .rejects.toMatchObject({ code: 'CAMPUS_LOGIN_PROOF_INVALID' });
    await expect(f.verifier.verify({ ...proof, transactionId: `cl_${Buffer.alloc(32, 25).toString('base64url')}` }))
      .rejects.toMatchObject({ code: 'CAMPUS_LOGIN_PROOF_INVALID' });
    expect(JSON.stringify(f.request.mock.calls)).not.toContain(PASSWORD);
    expect(JSON.stringify(result)).not.toMatch(/assertion|identityEvidence|membership|studentCard|provider_subject/);
  });

  it.each([
    { name: 'a different deployed key ID', options: { keyId: 'other-api-key' } },
    { name: 'an expired assertion at the API clock', options: { apiNow: NOW + 61_000 } },
  ])('fails closed across the real boundary for $name', async ({ options }) => {
    const f = fixture(57, options);
    await expect(f.signIn({ schoolId: 'pu', account: 's1234567', password: PASSWORD, consent: true, mode: 'sign-in' }))
      .rejects.toMatchObject({ code: 'CAMPUS_LOGIN_UNAVAILABLE' });
    expect(f.captured).toBeDefined();
    expect(f.verified).toEqual([]);
    expect(f.request.mock.calls.map(([path]) => path)).toEqual(['campus-login/start', 'campus-login/complete', 'campus-login/cancel']);
    expect(f.createBinding).not.toHaveBeenCalled();
  });
});
