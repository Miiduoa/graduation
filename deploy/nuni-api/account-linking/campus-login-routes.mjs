// Default-off host adapter. Register only with a reviewed migration and pinned BFF key.
import { createHash } from "node:crypto";
const hash = value => createHash("sha256").update(value).digest("hex");
const prefix = "/v1/auth/platform/campus-login/";
export function isCampusLoginRoute(method, path) {
  return method === "POST" && ["start", "complete", "cancel", "deliver", "verify-owner"].some(action => path === prefix + action);
}
export function registerCampusLoginRoutes(app, { enabled = false, accounts, service, rateLimit, isAvailable = () => true } = {}) {
  if (enabled !== true) return false;
  if (typeof accounts?.resolveSession !== "function" || typeof isAvailable !== "function" ||
      rateLimit !== undefined && typeof rateLimit !== "function" ||
      ["start", "complete", "cancel", "deliver", "verify-owner"].some(action => typeof service?.[action === "verify-owner" ? "verifyOwner" : action] !== "function"))
    throw new Error("Campus login candidate dependencies missing");
  const exact = (body, keys) => body && typeof body === "object" && !Array.isArray(body) &&
    [Object.prototype, null].includes(Object.getPrototypeOf(body)) && Reflect.ownKeys(body).length === keys.length &&
    keys.every(key => Object.hasOwn(body, key) && Object.hasOwn(Object.getOwnPropertyDescriptor(body, key), "value"));
  const fail = (reply, status, code, message) => reply.code(status).send({ error: { code, message } });
  for (const [action, keys] of [["start", []], ["complete", ["transactionId", "nonce", "assertion"]], ["cancel", ["transactionId", "nonce"]], ["deliver", []], ["verify-owner", ["subject"]]]) {
    const path = prefix + action;
    app.post(path, { bodyLimit: action === "complete" ? 12000 : 4096,
      // An explicit host hook replaces the config-only candidate limiter. All
      // actions, including recovery cancellation and paused admission, use it.
      config: { rateLimit: rateLimit ? false : { max: 10, timeWindow: "1 minute" } },
      ...(rateLimit ? { preHandler: rateLimit } : {}),
      errorHandler: (error, _request, reply) => {
        // Hooks/body parsers execute outside the handler's try/catch. Project
        // their failures here too, without copying a limiter/store exception.
        reply.header("Cache-Control", "private, no-store"); reply.header("Referrer-Policy", "no-referrer");
        if (error?.statusCode === 429)
          return fail(reply, 429, "RATE_LIMITED", "操作太頻繁，請稍後再試。");
        if (error?.statusCode === 413 && error?.code === "FST_ERR_CTP_BODY_TOO_LARGE")
          return fail(reply, 413, "CAMPUS_LOGIN_INPUT_INVALID", "登入資料超過限制，請重新開始。");
        if (error?.statusCode === 400 && ["FST_ERR_CTP_INVALID_JSON_BODY", "FST_ERR_CTP_EMPTY_JSON_BODY"].includes(error?.code))
          return fail(reply, 400, "CAMPUS_LOGIN_INPUT_INVALID", "登入資料不完整，請重新開始。");
        if (error?.statusCode === 415 && error?.code === "FST_ERR_CTP_INVALID_MEDIA_TYPE")
          return fail(reply, 415, "CAMPUS_LOGIN_INPUT_INVALID", "登入資料格式不正確，請重新開始。");
        return fail(reply, 503, "CAMPUS_LOGIN_UNAVAILABLE", "目前無法完成校園登入，請稍後再試。");
      },
      onRequest: async (_request, reply) => { reply.header("Cache-Control", "private, no-store"); reply.header("Referrer-Policy", "no-referrer"); }
    }, async (request, reply) => {
      reply.header("Cache-Control", "private, no-store"); reply.header("Referrer-Policy", "no-referrer");
      // Owner checks name a school beside the subject; a bare subject stays a PU check.
      if (request.url !== path || !(exact(request.body, keys) ||
          action === "verify-owner" && exact(request.body, [...keys, "schoolId"])))
        return fail(reply, 422, "CAMPUS_LOGIN_INPUT_INVALID", "登入資料不完整，請重新開始。");
      try {
        // An in-flight BFF that receives 503 can still cancel its exact staged
        // session. Pausing admission must not strand that recovery operation.
        if (action !== "cancel" && isAvailable() !== true)
          return fail(reply, 503, "CAMPUS_LOGIN_UNAVAILABLE", "目前無法完成校園登入，請稍後再試。");
        let actor = null;
        const authorization = request.headers.authorization;
        if (authorization !== undefined) {
          if (typeof authorization !== "string" || !/^Platform ps_[A-Za-z0-9_-]{43}$/u.test(authorization))
            return fail(reply, 401, "CAMPUS_LOGIN_REAUTH_REQUIRED", "請重新登入目前的 nuni 帳號，再連接學校。");
          const resolved = await accounts.resolveSession(authorization);
          if (!resolved || typeof resolved.platformAccountId !== "string" || typeof resolved.credentialId !== "string")
            return fail(reply, 401, "CAMPUS_LOGIN_REAUTH_REQUIRED", "請重新登入目前的 nuni 帳號，再連接學校。");
          actor = { platformAccountId: resolved.platformAccountId, credentialId: resolved.credentialId,
            sessionHash: hash(authorization.slice(9)), sessionHandle: authorization.slice(9) };
        }
        if ((action === "deliver" || action === "verify-owner") && !actor)
          return fail(reply, 401, "CAMPUS_LOGIN_REAUTH_REQUIRED", "登入已失效，請重新驗證後再試。");
        return reply.send(action === "verify-owner" ? await service.verifyOwner(actor, request.body) :
          action === "start" || action === "deliver" ? await service[action](actor) : await service[action](actor, request.body));
      } catch (error) {
        if (error?.code === "CAMPUS_LOGIN_CONFLICT") return fail(reply, 409, error.code, "這個學校帳號無法連接到目前的 nuni 帳號，請先確認登入方式。");
        if (error?.code === "CAMPUS_LOGIN_ACCOUNT_UNAVAILABLE") return fail(reply, 403, error.code, "這個登入方式目前無法使用，請改用其他方式或聯絡協助。");
        if (["CAMPUS_LOGIN_INVALID", "CAMPUS_LOGIN_PROOF_INVALID", "CAMPUS_LOGIN_REAUTH_REQUIRED", "PLATFORM_SESSION_INVALID"].includes(error?.code))
          return fail(reply, error.statusCode === 403 ? 403 : 401, "CAMPUS_LOGIN_REAUTH_REQUIRED", "登入已失效，請重新驗證後再試。");
        return fail(reply, 503, "CAMPUS_LOGIN_UNAVAILABLE", "目前無法完成校園登入，請稍後再試。");
      }
    });
  }
  return true;
}
