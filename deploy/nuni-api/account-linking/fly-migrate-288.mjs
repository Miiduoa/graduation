import { accessSync, constants } from 'node:fs';
import { spawnSync } from 'node:child_process';

// 288 one-off only. Same path as composed/fly-migrate.mjs → dist/migrate.js,
// plus the owner preload. Serving never imports this file.
const owner = '/opt/release/verify-288-owner.mjs';
const verifier = '/opt/release/verify-migration-session.mjs';
let code = 1;
try {
  if (!process.env.MIGRATION_DATABASE_URL) throw new Error('migrator-not-configured');
  accessSync(owner, constants.R_OK);
  accessSync(verifier, constants.R_OK);
  let writable = false;
  try { accessSync(owner, constants.W_OK); writable = true; } catch { /* expected */ }
  try { accessSync(verifier, constants.W_OK); writable = true; } catch { /* expected */ }
  if (writable) throw new Error('verifier-is-writable');
  const result = spawnSync(process.execPath, [
    '--import', owner,
    '--import', verifier,
    '/app/apps/api/dist/migrate.js',
  ], {
    cwd: '/app', stdio: 'inherit',
    env: { ...process.env, DATABASE_URL: process.env.MIGRATION_DATABASE_URL },
  });
  code = Number.isInteger(result.status) ? result.status : 1;
} catch {
  console.error(JSON.stringify({ event: 'migration.job.precondition_failed' }));
}
console.log(JSON.stringify({ event: 'migration.job.exit', code }));
process.exitCode = code;
