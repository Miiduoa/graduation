// Runs only inside the existing loopback-only, random-schema PostgreSQL CI harness.
import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, randomUUID, sign } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createCampusAssertionVerifier } from "./campus-login-assertion.mjs";
import { createCampusLoginService } from "./campus-login-service.mjs";
import { registerCampusLoginRoutes } from "./campus-login-routes.mjs";
import { createGoogleLinkService } from "./google-link-service.mjs";
import { purgeCampusLoginTransactions } from "./campus-login-retention.mjs";
import { installCampusLoginHost, CAMPUS_LOGIN_RETENTION_FRESH_MS } from "./campus-login-host.mjs";
import { campusLoginHostHttpCases } from "./campus-login-host-http.cases.mjs";

export async function campusLoginPostgresCases(t, { db, makeActor, closeActor, Fastify }) {
  await db.transaction(async tx => tx.query(await readFile(new URL("./campus-login-schema.candidate.sql", import.meta.url), "utf8")));
  const { publicKey, privateKey } = generateKeyPairSync("ed25519"), keyId = "ci-campus-key";
  const verifier = createCampusAssertionVerifier({ publicKey, keyId });
  const service = createCampusLoginService({ db, verifier });
  const hash = value => createHash("sha256").update(value).digest("hex");
  const encode = value => Buffer.from(JSON.stringify(value)).toString("base64url");
  let nextSubject = 700000;
  const subject = () => String(++nextSubject);
  const actor = async () => { const value = await makeActor(); return { ...value, sessionHandle: value.authorization.slice(9) }; };
  const cancelInput = ({ transactionId, nonce }) => ({ transactionId, nonce });
  function proof(start, sub) {
    const iat = Math.floor(Date.now() / 1000);
    const input = encode({ alg: "EdDSA", typ: "JWT", kid: keyId }) + "." + encode({ iss: "https://nuni.tw",
      aud: "nuni-platform-campus-login", sub, schoolId: "pu", sourceIssuer: "https://tronclass.pu.edu.tw",
      source: "authenticated-profile", jti: start.transactionId, nonce: start.nonce, iat, exp: iat + 60 });
    return input + "." + sign(null, Buffer.from(input), privateKey).toString("base64url");
  }
  async function begin(owner = null, sub = subject(), target = service) {
    const start = await target.start(owner);
    return { ...cancelInput(start), assertion: proof(start, sub) };
  }
  const count = (table, where = "true", parameters = []) => db.transaction(async tx =>
    (await tx.query("SELECT count(*)::integer AS count FROM " + table + " WHERE " + where, parameters)).rows[0].count);
  const credential = sub => db.transaction(async tx => (await tx.query(
    "SELECT id,platform_account_id,state,method FROM platform_account_credentials WHERE provider_issuer='https://tronclass.pu.edu.tw' AND provider_subject=$1", [sub])).rows);

  await t.test("parallel first logins resolve one canonical owner and no campus authority", async () => {
    const sub = subject();
    const before = await Promise.all([count("platform_accounts"), count("campus_membership_claims"), count("identity_subjects")]);
    const inputs = await Promise.all(Array.from({ length: 6 }, () => begin(null, sub)));
    const results = await Promise.all(inputs.map(input => service.complete(null, input)));
    assert.ok(results.every(result => result.expiresInSeconds === 180));
    assert.equal(new Set(results.map(result => result.platformAccountId)).size, 1);
    assert.equal(results.filter(result => result.created).length, 1);
    assert.equal(new Set(results.map(result => result.sessionHandle)).size, 6);
    assert.deepEqual(await Promise.all([count("platform_accounts"), count("campus_membership_claims"), count("identity_subjects")]), [before[0] + 1, before[1], before[2]]);
    assert.equal((await credential(sub)).length, 1);
    const accountId = results[0].platformAccountId;
    assert.equal(await count("platform_account_sessions", "platform_account_id=$1", [accountId]), 6);
    assert.equal(await count("platform_campus_login_transactions", "created_session_sha256 IS NOT NULL"), 6);
  });

  await t.test("duplicate completion commits only one session and cancellation covers lost responses", async () => {
    const sub = subject(), input = await begin(null, sub);
    const outcomes = await Promise.allSettled([service.complete(null, input), service.complete(null, input)]);
    const successes = outcomes.filter(value => value.status === "fulfilled");
    assert.equal(successes.length, 1);
    assert.equal(outcomes.find(value => value.status === "rejected").reason.code, "CAMPUS_LOGIN_INVALID");
    const result = successes[0].value;
    assert.equal(await count("platform_account_sessions", "token_sha256=$1", [hash(result.sessionHandle)]), 1);
    assert.deepEqual(await service.cancel(null, cancelInput(input)), { status: "cancelled" });
    assert.equal(await count("platform_account_sessions", "token_sha256=$1", [hash(result.sessionHandle)]), 0);
    assert.equal((await credential(sub)).length, 1);
    assert.deepEqual(await service.cancel(null, cancelInput(input)), { status: "not-pending" });
    await assert.rejects(() => service.complete(null, input), { code: "CAMPUS_LOGIN_INVALID" });
  });

  await t.test("one-time delivery extends only its staged handle and rejects expired staging", async () => {
    for (const expired of [false, true]) {
      const sub = subject(), result = await service.complete(null, await begin(null, sub));
      const owner = { platformAccountId: result.platformAccountId, credentialId: (await credential(sub))[0].id,
        sessionHandle: result.sessionHandle, sessionHash: hash(result.sessionHandle) };
      if (expired) {
        await db.transaction(tx => tx.query("UPDATE platform_account_sessions SET created_at=clock_timestamp()-interval '3 minutes',expires_at=clock_timestamp()-interval '1 second' WHERE token_sha256=$1", [owner.sessionHash]));
        await assert.rejects(() => service.deliver(owner), { code: "CAMPUS_LOGIN_REAUTH_REQUIRED" });
      } else {
        assert.deepEqual(await service.deliver(owner), { sessionHandle: result.sessionHandle, expiresInSeconds: 86400 });
        await assert.rejects(() => service.deliver(owner), { code: "CAMPUS_LOGIN_INVALID" });
        const ttl = await db.transaction(async tx => (await tx.query("SELECT EXTRACT(EPOCH FROM expires_at-clock_timestamp())::integer AS ttl FROM platform_account_sessions WHERE token_sha256=$1", [owner.sessionHash])).rows[0].ttl);
        assert.ok(ttl > 86300 && ttl <= 86400);
      }
    }
  });

  await t.test("cancellation racing delivery or normal logout cannot deadlock or retain its session", async () => {
    for (const operation of ["deliver", "logout"]) {
      const sub = subject(), input = await begin(null, sub), result = await service.complete(null, input);
      const owner = { platformAccountId: result.platformAccountId, credentialId: (await credential(sub))[0].id,
        sessionHandle: result.sessionHandle, sessionHash: hash(result.sessionHandle) };
      const outcomes = await Promise.allSettled([operation === "deliver" ? service.deliver(owner) : db.transaction(tx =>
        tx.query("DELETE FROM platform_account_sessions WHERE token_sha256=$1", [owner.sessionHash])), service.cancel(null, cancelInput(input))]);
      assert.equal(outcomes[1].status, "fulfilled"); assert.ok(["cancelled", "not-pending"].includes(outcomes[1].value.status));
      if (outcomes[0].status === "rejected") assert.ok(["CAMPUS_LOGIN_INVALID", "CAMPUS_LOGIN_REAUTH_REQUIRED"].includes(outcomes[0].reason.code));
      assert.equal(await count("platform_account_sessions", "token_sha256=$1", [owner.sessionHash]), 0);
      assert.equal((await credential(sub)).length, 1);
    }
  });

  await t.test("two existing owners cannot claim the same source and their sessions remain unchanged", async () => {
    const one = await actor(), two = await actor(), sub = subject();
    const inputs = await Promise.all([begin(one, sub), begin(two, sub)]);
    const outcomes = await Promise.allSettled([service.complete(one, inputs[0]), service.complete(two, inputs[1])]);
    const successes = outcomes.filter(value => value.status === "fulfilled");
    assert.equal(successes.length, 1);
    assert.equal(outcomes.find(value => value.status === "rejected").reason.code, "CAMPUS_LOGIN_CONFLICT");
    const result = successes[0].value, owner = result.platformAccountId === one.platformAccountId ? one : two;
    assert.equal(result.sessionHandle, owner.sessionHandle); assert.equal(result.created, false);
    assert.ok(result.expiresInSeconds > 0 && result.expiresInSeconds <= 3600);
    assert.equal(await count("platform_account_sessions", "platform_account_id=ANY($1::text[])", [[one.platformAccountId, two.platformAccountId]]), 2);
    assert.equal((await credential(sub))[0].platform_account_id, owner.platformAccountId);
    for (const [index, current] of [one, two].entries()) {
      await assert.rejects(() => service.complete(current, inputs[index]), { code: "CAMPUS_LOGIN_INVALID" });
      assert.deepEqual(await service.cancel(current, cancelInput(inputs[index])), { status: "not-pending" });
    }
  });

  await t.test("database prevents a second campus credential even outside the login service", async () => {
    for (const revoked of [false, true]) {
      const firstSub = subject(), result = await service.complete(null, await begin(null, firstSub));
      const firstCredential = (await credential(firstSub))[0];
      if (revoked) await db.transaction(tx => tx.query(
        "UPDATE platform_account_credentials SET state='revoked',revoked_at=clock_timestamp() WHERE id=$1", [firstCredential.id]));
      const secondSub = subject();
      await assert.rejects(() => db.transaction(tx => tx.query(
        `INSERT INTO platform_account_credentials
          (id,platform_account_id,method,provider_issuer,provider_subject,email_at_registration,email_verified,verified_at,last_authenticated_at)
          VALUES($1,$2,'tronclass','https://tronclass.pu.edu.tw',$3,NULL,false,clock_timestamp(),clock_timestamp())`,
        ["pac_" + randomUUID(), result.platformAccountId, secondSub])), { code: "23505" });
      assert.equal((await credential(secondSub)).length, 0);
      assert.equal((await credential(firstSub))[0].id, firstCredential.id);
      assert.equal(await count("platform_account_credentials", "platform_account_id=$1 AND method='tronclass'", [result.platformAccountId]), 1);
    }
  });

  await t.test("campus-created account can link Google and later resume the same campus identity", async () => {
    const sub = subject(), first = await service.complete(null, await begin(null, sub));
    const source = (await credential(sub))[0];
    const owner = { platformAccountId: first.platformAccountId, credentialId: source.id, sessionHash: hash(first.sessionHandle) };
    const schoolActor = { ...owner, sessionHandle: first.sessionHandle };
    await assert.rejects(() => service.verifyOwner(schoolActor, { subject: sub }), { code: "CAMPUS_LOGIN_REAUTH_REQUIRED" });
    await service.deliver(schoolActor);
    assert.deepEqual(await service.verifyOwner(schoolActor, { subject: sub }), { platformAccountId: first.platformAccountId, matched: true });
    await assert.rejects(() => service.verifyOwner(schoolActor, { subject: subject() }), { code: "CAMPUS_LOGIN_CONFLICT" });
    const google = createGoogleLinkService({ db, verifier: { verify: async () => ({ method: "google", providerIssuer: "https://accounts.google.com",
      providerSubject: "campus-google-" + sub, email: "same@example.test", emailVerified: true }) } });
    assert.deepEqual(await google.status(owner), { platformAccountId: first.platformAccountId, currentMethod: "tronclass", methods: ["tronclass"], googleLink: "available" });
    const start = await google.start(owner);
    await google.complete(owner, { transactionId: start.transactionId, nonce: start.nonce, idToken: "synthetic-Google-token-for-this-db-contract" });
    assert.deepEqual(await google.status(owner), { platformAccountId: first.platformAccountId, currentMethod: "tronclass", methods: ["google", "tronclass"], googleLink: "linked" });
    const next = await service.complete(null, await begin(null, sub));
    assert.equal(next.platformAccountId, first.platformAccountId); assert.equal(next.created, false);
    assert.equal(await count("platform_account_credentials", "platform_account_id=$1", [first.platformAccountId]), 2);
    // Simulate the normal Google-authenticated session on this same account.
    const googleActor = await db.transaction(async tx => {
      const row = (await tx.query("SELECT id FROM platform_account_credentials WHERE platform_account_id=$1 AND method=\'google\'", [first.platformAccountId])).rows[0];
      const handle = "ps_" + randomUUID().replaceAll("-", "") + "a".repeat(11);
      await tx.query("INSERT INTO platform_account_sessions(token_sha256,platform_account_id,credential_id,created_at,expires_at) VALUES($1,$2,$3,clock_timestamp()-interval \'10 minutes\',clock_timestamp()+interval \'1 hour\')", [hash(handle), first.platformAccountId, row.id]);
      return { platformAccountId: first.platformAccountId, credentialId: row.id, sessionHandle: handle, sessionHash: hash(handle) };
    });
    assert.deepEqual(await service.verifyOwner(googleActor, { subject: sub }), { platformAccountId: first.platformAccountId, matched: true });
    const other = await actor();
    await assert.rejects(() => service.verifyOwner(other, { subject: sub }), { code: "CAMPUS_LOGIN_CONFLICT" });
    await db.transaction(tx => tx.query("DELETE FROM platform_account_sessions WHERE token_sha256=$1", [googleActor.sessionHash]));
    await assert.rejects(() => service.verifyOwner(googleActor, { subject: sub }), { code: "CAMPUS_LOGIN_REAUTH_REQUIRED" });
  });

  await t.test("cancel, logout or account closure during source verification prevent linking", async () => {
    for (const mode of ["cancel", "logout", "close"]) {
      const owner = await actor(), sub = subject();
      let enter, release;
      const entered = new Promise(resolve => { enter = resolve; }), gate = new Promise(resolve => { release = resolve; });
      const target = createCampusLoginService({ db, verifier: { verify: async input => { enter(); await gate; return verifier.verify(input); } } });
      const input = await begin(owner, sub, target);
      const outcome = target.complete(owner, input).then(value => ({ value }), error => ({ error }));
      try {
        assert.equal(await Promise.race([entered.then(() => true), outcome.then(() => false)]), true);
        if (mode === "cancel") assert.deepEqual(await target.cancel(owner, cancelInput(input)), { status: "cancelled" });
        else if (mode === "close") await closeActor(owner);
        else await db.transaction(tx => tx.query("DELETE FROM platform_account_sessions WHERE token_sha256=$1", [owner.sessionHash]));
      } finally { release(); }
      const expected = mode === "cancel" ? "CAMPUS_LOGIN_INVALID" : mode === "logout" ? "CAMPUS_LOGIN_REAUTH_REQUIRED" : "CAMPUS_LOGIN_ACCOUNT_UNAVAILABLE";
      assert.equal((await outcome).error?.code, expected); assert.deepEqual(await credential(sub), []);
    }
  });

  await t.test("owner verification rechecks account, credential and session after a concurrent revocation lock", async () => {
    for (const mode of ["account", "credential", "session"]) {
      const owner = await actor(), sub = subject();
      await service.complete(owner, await begin(owner, sub));
      let entered, release, queried;
      const locked = new Promise(resolve => { entered = resolve; });
      const gate = new Promise(resolve => { release = resolve; });
      const attempted = new Promise(resolve => { queried = resolve; });
      const revocation = db.transaction(async tx => {
        await tx.query("SELECT id FROM platform_accounts WHERE id=$1 FOR UPDATE", [owner.platformAccountId]);
        entered(); await gate;
        if (mode === "account") await tx.query("UPDATE platform_accounts SET state='suspended',suspended_at=clock_timestamp() WHERE id=$1", [owner.platformAccountId]);
        else if (mode === "credential") await tx.query("UPDATE platform_account_credentials SET state='revoked',revoked_at=clock_timestamp() WHERE platform_account_id=$1 AND method='tronclass'", [owner.platformAccountId]);
        else await tx.query("DELETE FROM platform_account_sessions WHERE token_sha256=$1", [owner.sessionHash]);
      });
      // Observe failures immediately and always release the held transaction.
      const revocationOutcome = revocation.then(() => ({}), error => ({ error }));
      const target = createCampusLoginService({ verifier, db: { transaction: run => db.transaction(tx => run({
        query: (sql, args) => {
          if (sql.includes("/* campus:account */")) queried();
          return tx.query(sql, args);
        }
      })) } });
      let outcome;
      try {
        assert.equal(await Promise.race([locked.then(() => true), revocationOutcome.then(() => false)]), true);
        outcome = target.verifyOwner(owner, { subject: sub }).then(value => ({ value }), error => ({ error }));
        assert.equal(await Promise.race([attempted.then(() => true), outcome.then(() => false)]), true);
      } finally { release(); }
      assert.equal((await revocationOutcome).error, undefined);
      const expected = mode === "account" ? "CAMPUS_LOGIN_ACCOUNT_UNAVAILABLE" :
        mode === "credential" ? "CAMPUS_LOGIN_CONFLICT" : "CAMPUS_LOGIN_REAUTH_REQUIRED";
      assert.equal((await outcome).error?.code, expected);
      assert.equal((await credential(sub)).length, 1);
    }
  });

  await t.test("revocation and account suspension fail closed without reactivating credentials", async () => {
    for (const mode of ["credential", "account"]) {
      const sub = subject(), first = await service.complete(null, await begin(null, sub));
      await db.transaction(tx => mode === "credential"
        ? tx.query("UPDATE platform_account_credentials SET state='revoked',revoked_at=clock_timestamp() WHERE platform_account_id=$1", [first.platformAccountId])
        : tx.query("UPDATE platform_accounts SET state='suspended',suspended_at=clock_timestamp() WHERE id=$1", [first.platformAccountId]));
      const input = await begin(null, sub);
      await assert.rejects(() => service.complete(null, input), { code: "CAMPUS_LOGIN_ACCOUNT_UNAVAILABLE" });
      assert.equal(await count("platform_account_sessions", "platform_account_id=$1", [first.platformAccountId]), 1);
      assert.equal((await credential(sub))[0].state, mode === "credential" ? "revoked" : "active");
    }
  });

  await t.test("DDL pins campus subjects and preserves existing qa and password methods", async () => {
    const owner = await actor();
    for (const method of ["qa", "password", "apple"]) {
      await db.transaction(tx => tx.query("UPDATE platform_account_credentials SET method=$2 WHERE id=$1", [owner.credentialId, method]));
    }
    for (const [source, sub] of [["https://other.example", "123"], ["https://tronclass.pu.edu.tw", "001"],
      ["https://tronclass.pu.edu.tw", "a-subject"], ["https://tronclass.pu.edu.tw", "9007199254740992"]]) {
      await assert.rejects(() => db.transaction(tx => tx.query(
        "UPDATE platform_account_credentials SET method='tronclass',provider_issuer=$2,provider_subject=$3 WHERE id=$1", [owner.credentialId, source, sub])), { code: "23514" });
    }
  });

  await t.test("Fastify rejects client identity and invalid auth, verifies proof and cleans lost delivery", async () => {
    const owner = await actor();
    const accounts = { resolveSession: async authorization => {
      const row = await db.transaction(async tx => (await tx.query(`SELECT s.platform_account_id,s.credential_id
        FROM platform_account_sessions s JOIN platform_accounts a ON a.id=s.platform_account_id
        JOIN platform_account_credentials c ON c.id=s.credential_id AND c.platform_account_id=a.id
        WHERE s.token_sha256=$1 AND s.expires_at>clock_timestamp() AND a.state='active' AND c.state='active'`, [hash(authorization.slice(9))])).rows[0]);
      if (!row) throw Object.assign(Error("private session detail"), { code: "PLATFORM_SESSION_INVALID" });
      return { platformAccountId: row.platform_account_id, credentialId: row.credential_id };
    } };
    const app = Fastify({ logger: false }), prefix = "/v1/auth/platform/campus-login/";
    try {
      registerCampusLoginRoutes(app, { enabled: true, accounts, service });
      const request = (action, payload, authorization) => app.inject({ method: "POST", url: prefix + action, payload,
        headers: authorization === undefined ? {} : { authorization } });
      assert.equal((await request("start", { platformAccountId: owner.platformAccountId })).statusCode, 422);
      assert.equal((await request("start", {}, "Platform ps_" + "z".repeat(43))).statusCode, 401);
      const start = await request("start", {}); assert.equal(start.statusCode, 200);
      const sub = subject(), input = { ...cancelInput(start.json()), assertion: proof(start.json(), sub) };
      assert.equal((await request("complete", input, owner.authorization)).statusCode, 401);
      const complete = await request("complete", input); assert.equal(complete.statusCode, 200);
      assert.match(complete.headers["cache-control"], /no-store/u); assert.equal(complete.headers["referrer-policy"], "no-referrer");
      assert.equal((await request("complete", input)).statusCode, 401);
      assert.equal((await request("deliver", {})).statusCode, 401);
      const schoolAuthorization = "Platform " + complete.json().sessionHandle;
      assert.equal((await request("verify-owner", { subject: sub }, schoolAuthorization)).statusCode, 401);
      const delivered = await request("deliver", {}, schoolAuthorization);
      assert.equal(delivered.statusCode, 200);
      assert.deepEqual(delivered.json(), { sessionHandle: complete.json().sessionHandle, expiresInSeconds: 86400 });
      assert.equal((await request("deliver", {}, "Platform " + complete.json().sessionHandle)).statusCode, 401);
      const before = await count("platform_campus_login_transactions");
      const receipt = await request("verify-owner", { subject: sub }, schoolAuthorization);
      assert.equal(receipt.statusCode, 200);
      assert.deepEqual(receipt.json(), { platformAccountId: complete.json().platformAccountId, matched: true });
      assert.match(receipt.headers["cache-control"], /no-store/u);
      assert.equal(receipt.headers["referrer-policy"], "no-referrer");
      assert.equal((await request("verify-owner", { subject: sub })).statusCode, 401);
      assert.equal((await request("verify-owner", { subject: sub }, owner.authorization)).statusCode, 409);
      assert.equal((await request("verify-owner", { subject: subject() }, schoolAuthorization)).statusCode, 409);
      assert.equal((await request("verify-owner", { subject: sub, platformAccountId: owner.platformAccountId }, schoolAuthorization)).statusCode, 422);
      assert.equal((await request("verify-owner?subject=" + sub, { subject: sub }, schoolAuthorization)).statusCode, 422);
      assert.equal(await count("platform_campus_login_transactions"), before);
      assert.equal((await request("cancel", cancelInput(input))).statusCode, 200);
      assert.equal(await count("platform_account_sessions", "token_sha256=$1", [hash(complete.json().sessionHandle)]), 0);
      const revoked = await request("verify-owner", { subject: sub }, schoolAuthorization);
      assert.equal(revoked.statusCode, 401);
      assert.equal(revoked.body.includes("private"), false);
      const badStart = await request("start", {}), badProof = proof(badStart.json(), subject());
      const bad = await request("complete", { ...cancelInput(badStart.json()), assertion: badProof.slice(0, -12) + "x".repeat(12) });
      assert.equal(bad.statusCode, 401); assert.equal(bad.json().error.code, "CAMPUS_LOGIN_REAUTH_REQUIRED");
      assert.equal(JSON.stringify(bad.json()).includes("private"), false);
    } finally { await app.close(); }
  });

  const ageTransaction = (input, hours) => db.transaction(tx => tx.query(`
    UPDATE platform_campus_login_transactions SET created_at=$2::timestamptz-interval '5 minutes',expires_at=$2,
      consumed_at=CASE WHEN consumed_at IS NULL THEN NULL ELSE $2::timestamptz-interval '1 minute' END,
      delivered_at=CASE WHEN delivered_at IS NULL THEN NULL ELSE $2::timestamptz-interval '30 seconds' END
    WHERE token_sha256=$1`, [hash(input.transactionId), new Date(Date.now() - hours * 60 * 60 * 1000)]));
  await t.test("retention bounds work, preserves the recovery window and never deletes canonical accounts or sessions", async () => {
    const recent = await begin(), recovery = await begin(), pending = await begin(), otherPending = await begin();
    await ageTransaction(recovery, 12); await ageTransaction(pending, 26); await ageTransaction(otherPending, 26);
    const recoveryStagedInput = await begin(), recoveryStaged = await service.complete(null, recoveryStagedInput);
    await ageTransaction(recoveryStagedInput, 12);
    const recoverySub = subject(), recoveryDeliveredInput = await begin(null, recoverySub);
    const recoveryDelivered = await service.complete(null, recoveryDeliveredInput);
    await service.deliver({ platformAccountId: recoveryDelivered.platformAccountId, credentialId: (await credential(recoverySub))[0].id,
      sessionHandle: recoveryDelivered.sessionHandle, sessionHash: hash(recoveryDelivered.sessionHandle) });
    await ageTransaction(recoveryDeliveredInput, 12);
    const delayedSub = subject(), delayedInput = await begin(null, delayedSub), delayed = await service.complete(null, delayedInput);
    await service.deliver({ platformAccountId: delayed.platformAccountId, credentialId: (await credential(delayedSub))[0].id,
      sessionHandle: delayed.sessionHandle, sessionHash: hash(delayed.sessionHandle) });
    // Delivery has multiple SQL steps. Its final timestamp can cross the
    // original expiry after the pending check; retain the later recovery bound.
    await ageTransaction(delayedInput, 24 + 1 / 60);
    await db.transaction(tx => tx.query("UPDATE platform_campus_login_transactions SET delivered_at=$2 WHERE token_sha256=$1",
      [hash(delayedInput.transactionId), new Date(Date.now() - (24 * 60 - 1) * 60_000)]));
    await db.transaction(tx => tx.query(`UPDATE platform_account_sessions
      SET created_at=clock_timestamp()-interval '26 hours',expires_at=clock_timestamp()-interval '1 second'
      WHERE token_sha256=$1`, [hash(delayed.sessionHandle)]));
    const stagedInput = await begin(), staged = await service.complete(null, stagedInput);
    await ageTransaction(stagedInput, 26);
    const deliveredSub = subject(), deliveredInput = await begin(null, deliveredSub);
    const delivered = await service.complete(null, deliveredInput);
    await service.deliver({ platformAccountId: delivered.platformAccountId, credentialId: (await credential(deliveredSub))[0].id,
      sessionHandle: delivered.sessionHandle, sessionHash: hash(delivered.sessionHandle) });
    await ageTransaction(deliveredInput, 26);
    const existing = await actor(), linkedInput = await begin(existing);
    await service.complete(existing, linkedInput); await ageTransaction(linkedInput, 26);
    const counts = () => Promise.all([count("platform_accounts"), count("platform_account_credentials"), count("platform_account_sessions")]);
    const before = await counts();
    const oldHandles = [staged.sessionHandle, delivered.sessionHandle].map(hash);
    const sessionRows = () => db.transaction(async tx => (await tx.query(
      "SELECT * FROM platform_account_sessions WHERE token_sha256=ANY($1::text[]) ORDER BY token_sha256", [oldHandles])).rows);
    const originalSessions = await sessionRows();
    assert.deepEqual(await purgeCampusLoginTransactions(db, { limit: 2 }), { deleted: 2, hasMore: true });
    assert.deepEqual(await purgeCampusLoginTransactions(db, { limit: 2 }), { deleted: 1, hasMore: false });
    for (const input of [pending, otherPending, linkedInput])
      assert.equal(await count("platform_campus_login_transactions", "token_sha256=$1", [hash(input.transactionId)]), 0);
    for (const input of [recent, recovery, recoveryStagedInput, recoveryDeliveredInput, delayedInput, stagedInput, deliveredInput])
      assert.equal(await count("platform_campus_login_transactions", "token_sha256=$1", [hash(input.transactionId)]), 1);
    assert.deepEqual(await counts(), before);
    assert.deepEqual(await sessionRows(), originalSessions);
    // Even old receipt timestamps cannot discard recovery for a still-active
    // staged/delivered session. Once expired, cleanup removes only its receipt.
    await db.transaction(tx => tx.query(`UPDATE platform_account_sessions
      SET created_at=clock_timestamp()-interval '26 hours',expires_at=clock_timestamp()-interval '1 second'
      WHERE token_sha256=ANY($1::text[])`, [oldHandles]));
    const expiredSessions = await sessionRows();
    assert.deepEqual(await purgeCampusLoginTransactions(db, { limit: 2 }), { deleted: 2, hasMore: false });
    for (const input of [stagedInput, deliveredInput])
      assert.equal(await count("platform_campus_login_transactions", "token_sha256=$1", [hash(input.transactionId)]), 0);
    assert.deepEqual(await counts(), before); assert.deepEqual(await sessionRows(), expiredSessions);
    for (const handle of [staged.sessionHandle, delivered.sessionHandle, existing.sessionHandle, recoveryStaged.sessionHandle, recoveryDelivered.sessionHandle, delayed.sessionHandle])
      assert.equal(await count("platform_account_sessions", "token_sha256=$1", [hash(handle)]), 1);
    assert.deepEqual(await service.cancel(null, cancelInput(recovery)), { status: "cancelled" });
    assert.deepEqual(await service.cancel(null, cancelInput(recoveryStagedInput)), { status: "cancelled" });
    assert.deepEqual(await service.cancel(null, cancelInput(recoveryDeliveredInput)), { status: "cancelled" });
    assert.deepEqual(await service.cancel(null, cancelInput(delayedInput)), { status: "cancelled" });
    for (const handle of [recoveryStaged.sessionHandle, recoveryDelivered.sessionHandle, delayed.sessionHandle])
      assert.equal(await count("platform_account_sessions", "token_sha256=$1", [hash(handle)]), 0);
    assert.deepEqual(await purgeCampusLoginTransactions(db), { deleted: 0, hasMore: false });
  });

  await t.test("retention skips a locked receipt, reports backlog and safely shares work between replicas", async () => {
    const input = await begin(); await ageTransaction(input, 26);
    let entered, release;
    const locked = new Promise(resolve => { entered = resolve; }), gate = new Promise(resolve => { release = resolve; });
    const lock = db.transaction(async tx => {
      await tx.query("SELECT token_sha256 FROM platform_campus_login_transactions WHERE token_sha256=$1 FOR UPDATE", [hash(input.transactionId)]);
      entered(); await gate;
    });
    try {
      await locked;
      assert.deepEqual(await purgeCampusLoginTransactions(db), { deleted: 0, hasMore: true });
      assert.equal(await count("platform_campus_login_transactions", "token_sha256=$1", [hash(input.transactionId)]), 1);
    } finally { release(); await lock; }
    assert.deepEqual(await purgeCampusLoginTransactions(db), { deleted: 1, hasMore: false });
    const inputs = await Promise.all(Array.from({ length: 20 }, () => begin()));
    await Promise.all(inputs.map(input => ageTransaction(input, 26)));
    const results = await Promise.all([purgeCampusLoginTransactions(db, { limit: 7 }), purgeCampusLoginTransactions(db, { limit: 7 })]);
    assert.equal(results.reduce((sum, result) => sum + result.deleted, 0), 14);
    assert.ok(results.every(result => result.deleted <= 7 && result.hasMore));
    assert.deepEqual(await purgeCampusLoginTransactions(db), { deleted: 6, hasMore: false });
  });

  await t.test("Fastify lifecycle runs cleanup and the actual limiter hook while preserving cancellation during paused admission", async () => {
    const app = Fastify({ logger: false }), disabled = Fastify({ logger: false }), prefix = "/v1/auth/platform/campus-login/";
    const pendingTimers = new Map(); let cleanupFails = false, rateLimited = false, limiterCalls = 0, clock = Date.now();
    const runtimeDb = { transaction: run => db.transaction(tx => run({ query: (query, parameters) => {
      if (cleanupFails && query.includes("campus:retention")) throw Error("PRIVATE source database error");
      return tx.query(query, parameters);
    } })) };
    const accounts = { resolveSession: async authorization => {
      const row = await db.transaction(async tx => (await tx.query(`SELECT s.platform_account_id,s.credential_id
        FROM platform_account_sessions s JOIN platform_accounts a ON a.id=s.platform_account_id
        JOIN platform_account_credentials c ON c.id=s.credential_id AND c.platform_account_id=a.id
        WHERE s.token_sha256=$1 AND s.expires_at>clock_timestamp() AND a.state='active' AND c.state='active'`, [hash(authorization.slice(9))])).rows[0]);
      if (!row) throw Object.assign(Error("PRIVATE session"), { code: "PLATFORM_SESSION_INVALID" });
      return { platformAccountId: row.platform_account_id, credentialId: row.credential_id };
    } };
    const timers = { setTimeout: callback => { const timer = { unref() {} }; pendingTimers.set(timer, callback); return timer; }, clearTimeout: timer => pendingTimers.delete(timer) };
    const tick = async () => { const [timer, callback] = pendingTimers.entries().next().value; pendingTimers.delete(timer); await callback(); };
    const request = (action, payload, authorization) => app.inject({ method: "POST", url: prefix + action, payload,
      headers: authorization === undefined ? {} : { authorization } });
    let host;
    try {
      assert.equal(installCampusLoginHost(disabled), false);
      assert.equal((await disabled.inject({ method: "POST", url: prefix + "start", payload: {} })).statusCode, 404);
      host = installCampusLoginHost(app, { enabled: true, db: runtimeDb, accounts, publicKey, keyId, timers, now: () => clock,
        rateLimit: async (_request, reply) => { limiterCalls++; if (rateLimited) return reply.code(429).send({ error: { code: "RATE_LIMITED" } }); } });
      await app.ready(); assert.equal(host.isReady(), true); assert.equal(pendingTimers.size, 1);
      const start = await request("start", {}); assert.equal(start.statusCode, 200);
      const input = { ...cancelInput(start.json()), assertion: proof(start.json(), subject()) };
      const completed = await request("complete", input); assert.equal(completed.statusCode, 200);
      const handle = completed.json().sessionHandle;
      cleanupFails = true; await tick(); assert.equal(host.isReady(), false);
      for (const [action, payload, authorization] of [["start", {}], ["complete", input], ["deliver", {}, "Platform " + handle]]) {
        const response = await request(action, payload, authorization);
        assert.equal(response.statusCode, 503); assert.equal(response.json().error.code, "CAMPUS_LOGIN_UNAVAILABLE");
        assert.match(response.headers["cache-control"], /no-store/u);
      }
      assert.equal((await request("cancel", cancelInput(input), "invalid")).statusCode, 401);
      rateLimited = true;
      const denied = await request("cancel", cancelInput(input)); assert.equal(denied.statusCode, 429);
      assert.equal(await count("platform_account_sessions", "token_sha256=$1", [hash(handle)]), 1);
      rateLimited = false;
      const cancelled = await request("cancel", cancelInput(input)); assert.equal(cancelled.statusCode, 200);
      assert.deepEqual(cancelled.json(), { status: "cancelled" });
      assert.equal(await count("platform_account_sessions", "token_sha256=$1", [hash(handle)]), 0);
      assert.equal(limiterCalls, 8);
      cleanupFails = false; await tick(); assert.equal(host.isReady(), true);
      clock += CAMPUS_LOGIN_RETENTION_FRESH_MS;
      assert.equal((await request("start", {})).statusCode, 503);
    } finally { await app.close(); await disabled.close(); }
    assert.equal(host.isReady(), false); assert.equal(pendingTimers.size, 0);
  });
  await campusLoginHostHttpCases(t, { Fastify });

  // Last: 290 widens the shared schema for the listed schools. Earlier cases ran against 288 alone.
  await t.test("290 lets a listed school sign in under its own issuer and keeps one TronClass link per account", async () => {
    await db.transaction(async tx => tx.query(await readFile(new URL("./290_platform_tronclass_login_schools.sql", import.meta.url), "utf8")));
    const thuIssuer = "https://ilearn.thu.edu.tw";
    const schools = createCampusLoginService({ db, verifier: createCampusAssertionVerifier({ publicKey, keyId, schoolIds: ["pu", "thu"] }) });
    const schoolProof = (start, sub, schoolId, sourceIssuer) => {
      const iat = Math.floor(Date.now() / 1000);
      const input = encode({ alg: "EdDSA", typ: "JWT", kid: keyId }) + "." + encode({ iss: "https://nuni.tw",
        aud: "nuni-platform-campus-login", sub, schoolId, sourceIssuer,
        source: "authenticated-profile", jti: start.transactionId, nonce: start.nonce, iat, exp: iat + 60 });
      return { ...cancelInput(start), assertion: input + "." + sign(null, Buffer.from(input), privateKey).toString("base64url") };
    };
    const thu = async (owner, sub) => schoolProof(await schools.start(owner), sub, "thu", thuIssuer);
    const sub = subject();
    const created = await schools.complete(null, await thu(null, sub));
    assert.equal(created.created, true);
    assert.deepEqual((await db.transaction(async tx => (await tx.query(
      "SELECT platform_account_id,method,provider_issuer FROM platform_account_credentials WHERE provider_subject=$1", [sub])).rows)),
      [{ platform_account_id: created.platformAccountId, method: "tronclass", provider_issuer: thuIssuer }]);
    assert.equal((await schools.complete(null, await thu(null, sub))).platformAccountId, created.platformAccountId);
    // The PU-only host verifier still refuses the school until NUNI_CAMPUS_LOGIN_SCHOOLS opens it.
    await assert.rejects(async () => service.complete(null, schoolProof(await service.start(null), subject(), "thu", thuIssuer)),
      { code: "CAMPUS_LOGIN_PROOF_INVALID" });

    const owner = await actor(), puSub = subject();
    await schools.complete(owner, await begin(owner, puSub, schools));
    const linked = await thu(owner, subject());
    await assert.rejects(() => schools.complete(owner, linked), { code: "CAMPUS_LOGIN_CONFLICT" });
    assert.equal(await count("platform_account_credentials", "platform_account_id=$1 AND method='tronclass'", [owner.platformAccountId]), 1);
    assert.deepEqual(await schools.verifyOwner(owner, { subject: puSub }), { platformAccountId: owner.platformAccountId, matched: true });
    await assert.rejects(() => schools.verifyOwner(owner, { subject: puSub, schoolId: "thu" }), { code: "CAMPUS_LOGIN_CONFLICT" });
    const thuOwner = (await db.transaction(async tx => (await tx.query(
      "SELECT platform_account_id FROM platform_account_credentials WHERE provider_issuer=$1 AND provider_subject=$2", [thuIssuer, sub])).rows))[0];
    assert.equal(thuOwner.platform_account_id, created.platformAccountId);

    const other = await actor();
    for (const [source, value] of [["https://other.example", "123"], [thuIssuer, "001"], [thuIssuer + "/", "123"]])
      await assert.rejects(() => db.transaction(tx => tx.query(
        "UPDATE platform_account_credentials SET method='tronclass',provider_issuer=$2,provider_subject=$3 WHERE id=$1",
        [other.credentialId, source, value])), { code: "23514" });
  });
}
