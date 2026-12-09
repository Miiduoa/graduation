// Executed by the existing PostgreSQL/Fastify CI entry and independently with
// the same Fastify dependency for focused hook/parser error verification.
import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { installCampusLoginHost } from "./campus-login-host.mjs";

export async function campusLoginHostHttpCases(t, { Fastify }) {
  const { publicKey } = generateKeyPairSync("ed25519"), prefix = "/v1/auth/platform/campus-login/";
  const db = { transaction: run => run({ query: async sql => ({ rows: sql.includes("campus:retention-backlog") ? [{ has_more: false }] : [] }) }) };
  const accounts = { resolveSession: async () => { assert.fail("Pre-handler failure must not resolve a session"); } };
  await t.test("Fastify projects async and callback limiter failures without revealing store or hook messages", async () => {
    for (const mode of ["async-error", "callback-error", "async-limit", "callback-limit"]) {
      const app = Fastify({ logger: false }), limited = mode.endsWith("-limit");
      const rateLimit = mode.startsWith("async") ? async (_request, reply) => {
        if (limited) reply.header("Retry-After", "60");
        throw Object.assign(Error("synthetic-sensitive-limiter-detail"), limited ? { statusCode: 429 } : {});
      } : (_request, reply, done) => {
        if (limited) reply.header("Retry-After", "60");
        done(Object.assign(Error("synthetic-sensitive-limiter-detail"), limited ? { statusCode: 429 } : {}));
      };
      try {
        installCampusLoginHost(app, { enabled: true, db, accounts, publicKey, keyId: "http-test", rateLimit });
        for (const action of ["start", "cancel"]) {
          const response = await app.inject({ method: "POST", url: prefix + action, payload: action === "start" ? {} :
            { transactionId: "cl_" + "a".repeat(43), nonce: "b".repeat(43) } });
          assert.equal(response.statusCode, limited ? 429 : 503);
          assert.equal(response.json().error.code, limited ? "RATE_LIMITED" : "CAMPUS_LOGIN_UNAVAILABLE");
          assert.equal(response.body.includes("synthetic-sensitive"), false);
          assert.match(response.headers["cache-control"], /no-store/u);
          if (limited) assert.equal(response.headers["retry-after"], "60");
        }
      } finally { await app.close(); }
    }
  });
  await t.test("Fastify retains safe parser and body-limit status without echoing submitted content", async () => {
    const app = Fastify({ logger: false }); let limiterCalls = 0;
    try {
      installCampusLoginHost(app, { enabled: true, db, accounts, publicKey, keyId: "http-test", rateLimit: async () => { limiterCalls++; } });
      for (const [payload, contentType, status] of [["{synthetic-sensitive-parser-detail", "application/json", 400],
        [JSON.stringify({ data: "synthetic-sensitive-payload-".repeat(200) }), "application/json", 413],
        ["synthetic-sensitive-parser-detail", "application/octet-stream", 415]]) {
        const response = await app.inject({ method: "POST", url: prefix + "start", payload, headers: { "content-type": contentType } });
        assert.equal(response.statusCode, status);
        assert.equal(response.json().error.code, "CAMPUS_LOGIN_INPUT_INVALID");
        assert.equal(response.body.includes("synthetic-sensitive"), false);
        assert.match(response.headers["cache-control"], /no-store/u);
      }
      assert.equal(limiterCalls, 0);
    } finally { await app.close(); }
  });
}
