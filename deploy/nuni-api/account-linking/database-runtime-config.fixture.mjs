/**
 * Fixture of apps/api/src/database-runtime-config.ts TLS/URL rules
 * (nuni-prod production parser). Used by 288 tests and probe-root preflight
 * doubles. Not packaged into the API image.
 */
const postgresProtocols = new Set(['postgres:', 'postgresql:']);
const loopbackHosts = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);
const forbiddenTlsParameters = ['sslmode', 'sslcert', 'sslkey', 'sslrootcert', 'sslpassword'];
const forbiddenProductionPgEnvironment = [
  'PGAPPNAME',
  'PGCONNECT_TIMEOUT',
  'PGOPTIONS',
  'PGSSLCERT',
  'PGSSLKEY',
  'PGSSLMODE',
  'PGSSLNEGOTIATION',
  'PGSSLROOTCERT',
];
const safeSchemaName = /^[a-z_][a-z0-9_]{0,62}$/u;

export function validateDatabaseSchemaName(value) {
  const schemaName = value.trim();
  if (!safeSchemaName.test(schemaName)
    || schemaName.startsWith('pg_')
    || schemaName === 'information_schema') {
    throw new Error(
      'DATABASE_SCHEMA_NAME must be a lower-case PostgreSQL identifier, at most 63 characters, and not select a system schema',
    );
  }
  return schemaName;
}

export function readDatabaseSchemaName(environment) {
  return validateDatabaseSchemaName(environment.DATABASE_SCHEMA_NAME?.trim() || 'public');
}

export function readDatabaseRuntimeConfig(environment, options) {
  const url = environment.DATABASE_URL?.trim() || options.defaultUrl;
  if (!url) throw new Error('DATABASE_URL is required');
  const configuredSchemaName = environment.DATABASE_SCHEMA_NAME?.trim();
  const schemaName = readDatabaseSchemaName(environment);
  const schemaIdentity = configuredSchemaName ? { schemaName } : {};

  const parsedUrl = parsePostgresUrl(url);
  if (options.isProduction) {
    if (!parsedUrl.username || parsedUrl.pathname.length <= 1) {
      throw new Error('Production DATABASE_URL must name a database user and database');
    }
    const conflictingVariable = forbiddenProductionPgEnvironment.find((name) => environment[name] !== undefined);
    if (conflictingVariable) {
      throw new Error(`${conflictingVariable} is forbidden in production; use the bounded DATABASE_* settings`);
    }
  }
  for (const parameter of forbiddenTlsParameters) {
    if (parsedUrl.searchParams.has(parameter)) {
      throw new Error(`DATABASE_URL must not set ${parameter}; use the dedicated DATABASE_TLS_* settings`);
    }
  }
  if (parsedUrl.search) {
    throw new Error('DATABASE_URL must not contain query parameters; use the bounded DATABASE_* settings');
  }
  if (parsedUrl.hash) throw new Error('DATABASE_URL must not contain a fragment');

  const configuredTlsMode = environment.DATABASE_TLS_MODE?.trim();
  if (configuredTlsMode !== undefined && configuredTlsMode !== 'verify-full' && configuredTlsMode !== 'disable') {
    throw new Error('DATABASE_TLS_MODE must be verify-full or disable');
  }
  const tlsMode = configuredTlsMode ?? (options.isProduction ? 'verify-full' : 'disable');

  const trustedSidecar = readBoolean(environment, 'DATABASE_TRUSTED_SIDECAR', false);
  if (options.isProduction && tlsMode === 'disable') {
    if (!trustedSidecar || !loopbackHosts.has(parsedUrl.hostname)) {
      throw new Error(
        'Production TLS may be disabled only for an explicitly trusted loopback database sidecar',
      );
    }
  }
  if (trustedSidecar && !loopbackHosts.has(parsedUrl.hostname)) {
    throw new Error('DATABASE_TRUSTED_SIDECAR requires a loopback DATABASE_URL host');
  }
  if (trustedSidecar && tlsMode !== 'disable') {
    throw new Error('DATABASE_TRUSTED_SIDECAR is valid only when DATABASE_TLS_MODE=disable');
  }

  const applicationName = environment.DATABASE_APPLICATION_NAME?.trim() || `campus-${options.component}`;
  if (!/^[A-Za-z0-9._:-]{1,63}$/.test(applicationName)) {
    throw new Error('DATABASE_APPLICATION_NAME must use 1-63 safe identifier characters');
  }

  const ca = environment.DATABASE_CA_CERT?.replaceAll('\\n', '\n').trim();
  if (ca && (!ca.includes('-----BEGIN CERTIFICATE-----') || !ca.includes('-----END CERTIFICATE-----'))) {
    throw new Error('DATABASE_CA_CERT must contain a PEM certificate');
  }
  if (ca && tlsMode !== 'verify-full') {
    throw new Error('DATABASE_CA_CERT is valid only when DATABASE_TLS_MODE=verify-full');
  }

  const max = readInteger(environment, 'DATABASE_POOL_MAX', 12, 1, 100);
  const connectionTimeoutMillis = readInteger(environment, 'DATABASE_CONNECTION_TIMEOUT_MS', 5_000, 250, 60_000);
  const idleTimeoutMillis = readInteger(environment, 'DATABASE_IDLE_TIMEOUT_MS', 30_000, 1_000, 600_000);
  const queryTimeout = readInteger(environment, 'DATABASE_QUERY_TIMEOUT_MS', 20_000, 500, 300_000);
  const statementTimeout = readInteger(environment, 'DATABASE_STATEMENT_TIMEOUT_MS', 15_000, 500, 300_000);
  if (queryTimeout <= statementTimeout) {
    throw new Error('DATABASE_QUERY_TIMEOUT_MS must be greater than DATABASE_STATEMENT_TIMEOUT_MS');
  }
  const idleInTransactionTimeout = readInteger(
    environment,
    'DATABASE_IDLE_IN_TRANSACTION_TIMEOUT_MS',
    30_000,
    1_000,
    300_000,
  );
  const keepAliveInitialDelayMillis = readInteger(
    environment,
    'DATABASE_KEEPALIVE_INITIAL_DELAY_MS',
    10_000,
    0,
    60_000,
  );

  return {
    kind: 'postgres',
    url,
    ...schemaIdentity,
    applicationName,
    tlsMode: tlsMode === 'disable' && options.isProduction ? 'trusted-sidecar' : tlsMode,
    pool: {
      max,
      connectionTimeoutMillis,
      idleTimeoutMillis,
      query_timeout: queryTimeout,
      statement_timeout: statementTimeout,
      idle_in_transaction_session_timeout: idleInTransactionTimeout,
      keepAlive: true,
      keepAliveInitialDelayMillis,
      application_name: applicationName,
      ssl: tlsMode === 'verify-full'
        ? { rejectUnauthorized: true, ...(ca ? { ca } : {}) }
        : false,
    },
  };
}

function parsePostgresUrl(value) {
  try {
    const parsed = new URL(value);
    if (!postgresProtocols.has(parsed.protocol) || !parsed.hostname) throw new Error('invalid protocol or host');
    return parsed;
  } catch {
    throw new Error('DATABASE_URL is not a valid PostgreSQL URL');
  }
}

function readBoolean(environment, name, fallback) {
  const value = environment[name]?.trim().toLowerCase();
  if (value === undefined || value === '') return fallback;
  if (value === 'true') return true;
  if (value === 'false') return false;
  throw new Error(`${name} must be true or false`);
}

function readInteger(environment, name, fallback, minimum, maximum) {
  const value = environment[name];
  const parsed = value === undefined ? fallback : Number(value);
  if (!Number.isInteger(parsed) || parsed < minimum || parsed > maximum) {
    throw new Error(`${name} must be an integer between ${minimum} and ${maximum}`);
  }
  return parsed;
}
