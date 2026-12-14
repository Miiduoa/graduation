import test from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { createCampusLoginService } from "./campus-login-service.mjs";

const hash = value => createHash("sha256").update(value).digest("hex");
const issuer = "https://tronclass.pu.edu.tw";
const credential = (account, subject, extras = {}) => ({ id: "pac_" + randomUUID(), platform_account_id: account,
  method: "tronclass", provider_issuer: issuer, provider_subject: subject, state: "active", verified_at: "2026-12-04", ...extras });
// Transactional SQL fixture only. Concurrent row/advisory locks are tested by the PostgreSQL runner.
function fixture() {
  const sessionHandle = "ps_" + randomBytes(32).toString("base64url");
  const actor = { platformAccountId: "pa_" + randomUUID(), credentialId: "pac_" + randomUUID(), sessionHandle, sessionHash: hash(sessionHandle) };
  const state = { accounts: [{ id: actor.platformAccountId, active: true }],
    credentials: [credential(actor.platformAccountId, "apple-subject", { id: actor.credentialId, method: "apple", provider_issuer: "https://appleid.apple.com" })],
    sessions: [{ hash: actor.sessionHash, account: actor.platformAccountId, credential: actor.credentialId, fresh: true, future: false, ttl: 3600 }],
    transactions: [], operators: [] };
  let verifyCalls = 0, beforeVerify;
  const identity = { issuer, subject: "12345", schoolId: "pu", source: "authenticated-profile" };
  const db = { transaction: async run => {
    const snapshot = structuredClone(state);
    try { return await run({ query: async (sql, args = []) => {
      const tag = sql.match(/\/\* campus:([a-z-]+) \*\//u)?.[1];
      const rows = values => ({ rows: structuredClone(values) });
      const one = value => rows(value ? [value] : []);
      const matching = () => state.transactions.find(x => x.args.every((v, i) => args[i] === v));
      if (tag === "account" || tag === "cancel-account") return one(state.accounts.find(x => x.id === args[0] && (tag === "cancel-account" || x.active)));
      if (tag === "operator") return one(state.operators.includes(args[0]) ? { present: true } : null);
      if (tag === "actor-credential" || tag === "credential") return one(state.credentials.find(x => x.id === args[0] && x.platform_account_id === args[1]));
      if (tag === "actor-session") {
        const x = state.sessions.find(x => x.hash === args[0] && x.account === args[1] && x.credential === args[2] && x.fresh && !x.future && x.ttl > 0);
        return one(x && { token_sha256: x.hash, expires_in_seconds: Math.min(x.ttl, 86400) });
      }
      if (tag === "owner-session") {
        const x = state.sessions.find(x => x.hash === args[0] && x.account === args[1] && x.credential === args[2] && !x.future && x.ttl > 0);
        return one(x && !state.transactions.some(t => t.created_session_sha256 === x.hash && !t.delivered_at) && { token_sha256: x.hash });
      }
      if (tag === "owner-source") return rows(state.credentials.filter(x => x.platform_account_id === args[0] &&
        (x.method === "tronclass" || x.provider_issuer === args[1])).slice(0, 2));
      if (tag === "replace") { state.transactions = state.transactions.filter(x => x.args[2] !== args[0]); return rows([]); }
      if (tag === "start") { state.transactions.push({ args, expired: false, consumed_at: null, created_session_sha256: null, delivered_at: null }); return rows([]); }
      if (tag === "pending" || tag === "consume") {
        const x = matching();
        if (!x || x.expired || x.consumed_at) return rows([]);
        if (tag === "consume") x.consumed_at = "2026-12-04";
        return one({ token_sha256: args[0] });
      }
      if (tag === "source-lock") return rows([]);
      if (tag === "resolve") return one(state.credentials.find(x => x.provider_issuer === args[0] && x.provider_subject === args[1]));
      if (tag === "owned") return rows(state.credentials.filter(x => x.platform_account_id === args[0] &&
        (x.method === "tronclass" || x.provider_issuer === args[1])));
      if (tag === "create-account") { state.accounts.push({ id: args[0], active: true, display_name: args[1], primary_email: null }); return rows([]); }
      if (tag === "create-credential") { state.credentials.push(credential(args[1], args[3], { id: args[0], provider_issuer: args[2], email_at_registration: null })); return rows([]); }
      if (tag === "touch") return rows([]);
      if (tag === "session") { state.sessions.push({ hash: args[0], account: args[1], credential: args[2], fresh: true, future: false, ttl: 180 }); return rows([]); }
      if (tag === "delivery") { state.transactions.find(x => x.args[0] === args[0]).created_session_sha256 = args[1]; return rows([]); }
      if (tag === "delivery-pending") {
        const x = state.transactions.find(x => x.created_session_sha256 === args[0] && x.args[2] === null && x.consumed_at && !x.delivered_at && !x.expired);
        return one(x && { token_sha256: x.args[0] });
      }
      if (tag === "extend-session") {
        const x = state.sessions.find(x => x.hash === args[0] && x.account === args[1] && x.credential === args[2] && x.ttl > 0);
        if (x) x.ttl = 86400;
        return one(x && { token_sha256: x.hash });
      }
      if (tag === "delivered") { state.transactions.find(x => x.args[0] === args[0]).delivered_at = "2026-12-04"; return rows([]); }
      if (tag === "cancel-owner") {
        const x = matching(), session = state.sessions.find(s => s.hash === x?.created_session_sha256);
        return one(x && { created_session_sha256: x.created_session_sha256, platform_account_id: session?.account ?? null });
      }
      if (tag === "cancel-session-lock") return one(state.sessions.find(x => x.hash === args[0]));
      if (tag === "cancel-read") { const x = matching(); return one(x && { ...x, token_sha256: x.args[0] }); }
      if (tag === "cancel-session") {
        state.sessions = state.sessions.filter(x => x.hash !== args[0]);
        state.transactions = state.transactions.filter(x => x.args[4] !== args[0]);
        for (const x of state.transactions) if (x.created_session_sha256 === args[0]) x.created_session_sha256 = null;
        return rows([]);
      }
      if (tag === "cancel") { state.transactions = state.transactions.filter(x => x.args[0] !== args[0]); return rows([]); }
      throw Error("Unexpected SQL " + tag);
    } }); } catch (error) { Object.assign(state, snapshot); throw error; }
  } };
  const service = createCampusLoginService({ db, verifier: { verify: async () => {
    verifyCalls++; if (beforeVerify) await beforeVerify(); return { ...identity };
  } } });
  const begin = async (owner = null) => { const { transactionId, nonce } = await service.start(owner);
    return { transactionId, nonce, assertion: "synthetic-assertion-only-for-service-contract" }; };
  return { actor, state, identity, service, begin, get verifyCalls() { return verifyCalls; }, set beforeVerify(value) { beforeVerify = value; } };
}
const cancelInput = ({ transactionId, nonce }) => ({ transactionId, nonce });

test("new campus entry creates only the existing canonical account, credential and session", async () => {
  const f = fixture(), input = await f.begin(), result = await f.service.complete(null, input);
  assert.equal(result.created, true); assert.equal(result.expiresInSeconds, 180);
  assert.match(result.sessionHandle, /^ps_[A-Za-z0-9_-]{43}$/u);
  assert.equal(f.state.accounts.length, 2); assert.equal(f.state.credentials.length, 2); assert.equal(f.state.sessions.length, 2);
  assert.deepEqual(f.state.accounts[1], { id: result.platformAccountId, active: true, display_name: "校園使用者", primary_email: null });
  assert.equal(f.state.credentials[1].platform_account_id, result.platformAccountId);
  assert.equal(f.state.credentials[1].provider_subject, "12345");
  assert.equal(f.state.credentials[1].email_at_registration, null);
  assert.equal(f.state.transactions[0].created_session_sha256, hash(result.sessionHandle));
  assert.equal(JSON.stringify(f.state).includes(input.nonce), false);
  assert.equal(JSON.stringify(f.state).includes(result.sessionHandle), false);
  await assert.rejects(() => f.service.complete(null, input), { code: "CAMPUS_LOGIN_INVALID" });
  assert.equal(f.verifyCalls, 1);
});

test("same issuer and subject resume the same account with a fresh single-use transaction", async () => {
  const f = fixture();
  const first = await f.service.complete(null, await f.begin()), second = await f.service.complete(null, await f.begin());
  assert.equal(first.platformAccountId, second.platformAccountId); assert.equal(second.created, false);
  assert.notEqual(first.sessionHandle, second.sessionHandle); assert.equal(f.state.accounts.length, 2); assert.equal(f.state.credentials.length, 2);
});

test("explicit dual ownership links the existing account and preserves its exact session", async () => {
  const f = fixture(), input = await f.begin(f.actor), result = await f.service.complete(f.actor, input);
  assert.deepEqual(result, { platformAccountId: f.actor.platformAccountId, created: false, sessionHandle: f.actor.sessionHandle, expiresInSeconds: 3600 });
  assert.equal(f.state.accounts.length, 1); assert.equal(f.state.credentials.length, 2); assert.equal(f.state.sessions.length, 1);
  assert.equal(f.state.transactions[0].created_session_sha256, null);
  assert.deepEqual(await f.service.cancel(f.actor, cancelInput(input)), { status: "not-pending" });
  assert.equal(f.state.sessions[0].hash, f.actor.sessionHash);
});

test("a transaction cannot switch from sign-in to linking or change nonce or session", async () => {
  const f = fixture(), input = await f.begin();
  await assert.rejects(() => f.service.complete(f.actor, input), { code: "CAMPUS_LOGIN_INVALID" });
  await assert.rejects(() => f.service.complete(null, { ...input, nonce: "z".repeat(43) }), { code: "CAMPUS_LOGIN_INVALID" });
  const bound = await f.begin(f.actor);
  await assert.rejects(() => f.service.complete(null, bound), { code: "CAMPUS_LOGIN_INVALID" });
  await assert.rejects(() => f.service.complete({ ...f.actor, sessionHandle: "ps_" + "z".repeat(43) }, bound), { code: "CAMPUS_LOGIN_INVALID" });
  assert.equal(f.verifyCalls, 0); assert.equal(f.state.credentials.length, 1);
});

test("another account's source credential conflicts, consumes the transaction and never merges", async () => {
  const f = fixture(), other = "pa_" + randomUUID();
  f.state.accounts.push({ id: other, active: true }); f.state.credentials.push(credential(other, "12345"));
  const input = await f.begin(f.actor);
  await assert.rejects(() => f.service.complete(f.actor, input), { code: "CAMPUS_LOGIN_CONFLICT" });
  await assert.rejects(() => f.service.complete(f.actor, input), { code: "CAMPUS_LOGIN_INVALID" });
  assert.equal(f.state.credentials[1].platform_account_id, other); assert.equal(f.state.sessions.length, 1);
});

test("different or revoked campus credential cannot be replaced through explicit linking", async () => {
  for (const revoked of [false, true]) {
    const f = fixture(); f.state.credentials.push(credential(f.actor.platformAccountId, "98765", revoked ? { state: "revoked" } : {}));
    await assert.rejects(async () => f.service.complete(f.actor, await f.begin(f.actor)), { code: "CAMPUS_LOGIN_CONFLICT" });
    assert.equal(f.state.credentials.length, 2); assert.equal(f.state.credentials[1].provider_subject, "98765");
  }
});

test("revoked source, inactive owner and operator account cannot mint a campus session", async () => {
  for (const mode of ["revoked", "closed", "operator"]) {
    const f = fixture(); f.state.credentials.push(credential(f.actor.platformAccountId, "12345", mode === "revoked" ? { state: "revoked" } : {}));
    if (mode === "closed") f.state.accounts[0].active = false;
    if (mode === "operator") f.state.operators.push(f.actor.platformAccountId);
    await assert.rejects(async () => f.service.complete(null, await f.begin()), { code: mode === "operator" ? "CAMPUS_LOGIN_REAUTH_REQUIRED" : "CAMPUS_LOGIN_ACCOUNT_UNAVAILABLE" });
    assert.equal(f.state.sessions.length, 1); assert.equal(f.state.accounts.length, 1);
  }
});

test("linking requires a recent active trusted current credential before and after source verification", async () => {
  for (const mode of ["old", "future", "logout", "revoked", "untrusted", "operator", "closed"]) {
    for (const during of [false, true]) {
      const f = fixture(), input = await f.begin(f.actor);
      const change = () => {
        if (mode === "old") f.state.sessions[0].fresh = false;
        if (mode === "future") f.state.sessions[0].future = true;
        if (mode === "logout") f.state.sessions = [];
        if (mode === "revoked") f.state.credentials[0].state = "revoked";
        if (mode === "untrusted") f.state.credentials[0].provider_issuer = "https://untrusted.example";
        if (mode === "operator") f.state.operators.push(f.actor.platformAccountId);
        if (mode === "closed") f.state.accounts[0].active = false;
      };
      if (during) f.beforeVerify = change; else change();
      await assert.rejects(() => f.service.complete(f.actor, input), error => error.code.startsWith("CAMPUS_LOGIN_"));
      assert.equal(f.verifyCalls, during ? 1 : 0); assert.equal(f.state.credentials.length, 1);
    }
  }
});

test("cancellation during verification and expiry prevent creating a login", async () => {
  for (const mode of ["cancel", "expire"]) {
    const f = fixture(), input = await f.begin();
    f.beforeVerify = async () => {
      if (mode === "cancel") assert.deepEqual(await f.service.cancel(null, cancelInput(input)), { status: "cancelled" });
      else f.state.transactions[0].expired = true;
    };
    await assert.rejects(() => f.service.complete(null, input), { code: "CAMPUS_LOGIN_INVALID" });
    assert.equal(f.state.accounts.length, 1); assert.equal(f.state.credentials.length, 1); assert.equal(f.state.sessions.length, 1);
  }
});

test("cancellation after a lost completion response revokes only the new session", async () => {
  const f = fixture(), input = await f.begin(), result = await f.service.complete(null, input);
  assert.deepEqual(await f.service.cancel(null, cancelInput(input)), { status: "cancelled" });
  assert.equal(f.state.sessions.length, 1); assert.equal(f.state.sessions[0].hash, f.actor.sessionHash);
  assert.equal(f.state.accounts.length, 2); assert.equal(f.state.credentials.length, 2);
  assert.equal(f.state.credentials[1].platform_account_id, result.platformAccountId);
  assert.deepEqual(await f.service.cancel(null, cancelInput(input)), { status: "not-pending" });
  await assert.rejects(() => f.service.complete(null, input), { code: "CAMPUS_LOGIN_INVALID" });
});

test("only the staged session can be delivered once; cancellation can undo lost delivery", async () => {
  const f = fixture(), input = await f.begin(), result = await f.service.complete(null, input);
  const source = f.state.credentials.find(x => x.platform_account_id === result.platformAccountId);
  const actor = { platformAccountId: result.platformAccountId, credentialId: source.id,
    sessionHandle: result.sessionHandle, sessionHash: hash(result.sessionHandle) };
  assert.equal(f.state.sessions[1].ttl, 180);
  await assert.rejects(() => f.service.deliver(null), { code: "CAMPUS_LOGIN_INVALID" });
  await assert.rejects(() => f.service.deliver(f.actor), { code: "CAMPUS_LOGIN_INVALID" });
  assert.deepEqual(await f.service.deliver(actor), { sessionHandle: result.sessionHandle, expiresInSeconds: 86400 });
  assert.equal(f.state.sessions[1].ttl, 86400);
  await assert.rejects(() => f.service.deliver(actor), { code: "CAMPUS_LOGIN_INVALID" });
  assert.equal(f.state.sessions.length, 2);
  assert.deepEqual(await f.service.cancel(null, cancelInput(input)), { status: "cancelled" });
  assert.equal(f.state.sessions.length, 1); assert.equal(f.state.sessions[0].hash, f.actor.sessionHash);
});

test("expired staged sessions or transactions and revoked credentials cannot be delivered", async () => {
  for (const mode of ["session", "transaction", "credential", "account"]) {
    const f = fixture(), result = await f.service.complete(null, await f.begin());
    const source = f.state.credentials.find(x => x.platform_account_id === result.platformAccountId);
    const actor = { platformAccountId: result.platformAccountId, credentialId: source.id,
      sessionHandle: result.sessionHandle, sessionHash: hash(result.sessionHandle) };
    if (mode === "session") f.state.sessions[1].ttl = 0;
    if (mode === "transaction") f.state.transactions[0].expired = true;
    if (mode === "credential") source.state = "revoked";
    if (mode === "account") f.state.accounts[1].active = false;
    await assert.rejects(() => f.service.deliver(actor), error => error.code.startsWith("CAMPUS_LOGIN_"));
    assert.equal(f.state.transactions[0].delivered_at, null); assert.ok(f.state.sessions[1].ttl <= 180);
  }
});

test("caller-supplied identity, extra fields and forged verifier results fail before account writes", async () => {
  const f = fixture(), input = await f.begin();
  for (const extra of [{ subject: "98765" }, { platformAccountId: f.actor.platformAccountId }, { email: "match@example.test" }, { role: "teacher" }])
    await assert.rejects(() => f.service.complete(null, { ...input, ...extra }), { code: "CAMPUS_LOGIN_INVALID" });
  assert.equal(f.verifyCalls, 0);
  f.identity.source = "submitted-account";
  await assert.rejects(() => f.service.complete(null, input), { code: "CAMPUS_LOGIN_PROOF_INVALID" });
  assert.equal(f.state.accounts.length, 1); assert.equal(f.state.credentials.length, 1);
});


test("ambiguous legacy campus credentials fail closed for sign-in and explicit linking", async () => {
  for (const mode of ["sign-in", "link-existing"]) {
    for (const duplicateState of ["active", "revoked"]) {
      const f = fixture();
      f.state.credentials.push(credential(f.actor.platformAccountId, "12345"),
        credential(f.actor.platformAccountId, "98765", { state: duplicateState }));
      const owner = mode === "link-existing" ? f.actor : null;
      const input = await f.begin(owner);
      const credentialsBefore = structuredClone(f.state.credentials);
      const sessionsBefore = structuredClone(f.state.sessions);
      await assert.rejects(() => f.service.complete(owner, input), { code: "CAMPUS_LOGIN_CONFLICT" });
      assert.deepEqual(f.state.credentials, credentialsBefore);
      assert.deepEqual(f.state.sessions, sessionsBefore);
      assert.equal(f.state.accounts.length, 1);
      await assert.rejects(() => f.service.complete(owner, input), { code: "CAMPUS_LOGIN_INVALID" });
    }
  }
});


test("school ownership uses the same account for a linked consumer login without step-up", async () => {
  const f = fixture();
  f.state.credentials.push(credential(f.actor.platformAccountId, "12345"));
  f.state.sessions[0].fresh = false;
  const before = structuredClone(f.state);
  assert.deepEqual(await f.service.verifyOwner(f.actor, { subject: "12345" }),
    { platformAccountId: f.actor.platformAccountId, matched: true });
  assert.deepEqual(f.state, before);
  await assert.rejects(() => f.service.verifyOwner(f.actor, { subject: "98765" }), { code: "CAMPUS_LOGIN_CONFLICT" });
  assert.deepEqual(f.state, before);
});

test("school ownership refuses revoked, ambiguous and unrelated credentials", async () => {
  for (const mode of ["missing", "other-owner", "revoked", "duplicate", "wrong-method", "unverified"]) {
    const f = fixture();
    if (mode !== "missing") f.state.credentials.push(credential(mode === "other-owner" ? "pa_other" : f.actor.platformAccountId, "12345",
      mode === "revoked" ? { state: "revoked" } : mode === "wrong-method" ? { method: "google" } : mode === "unverified" ? { verified_at: null } : {}));
    if (mode === "duplicate") f.state.credentials.push(credential(f.actor.platformAccountId, "98765", { state: "revoked" }));
    const before = structuredClone(f.state);
    await assert.rejects(() => f.service.verifyOwner(f.actor, { subject: "12345" }), { code: "CAMPUS_LOGIN_CONFLICT" });
    assert.deepEqual(f.state, before);
  }
});

test("school ownership rejects stale actors, staged sessions, operators and malformed selectors", async () => {
  for (const mode of ["expired", "future", "staged", "operator", "closed", "revoked-current"]) {
    const f = fixture(); f.state.credentials.push(credential(f.actor.platformAccountId, "12345"));
    if (mode === "expired") f.state.sessions[0].ttl = 0;
    if (mode === "future") f.state.sessions[0].future = true;
    if (mode === "staged") f.state.transactions.push({ created_session_sha256: f.actor.sessionHash, delivered_at: null });
    if (mode === "operator") f.state.operators.push(f.actor.platformAccountId);
    if (mode === "closed") f.state.accounts[0].active = false;
    if (mode === "revoked-current") f.state.credentials[0].state = "revoked";
    await assert.rejects(() => f.service.verifyOwner(f.actor, { subject: "12345" }));
  }
  const f = fixture();
  for (const body of [{ subject: "001" }, { subject: 12345 }, { subject: "12345", role: "student" }, { subject: "12345", platformAccountId: "other" }])
    await assert.rejects(() => f.service.verifyOwner(f.actor, body), { code: "CAMPUS_LOGIN_INVALID" });
  await assert.rejects(() => f.service.verifyOwner(null, { subject: "12345" }), { code: "CAMPUS_LOGIN_INVALID" });
});

const thu = "https://ilearn.thu.edu.tw";

test("another listed school's sign-in creates a credential under that school's own issuer", async () => {
  const f = fixture();
  Object.assign(f.identity, { issuer: thu, schoolId: "thu" });
  const result = await f.service.complete(null, await f.begin());
  assert.equal(result.created, true);
  assert.equal(f.state.credentials[1].provider_issuer, thu);
  assert.equal(f.state.credentials[1].provider_subject, "12345");
  // The same TronClass user ID at PU is a different person and a different account.
  Object.assign(f.identity, { issuer, schoolId: "pu" });
  const pu = await f.service.complete(null, await f.begin());
  assert.equal(pu.created, true);
  assert.notEqual(pu.platformAccountId, result.platformAccountId);
});

test("a school and issuer that do not belong together, or an unlisted school, are not proof", async () => {
  for (const change of [{ schoolId: "thu" }, { issuer: thu }, { schoolId: "other", issuer: "https://other.example" },
    { schoolId: "__proto__" }, { schoolId: "PU" }, { schoolId: undefined }]) {
    const f = fixture();
    Object.assign(f.identity, change);
    const input = await f.begin();
    await assert.rejects(() => f.service.complete(null, input), { code: "CAMPUS_LOGIN_PROOF_INVALID" });
    assert.equal(f.state.accounts.length, 1); assert.equal(f.state.credentials.length, 1);
  }
});

test("one TronClass link per account: a second school's link conflicts on sign-in and linking", async () => {
  for (const mode of ["sign-in", "link-existing"]) {
    const f = fixture();
    f.state.credentials.push(credential(f.actor.platformAccountId, "12345"));
    Object.assign(f.identity, { issuer: thu, schoolId: "thu", subject: mode === "sign-in" ? "12345" : "777" });
    if (mode === "sign-in") {
      // A returning THU sign-in that resolves to an account already holding a PU link.
      f.state.credentials.push(credential(f.actor.platformAccountId, "12345", { provider_issuer: thu }));
    }
    const owner = mode === "link-existing" ? f.actor : null;
    const before = structuredClone(f.state.credentials);
    const input = await f.begin(owner);
    await assert.rejects(() => f.service.complete(owner, input), { code: "CAMPUS_LOGIN_CONFLICT" });
    assert.deepEqual(f.state.credentials, before);
  }
});

test("school ownership checks the named school's issuer and treats a bare subject as PU", async () => {
  const f = fixture();
  f.state.credentials.push(credential(f.actor.platformAccountId, "12345", { provider_issuer: thu }));
  const before = structuredClone(f.state);
  assert.deepEqual(await f.service.verifyOwner(f.actor, { subject: "12345", schoolId: "thu" }),
    { platformAccountId: f.actor.platformAccountId, matched: true });
  await assert.rejects(() => f.service.verifyOwner(f.actor, { subject: "12345" }), { code: "CAMPUS_LOGIN_CONFLICT" });
  await assert.rejects(() => f.service.verifyOwner(f.actor, { subject: "12345", schoolId: "pu" }), { code: "CAMPUS_LOGIN_CONFLICT" });
  for (const schoolId of ["other", "THU", "__proto__", 1, null])
    await assert.rejects(() => f.service.verifyOwner(f.actor, { subject: "12345", schoolId }), { code: "CAMPUS_LOGIN_INVALID" });
  await assert.rejects(() => f.service.verifyOwner(f.actor, { subject: "12345", schoolId: "thu", role: "student" }), { code: "CAMPUS_LOGIN_INVALID" });
  assert.deepEqual(f.state, before);
});
