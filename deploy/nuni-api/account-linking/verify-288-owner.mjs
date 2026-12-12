// Preload for the 288 one-off: refuse unless the migrator session is neondb_owner.
// nuni_migrator is not the owner of platform_account_credentials (285 run logs).
import { createRequire } from 'node:module';
import { resolve } from 'node:path';

const require = createRequire(resolve('apps/api/dist/migrate.js'));
const { Client } = require('pg');
const originalQuery = Client.prototype.query;
const checked = new WeakSet();
const REQUIRED_ROLE = 'neondb_owner';
const FORBIDDEN_ROLE = 'nuni_migrator';

Client.prototype.query = function (...args) {
  const result = originalQuery.apply(this, args);
  if (typeof args[0] !== 'string' || args[0].trim().toUpperCase() !== 'BEGIN' || checked.has(this)) {
    return result;
  }
  return result.then(async (value) => {
    const { rows } = await originalQuery.call(this, 'SELECT current_user AS role');
    const role = rows[0]?.role;
    if (role === FORBIDDEN_ROLE) throw new Error('288-must-not-run-as-nuni_migrator');
    if (role !== REQUIRED_ROLE) throw new Error('288-owner-required');
    checked.add(this);
    console.log(JSON.stringify({ event: 'migration.288.owner_verified', role }));
    return value;
  });
};
