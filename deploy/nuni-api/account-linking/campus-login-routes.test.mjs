import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { registerCampusLoginRoutes, isCampusLoginRoute } from "./campus-login-routes.mjs";

const prefix = "/v1/auth/platform/campus-login/";
const authorization = "Platform ps_" + "a".repeat(43);
function fixture(options = {}) {
  const routes = new Map(), calls = [];
  const app = { post: (path, config, handler) => routes.set(path, { config, handler }) };
  let failure, authFailure;
  const accounts = { resolveSession: async value => {
    calls.push(["auth", value]); if (authFailure) throw authFailure;
    return { platformAccountId: "server-account", credentialId: "server-credential", sessionHash: "ignored" };
  } };
  const service = Object.fromEntries(["start", "complete", "cancel", "deliver", "verifyOwner"].map(action => [action, async (actor, body) => {
    calls.push([action, actor, body]); if (failure) throw failure; return { status: action };
  }]));
  registerCampusLoginRoutes(app, { enabled: true, accounts, service, ...options });
  return { routes, calls, set failure(value) { failure = value; }, set authFailure(value) { authFailure = value; },
    async invoke(action, body, auth, url = prefix + action) {
      const route = routes.get(prefix + action), headers = {};
      const reply = { status: 200, header(k, v) { headers[k] = v; return this; }, code(n) { this.status = n; return this; }, send(value) { this.value = value; return this; } };
      const request = { url, headers: { ...(auth === undefined ? {} : { authorization: auth }) }, body };
      await route.config.onRequest(request, reply); await route.handler(request, reply);
      return { status: reply.status, body: reply.value, headers };
    } };
}

test("campus routes are absent by default and classify only five exact POST endpoints", () => {
  const routes = [], app = { post: path => routes.push(path) };
  for (const enabled of [undefined, false, "true"]) assert.equal(registerCampusLoginRoutes(app, { enabled }), false);
  assert.deepEqual(routes, []);
  for (const action of ["start", "complete", "cancel", "deliver", "verify-owner"]) {
    assert.equal(isCampusLoginRoute("POST", prefix + action), true);
    for (const method of ["GET", "HEAD", "DELETE"]) assert.equal(isCampusLoginRoute(method, prefix + action), false);
    assert.equal(isCampusLoginRoute("POST", prefix + action + "?account=other"), false);
    assert.equal(isCampusLoginRoute("POST", prefix + action + "/"), false);
  }
  assert.throws(() => registerCampusLoginRoutes(app, { enabled: true }), /dependencies missing/u);
});

test("delivery requires a validated current bearer and an empty body", async () => {
  const f = fixture();
  assert.equal((await f.invoke("deliver", {})).status, 401);
  assert.equal((await f.invoke("deliver", { sessionHandle: authorization.slice(9) }, authorization)).status, 422);
  assert.deepEqual(f.calls, []);
  assert.equal((await f.invoke("deliver", {}, authorization)).status, 200);
  assert.equal(f.calls.at(-1)[0], "deliver");
  assert.equal(f.calls.at(-1)[1].sessionHandle, authorization.slice(9));
  assert.equal(f.calls.at(-1)[2], undefined);
});

test("sign-in is unbound while explicit authenticated linking derives its actor from the session", async () => {
  const f = fixture();
  assert.equal((await f.invoke("start", {})).status, 200);
  assert.deepEqual(f.calls, [["start", null, undefined]]);
  f.calls.length = 0;
  assert.equal((await f.invoke("start", {}, authorization)).status, 200);
  assert.deepEqual(f.calls, [["auth", authorization], ["start", {
    platformAccountId: "server-account", credentialId: "server-credential",
    sessionHash: createHash("sha256").update(authorization.slice(9)).digest("hex"), sessionHandle: authorization.slice(9)
  }, undefined]]);
});

test("malformed authorization never falls back to anonymous sign-in", async () => {
  const f = fixture();
  for (const auth of ["Bearer token", "Platform ps_bad", [authorization], "", authorization + " "])
    assert.equal((await f.invoke("start", {}, auth)).status, 401);
  assert.deepEqual(f.calls, []);
  f.authFailure = Object.assign(Error("secret invalid session"), { code: "PLATFORM_SESSION_INVALID" });
  const response = await f.invoke("start", {}, authorization);
  assert.equal(response.status, 401); assert.equal(f.calls.length, 1);
  assert.equal(JSON.stringify(response).includes("secret"), false);
});

test("only exact bodies are accepted, without query selectors, authority fields or accessors", async () => {
  const f = fixture(), input = { transactionId: "cl_transaction", nonce: "nonce", assertion: "assertion" };
  for (const body of [undefined, null, [], { schoolId: "pu" }, { platformAccountId: "other" }, Object.create({ inherited: true }),
    Object.defineProperty({}, "evil", { get() { throw Error("must not execute"); } })])
    assert.equal((await f.invoke("start", body)).status, 422);
  assert.equal((await f.invoke("start", {}, undefined, prefix + "start?account=other")).status, 422);
  assert.equal((await f.invoke("complete", { ...input, subject: "other" })).status, 422);
  assert.equal((await f.invoke("complete", { ...input, role: "teacher" })).status, 422);
  assert.equal((await f.invoke("cancel", input)).status, 422);
  assert.deepEqual(f.calls, []);
  assert.equal((await f.invoke("complete", input)).status, 200);
  assert.deepEqual(f.calls[0], ["complete", null, input]);
});

test("responses are uncached and expose only fixed recoverable error codes", async () => {
  const f = fixture(), input = { transactionId: "cl_transaction", nonce: "nonce", assertion: "assertion" };
  for (const [code, status, projected] of [["CAMPUS_LOGIN_CONFLICT", 409, "CAMPUS_LOGIN_CONFLICT"],
    ["CAMPUS_LOGIN_ACCOUNT_UNAVAILABLE", 403, "CAMPUS_LOGIN_ACCOUNT_UNAVAILABLE"],
    ["CAMPUS_LOGIN_INVALID", 401, "CAMPUS_LOGIN_REAUTH_REQUIRED"],
    ["CAMPUS_LOGIN_PROOF_INVALID", 401, "CAMPUS_LOGIN_REAUTH_REQUIRED"],
    ["CAMPUS_LOGIN_REAUTH_REQUIRED", 403, "CAMPUS_LOGIN_REAUTH_REQUIRED"],
    ["23505", 503, "CAMPUS_LOGIN_UNAVAILABLE"]]) {
    f.failure = Object.assign(Error("SECRET source subject SQL"), { code, statusCode: status });
    const response = await f.invoke("complete", input);
    assert.equal(response.status, status); assert.equal(response.body.error.code, projected);
    assert.equal(response.headers["Cache-Control"], "private, no-store"); assert.equal(response.headers["Referrer-Policy"], "no-referrer");
    assert.equal(JSON.stringify(response).includes("SECRET"), false);
  }
  for (const [path, route] of f.routes) {
    assert.equal(route.config.config.rateLimit.max, 10);
    assert.equal(route.config.bodyLimit, path.endsWith("complete") ? 12000 : 4096);
  }
});


test("owner verification requires a current bearer and rejects all authority selectors except subject", async () => {
  const f = fixture(), body = { subject: "12345" };
  assert.equal((await f.invoke("verify-owner", body)).status, 401);
  assert.equal((await f.invoke("verify-owner", { ...body, platformAccountId: "other" }, authorization)).status, 422);
  assert.equal((await f.invoke("verify-owner", body, authorization, prefix + "verify-owner?account=other")).status, 422);
  assert.deepEqual(f.calls, []);
  const result = await f.invoke("verify-owner", body, authorization);
  assert.equal(result.status, 200);
  assert.equal(result.headers["Cache-Control"], "private, no-store");
  assert.equal(f.calls[1][0], "verifyOwner");
  assert.equal(f.calls[1][1].platformAccountId, "server-account");
  assert.deepEqual(f.calls[1][2], body);
});

test("owner verification may name the school; nothing else rides along", async () => {
  const f = fixture(), body = { subject: "12345", schoolId: "thu" };
  assert.equal((await f.invoke("verify-owner", { ...body, platformAccountId: "other" }, authorization)).status, 422);
  assert.equal((await f.invoke("verify-owner", { schoolId: "thu" }, authorization)).status, 422);
  assert.equal((await f.invoke("cancel", { transactionId: "cl_" + "a".repeat(43), nonce: "b".repeat(43), schoolId: "thu" }, authorization)).status, 422);
  assert.deepEqual(f.calls, []);
  const result = await f.invoke("verify-owner", body, authorization);
  assert.equal(result.status, 200);
  assert.equal(f.calls[1][0], "verifyOwner");
  assert.deepEqual(f.calls[1][2], body);
});
