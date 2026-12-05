'use strict';

// Exercise the real Next routes and emulator SDKs, without a school login or
// mocked fetch. Only public emulator fixture identities are used here.
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { writeRuntimeReport } = require('./write-runtime-report.cjs');

const projectId = process.env.TEST_PROJECT_ID;
const origin = process.env.WEB_PUBLIC_ORIGIN;
assert.equal(projectId, 'demo-campus-one');
assert.match(origin || '', /^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}$/);
assert.equal(process.env.FIREBASE_AUTH_EMULATOR_HOST, '127.0.0.1:19291');
assert.equal(process.env.FIRESTORE_EMULATOR_HOST, '127.0.0.1:18291');
assert.equal(process.env.NODE_ENV, 'development');
assert.equal(process.env.FIREBASE_SERVICE_ACCOUNT_JSON, undefined);
assert.equal(process.env.TRONCLASS_RETENTION_ENABLED, 'true');
assert.equal(process.env.TRONCLASS_PLATFORM_CLOSURE_WORKER_ENABLED, 'false');
for (const name of ['TRONCLASS_PLATFORM_CLOSURE_DATABASE_URL', 'FILE_STORAGE_BACKEND',
  'NEXT_PUBLIC_FILE_STORAGE_BACKEND', 'SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY',
  'SUPABASE_STORAGE_BUCKET', 'NEXT_PUBLIC_SUPABASE_URL', 'NEXT_PUBLIC_SUPABASE_ANON_KEY',
  'DATABASE_URL', 'ASSIGNMENT_FILE_DATABASE_URL', 'PLATFORM_ASSISTANT_DATABASE_URL',
  'ASSIGNMENT_FILE_SIGNING_SECRET', 'ASSIGNMENT_FILE_STORE_DIR']) {
  assert.equal(process.env[name], undefined, `Isolated runtime must not inherit ${name}.`);
}

const { initializeApp, deleteApp } = require('firebase-admin/app');
const { getAuth } = require('firebase-admin/auth');
const { getFirestore } = require('firebase-admin/firestore');

async function json(url, body, token) {
  const response = await fetch(url, {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(90_000),
    headers: { 'Content-Type': 'application/json', Origin: origin,
      ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body),
  });
  return { status: response.status, value: await response.json() };
}

async function main() {
  for (let retry = 0; ; retry++) {
    try {
      const health = await fetch(`${origin}/health/live`, { signal: AbortSignal.timeout(10_000) });
      if (health.ok) break;
    } catch { /* Next may still be starting. */ }
    if (retry >= 60) throw new Error('Local Next server did not become ready.');
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  const app = initializeApp({ projectId }, 'tronclass-emulator-verification');
  const auth = getAuth(app);
  const db = getFirestore(app);
  const signIn = async (login, password = 'campus-test-1234') => {
    const base = process.env.NEXT_PUBLIC_FIREBASE_EMULATOR_SAME_ORIGIN === 'true'
      ? origin : `http://${process.env.FIREBASE_AUTH_EMULATOR_HOST}`;
    return json(`${base}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo-key`,
      { email: `${login}@test.campus-one.local`, password, returnSecureToken: true });
  };
  const request = (body, token) => json(`${origin}/api/tronclass`, body, token);
  let secondDisabled = false;
  try {
    assert.equal((await signIn('s0000001', 'wrong-emulator-password')).status, 400);
    const first = await signIn('s0000001');
    const second = await signIn('s0000002');
    assert.equal(first.status, 200);
    assert.equal(second.status, 200);
    assert.equal(first.value.localId, 'test-student-a');
    assert.equal(second.value.localId, 'test-student-b');
    const firstToken = first.value.idToken;
    const secondToken = second.value.idToken;
    assert.equal((await request({ action: 'status' })).status, 401);
    assert.equal((await request({ action: 'status' }, 'not-an-issued-token')).status, 401);
    const initial = await request({ action: 'status' }, firstToken);
    assert.equal(initial.status, 200);
    assert.equal(initial.value.connected, false, 'Refusing to disturb an existing emulator school binding.');
    // Expired or undecryptable bindings also report connected:false. Do not
    // overwrite a real school connection merely because it cannot be used.
    assert.ok(initial.value.account === null, 'Refusing to disturb a retained emulator school account.');
    const ownerHash = createHash('sha256').update('firebase:test-student-a').digest('hex');
    const secondOwnerHash = createHash('sha256').update('firebase:test-student-b').digest('hex');
    const ownerRef = db.doc(`_tronClassBindings/${ownerHash}`);
    const secondRef = db.doc(`_tronClassBindings/${secondOwnerHash}`);
    const before = await ownerRef.get();
    assert.ok(!before.exists || before.data()?.state === 'disconnected',
      'Refusing to replace a non-tombstone emulator binding.');
    const secondInitial = await request({ action: 'status' }, secondToken);
    assert.equal(secondInitial.status, 200);
    assert.ok(secondInitial.value.revision === null && !(await secondRef.get()).exists,
      'Second emulator fixture must be unbound before any mutation.');
    const disconnected = await request({ action: 'disconnect', expectedRevision: initial.value.revision }, firstToken);
    assert.equal(disconnected.status, 200);
    const reread = await request({ action: 'status' }, firstToken);
    assert.equal(reread.status, 200);
    assert.equal(reread.value.revision, disconnected.value.revision);
    const stored = (await ownerRef.get()).data();
    assert.equal(stored.state, 'disconnected');
    assert.equal(stored.revision, disconnected.value.revision);
    const other = await request({ action: 'status' }, secondToken);
    assert.equal(other.status, 200);
    assert.equal(other.value.revision, null);
    // A binding revision is a CAS token, not authority over another owner.
    // Exercise the real route with both emulator tokens; neither rejected
    // request may create or replace a binding document.
    assert.match(disconnected.value.revision, /^[a-f0-9]{32}$/);
    assert.equal((await request({ action: 'disconnect',
      expectedRevision: disconnected.value.revision }, secondToken)).status, 409);
    assert.equal((await request({ action: 'disconnect',
      expectedRevision: initial.value.revision }, firstToken)).status, 409);
    const firstAfterConflicts = await request({ action: 'status' }, firstToken);
    assert.equal(firstAfterConflicts.status, 200);
    assert.equal(firstAfterConflicts.value.connected, false);
    assert.equal(firstAfterConflicts.value.revision, disconnected.value.revision);
    assert.deepEqual((await ownerRef.get()).data(), stored);
    const secondAfterConflict = await request({ action: 'status' }, secondToken);
    assert.equal(secondAfterConflict.status, 200);
    assert.equal(secondAfterConflict.value.revision, null);
    assert.equal((await secondRef.get()).exists, false);

    // Two devices may submit the same disconnect revision simultaneously.
    // Firestore's transaction must admit exactly one and persist its revision.
    const competing = await Promise.all([firstToken, firstToken].map((token) =>
      request({ action: 'disconnect', expectedRevision: disconnected.value.revision }, token)));
    assert.deepEqual(competing.map((result) => result.status).sort((a, b) => a - b), [200, 409]);
    const winner = competing.find((result) => result.status === 200);
    assert.match(winner.value.revision, /^[a-f0-9]{32}$/);
    assert.notEqual(winner.value.revision, disconnected.value.revision);
    const afterRace = await request({ action: 'status' }, firstToken);
    assert.equal(afterRace.status, 200);
    assert.equal(afterRace.value.connected, false);
    assert.equal(afterRace.value.revision, winner.value.revision);
    const persisted = (await ownerRef.get()).data();
    assert.equal(persisted.state, 'disconnected');
    assert.equal(persisted.revision, winner.value.revision);
    assert.equal((await secondRef.get()).exists, false);
    // A freshly authenticated device for the same nuni owner must recover
    // authoritative state after losing a disconnect response, without a
    // school login or another write to the binding.
    const resumed = await signIn('s0000001');
    assert.equal(resumed.status, 200);
    assert.equal(resumed.value.localId, first.value.localId);
    assert.ok(typeof resumed.value.idToken === 'string' && resumed.value.idToken.length > 0);
    const replay = await request({ action: 'disconnect',
      expectedRevision: disconnected.value.revision }, resumed.value.idToken);
    assert.equal(replay.status, 409);
    const refreshed = await request({ action: 'status' }, resumed.value.idToken);
    assert.equal(refreshed.status, 200);
    assert.equal(refreshed.value.connected, false);
    assert.equal(refreshed.value.revision, winner.value.revision);
    assert.equal(refreshed.value.account, null);
    assert.deepEqual((await ownerRef.get()).data(), persisted);
    assert.equal((await secondRef.get()).exists, false);
    // A current revision is not authorization. Even when the caller knows
    // the winning revision, authentication must fail before any mutation.
    for (const token of [undefined, 'not-an-issued-token']) {
      assert.equal((await request({ action: 'disconnect',
        expectedRevision: winner.value.revision }, token)).status, 401);
    }
    assert.deepEqual((await ownerRef.get()).data(), persisted);
    assert.equal((await secondRef.get()).exists, false);

    // Disabling the actual owner must reject their already-issued token,
    // even with the correct current CAS revision. Restore the fixture in
    // a finally block so a failed assertion does not leave it disabled.
    await auth.updateUser('test-student-a', { disabled: true });
    try {
      assert.equal((await request({ action: 'status' }, resumed.value.idToken)).status, 401);
      assert.equal((await request({ action: 'disconnect',
        expectedRevision: winner.value.revision }, resumed.value.idToken)).status, 401);
      assert.deepEqual((await ownerRef.get()).data(), persisted);
    } finally {
      await auth.updateUser('test-student-a', { disabled: false });
    }
    await auth.updateUser('test-student-b', { disabled: true });
    secondDisabled = true;
    assert.equal((await request({ action: 'status' }, secondToken)).status, 401);
    assert.equal((await request({ action: 'disconnect',
      expectedRevision: null }, secondToken)).status, 401);
    assert.equal((await request({ action: 'disconnect',
      expectedRevision: winner.value.revision }, secondToken)).status, 401);
    assert.deepEqual((await ownerRef.get()).data(), persisted);
    assert.equal((await secondRef.get()).exists, false);
    const report = { checkedAt: new Date().toISOString(), projectId, fullNext: true,
      realAuthEmulator: true, realFirestoreEmulator: true, wrongPasswordRejected: true,
      invalidTokenRejected: true, disabledAccountRejected: true, bindingStatePersisted: true,
      accountIsolationVerified: true, crossOwnerRevisionRejected: true,
      staleDisconnectRejected: true, rejectedDisconnectsDidNotMutateBindings: true,
      concurrentDisconnectSingleWinner: true, refreshedOwnerAfterStaleDisconnect: true,
      unauthenticatedDisconnectRejected: true, disabledOwnerDisconnectRejected: true,
      disabledSecondOwnerDisconnectRejected: true, rejectedAuthWritesDidNotMutateBindings: true,
      productionWorkersDisabled: true,
      productionStoresAbsent: true, schoolLoginPerformed: false, schoolWritesPerformed: false };
    if (process.env.TRONCLASS_RUNTIME_DIR) {
      writeRuntimeReport(Number(process.env.TRONCLASS_REPORT_DIR_FD), 'acceptance.json', report);
    }
    console.log(JSON.stringify(report));
  } finally {
    if (secondDisabled) await auth.updateUser('test-student-b', { disabled: false });
    await db.terminate();
    await deleteApp(app);
  }
}

main().catch((error) => {
  console.error(`Local TronClass runtime verification failed: ${error.code || error.name || 'error'}`);
  process.exitCode = 1;
});
