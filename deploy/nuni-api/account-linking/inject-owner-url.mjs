/**
 * One-off helper: put a neondb_owner URL into MIGRATION_DATABASE_URL without
 * fly secrets set/deploy, argv, or logs.
 *
 * Sources (first match):
 *   /opt/release/owner-database-url          — URI file injected via --file-local
 *   /opt/release/neon-api-token
 *     + /opt/release/neon-owner-request.json — fetch connection_uri from Neon
 *
 * Inherited app MIGRATION_DATABASE_URL is nuni_migrator and is ignored.
 * Never prints the URI or token.
 */
import { existsSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import https from 'node:https';
import { pathToFileURL } from 'node:url';

export const OWNER_URL_PATH = '/opt/release/owner-database-url';
export const TOKEN_PATH = '/opt/release/neon-api-token';
export const REQUEST_PATH = '/opt/release/neon-owner-request.json';
export const ALLOWED_HOST = 'console.neon.tech';
export const REQUIRED_ROLE = 'neondb_owner';
export const FETCH_TIMEOUT_MS = 15_000;

function redact(value) {
  return String(value)
    .replace(/[A-Za-z][A-Za-z0-9+.-]*:\/\/[^\s'"]+/g, '[redacted]')
    .replace(/postgres(?:ql)?:\/\/[^\s'"]+/gi, '[redacted]');
}

function logEvent(event, fields = {}) {
  console.log(JSON.stringify({ event, ...fields }));
}

export function readOwnerUrlFile(path, readFile = readFileSync) {
  const raw = readFile(path, 'utf8');
  const url = String(raw).split(/\r?\n/).map((line) => line.trim()).find(Boolean) ?? '';
  if (!/^postgres(?:ql)?:\/\//i.test(url)) throw new Error('owner-url-invalid');
  if (/-pooler/i.test(url)) throw new Error('owner-url-must-be-direct');
  return url;
}

export function parseOwnerRequest(text) {
  const spec = JSON.parse(text);
  if (!spec || typeof spec !== 'object' || Array.isArray(spec)) throw new Error('owner-request-invalid');
  for (const key of ['uri', 'url', 'password', 'token', 'connectionString', 'apiKey']) {
    if (key in spec) throw new Error('owner-request-must-not-contain-secrets');
  }
  if (spec.roleName !== REQUIRED_ROLE) throw new Error('owner-request-role');
  if (spec.pooled === true) throw new Error('owner-request-must-not-be-pooled');
  if (!spec.projectId || !spec.branchId || !spec.databaseName) throw new Error('owner-request-incomplete');
  const host = spec.host || ALLOWED_HOST;
  if (host !== ALLOWED_HOST) throw new Error('owner-request-host');
  return {
    host,
    projectId: String(spec.projectId),
    branchId: String(spec.branchId),
    databaseName: String(spec.databaseName),
    roleName: REQUIRED_ROLE,
    pooled: false,
  };
}

export function defaultFetch({
  host, path, token, timeoutMs = FETCH_TIMEOUT_MS, requestImpl = https.request,
}) {
  return new Promise((resolve, reject) => {
    const request = requestImpl({
      hostname: host,
      path,
      method: 'GET',
      timeout: timeoutMs,
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/json',
      },
    }, (response) => {
      const chunks = [];
      response.on('data', (chunk) => chunks.push(chunk));
      response.on('end', () => {
        if (response.statusCode < 200 || response.statusCode >= 300) {
          reject(new Error('neon-connection-uri-failed'));
          return;
        }
        try {
          resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'));
        } catch {
          reject(new Error('neon-connection-uri-failed'));
        }
      });
    });
    request.on('timeout', () => {
      request.destroy();
      reject(new Error('neon-connection-uri-timeout'));
    });
    request.on('error', () => reject(new Error('neon-connection-uri-failed')));
    request.end();
  });
}

export async function fetchOwnerUri(spec, token, fetchImpl = defaultFetch) {
  const params = new URLSearchParams({
    branch_id: spec.branchId,
    role_name: spec.roleName,
    database_name: spec.databaseName,
    pooled: 'false',
  });
  const path = `/api/v2/projects/${encodeURIComponent(spec.projectId)}/connection_uri?${params}`;
  const body = await fetchImpl({ host: spec.host, path, token });
  const uri = body?.uri || body?.connection_uri;
  if (typeof uri !== 'string' || !/^postgres(?:ql)?:\/\//i.test(uri)) throw new Error('neon-uri-missing');
  if (/-pooler/i.test(uri)) throw new Error('owner-url-must-be-direct');
  return uri;
}

export async function resolveOwnerUrl({
  exists = existsSync,
  readFile = readFileSync,
  fetchImpl = defaultFetch,
  paths = {},
} = {}) {
  const urlPath = paths.url || OWNER_URL_PATH;
  const tokenPath = paths.token || TOKEN_PATH;
  const requestPath = paths.request || REQUEST_PATH;
  if (exists(urlPath)) return readOwnerUrlFile(urlPath, readFile);
  if (exists(tokenPath) && exists(requestPath)) {
    const token = String(readFile(tokenPath, 'utf8')).split(/\r?\n/).map((line) => line.trim()).find(Boolean) ?? '';
    if (!token) throw new Error('neon-token-missing');
    const spec = parseOwnerRequest(readFile(requestPath, 'utf8'));
    return fetchOwnerUri(spec, token, fetchImpl);
  }
  throw new Error('owner-url-missing');
}

export async function main(argv = process.argv.slice(2), io = {}, spawn = spawnSync) {
  let code = 1;
  try {
    if (!argv.length) throw new Error('inject-child-required');
    const url = await resolveOwnerUrl(io);
    const env = { ...process.env, MIGRATION_DATABASE_URL: url };
    delete env.DATABASE_URL;
    const result = spawn(process.execPath, argv, { cwd: '/app', stdio: 'inherit', env });
    code = Number.isInteger(result.status) ? result.status : 1;
  } catch (error) {
    logEvent('owner.url.failed', { code: redact(error instanceof Error ? error.message : 'owner-url-failed') });
    code = 1;
  }
  return code;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main().then((code) => {
    process.exitCode = code;
  });
}
