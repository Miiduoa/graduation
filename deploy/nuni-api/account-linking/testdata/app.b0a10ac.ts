import {
  type PlatformProviderKind,
} from "./accounts/platform-account-service";
import { PlatformIdTokenVerifier } from "./accounts/platform-idp";
import { PlatformPasswordService } from "./accounts/platform-password-service";

export function redactSecretPathSegments(pathname: string): string {
  return pathname;
}

export function isPublicApiRoute(method: string, pathname: string): boolean {
  const normalizedMethod = method.toUpperCase();
  if (process.env.CAMPUS_PERSONAL_IMPORT_SYNC_ENABLED === "true" && isPersonalImportSyncRoute(normalizedMethod, pathname)) return true;
  if (process.env.CAMPUS_COURSE_ACCESS_ENABLED === "true" && isCourseAccessRoute(normalizedMethod, pathname)) return true;
  if (isPublicCafeteriaRoute(normalizedMethod, pathname)) return true;
  return false;
}

export async function createApp(db: CampusDatabase, options: AppOptions): Promise<void> {
  const oidcSessions = new OidcSessionService(db, eventSchemaEnforcement);
  const webBffSessions = new WebBffSessionService(db);
  const platformAccounts = new PlatformAccountService(
    db,
    new PlatformIdTokenVerifier({
      ...(options.externalIdpJwksFetch ? { jwksFetch: options.externalIdpJwksFetch } : {}),
    }),
  );
  const platformPasswords = new PlatformPasswordService(db, platformAccounts);
  const staffRoles = new StaffRoleAdministrationService(db, {
    extra: true,
  });

  registerPersonalImportSyncRoutes(app, db, platformAccounts);

  app.get("/v1/auth/platform/providers", async () => platformAccounts.enabledProviderKinds());
}
