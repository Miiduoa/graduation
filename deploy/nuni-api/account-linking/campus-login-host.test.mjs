import test from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { installCampusLoginHost, CAMPUS_LOGIN_RETENTION_FRESH_MS, CAMPUS_LOGIN_RETENTION_INTERVAL_MS } from "./campus-login-host.mjs";
import { purgeCampusLoginTransactions } from "./campus-login-retention.mjs";

const { publicKey } = generateKeyPairSync("ed25519");
const flush = () => new Promise(resolve => setImmediate(resolve));
function fixture() {
  let time = 1_000_000, backlog = false, failure = false, block, transactionCount = 0, active = 0, maxActive = 0;
  const hooks = {}, routes = new Map(), pending = new Map(), logs = [], calls = [], sql = [];
  const app = { post: (path, config, handler) => routes.set(path, { config, handler }),
    addHook: (name, callback) => { hooks[name] = callback; }, log: { info: event => logs.push(event) } };
  const timers = { setTimeout: (callback, interval) => {
    assert.equal(interval, CAMPUS_LOGIN_RETENTION_INTERVAL_MS);
    const timer = { unref() {} }; pending.set(timer, callback); return timer;
  }, clearTimeout: timer => pending.delete(timer) };
  const db = { transaction: async run => {
    transactionCount++; active++; maxActive = Math.max(maxActive, active);
    try {
      if (block) await block;
      if (failure) throw Error("PRIVATE database connection token");
      return await run({ query: async (query, parameters) => {
        sql.push([query, parameters]);
        if (query.includes("campus:retention-backlog")) return { rows: [{ has_more: backlog }] };
        return { rows: [] };
      } });
    } finally { active--; }
  } };
  const accounts = { resolveSession: async () => { calls.push("auth"); throw Error("PRIVATE bearer"); } };
  const options = { enabled: true, db, accounts, publicKey, keyId: "host-test", timers, now: () => time,
    rateLimit: async (_request, reply) => { calls.push("limit"); if (calls.filter(x => x === "limit").length > 20) reply.code(429).send({ error: { code: "RATE_LIMITED" } }); } };
  const host = installCampusLoginHost(app, options);
  async function request(action, body = {}, authorization) {
    const route = routes.get("/v1/auth/platform/campus-login/" + action);
    const headers = {}, request = { body, headers: authorization === undefined ? {} : { authorization }, url: "/v1/auth/platform/campus-login/" + action };
    const reply = { status: 200, sent: false, header(name, value) { headers[name] = value; return this; },
      code(status) { this.status = status; return this; }, send(value) { this.value = value; this.sent = true; return this; } };
    await route.config.onRequest(request, reply);
    await route.config.preHandler(request, reply);
    if (!reply.sent) await route.handler(request, reply);
    return { status: reply.status, body: reply.value, headers };
  }
  return { app, options, host, hooks, routes, pending, logs, calls, sql, request,
    get transactionCount() { return transactionCount; }, get maxActive() { return maxActive; },
    set time(value) { time = value; }, set backlog(value) { backlog = value; },
    set failure(value) { failure = value; }, set block(value) { block = value; },
    tick() { const [timer, callback] = pending.entries().next().value; pending.delete(timer); callback(); } };
}

test("host remains absent by default and requires an executable limiter before registration", () => {
  const app = { post() { assert.fail("disabled route"); }, addHook() { assert.fail("disabled lifecycle"); } };
  for (const enabled of [undefined, false, "true"]) assert.equal(installCampusLoginHost(app, { enabled }), false);
  assert.throws(() => installCampusLoginHost(app, { enabled: true }), /dependencies missing/u);
  const f = fixture();
  assert.throws(() => installCampusLoginHost(app, { ...f.options, rateLimit: undefined }), /dependencies missing/u);
  assert.equal(f.transactionCount, 0); assert.equal(f.pending.size, 0); assert.equal(f.host.isReady(), false);
  assert.equal(f.routes.size, 4);
  for (const route of f.routes.values()) {
    assert.equal(route.config.preHandler, f.options.rateLimit);
    assert.equal(route.config.config.rateLimit, false);
  }
});

test("host admits only after a completed bounded cleanup and stops on failure or stale freshness", async () => {
  const f = fixture();
  assert.equal((await f.request("start")).status, 503); assert.deepEqual(f.calls, ["limit"]);
  await f.hooks.onReady();
  assert.equal(f.host.isReady(), true); assert.equal(f.transactionCount, 1); assert.equal(f.pending.size, 1);
  await f.hooks.onReady(); assert.equal(f.transactionCount, 1);
  f.time = 1_000_000 + CAMPUS_LOGIN_RETENTION_FRESH_MS;
  assert.equal(f.host.isReady(), false);
  assert.equal((await f.request("complete", { transactionId: "unused", nonce: "unused", assertion: "unused" })).status, 503);
  assert.equal((await f.request("deliver", {}, "Platform ps_" + "a".repeat(43))).status, 503);
  assert.equal(f.calls.includes("auth"), false);
  f.failure = true; f.tick(); await flush();
  assert.equal(f.host.isReady(), false); assert.equal(f.pending.size, 1);
  assert.deepEqual(f.logs.at(-1), { event: "campus_login_retention", state: "failed" });
  assert.equal(JSON.stringify(f.logs).includes("PRIVATE"), false);
  f.failure = false; f.tick(); await flush();
  assert.equal(f.host.isReady(), true);
  f.time = 0; assert.equal(f.host.isReady(), false);
  await f.hooks.onClose(); assert.equal(f.pending.size, 0); assert.equal(f.host.isReady(), false);
});

test("backlog prevents new login but exact cancellation still authenticates and uses the limiter", async () => {
  const f = fixture(); f.backlog = true; await f.hooks.onReady();
  assert.equal(f.host.isReady(), false); assert.equal(f.logs.at(-1).state, "backlog");
  assert.equal((await f.request("start")).status, 503);
  const input = { transactionId: "cl_" + "a".repeat(43), nonce: "b".repeat(43) };
  assert.equal((await f.request("cancel", input, "invalid")).status, 401);
  assert.equal((await f.request("cancel", input, "Platform ps_" + "a".repeat(43))).status, 503);
  assert.equal(f.calls.includes("auth"), true);
  assert.deepEqual((await f.request("cancel", input)).body, { status: "not-pending" });
  assert.equal(f.calls.filter(x => x === "limit").length, 4);
  f.backlog = false; f.tick(); await flush(); assert.equal(f.host.isReady(), true);
  await f.hooks.onClose();
});

test("shutdown waits for the current sweep without overlap or reopening admission", async () => {
  const f = fixture(); await f.hooks.onReady();
  let release; f.block = new Promise(resolve => { release = resolve; });
  f.tick(); await flush(); assert.equal(f.pending.size, 0);
  let closed = false; const closing = f.hooks.onClose().then(() => { closed = true; });
  await flush(); assert.equal(closed, false); assert.equal(f.host.isReady(), false);
  release(); await closing;
  assert.equal(f.maxActive, 1); assert.equal(f.pending.size, 0); assert.equal(f.host.isReady(), false);
  assert.equal(f.logs.length, 1); assert.equal(f.host.status().stopped, true);
});

test("a failed initial sweep leaves admission paused and retries only on its bounded timer", async () => {
  const f = fixture(); f.failure = true; await f.hooks.onReady();
  assert.equal(f.host.isReady(), false); assert.equal(f.pending.size, 1); assert.equal(f.transactionCount, 1);
  assert.equal((await f.request("start")).status, 503); assert.equal(f.transactionCount, 1);
  f.failure = false; f.tick(); await flush(); assert.equal(f.host.isReady(), true);
  await f.hooks.onClose();
});

test("cleanup refuses invalid bounds before opening a transaction and rejects malformed results", async () => {
  const f = fixture();
  for (const limit of [0, -1, 501, 1.5, "100", NaN])
    await assert.rejects(() => purgeCampusLoginTransactions(f.options.db, { limit }), /dependencies invalid/u);
  assert.equal(f.transactionCount, 0);
  await assert.rejects(() => purgeCampusLoginTransactions({ transaction: run => run({ query: async () => ({ rows: [] }) }) }), /result invalid/u);
});
