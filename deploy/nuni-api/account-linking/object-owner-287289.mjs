/**
 * Box-side helper for migrate287289. 287 and 289 only ALTER
 * public.platform_assistant_permissions (ADD COLUMN). That table and the
 * 281–285 objects were created by nuni_migrator, so neondb_owner gets
 * 42501 unless the transaction SET LOCAL ROLE to the table owner.
 *
 * Objects 287 / 289 touch:
 *   ALTER  public.platform_assistant_permissions  (table; 283)
 *   INSERT public.schema_migrations               (manifest row; neondb_owner)
 *   CREATE none — ADD COLUMN is metadata on the same table
 *
 * Login stays neondb_owner. migrate287289 --confirm may GRANT nuni_migrator
 * TO neondb_owner when pg_has_role(neondb_owner, nuni_migrator, 'MEMBER') is
 * false. No password, attribute, or other-role change. GRANT runs inside the
 * same transaction as 287/289 DDL. BEGIN itself issues no extra statements
 * (SET TRANSACTION ISOLATION LEVEL must remain the runner's next command).
 * After the runner's isolation, search-path, advisory-lock, control-table
 * and checksum queries, the first ALTER TABLE verifies 286 is absent and
 * the pinned checksums, then GRANTs if needed, then SET LOCAL ROLE.
 * RESET ROLE runs before the schema_migrations insert. ROLLBACK undoes
 * GRANT, DDL and INSERT. Per-client WeakMap state; two Clients do not
 * share inTransaction / roleSet / grantEnsured.
 *
 * --import as a preload intercepts BEGIN / DDL / INSERT inside dist/migrate.js.
 * readonly-290.mjs imports inspectObjectOwners only (no GRANT, no SET ROLE).
 */
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';

export const EXPECTED_LOGIN_ROLE = 'neondb_owner';
export const EXPECTED_OBJECT_OWNER = 'nuni_migrator';
export const ALTER_TABLES = Object.freeze(['platform_assistant_permissions']);
export const MANIFEST_TABLE = 'schema_migrations';
export const TARGET_RELNAMES = Object.freeze([...ALTER_TABLES, MANIFEST_TABLE]);
export const SET_LOCAL_ROLE_SQL = 'SET LOCAL ROLE nuni_migrator';
export const RESET_ROLE_SQL = 'RESET ROLE';
export const GRANT_MIGRATOR_SQL = 'GRANT nuni_migrator TO neondb_owner';
export const ASSIGNMENT_MIGRATION_ID = '287_platform_assistant_assignment_permission';
export const ASSIGNMENT_MIGRATION_CHECKSUM =
  'b3b2b66d013df5a5a988032fafd45b1823bc41c75e03a6b05abc83c2cec85aaf';
export const TRONCLASS_PERMISSION_ID = '289_platform_assistant_tronclass_permission';
export const TRONCLASS_PERMISSION_CHECKSUM =
  'dfdbf4c62063e5ab77f3f7c112b83593f3a5a120b13278df54c2ededd7e96a75';
export const IMAGE_MIGRATIONS_DIR = '/app/apps/api/dist/migrations';
export const PINNED_MIGRATIONS = Object.freeze([
  Object.freeze({
    id: ASSIGNMENT_MIGRATION_ID,
    checksum: ASSIGNMENT_MIGRATION_CHECKSUM,
    mismatch: 'image-287-checksum-mismatch',
    unreported: '287-checksum-unreported',
  }),
  Object.freeze({
    id: TRONCLASS_PERMISSION_ID,
    checksum: TRONCLASS_PERMISSION_CHECKSUM,
    mismatch: 'image-289-checksum-mismatch',
    unreported: '289-checksum-unreported',
  }),
]);

export const OBJECT_OWNER_SQL = `
-- nuni-287289-pg-class-owner
SELECT n.nspname AS schema,
       c.relname AS name,
       CASE c.relkind
         WHEN 'r' THEN 'table'
         WHEN 'p' THEN 'partitioned_table'
         ELSE c.relkind::text
       END AS kind,
       pg_get_userbyid(c.relowner) AS owner
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
 WHERE n.nspname = 'public'
   AND c.relkind IN ('r', 'p')
   AND c.relname = ANY($1::text[])
 ORDER BY c.relname
`;

export const ROLE_SETTABLE_SQL = `
-- nuni-287289-role-settable
SELECT session_user AS session_user,
       current_user AS current_user,
       pg_has_role(session_user, $1::name, 'SET') AS can_set_role,
       pg_has_role(session_user, $1::name, 'MEMBER') AS is_member,
       EXISTS (
         SELECT 1
           FROM pg_auth_members m
           JOIN pg_roles r ON r.oid = m.roleid
          WHERE r.rolname = $1
            AND pg_has_role(session_user, m.member, 'MEMBER')
       ) AS auth_member
`;

export const MIGRATOR_MEMBERSHIP_SQL = `
-- nuni-287289-migrator-membership
SELECT pg_has_role('neondb_owner'::name, 'nuni_migrator'::name, 'MEMBER') AS is_member
`;

export const MANIFEST_INSERT_SQL = `
-- nuni-287289-manifest-privilege
SELECT has_table_privilege($1::name, 'public.schema_migrations', $2) AS can_insert
`;

export const PINNED_MIGRATIONS_SQL = `
-- nuni-287289-pinned-migrations
SELECT id, checksum FROM public.schema_migrations ORDER BY id
`;

function sqlTextFromQueryArgs(args) {
  const first = args[0];
  if (typeof first === 'string') return first;
  if (first && typeof first === 'object' && typeof first.text === 'string') return first.text;
  return null;
}

function isBegin(sql) {
  if (typeof sql !== 'string') return false;
  return sql.trim().replace(/;+\s*$/u, '').trim().toUpperCase() === 'BEGIN';
}

function isManifestInsert(sql) {
  if (typeof sql !== 'string') return false;
  return /\bINSERT\s+INTO\b/i.test(sql) && /schema_migrations/i.test(sql);
}

function transactionEndKind(sql) {
  if (typeof sql !== 'string') return null;
  const text = sql.trim().replace(/;+\s*$/u, '').trim().toUpperCase();
  if (text === 'COMMIT' || text === 'COMMIT TRANSACTION' || text === 'COMMIT WORK') {
    return 'commit';
  }
  if (
    text === 'ROLLBACK'
    || text === 'ABORT'
    || text === 'ROLLBACK TRANSACTION'
    || text === 'ROLLBACK WORK'
  ) {
    return 'rollback';
  }
  return null;
}

function looksLikeDdl(sql) {
  if (typeof sql !== 'string') return false;
  return /\bALTER\s+TABLE\b/i.test(sql);
}

function asBoolean(value) {
  return value === true || value === 't' || value === 'true';
}

function objectRow(row) {
  if (!row || typeof row !== 'object') return null;
  const name = typeof row.name === 'string' ? row.name : null;
  const owner = typeof row.owner === 'string' ? row.owner : null;
  if (!name) return null;
  return {
    schema: typeof row.schema === 'string' ? row.schema : 'public',
    name,
    kind: typeof row.kind === 'string' ? row.kind : 'table',
    owner,
  };
}

function logSafe(event, fields = {}) {
  const payload = JSON.stringify({ event, ...fields });
  if (/:\/\//.test(payload) || /postgres(?:ql)?:\/\//i.test(payload)) {
    throw new Error('record-leaked-url');
  }
  console.log(payload);
}

export function objectOwnerGate(inspection) {
  if (!inspection || !Array.isArray(inspection.objects)) {
    return 'object-owner-unreported';
  }
  const byName = new Map(inspection.objects.map((row) => [row.name, row]));
  const alter = ALTER_TABLES.map((name) => byName.get(name));
  if (alter.some((row) => !row || !row.owner)) return 'object-missing';
  if (alter.some((row) => row.owner !== EXPECTED_OBJECT_OWNER)) {
    return 'object-owner-mismatch';
  }
  const manifest = byName.get(MANIFEST_TABLE);
  if (!manifest || !manifest.owner) return 'object-missing';
  if (inspection.settable !== true) return 'owner-role-not-settable';
  if (
    manifest.owner !== EXPECTED_OBJECT_OWNER
    && manifest.owner !== EXPECTED_LOGIN_ROLE
    && inspection.manifestInsertHeld !== true
  ) {
    return 'schema-migrations-insert-not-held';
  }
  return null;
}

export function publicInspection(inspection) {
  const gate = inspection && Object.hasOwn(inspection, 'gate')
    ? inspection.gate
    : 'object-owner-unreported';
  return {
    objects: Array.isArray(inspection?.objects) ? inspection.objects : [],
    objectOwnerRole: inspection?.objectOwnerRole ?? null,
    objectOwnerSettable: inspection?.settable === true,
    objectOwnerMember: inspection?.isMember === true,
    sessionUser: inspection?.sessionUser ?? null,
    manifestOwner: inspection?.manifestOwner ?? null,
    manifestInsertHeld: inspection?.manifestInsertHeld === true,
    gate,
  };
}

export async function inspectObjectOwners(query) {
  const listed = await query(OBJECT_OWNER_SQL, [TARGET_RELNAMES]);
  const objects = (listed?.rows ?? []).map(objectRow).filter(Boolean);
  const byName = new Map(objects.map((row) => [row.name, row]));
  const alterOwners = [...new Set(
    ALTER_TABLES.map((name) => byName.get(name)?.owner).filter(Boolean),
  )];
  const objectOwnerRole = alterOwners.length === 1 ? alterOwners[0] : null;
  const manifestOwner = byName.get(MANIFEST_TABLE)?.owner ?? null;

  let sessionUser = null;
  let settable = false;
  let isMember = false;
  let authMember = false;
  if (objectOwnerRole === EXPECTED_OBJECT_OWNER) {
    try {
      const role = await query(ROLE_SETTABLE_SQL, [EXPECTED_OBJECT_OWNER]);
      const row = role?.rows?.[0] ?? {};
      sessionUser = typeof row.session_user === 'string' ? row.session_user : null;
      settable = asBoolean(row.can_set_role);
      isMember = asBoolean(row.is_member);
      authMember = asBoolean(row.auth_member);
      if (!settable && !(isMember && authMember)) {
        settable = false;
      }
    } catch {
      settable = false;
    }
  }

  let manifestInsertHeld = false;
  try {
    const insert = await query(MANIFEST_INSERT_SQL, [EXPECTED_OBJECT_OWNER, 'INSERT']);
    manifestInsertHeld = asBoolean(insert?.rows?.[0]?.can_insert);
  } catch {
    manifestInsertHeld = false;
  }

  const inspection = {
    objects,
    objectOwnerRole,
    settable,
    isMember,
    authMember,
    sessionUser,
    manifestOwner,
    manifestInsertHeld,
  };
  inspection.gate = objectOwnerGate(inspection);
  return inspection;
}

export async function probeNuniMigratorMembership(query) {
  return ensureNuniMigratorGrant(query, { apply: false });
}

export async function ensureNuniMigratorGrant(query, { apply = false } = {}) {
  const probed = await query(MIGRATOR_MEMBERSHIP_SQL);
  const member = asBoolean(probed?.rows?.[0]?.is_member);
  if (member) {
    logSafe(apply ? 'migration.287289.migrator_grant' : 'migration.287289.migrator_grant_probe', {
      member: true,
      granted: false,
    });
    return { member: true, granted: false };
  }
  if (!apply) {
    logSafe('migration.287289.migrator_grant_probe', {
      member: false,
      granted: false,
    });
    return { member: false, granted: false };
  }
  await query(GRANT_MIGRATOR_SQL);
  logSafe('migration.287289.migrator_grant', {
    member: true,
    granted: true,
  });
  return { member: true, granted: true };
}

function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

function migrationFileNames(migrationsDir, readdir) {
  try {
    return [...readdir(migrationsDir)].map((name) => String(name));
  } catch {
    return [];
  }
}

function includes286Id(value) {
  return typeof value === 'string' && value.startsWith('286_');
}

export async function verifyPinned287289(query, {
  readFile = readFileSync,
  readdir = readdirSync,
  migrationsDir = IMAGE_MIGRATIONS_DIR,
} = {}) {
  const recorded = await query(PINNED_MIGRATIONS_SQL);
  const rows = Array.isArray(recorded?.rows) ? recorded.rows : [];
  if (rows.some((row) => includes286Id(row?.id))) {
    throw new Error('includes-286');
  }
  const names = migrationFileNames(migrationsDir, readdir);
  if (names.some((name) => /^286_[A-Za-z0-9_]+\.sql$/u.test(name))) {
    throw new Error('includes-286');
  }
  for (const pin of PINNED_MIGRATIONS) {
    let bytes;
    try {
      bytes = readFile(join(migrationsDir, `${pin.id}.sql`));
    } catch {
      throw new Error(pin.unreported);
    }
    const checksum = sha256(bytes);
    if (checksum !== pin.checksum) {
      throw new Error(pin.mismatch);
    }
  }
}

export async function applySetLocalObjectOwner(query) {
  const inspection = await inspectObjectOwners(query);
  const gate = inspection.gate;
  if (gate) {
    logSafe('migration.287289.object_owner_refused', publicInspection(inspection));
    throw new Error(gate);
  }
  try {
    await query(SET_LOCAL_ROLE_SQL);
  } catch {
    throw new Error('owner-role-not-settable');
  }
  const after = await query('SELECT current_user AS role');
  const role = after?.rows?.[0]?.role;
  if (role !== EXPECTED_OBJECT_OWNER) {
    throw new Error('owner-role-not-settable');
  }
  logSafe('migration.287289.object_owner_role', {
    ...publicInspection(inspection),
    currentUser: role,
  });
  return inspection;
}

function clientState(stateByClient, client) {
  if (client == null || (typeof client !== 'object' && typeof client !== 'function')) {
    throw new Error('object-owner-client-required');
  }
  let state = stateByClient.get(client);
  if (!state) {
    state = {
      inTransaction: false,
      roleSet: false,
      grantEnsured: false,
      grantInThisTx: false,
      pinsVerified: false,
    };
    stateByClient.set(client, state);
  }
  return state;
}

export function interceptClientQuery(originalQuery, options = {}) {
  const applyGrant = options.applyGrant !== false;
  const verifyPins = options.verifyPins !== false;
  const readFile = options.readFile ?? readFileSync;
  const readdir = options.readdir ?? readdirSync;
  const migrationsDir = options.migrationsDir ?? IMAGE_MIGRATIONS_DIR;
  const stateByClient = new WeakMap();

  return function (...args) {
    const sql = sqlTextFromQueryArgs(args);
    const bound = (text, params) => originalQuery.call(this, text, params);
    const state = clientState(stateByClient, this);

    if (isBegin(sql)) {
      return Promise.resolve().then(async () => {
        const result = originalQuery.apply(this, args);
        if (!result || typeof result.then !== 'function') {
          throw new Error('object-owner-unreported');
        }
        const value = await result;
        state.inTransaction = true;
        state.roleSet = false;
        state.grantInThisTx = false;
        state.pinsVerified = false;
        return value;
      });
    }

    const end = transactionEndKind(sql);
    if (end) {
      if (end === 'rollback' && state.grantInThisTx) {
        state.grantEnsured = false;
      }
      state.inTransaction = false;
      state.roleSet = false;
      state.grantInThisTx = false;
      state.pinsVerified = false;
      return originalQuery.apply(this, args);
    }

    if (isManifestInsert(sql)) {
      return Promise.resolve().then(async () => {
        if (state.roleSet) {
          await originalQuery.call(this, RESET_ROLE_SQL);
          state.roleSet = false;
        }
        return originalQuery.apply(this, args);
      });
    }

    if (state.inTransaction && looksLikeDdl(sql)) {
      return Promise.resolve().then(async () => {
        if (verifyPins && !state.pinsVerified) {
          await verifyPinned287289(bound, { readFile, readdir, migrationsDir });
          state.pinsVerified = true;
        }
        if (applyGrant && !state.grantEnsured) {
          const grant = await ensureNuniMigratorGrant(bound, { apply: true });
          state.grantEnsured = true;
          state.grantInThisTx = grant.granted === true;
        }
        if (!state.roleSet) {
          await applySetLocalObjectOwner(bound);
          state.roleSet = true;
        }
        return originalQuery.apply(this, args);
      });
    }

    // Isolation, search_path, advisory lock, control-table and checksum
    // queries run after BEGIN and must not drop the pending owner switch.
    return originalQuery.apply(this, args);
  };
}

function installOnPgClient() {
  const require = createRequire(resolve('apps/api/dist/migrate.js'));
  const { Client } = require('pg');
  Client.prototype.query = interceptClientQuery(Client.prototype.query);
}

function importedAsPreload() {
  return process.execArgv.some((arg, index, argv) => (
    (arg === '--import' && String(argv[index + 1] ?? '').includes('object-owner-287289'))
    || (arg.startsWith('--import=') && arg.includes('object-owner-287289'))
  ));
}

try {
  if (importedAsPreload()) installOnPgClient();
} catch (error) {
  if (importedAsPreload()) throw error;
}
