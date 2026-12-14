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
import { accessSync, chmodSync, chownSync, constants, copyFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, resolve as resolvePath } from 'node:path';
import { pathToFileURL } from 'node:url';

export const SOURCE_OWNER = '/opt/release/verify-288-owner.mjs';
export const SOURCE_VERIFIER = '/opt/release/verify-migration-session.mjs';
export const SOURCE_OBJECT_OWNER = '/opt/release/object-owner-287289.mjs';
export const PROTECTED_DIR = '/opt/release/root-readonly';
export const PROTECTED_OWNER = `${PROTECTED_DIR}/verify-288-owner.mjs`;
export const PROTECTED_VERIFIER = `${PROTECTED_DIR}/verify-migration-session.mjs`;
export const PROTECTED_OBJECT_OWNER = `${PROTECTED_DIR}/object-owner-287289.mjs`;
export const LAUNCHER_PATH = '/opt/release/launch-288-migrate.mjs';
export const OWNER_URL_PATH = '/opt/release/owner-database-url';
export const TOKEN_PATH = '/opt/release/neon-api-token';
export const NODE_UID = 1000;
export const NODE_GID = 1000;
export const DEFAULT_CHILD = ['/opt/release/fly-migrate-288.mjs'];
export const SECRET_PATHS = [OWNER_URL_PATH, TOKEN_PATH];
export const PROBE_ROOT_FLAG = '--probe-root';
export const PRINT_DROPPED_IDENTITY_FLAG = '--print-dropped-identity';
export const PREFLIGHT_TLS_FLAG = '--preflight-tls';
export const MIGRATE_JS = '/app/apps/api/dist/migrate.js';
const PREFLIGHT_DUMMY_URL = 'postgresql://neondb_owner:x@ep-direct.neon.tech/nuni_database';
const RELATIVE_IMPORT_RE = /(?:from|import)\s*["'](\.[^"']+)["']/g;
const MAX_PARSER_MODULES = 64;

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
  'tls-not-enforced',
  'tls-config-parser-unavailable',
  'tls-config-rejected',
  'tls-config-accepted-sslmode',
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
  exists = existsSync,
  sources,
  destDir = PROTECTED_DIR,
} = {}) {
  const list = sources ?? [
    { from: SOURCE_OWNER, to: PROTECTED_OWNER },
    { from: SOURCE_VERIFIER, to: PROTECTED_VERIFIER },
    ...(exists(SOURCE_OBJECT_OWNER)
      ? [{ from: SOURCE_OBJECT_OWNER, to: PROTECTED_OBJECT_OWNER }]
      : []),
  ];
  mkdir(destDir, { recursive: true, mode: 0o755 });
  chown(destDir, 0, 0);
  chmod(destDir, 0o755);
  for (const file of list) {
    copyFile(file.from, file.to);
    chown(file.to, 0, 0);
    chmod(file.to, 0o444);
  }
  return list.map((file) => file.to);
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

export function relativeImportPaths(source, fromFile) {
  const dir = dirname(fromFile);
  const out = [];
  for (const match of String(source).matchAll(RELATIVE_IMPORT_RE)) {
    out.push(resolvePath(dir, match[1]));
  }
  return out;
}

function exportedParser(module) {
  const read = module?.readDatabaseRuntimeConfig
    ?? module?.default?.readDatabaseRuntimeConfig;
  return typeof read === 'function' ? read : null;
}

export function sourceExportsParser(source) {
  const text = String(source);
  return /export\s+(?:async\s+)?function\s+readDatabaseRuntimeConfig\b/.test(text)
    || /export\s+(?:const|let|var)\s+readDatabaseRuntimeConfig\b/.test(text)
    || /export\s*\{[^}]*\breadDatabaseRuntimeConfig\b/.test(text);
}

export async function loadReadDatabaseRuntimeConfig({
  migrateJs = MIGRATE_JS,
  readFile = readFileSync,
  exists = existsSync,
  importModule,
} = {}) {
  const load = importModule ?? ((href) => import(href));
  if (!exists(migrateJs)) throw new Error('tls-config-parser-unavailable');
  const visited = new Set();
  const queue = [migrateJs];
  while (queue.length) {
    if (visited.size >= MAX_PARSER_MODULES) break;
    const file = queue.shift();
    if (!file || visited.has(file)) continue;
    visited.add(file);
    let source = '';
    try {
      source = readFile(file, 'utf8');
    } catch {
      continue;
    }
    for (const next of relativeImportPaths(source, file)) {
      if (!visited.has(next)) queue.push(next);
    }
    if (!sourceExportsParser(source)) continue;
    let module;
    try {
      module = await load(pathToFileURL(file).href);
    } catch {
      continue;
    }
    const read = exportedParser(module);
    if (read) return read;
  }
  throw new Error('tls-config-parser-unavailable');
}

export async function runTlsPreflight(io = {}) {
  let read;
  if (io.loadConfig) {
    let module;
    try {
      module = await io.loadConfig();
    } catch {
      throw new Error('tls-config-parser-unavailable');
    }
    read = exportedParser(module);
  } else if (typeof io.readDatabaseRuntimeConfig === 'function') {
    read = io.readDatabaseRuntimeConfig;
  } else {
    read = await loadReadDatabaseRuntimeConfig(io);
  }
  if (typeof read !== 'function') throw new Error('tls-config-parser-unavailable');

  const options = { isProduction: true, component: 'migrate', allowEmbedded: false };
  const cleanEnv = {
    DATABASE_URL: PREFLIGHT_DUMMY_URL,
    DATABASE_TLS_MODE: 'verify-full',
    NODE_ENV: 'production',
    DATABASE_APPLICATION_NAME: 'nuni-288-preflight',
    DATABASE_POOL_MAX: '1',
    DATABASE_CONNECTION_TIMEOUT_MS: '5000',
    DATABASE_STATEMENT_TIMEOUT_MS: '60000',
    DATABASE_QUERY_TIMEOUT_MS: '70000',
    DATABASE_IDLE_IN_TRANSACTION_TIMEOUT_MS: '90000',
  };

  let accepted;
  try {
    accepted = read(cleanEnv, options);
  } catch {
    throw new Error('tls-config-rejected');
  }
  if (!accepted || accepted.tlsMode !== 'verify-full') {
    throw new Error('tls-not-enforced');
  }
  if (accepted.pool?.ssl?.rejectUnauthorized !== true) {
    throw new Error('tls-not-enforced');
  }

  let sslmodeRejected = false;
  try {
    read({
      ...cleanEnv,
      DATABASE_URL: `${PREFLIGHT_DUMMY_URL}?sslmode=require&channel_binding=require`,
    }, options);
  } catch {
    sslmodeRejected = true;
  }
  if (!sslmodeRejected) throw new Error('tls-config-accepted-sslmode');

  let disableRejected = false;
  try {
    read({ ...cleanEnv, DATABASE_TLS_MODE: 'disable' }, options);
  } catch {
    disableRejected = true;
  }
  if (!disableRejected) throw new Error('tls-not-enforced');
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
  const preflightTls = argv.includes(PREFLIGHT_TLS_FLAG);
  const emitExit = flag !== PROBE_ROOT_FLAG && flag !== PRINT_DROPPED_IDENTITY_FLAG;
  try {
    const getuid = io.getuid ?? (() => process.getuid());
    if (flag === PRINT_DROPPED_IDENTITY_FLAG) {
      assertDroppedPrivileges(io);
      console.log(formatIdentity('dropped', io));
      if (preflightTls) {
        await runTlsPreflight(io);
        console.log('probe.tls-config ok');
      }
      code = 0;
    } else if (getuid() !== 0) {
      throw new Error('launcher-not-root');
    } else if (flag === PROBE_ROOT_FLAG) {
      console.log(formatIdentity('root', io));
      const launcherPath = io.launcherPath ?? LAUNCHER_PATH;
      const result = dropAndExec(
        [launcherPath, PRINT_DROPPED_IDENTITY_FLAG, PREFLIGHT_TLS_FLAG],
        io,
      );
      code = result.status;
      // Child already logged its inner safe reason (tls-config-*, privilege-drop-failed).
      // Do not re-wrap a successful drop's non-zero exit as privilege-drop-failed.
    } else {
      protectPreloads(io);
      // Dynamic import: probe-root / --print-dropped-identity file-local only this
      // launcher. A static import of inject-owner-url.mjs would throw
      // ERR_MODULE_NOT_FOUND on the candidate image before probe.root/probe.dropped.
      const inject = await import('./inject-owner-url.mjs');
      const resolve = io.resolveOwnerUrl ?? inject.resolveOwnerUrl;
      const url = await resolve(io);
      const secretPaths = io.secretPaths ?? SECRET_PATHS;
      sealSecretFiles(secretPaths, io);
      const childEnv = inject.ownerChildEnv(io.env ?? process.env, url);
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
