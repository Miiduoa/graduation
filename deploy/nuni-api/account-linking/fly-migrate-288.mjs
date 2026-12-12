import { accessSync, constants } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

// 288 one-off only. Same path as composed/fly-migrate.mjs → dist/migrate.js,
// plus the owner preload. Serving never imports this file.
// Preloads must come from the root-owned copies made by launch-288-migrate.mjs.
// Fly init chowns --file-local sources to 1000:1000; those originals stay unused.
export const OWNER_PRELOAD = '/opt/release/root-readonly/verify-288-owner.mjs';
export const SESSION_VERIFIER = '/opt/release/root-readonly/verify-migration-session.mjs';
export const MIGRATE_JS = '/app/apps/api/dist/migrate.js';

const SAFE_REASONS = new Set([
  'migrator-not-configured',
  'verifier-is-writable',
  'verifier-unreadable',
  'precondition-failed',
]);

export function reasonCode(error) {
  if (error && typeof error === 'object' && 'code' in error) {
    if (error.code === 'ENOENT' || error.code === 'EACCES' || error.code === 'EPERM') {
      return 'verifier-unreadable';
    }
  }
  const message = error instanceof Error ? error.message : '';
  if (SAFE_REASONS.has(message)) return message;
  return 'precondition-failed';
}

export function assertVerifiersNotWritable(paths, access = accessSync) {
  for (const path of paths) {
    access(path, constants.R_OK);
  }
  let writable = false;
  for (const path of paths) {
    try {
      access(path, constants.W_OK);
      writable = true;
    } catch {
      /* expected: node must not be able to write root-owned 0444 preloads */
    }
  }
  if (writable) throw new Error('verifier-is-writable');
}

export function run({
  env = process.env,
  access = accessSync,
  spawn = spawnSync,
  owner = OWNER_PRELOAD,
  verifier = SESSION_VERIFIER,
  migrateJs = MIGRATE_JS,
  cwd = '/app',
  execPath = process.execPath,
} = {}) {
  let code = 1;
  try {
    if (!env.MIGRATION_DATABASE_URL) throw new Error('migrator-not-configured');
    assertVerifiersNotWritable([owner, verifier], access);
    const result = spawn(execPath, [
      '--import', owner,
      '--import', verifier,
      migrateJs,
    ], {
      cwd,
      stdio: 'inherit',
      env: { ...env, DATABASE_URL: env.MIGRATION_DATABASE_URL },
    });
    code = Number.isInteger(result.status) ? result.status : 1;
  } catch (error) {
    console.error(JSON.stringify({
      event: 'migration.job.precondition_failed',
      reason: reasonCode(error),
    }));
  }
  console.log(JSON.stringify({ event: 'migration.job.exit', code }));
  return code;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  process.exitCode = run();
}
