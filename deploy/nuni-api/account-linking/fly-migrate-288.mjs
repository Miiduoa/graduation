import { accessSync, constants, existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { ownerChildEnv } from './inject-owner-url.mjs';

// 288 one-off only. Same path as composed/fly-migrate.mjs → dist/migrate.js,
// plus the owner preload. Serving never imports this file.
// Preloads must come from the root-owned copies made by launch-288-migrate.mjs.
// Fly init chowns --file-local sources to 1000:1000; those originals stay unused.
export const OWNER_PRELOAD = '/opt/release/root-readonly/verify-288-owner.mjs';
export const SESSION_VERIFIER = '/opt/release/root-readonly/verify-migration-session.mjs';
export const OBJECT_OWNER_PRELOAD = '/opt/release/root-readonly/object-owner-287289.mjs';
export const SET_OBJECT_OWNER_ENV = 'NUNI_287289_SET_OBJECT_OWNER';
export const MIGRATE_JS = '/app/apps/api/dist/migrate.js';
export const TIMEOUT_PREFLIGHT_FLAG = '--timeout-preflight';
export const TIMEOUT_PREFLIGHT_JS = '/opt/release/timeout-preflight-288.mjs';
export const NODE_UID = 1000;
export const NODE_GID = 1000;
export const SECRET_PATHS = [
  '/opt/release/owner-database-url',
  '/opt/release/neon-api-token',
];

const SAFE_REASONS = new Set([
  'migrator-not-configured',
  'verifier-is-writable',
  'verifier-unreadable',
  'precondition-failed',
  'privilege-drop-failed',
  'secret-still-readable',
  'tls-not-enforced',
  'owner-url-invalid',
  'owner-url-must-be-direct',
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

export function groupsAllowed(groups) {
  const unique = [...new Set(groups || [])];
  return unique.length === 0 || (unique.length === 1 && unique[0] === NODE_GID);
}

export function assertDroppedPrivileges({
  getuid = () => process.getuid(),
  getgid = () => process.getgid(),
  getgroups = () => (typeof process.getgroups === 'function' ? process.getgroups() : []),
} = {}) {
  const uid = getuid();
  const gid = getgid();
  const groups = getgroups() || [];
  if (uid !== NODE_UID || gid !== NODE_GID || !groupsAllowed(groups)) {
    throw new Error('privilege-drop-failed');
  }
}

export function assertSecretsUnreadable(paths = SECRET_PATHS, {
  exists = existsSync,
  access = accessSync,
} = {}) {
  for (const path of paths) {
    if (!exists(path)) continue;
    try {
      access(path, constants.R_OK);
    } catch {
      continue;
    }
    throw new Error('secret-still-readable');
  }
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

export function setObjectOwnerEnabled(env = {}) {
  return String(env[SET_OBJECT_OWNER_ENV] ?? '').trim() === '1';
}

export function run({
  env = process.env,
  access = accessSync,
  exists = existsSync,
  spawn = spawnSync,
  owner = OWNER_PRELOAD,
  verifier = SESSION_VERIFIER,
  objectOwner = OBJECT_OWNER_PRELOAD,
  migrateJs = MIGRATE_JS,
  timeoutPreflightJs = TIMEOUT_PREFLIGHT_JS,
  argv = process.argv.slice(2),
  cwd = '/app',
  execPath = process.execPath,
  getuid = () => process.getuid(),
  getgid = () => process.getgid(),
  getgroups = () => (typeof process.getgroups === 'function' ? process.getgroups() : []),
  secretPaths = SECRET_PATHS,
} = {}) {
  let code = 1;
  try {
    if (!env.MIGRATION_DATABASE_URL) throw new Error('migrator-not-configured');
    assertDroppedPrivileges({ getuid, getgid, getgroups });
    assertSecretsUnreadable(secretPaths, { exists, access });
    const setObjectOwner = setObjectOwnerEnabled(env);
    const verifiers = [owner, verifier];
    if (setObjectOwner) verifiers.push(objectOwner);
    assertVerifiersNotWritable(verifiers, access);
    const childEnv = ownerChildEnv(env, env.MIGRATION_DATABASE_URL);
    const preflight = argv.includes(TIMEOUT_PREFLIGHT_FLAG);
    const child = preflight ? timeoutPreflightJs : migrateJs;
    const imports = ['--import', owner, '--import', verifier];
    if (setObjectOwner) imports.push('--import', objectOwner);
    const result = spawn(execPath, [
      ...imports,
      child,
    ], {
      cwd,
      stdio: 'inherit',
      env: { ...childEnv, DATABASE_URL: childEnv.MIGRATION_DATABASE_URL },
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
