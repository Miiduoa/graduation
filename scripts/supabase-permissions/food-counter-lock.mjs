#!/usr/bin/env node
// Two PostgreSQL sessions: one holds food_counter_lock_account, the other must
// fail pg_try_advisory_xact_lock on the same key and succeed on a different account.
import { spawn, spawnSync } from 'node:child_process';
import { cleanEnvironment, psqlBinary } from './harness.mjs';

const url = process.env.CAMPUS_TEST_DATABASE_URL;
if (!url) throw new Error('Set CAMPUS_TEST_DATABASE_URL to the disposable test database');

const held = 'pa_33333333-3333-3333-3333-333333333333';
const other = 'pa_44444444-4444-4444-4444-444444444444';
const args = [
  '-X', '--no-password', '--set', 'ON_ERROR_STOP=1', '--quiet', '--tuples-only', '--no-align', '--dbname', url,
];
const env = cleanEnvironment();

function tryLock(account) {
  const result = spawnSync(
    psqlBinary,
    args,
    {
      env,
      encoding: 'utf8',
      input: `select pg_try_advisory_xact_lock(hashtext('food_counter_account:' || '${account}'));\n`,
    },
  );
  if (result.status !== 0) {
    throw new Error(`probe failed: ${result.stderr || result.stdout || result.status}`);
  }
  return result.stdout.trim();
}

const holder = spawn(
  psqlBinary,
  ['-X', '--no-password', '--set', 'ON_ERROR_STOP=1', '--dbname', url],
  { env, stdio: ['pipe', 'pipe', 'pipe'] },
);
let stdout = '';
let stderr = '';
holder.stdout.on('data', (chunk) => {
  stdout += chunk.toString();
});
holder.stderr.on('data', (chunk) => {
  stderr += chunk.toString();
});

await new Promise((resolve, reject) => {
  const timer = setTimeout(() => {
    holder.kill('SIGTERM');
    reject(new Error(`account lock holder did not start: ${stderr || stdout}`));
  }, 8_000);
  holder.stdout.on('data', () => {
    if (stdout.includes('locked')) {
      clearTimeout(timer);
      resolve();
    }
  });
  holder.on('exit', (code) => {
    if (!stdout.includes('locked')) {
      clearTimeout(timer);
      reject(new Error(`account lock holder exited ${code}: ${stderr || stdout}`));
    }
  });
  holder.stdin.write(
    `begin;\nselect public.food_counter_lock_account('${held}');\n\\echo locked\nselect pg_sleep(30);\nrollback;\n`,
  );
  holder.stdin.end();
});

try {
  const same = tryLock(held);
  const different = tryLock(other);
  if (same !== 'f') throw new Error(`second session must not take the same account lock, got ${same}`);
  if (different !== 't') throw new Error(`second session must lock a different account, got ${different}`);
} finally {
  holder.kill('SIGTERM');
}

console.log('food counter account lock: two-session exclusion passed');
