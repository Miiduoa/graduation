export function readDatabaseRuntimeConfig(environment, options) {
  const url = environment.DATABASE_URL?.trim();
  if (!url) throw new Error('DATABASE_URL is required');
  const parsed = new URL(url);
  if (parsed.searchParams.has('sslmode')) {
    throw new Error('DATABASE_URL must not set sslmode; use the dedicated DATABASE_TLS_* settings');
  }
  if (parsed.search) {
    throw new Error('DATABASE_URL must not contain query parameters; use the bounded DATABASE_* settings');
  }
  const configuredTlsMode = environment.DATABASE_TLS_MODE?.trim();
  if (configuredTlsMode !== undefined && configuredTlsMode !== 'verify-full' && configuredTlsMode !== 'disable') {
    throw new Error('DATABASE_TLS_MODE must be verify-full or disable');
  }
  const tlsMode = configuredTlsMode ?? (options.isProduction ? 'verify-full' : 'disable');
  if (options.isProduction && tlsMode === 'disable') {
    throw new Error('Production TLS may be disabled only for an explicitly trusted loopback database sidecar');
  }
  return {
    kind: 'postgres',
    url,
    tlsMode,
    pool: {
      ssl: tlsMode === 'verify-full' ? { rejectUnauthorized: true } : false,
    },
  };
}
