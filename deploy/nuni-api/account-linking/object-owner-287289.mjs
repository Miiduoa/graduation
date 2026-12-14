/**
 * Box-side helper for migrate287289. 287 and 289 only ALTER
 * public.platform_assistant_permissions (ADD COLUMN). That table and the
 * 281–285 objects were created by nuni_migrator, so neondb_owner gets
 * 42501 unless the transaction SET LOCAL ROLE to the table owner.
 *
 * Objects 287 / 289 touch:
 *   ALTER  public.platform_assistant_permissions  (table; 283)
 *   INSERT public.schema_migrations               (manifest row)
 *   CREATE none — ADD COLUMN is metadata on the same table
 *
 * Login stays neondb_owner. SET LOCAL ROLE runs only after a read-only
 * check that the ALTER target is owned by nuni_migrator and
 * pg_has_role(session_user, owner, 'SET') is true (pg_auth_members
 * membership with SET). No GRANT / ALTER OWNER / ALTER ROLE.
 *
 * --import as a preload intercepts BEGIN inside dist/migrate.js.
 * readonly-290.mjs imports inspectObjectOwners only (no SET ROLE).
 */
import { createRequire } from 'node:module';
import { resolve } from 'node:path';

export const EXPECTED_LOGIN_ROLE = 'neondb_owner';
export const EXPECTED_OBJECT_OWNER = 'nuni_migrator';
export const ALTER_TABLES = Object.freeze(['platform_assistant_permissions']);
export const MANIFEST_TABLE = 'schema_migrations';
export const TARGET_RELNAMES = Object.freeze([...ALTER_TABLES, MANIFEST_TABLE]);
export const SET_LOCAL_ROLE_SQL = 'SET LOCAL ROLE nuni_migrator';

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

export const MANIFEST_INSERT_SQL = `
-- nuni-287289-manifest-privilege
SELECT has_table_privilege($1::name, 'public.schema_migrations', $2) AS can_insert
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
  if (manifest.owner !== EXPECTED_OBJECT_OWNER && inspection.manifestInsertHeld !== true) {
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

export async function applySetLocalObjectOwner(query) {
  const inspection = await inspectObjectOwners(query);
  const gate = inspection.gate;
  if (gate) {
    console.log(JSON.stringify({
      event: 'migration.287289.object_owner_refused',
      ...publicInspection(inspection),
    }));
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
  console.log(JSON.stringify({
    event: 'migration.287289.object_owner_role',
    ...publicInspection(inspection),
    currentUser: role,
  }));
  return inspection;
}

export function interceptClientQuery(originalQuery) {
  return function (...args) {
    const result = originalQuery.apply(this, args);
    if (!isBegin(sqlTextFromQueryArgs(args))) return result;
    if (!result || typeof result.then !== 'function') {
      return Promise.reject(new Error('object-owner-unreported'));
    }
    return result.then(async (value) => {
      await applySetLocalObjectOwner((text, params) => originalQuery.call(this, text, params));
      return value;
    });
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
