// Isolated platform entry candidate. No campus role, membership or card grant is written.
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { CAMPUS_LOGIN_TRANSACTION, CAMPUS_LOGIN_NONCE, campusSourceSubject } from "./campus-login-assertion.mjs";
import { PU_CAMPUS_LOGIN_SCHOOL, campusSchoolIssuer } from "./campus-login-schools.mjs";
import { trustedPlatformEntryCredential } from "./platform-entry-credential.mjs";

const nodeCrypto = {
  hash: value => createHash("sha256").update(value).digest("hex"),
  token: () => randomBytes(32).toString("base64url"),
  uuid: () => randomUUID()
};
export class CampusLoginError extends Error {
  constructor(code, statusCode) { super(code); this.name = "CampusLoginError"; this.code = code; this.statusCode = statusCode; }
}
export function createCampusLoginService({ db, verifier, crypto = nodeCrypto }) {
  if (typeof db?.transaction !== "function" || typeof verifier?.verify !== "function")
    throw new Error("Campus login candidate dependencies missing");
  const fail = (code = "CAMPUS_LOGIN_INVALID", status = 401) => { throw new CampusLoginError(code, status); };
  const hash = crypto.hash;
  const id = (value, prefix) => typeof value === "string" && new RegExp("^" + prefix + "_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$", "u").test(value);
  function actorShape(value) {
    if (value === null || value === undefined) return null;
    if (!id(value.platformAccountId, "pa") || !id(value.credentialId, "pac") || !/^[a-f0-9]{64}$/u.test(value.sessionHash) ||
        typeof value.sessionHandle !== "string" || !/^ps_[A-Za-z0-9_-]{43}$/u.test(value.sessionHandle) ||
        hash(value.sessionHandle) !== value.sessionHash) fail();
    return { platformAccountId: value.platformAccountId, credentialId: value.credentialId,
      sessionHash: value.sessionHash, sessionHandle: value.sessionHandle };
  }
  function inputShape(value, withAssertion = false) {
    const keys = withAssertion ? "assertion,nonce,transactionId" : "nonce,transactionId";
    if (!value || typeof value !== "object" || Array.isArray(value) ||
        ![Object.prototype, null].includes(Object.getPrototypeOf(value)) || Object.keys(value).sort().join(",") !== keys ||
        typeof value.transactionId !== "string" || !CAMPUS_LOGIN_TRANSACTION.test(value.transactionId) ||
        typeof value.nonce !== "string" || !CAMPUS_LOGIN_NONCE.test(value.nonce) ||
        withAssertion && (typeof value.assertion !== "string" || value.assertion.length < 32 || value.assertion.length > 8192)) fail();
    return { transactionId: value.transactionId, nonce: value.nonce, ...(withAssertion ? { assertion: value.assertion } : {}) };
  }
  async function activeAccount(tx, accountId) {
    const result = await tx.query(`/* campus:account */ SELECT id FROM platform_accounts WHERE id=$1 AND state='active' FOR UPDATE`, [accountId]);
    if (result.rows.length !== 1) fail("CAMPUS_LOGIN_ACCOUNT_UNAVAILABLE", 403);
  }
  async function nonOperator(tx, accountId) {
    const result = await tx.query(`/* campus:operator */ SELECT 1 FROM platform_operator_assignments
      WHERE platform_account_id=$1 AND state='active' AND role_key='platform-operator' FOR SHARE`, [accountId]);
    if (result.rows.length) fail("CAMPUS_LOGIN_REAUTH_REQUIRED", 403);
  }
  async function freshActor(tx, actor) {
    if (!actor) return;
    await activeAccount(tx, actor.platformAccountId);
    const credential = await tx.query(`/* campus:actor-credential */ SELECT id,method,provider_issuer,provider_subject,state,verified_at
      FROM platform_account_credentials WHERE id=$1 AND platform_account_id=$2 FOR SHARE`, [actor.credentialId, actor.platformAccountId]);
    if (credential.rows.length !== 1 || !trustedPlatformEntryCredential(credential.rows[0])) fail();
    const session = await tx.query(`/* campus:actor-session */ SELECT token_sha256,
        LEAST(86400,FLOOR(EXTRACT(EPOCH FROM (expires_at-clock_timestamp()))))::integer AS expires_in_seconds
      FROM platform_account_sessions
      WHERE token_sha256=$1 AND platform_account_id=$2 AND credential_id=$3 AND expires_at>clock_timestamp()
        AND created_at<=clock_timestamp() AND created_at>clock_timestamp()-interval '5 minutes' FOR SHARE`,
      [actor.sessionHash, actor.platformAccountId, actor.credentialId]);
    if (session.rows.length !== 1 || !Number.isInteger(session.rows[0].expires_in_seconds) ||
        session.rows[0].expires_in_seconds < 1) fail("CAMPUS_LOGIN_REAUTH_REQUIRED", 401);
    await nonOperator(tx, actor.platformAccountId);
    return session.rows[0].expires_in_seconds;
  }
  function pendingArgs(actor, input) {
    return [hash(input.transactionId), hash(input.nonce), actor?.platformAccountId ?? null, actor?.credentialId ?? null, actor?.sessionHash ?? null];
  }
  async function pending(tx, actor, input, consume = false) {
    const result = await tx.query(consume
      ? `/* campus:consume */ UPDATE platform_campus_login_transactions SET consumed_at=clock_timestamp()
          WHERE token_sha256=$1 AND nonce_sha256=$2 AND platform_account_id IS NOT DISTINCT FROM $3
            AND credential_id IS NOT DISTINCT FROM $4 AND session_sha256 IS NOT DISTINCT FROM $5
            AND consumed_at IS NULL AND expires_at>clock_timestamp() RETURNING token_sha256`
      : `/* campus:pending */ SELECT token_sha256 FROM platform_campus_login_transactions
          WHERE token_sha256=$1 AND nonce_sha256=$2 AND platform_account_id IS NOT DISTINCT FROM $3
            AND credential_id IS NOT DISTINCT FROM $4 AND session_sha256 IS NOT DISTINCT FROM $5
            AND consumed_at IS NULL AND expires_at>clock_timestamp() FOR UPDATE`, pendingArgs(actor, input));
    if (result.rows.length !== 1) fail();
  }
  return {
    // Read-only authority boundary for the school-session BFF. A match is not
    // proof of current enrollment, role, or possession of the LMS session.
    // A request without schoolId is a PU check, exactly as before schools were added.
    async verifyOwner(rawActor, input) {
      const actor = actorShape(rawActor);
      const keys = input && typeof input === "object" ? Reflect.ownKeys(input) : [];
      const field = key => Object.hasOwn(input, key) && Object.hasOwn(Object.getOwnPropertyDescriptor(input, key), "value");
      if (!actor || !input || typeof input !== "object" || Array.isArray(input) ||
          ![Object.prototype, null].includes(Object.getPrototypeOf(input)) ||
          !(keys.length === 1 || keys.length === 2 && field("schoolId")) || !field("subject") ||
          !campusSourceSubject(input.subject)) fail();
      const issuer = campusSchoolIssuer(keys.length === 2 ? input.schoolId : PU_CAMPUS_LOGIN_SCHOOL);
      if (!issuer) fail();
      return db.transaction(async tx => {
        // Account-first ordering matches credential mutations and closure.
        await activeAccount(tx, actor.platformAccountId);
        const current = await tx.query(`/* campus:actor-credential */ SELECT id,method,provider_issuer,provider_subject,state,verified_at
          FROM platform_account_credentials WHERE id=$1 AND platform_account_id=$2 FOR SHARE`, [actor.credentialId, actor.platformAccountId]);
        if (current.rows.length !== 1 || !trustedPlatformEntryCredential(current.rows[0])) fail();
        // Unlike credential linking, normal use does not require five-minute step-up.
        // An undelivered staged login may only complete its delivery, not authorize school access.
        const session = await tx.query(`/* campus:owner-session */ SELECT s.token_sha256
          FROM platform_account_sessions s WHERE s.token_sha256=$1 AND s.platform_account_id=$2 AND s.credential_id=$3
          AND s.expires_at>clock_timestamp() AND s.created_at<=clock_timestamp()
          AND NOT EXISTS (SELECT 1 FROM platform_campus_login_transactions t
            WHERE t.created_session_sha256=s.token_sha256 AND t.delivered_at IS NULL)
          FOR SHARE OF s`, [actor.sessionHash, actor.platformAccountId, actor.credentialId]);
        if (session.rows.length !== 1) fail("CAMPUS_LOGIN_REAUTH_REQUIRED", 401);
        await nonOperator(tx, actor.platformAccountId);
        // Any TronClass credential counts, so another school's link is a conflict, not a miss.
        const own = await tx.query(`/* campus:owner-source */ SELECT id,method,provider_issuer,provider_subject,state,verified_at
          FROM platform_account_credentials WHERE platform_account_id=$1 AND (method='tronclass' OR provider_issuer=$2)
          ORDER BY id LIMIT 2 FOR SHARE`, [actor.platformAccountId, issuer]);
        const row = own.rows[0];
        if (own.rows.length !== 1 || row.method !== "tronclass" || row.provider_issuer !== issuer ||
            !trustedPlatformEntryCredential(row) || row.provider_subject !== input.subject)
          fail("CAMPUS_LOGIN_CONFLICT", 409);
        // No credential identifiers, subject, role, token, or other owner's data in the receipt.
        return { platformAccountId: actor.platformAccountId, matched: true };
      });
    },
    async start(rawActor = null) {
      const actor = actorShape(rawActor), transactionId = "cl_" + crypto.token(), nonce = crypto.token();
      await db.transaction(async tx => {
        await freshActor(tx, actor);
        if (actor) await tx.query(`/* campus:replace */ DELETE FROM platform_campus_login_transactions WHERE platform_account_id=$1`, [actor.platformAccountId]);
        await tx.query(`/* campus:start */ WITH clock AS (SELECT clock_timestamp() AS t)
          INSERT INTO platform_campus_login_transactions(token_sha256,nonce_sha256,platform_account_id,credential_id,session_sha256,created_at,expires_at)
          SELECT $1,$2,$3,$4,$5,t,t+interval '5 minutes' FROM clock`, pendingArgs(actor, { transactionId, nonce }));
      });
      return { transactionId, nonce, expiresInSeconds: 300 };
    },
    async cancel(rawActor, rawInput) {
      const actor = actorShape(rawActor), input = inputShape(rawInput);
      // A pending request can complete between this unlocked inspection and the row lock.
      // Re-read that one transition so completed-session cleanup follows account-first order.
      for (let attempt = 0; attempt < 3; attempt++) {
        const result = await db.transaction(async tx => {
          await freshActor(tx, actor);
          const observed = (await tx.query(`/* campus:cancel-owner */
            SELECT t.created_session_sha256,s.platform_account_id FROM platform_campus_login_transactions t
            LEFT JOIN platform_account_sessions s ON s.token_sha256=t.created_session_sha256
            WHERE t.token_sha256=$1 AND t.nonce_sha256=$2 AND t.platform_account_id IS NOT DISTINCT FROM $3
              AND t.credential_id IS NOT DISTINCT FROM $4 AND t.session_sha256 IS NOT DISTINCT FROM $5`, pendingArgs(actor, input))).rows[0];
          if (!observed) return { status: "not-pending" };
          if (!actor && observed.platform_account_id) await tx.query(`/* campus:cancel-account */
            SELECT id FROM platform_accounts WHERE id=$1 FOR UPDATE`, [observed.platform_account_id]);
          // A normal logout locks the session before its FK updates this transaction row.
          if (observed.created_session_sha256) await tx.query(`/* campus:cancel-session-lock */
            SELECT token_sha256 FROM platform_account_sessions WHERE token_sha256=$1 FOR UPDATE`, [observed.created_session_sha256]);
          const row = (await tx.query(`/* campus:cancel-read */ SELECT token_sha256,consumed_at,created_session_sha256
            FROM platform_campus_login_transactions
            WHERE token_sha256=$1 AND nonce_sha256=$2 AND platform_account_id IS NOT DISTINCT FROM $3
              AND credential_id IS NOT DISTINCT FROM $4 AND session_sha256 IS NOT DISTINCT FROM $5
            FOR UPDATE`, pendingArgs(actor, input))).rows[0];
          if (!row || row.consumed_at !== null && !row.created_session_sha256) return { status: "not-pending" };
          if (row.created_session_sha256 !== observed.created_session_sha256) return { retry: true };
          // If the response was lost after commit, revoke only this transaction's new session.
          // Explicit account linking never creates a session and never revokes the actor's handle.
          if (row.created_session_sha256) await tx.query(`/* campus:cancel-session */
            DELETE FROM platform_account_sessions WHERE token_sha256=$1`, [row.created_session_sha256]);
          await tx.query(`/* campus:cancel */ DELETE FROM platform_campus_login_transactions WHERE token_sha256=$1`, [row.token_sha256]);
          return { status: "cancelled" };
        });
        if (!result.retry) return result;
      }
      fail();
    },
    async deliver(rawActor) {
      const actor = actorShape(rawActor);
      if (!actor) fail();
      return db.transaction(async tx => {
        await freshActor(tx, actor);
        const pending = (await tx.query(`/* campus:delivery-pending */ SELECT token_sha256 FROM platform_campus_login_transactions
          WHERE created_session_sha256=$1 AND platform_account_id IS NULL AND consumed_at IS NOT NULL
            AND delivered_at IS NULL AND expires_at>clock_timestamp() FOR UPDATE`, [actor.sessionHash])).rows[0];
        if (!pending) fail();
        const updated = await tx.query(`/* campus:extend-session */ UPDATE platform_account_sessions
          SET expires_at=clock_timestamp()+interval '24 hours'
          WHERE token_sha256=$1 AND platform_account_id=$2 AND credential_id=$3 AND expires_at>clock_timestamp()
          RETURNING token_sha256`, [actor.sessionHash, actor.platformAccountId, actor.credentialId]);
        if (updated.rows.length !== 1) fail();
        await tx.query(`/* campus:delivered */ UPDATE platform_campus_login_transactions SET delivered_at=clock_timestamp()
          WHERE token_sha256=$1`, [pending.token_sha256]);
        return { sessionHandle: actor.sessionHandle, expiresInSeconds: 86400 };
      });
    },
    async complete(rawActor, rawInput) {
      const actor = actorShape(rawActor), input = inputShape(rawInput, true);
      await db.transaction(async tx => { await freshActor(tx, actor); await pending(tx, actor, input); });
      const identity = await verifier.verify(input);
      const issuer = campusSchoolIssuer(identity?.schoolId);
      if (!identity || !issuer || identity.issuer !== issuer ||
          identity.source !== "authenticated-profile" || !campusSourceSubject(identity.subject)) fail("CAMPUS_LOGIN_PROOF_INVALID", 401);
      const sessionHandle = "ps_" + crypto.token();
      const result = await db.transaction(async tx => {
        // Every campus completion takes this source lock before any account lock.
        // Credential uniqueness remains the final database ownership boundary.
        await tx.query(`/* campus:source-lock */ SELECT pg_advisory_xact_lock(hashtextextended($1,0))`, [identity.issuer + "#" + identity.subject]);
        const remaining = await freshActor(tx, actor);
        await pending(tx, actor, input, true);
        const existing = (await tx.query(`/* campus:resolve */ SELECT id,platform_account_id,method,provider_issuer,provider_subject,state,verified_at
          FROM platform_account_credentials WHERE provider_issuer=$1 AND provider_subject=$2`, [identity.issuer, identity.subject])).rows[0];
        if (actor && existing && existing.platform_account_id !== actor.platformAccountId) return { conflict: true };
        let accountId = actor?.platformAccountId ?? existing?.platform_account_id;
        let credentialId = existing?.id;
        let created = false;
        if (accountId) {
          if (!actor) await activeAccount(tx, accountId);
          await nonOperator(tx, accountId);
          if (existing) {
            const credential = (await tx.query(`/* campus:credential */ SELECT id,platform_account_id,method,provider_issuer,provider_subject,state,verified_at
              FROM platform_account_credentials WHERE id=$1 AND platform_account_id=$2 FOR SHARE`, [existing.id, accountId])).rows[0];
            if (!trustedPlatformEntryCredential(credential) || credential.method !== "tronclass") fail("CAMPUS_LOGIN_ACCOUNT_UNAVAILABLE", 403);
          }
          // Check the full source ownership invariant on both new links and returning sign-ins.
          // A legacy duplicate (including revoked history) must not be selected or silently repaired.
          // One TronClass link per account: a link from another school is a conflict too.
          const own = await tx.query(`/* campus:owned */ SELECT id FROM platform_account_credentials
            WHERE platform_account_id=$1 AND (method='tronclass' OR provider_issuer=$2) ORDER BY id LIMIT 2 FOR SHARE`, [accountId, identity.issuer]);
          if (existing ? own.rows.length !== 1 || own.rows[0].id !== existing.id : own.rows.length !== 0)
            return { conflict: true };
        } else {
          accountId = "pa_" + crypto.uuid();
          await tx.query(`/* campus:create-account */ INSERT INTO platform_accounts(id,display_name,primary_email) VALUES($1,$2,NULL)`, [accountId, "校園使用者"]);
          created = true;
        }
        if (!credentialId) {
          credentialId = "pac_" + crypto.uuid();
          await tx.query(`/* campus:create-credential */ INSERT INTO platform_account_credentials
            (id,platform_account_id,method,provider_issuer,provider_subject,email_at_registration,email_verified,verified_at,last_authenticated_at)
            VALUES($1,$2,'tronclass',$3,$4,NULL,false,clock_timestamp(),clock_timestamp())`, [credentialId, accountId, identity.issuer, identity.subject]);
        } else await tx.query(`/* campus:touch */ UPDATE platform_account_credentials
          SET last_authenticated_at=clock_timestamp(),updated_at=clock_timestamp() WHERE id=$1`, [credentialId]);
        if (actor) return { sessionHandle: actor.sessionHandle, expiresInSeconds: remaining, platformAccountId: accountId, created: false };
        await tx.query(`/* campus:session */ INSERT INTO platform_account_sessions(token_sha256,platform_account_id,credential_id,expires_at)
          VALUES($1,$2,$3,clock_timestamp()+interval '180 seconds')`, [hash(sessionHandle), accountId, credentialId]);
        await tx.query(`/* campus:delivery */ UPDATE platform_campus_login_transactions SET created_session_sha256=$2
          WHERE token_sha256=$1`, [hash(input.transactionId), hash(sessionHandle)]);
        return { sessionHandle, expiresInSeconds: 180, platformAccountId: accountId, created };
      });
      if (result.conflict) fail("CAMPUS_LOGIN_CONFLICT", 409);
      return result;
    }
  };
}
