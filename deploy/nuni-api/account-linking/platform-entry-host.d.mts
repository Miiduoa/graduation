import type { FastifyInstance } from "fastify";
import type { CampusDatabase } from "../database";
import type { PlatformAccountService, PlatformIdentityVerifier } from "../accounts/platform-account-service";

export function isPlatformEntryRoute(method: string, pathname: string, env?: NodeJS.ProcessEnv): boolean;
export function registerPlatformEntry(
  app: FastifyInstance,
  db: CampusDatabase,
  accounts: PlatformAccountService,
  verifier: PlatformIdentityVerifier,
  env?: NodeJS.ProcessEnv,
): void;
