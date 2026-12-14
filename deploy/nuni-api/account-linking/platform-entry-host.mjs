import { installCampusLoginHost } from "./campus-login-host.mjs";
import { enabledCampusLoginSchools } from "./campus-login-schools.mjs";
import { isCampusLoginRoute } from "./campus-login-routes.mjs";
import { isGoogleLinkRoute, registerGoogleLinkRoutes } from "./google-link-routes.mjs";
import { createGoogleLinkService } from "./google-link-service.mjs";

// These routes apply their own Platform-session or signed-assertion checks.
export function isPlatformEntryRoute(method, pathname, env = process.env) {
  return (env.NUNI_CAMPUS_LOGIN_ENABLED === "true" && isCampusLoginRoute(method, pathname)) ||
    (env.NUNI_GOOGLE_ACCOUNT_LINK_ENABLED === "true" && isGoogleLinkRoute(method, pathname));
}

export function registerPlatformEntry(app, db, accounts, verifier, env = process.env) {
  if (env.NUNI_CAMPUS_LOGIN_ENABLED === "true") {
    installCampusLoginHost(app, {
      enabled: true,
      db,
      accounts,
      publicKey: env.NUNI_CAMPUS_LOGIN_ASSERTION_PUBLIC_KEY,
      keyId: env.NUNI_CAMPUS_LOGIN_ASSERTION_KEY_ID,
      // PU only unless this lists more schools; the Web side has its own TRONCLASS_LOGIN_SCHOOLS.
      schoolIds: enabledCampusLoginSchools(env.NUNI_CAMPUS_LOGIN_SCHOOLS),
      rateLimit: app.rateLimit({ max: 10, timeWindow: "1 minute" }),
    });
  }
  if (env.NUNI_GOOGLE_ACCOUNT_LINK_ENABLED === "true") {
    registerGoogleLinkRoutes(app, {
      enabled: true,
      writesEnabled: true,
      accounts,
      service: createGoogleLinkService({ db, verifier }),
    });
  }
}
