// Lifecycle adapter for the current host once its source, migration and ACL are reviewed.
// Importing this module or omitting enabled:true does not register routes or start work.
import { createCampusAssertionVerifier } from "./campus-login-assertion.mjs";
import { createCampusLoginService } from "./campus-login-service.mjs";
import { registerCampusLoginRoutes } from "./campus-login-routes.mjs";
import { purgeCampusLoginTransactions } from "./campus-login-retention.mjs";

export const CAMPUS_LOGIN_RETENTION_INTERVAL_MS = 60_000;
export const CAMPUS_LOGIN_RETENTION_FRESH_MS = 5 * 60_000;
const systemTimers = { setTimeout, clearTimeout };

export function installCampusLoginHost(app, {
  enabled = false, db, accounts, publicKey, keyId, rateLimit, schoolIds,
  now = Date.now, timers = systemTimers,
} = {}) {
  if (enabled !== true) return false;
  if (typeof app?.post !== "function" || typeof app?.addHook !== "function" ||
      typeof rateLimit !== "function" || typeof accounts?.resolveSession !== "function" ||
      typeof db?.transaction !== "function" || typeof now !== "function" ||
      typeof timers?.setTimeout !== "function" || typeof timers?.clearTimeout !== "function")
    throw new Error("Campus login host dependencies missing");
  const verifier = createCampusAssertionVerifier({ publicKey, keyId, ...(schoolIds === undefined ? {} : { schoolIds }) });
  const service = createCampusLoginService({ db, verifier });
  let started = false, stopped = false, healthy = false, lastSuccessAt = null, timer = null, inFlight = null;
  function isReady() {
    const time = now();
    return started && !stopped && healthy && Number.isSafeInteger(time) && lastSuccessAt !== null &&
      time >= lastSuccessAt && time - lastSuccessAt < CAMPUS_LOGIN_RETENTION_FRESH_MS;
  }
  function report(state, result) {
    // Never log exceptions, SQL, request objects, bearer values, assertions or identities.
    const event = { event: "campus_login_retention", state,
      ...(result ? { deleted: result.deleted, hasMore: result.hasMore } : {}) };
    try { app.log?.info(event); } catch { /* Logging cannot change login or cleanup authority. */ }
  }
  function schedule() {
    if (stopped) return;
    timer = timers.setTimeout(() => { timer = null; return run(); }, CAMPUS_LOGIN_RETENTION_INTERVAL_MS);
    timer?.unref?.();
  }
  function run() {
    if (stopped) return Promise.resolve();
    if (inFlight) return inFlight;
    inFlight = (async () => {
      try {
        const result = await purgeCampusLoginTransactions(db);
        const time = now();
        if (!stopped) {
          healthy = !result.hasMore && Number.isSafeInteger(time);
          if (healthy) lastSuccessAt = time;
          report(healthy ? "ready" : "backlog", result);
        }
      } catch {
        healthy = false;
        if (!stopped) report("failed");
      }
    })().finally(() => { inFlight = null; schedule(); });
    return inFlight;
  }
  registerCampusLoginRoutes(app, { enabled: true, accounts, service, rateLimit, isAvailable: isReady });
  app.addHook("onReady", async () => {
    if (started || stopped) return;
    started = true;
    await run();
  });
  app.addHook("onClose", async () => {
    stopped = true;
    healthy = false;
    if (timer !== null) { timers.clearTimeout(timer); timer = null; }
    // The SQL sweep is bounded. Wait for its transaction to settle before the
    // outer host disposes the DB pool; a late sweep can never reopen admission.
    if (inFlight) await inFlight;
  });
  return { isReady, status: () => ({ ready: isReady(), started, stopped, lastSuccessAt }) };
}
