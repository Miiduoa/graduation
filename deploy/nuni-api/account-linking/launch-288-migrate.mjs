/**
 * Root-only 288 migrate launcher. Fly init chowns --file-local files to the
 * image user (node / 1000:1000). This process must start as root, copy the
 * owner/session preloads into a root-owned dir, chmod 0444, read the owner
 * URL into the child env, seal the secret files, then drop to node before
 * fly-migrate-288.mjs. Serving never imports this file.
 *
 * node:24 alpine BusyBox cannot honor util-linux drop flags. Never spawn an
 * external helper. Drop with setgroups([]) then spawn Node as uid 1000 / gid 1000.
 * The child self-checks before any DB connection.
 */
import { accessSync, chmodSync, chownSync, constants, copyFileSync, existsSync, mkdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

export const SOURCE_OWNER = '/opt/release/verify-288-owner.mjs';
export const SOURCE_VERIFIER = '/opt/release/verify-migration-session.mjs';
export const PROTECTED_DIR = '/opt/release/root-readonly';
export const PROTECTED_OWNER = `${PROTECTED_DIR}/verify-288-owner.mjs`;
export const PROTECTED_VERIFIER = `${PROTECTED_DIR}/verify-migration-session.mjs`;
export const LAUNCHER_PATH = '/opt/release/launch-288-migrate.mjs';
export const OWNER_URL_PATH = '/opt/release/owner-database-url';
export const TOKEN_PATH = '/opt/release/neon-api-token';
export const NODE_UID = 1000;
export const NODE_GID = 1000;
export const DEFAULT_CHILD = ['/opt/release/fly-migrate-288.mjs'];
export const SECRET_PATHS = [OWNER_URL_PATH, TOKEN_PATH];
export const PROBE_ROOT_FLAG = '--probe-root';
export const PRINT_DROPPED_IDENTITY_FLAG = '--print-dropped-identity';

const SAFE_REASONS = new Set([
  'launcher-not-root',
  'preload-protect-failed',
  'privilege-drop-failed',
  'precondition-failed',
  'secret-still-readable',
  'owner-url-missing',
  'owner-url-invalid',
  'owner-url-must-be-direct',
  'neon-token-missing',
  'neon-connection-uri-failed',
  'neon-connection-uri-timeout',
  'neon-uri-missing',
  'owner-request-invalid',
  'owner-request-must-not-contain-secrets',
  'owner-request-role',
  'owner-request-must-not-be-pooled',
  'owner-request-incomplete',
  'owner-request-host',
]);

export function reasonCode(error) {
  if (error && typeof error === 'object' && 'code' in error) {
    if (error.code === 'ENOENT' || error.code === 'EACCES' || error.code === 'EPERM') {
      return 'preload-protect-failed';
    }
  }
  const message = error instanceof Error ? error.message : '';
  if (SAFE_REASONS.has(message)) return message;
  return 'precondition-failed';
}

function logEvent(event, fields = {}) {
  console.error(JSON.stringify({ event, ...fields }));
}

export function resolveBinary(name, { access = accessSync, pathEnv } = {}) {
  if (!name || name.includes('/') || name.includes('\\')) return null;
  const path = pathEnv ?? process.env.PATH ?? '';
  for (const dir of path.split(':')) {
    if (!dir) continue;
    const candidate = `${dir}/${name}`;
    try {
      access(candidate, constants.X_OK);
      return candidate;
    } catch {
      continue;
    }
  }
  return null;
}

export function protectPreloads({
  mkdir = mkdirSync,
  copyFile = copyFileSync,
  chown = chownSync,
  chmod = chmodSync,
  sources = [
    { from: SOURCE_OWNER, to: PROTECTED_OWNER },
    { from: SOURCE_VERIFIER, to: PROTECTED_VERIFIER },
  ],
  destDir = PROTECTED_DIR,
} = {}) {
  mkdir(destDir, { recursive: true, mode: 0o755 });
  chown(destDir, 0, 0);
  chmod(destDir, 0o755);
  for (const file of sources) {
    copyFile(file.from, file.to);
    chown(file.to, 0, 0);
    chmod(file.to, 0o444);
  }
  return sources.map((file) => file.to);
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

export function sealSecretFiles(paths = SECRET_PATHS, {
  exists = existsSync,
  chmod = chmodSync,
} = {}) {
  const sealed = [];
  for (const path of paths) {
    if (!exists(path)) continue;
    chmod(path, 0o000);
    sealed.push(path);
  }
  return sealed;
}

export function assertUnreadable(paths, { access = accessSync } = {}) {
  for (const path of paths || []) {
    try {
      access(path, constants.R_OK);
    } catch {
      continue;
    }
    throw new Error('secret-still-readable');
  }
}

function failClosed(call) {
  try {
    call();
  } catch {
    throw new Error('privilege-drop-failed');
  }
}

export function formatIdentity(role, {
  getuid = () => process.getuid(),
  getgid = () => process.getgid(),
  getgroups = () => (typeof process.getgroups === 'function' ? process.getgroups() : []),
} = {}) {
  const uid = getuid();
  const gid = getgid();
  const groups = [...(getgroups() || [])];
  return `probe.${role} uid=${uid} gid=${gid} groups=${groups.join(',')} getgroups=${groups.join(' ')}`;
}

export function dropAndExec(argv, {
  spawn = spawnSync,
  execPath = process.execPath,
  setgroups = process.setgroups?.bind(process),
  cwd = '/app',
  env = process.env,
} = {}) {
  if (typeof setgroups !== 'function') throw new Error('privilege-drop-failed');
  failClosed(() => setgroups([]));
  const spawnOpts = {
    cwd,
    stdio: 'inherit',
    env,
    uid: NODE_UID,
    gid: NODE_GID,
  };
  let result;
  try {
    result = spawn(execPath, argv, spawnOpts);
  } catch {
    throw new Error('privilege-drop-failed');
  }
  if (!result || result.error || !Number.isInteger(result.status)) {
    throw new Error('privilege-drop-failed');
  }
  return result;
}

export async function main(argv = process.argv.slice(2), io = {}) {
  let code = 1;
  const flag = argv[0];
  const emitExit = flag !== PROBE_ROOT_FLAG && flag !== PRINT_DROPPED_IDENTITY_FLAG;
  try {
    const getuid = io.getuid ?? (() => process.getuid());
    if (flag === PRINT_DROPPED_IDENTITY_FLAG) {
      assertDroppedPrivileges(io);
      console.log(formatIdentity('dropped', io));
      code = 0;
    } else if (getuid() !== 0) {
      throw new Error('launcher-not-root');
    } else if (flag === PROBE_ROOT_FLAG) {
      console.log(formatIdentity('root', io));
      const launcherPath = io.launcherPath ?? LAUNCHER_PATH;
      const result = dropAndExec([launcherPath, PRINT_DROPPED_IDENTITY_FLAG], io);
      code = result.status;
      if (code !== 0) throw new Error('privilege-drop-failed');
    } else {
      protectPreloads(io);
      // Dynamic import: probe-root / --print-dropped-identity file-local only this
      // launcher. A static import of inject-owner-url.mjs would throw
      // ERR_MODULE_NOT_FOUND on the candidate image before probe.root/probe.dropped.
      const resolve = io.resolveOwnerUrl ?? (await import('./inject-owner-url.mjs')).resolveOwnerUrl;
      const url = await resolve(io);
      const secretPaths = io.secretPaths ?? SECRET_PATHS;
      sealSecretFiles(secretPaths, io);
      const childEnv = { ...(io.env ?? process.env), MIGRATION_DATABASE_URL: url };
      delete childEnv.DATABASE_URL;
      const child = argv.length ? argv : DEFAULT_CHILD;
      const result = dropAndExec(child, { ...io, env: childEnv });
      code = result.status;
    }
  } catch (error) {
    logEvent('migration.job.precondition_failed', { reason: reasonCode(error) });
    code = 1;
  }
  if (emitExit) {
    console.log(JSON.stringify({ event: 'migration.job.exit', code }));
  }
  return code;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main().then((code) => {
    process.exitCode = code;
  });
}
