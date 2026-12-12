/**
 * Root-only 288 migrate launcher. Fly init chowns --file-local files to the
 * image user (node / 1000:1000). This process must start as root, copy the
 * owner/session preloads into a root-owned dir, chmod 0444, then drop to node
 * before fly-migrate-288.mjs. Serving never imports this file.
 */
import { accessSync, chmodSync, chownSync, constants, copyFileSync, mkdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

export const SOURCE_OWNER = '/opt/release/verify-288-owner.mjs';
export const SOURCE_VERIFIER = '/opt/release/verify-migration-session.mjs';
export const PROTECTED_DIR = '/opt/release/root-readonly';
export const PROTECTED_OWNER = `${PROTECTED_DIR}/verify-288-owner.mjs`;
export const PROTECTED_VERIFIER = `${PROTECTED_DIR}/verify-migration-session.mjs`;
export const NODE_UID = 1000;
export const NODE_GID = 1000;
export const DEFAULT_CHILD = [
  '/opt/release/inject-owner-url.mjs',
  '/opt/release/fly-migrate-288.mjs',
];

const SAFE_REASONS = new Set([
  'launcher-not-root',
  'preload-protect-failed',
  'privilege-drop-failed',
  'precondition-failed',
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

export function dropAndExec(argv, {
  which = resolveBinary,
  spawn = spawnSync,
  execPath = process.execPath,
  setuid = (uid) => process.setuid(uid),
  setgid = (gid) => process.setgid(gid),
  setgroups = (gids) => process.setgroups?.(gids),
  getuid = () => process.getuid(),
  cwd = '/app',
  env = process.env,
} = {}) {
  const spawnOpts = { cwd, stdio: 'inherit', env };
  const setpriv = which('setpriv');
  if (setpriv) {
    return spawn(setpriv, [
      `--reuid=${NODE_UID}`,
      `--regid=${NODE_GID}`,
      '--clear-groups',
      '--no-new-privs',
      execPath,
      ...argv,
    ], spawnOpts);
  }
  const suexec = which('su-exec');
  if (suexec) {
    return spawn(suexec, [`${NODE_UID}:${NODE_GID}`, execPath, ...argv], spawnOpts);
  }
  if (typeof setgroups === 'function') {
    try { setgroups([]); } catch { /* best-effort */ }
  }
  setgid(NODE_GID);
  setuid(NODE_UID);
  if (getuid() !== NODE_UID) throw new Error('privilege-drop-failed');
  return spawn(execPath, argv, spawnOpts);
}

export function main(argv = process.argv.slice(2), io = {}) {
  let code = 1;
  try {
    const getuid = io.getuid ?? (() => process.getuid());
    if (getuid() !== 0) throw new Error('launcher-not-root');
    protectPreloads(io);
    const child = argv.length ? argv : DEFAULT_CHILD;
    const result = dropAndExec(child, io);
    code = Number.isInteger(result.status) ? result.status : 1;
  } catch (error) {
    logEvent('migration.job.precondition_failed', { reason: reasonCode(error) });
    code = 1;
  }
  console.log(JSON.stringify({ event: 'migration.job.exit', code }));
  return code;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  process.exitCode = main();
}
