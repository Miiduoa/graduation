import { NuniError } from '@campus/shared/src/nuni';
import {
  createDefaultPlatformAssistantPermissions,
  isPlatformAssistantAccountId,
  parsePlatformAssistantPermissionState,
  parsePlatformAssistantPermissionUpdate,
  type PlatformAssistantPermissionInput,
  type PlatformAssistantPermissionState,
} from '@campus/shared/src/platformAssistantPermissions';
import { postgresQuery, type SqlQuery } from './assignmentFileStore';

export type PlatformAssistantPermissionStore = {
  read(accountId: string): Promise<PlatformAssistantPermissionState>;
  save(
    accountId: string,
    expectedRevision: number,
    permissions: PlatformAssistantPermissionInput,
  ): Promise<PlatformAssistantPermissionState>;
};

// JSON projection tolerates the old two-column schema during an additive rollout.
// It never turns a missing column into an enabled assignment permission.
const COLUMNS = `p.revision, p.create_personal_event, p.prepare_food_order,
        to_jsonb(p)->'submit_assignment' AS submit_assignment,
        to_jsonb(p)->'submit_tronclass_homework' AS submit_tronclass_homework`;
// Read capabilities from schema metadata, not the preference row: a LEFT JOIN
// without a row cannot distinguish a missing column from a new account.
const hasPermissionColumn = (name: string) => `EXISTS (
  SELECT 1 FROM pg_catalog.pg_attribute
  WHERE attrelid = 'platform_assistant_permissions'::regclass
    AND attname = '${name}' AND attnum > 0 AND NOT attisdropped
)`;
const ACTIVE_ACCOUNT = `SELECT id FROM platform_accounts WHERE id = $1 AND state = 'active' FOR SHARE`;
export const PLATFORM_ASSISTANT_PERMISSION_SQL = {
  read: `SELECT a.id AS account_id, ${COLUMNS},
        ${hasPermissionColumn('submit_assignment')} AS assignment_available,
        ${hasPermissionColumn('submit_tronclass_homework')} AS tronclass_available
    FROM platform_accounts a LEFT JOIN platform_assistant_permissions p ON p.platform_account_id = a.id
    WHERE a.id = $1 AND a.state = 'active'`,
  insert: `WITH actor AS MATERIALIZED (${ACTIVE_ACCOUNT}), changed AS (
      INSERT INTO platform_assistant_permissions AS p (platform_account_id, revision, create_personal_event, prepare_food_order)
      SELECT id, 1, $2, $3 FROM actor
      ON CONFLICT (platform_account_id) DO NOTHING
      RETURNING ${COLUMNS}
    ) SELECT actor.id AS account_id, changed.* FROM actor LEFT JOIN changed ON true`,
  update: `WITH actor AS MATERIALIZED (${ACTIVE_ACCOUNT}), changed AS (
      UPDATE platform_assistant_permissions p
      SET revision = p.revision + 1, create_personal_event = $2, prepare_food_order = $3, updated_at = now()
      FROM actor WHERE p.platform_account_id = actor.id AND p.revision = $4
      RETURNING ${COLUMNS}
    ) SELECT actor.id AS account_id, changed.* FROM actor LEFT JOIN changed ON true`,
  insertAssignment: `WITH actor AS MATERIALIZED (${ACTIVE_ACCOUNT}), changed AS (
      INSERT INTO platform_assistant_permissions AS p
        (platform_account_id, revision, create_personal_event, prepare_food_order, submit_assignment)
      SELECT id, 1, $2, $3, $4 FROM actor
      ON CONFLICT (platform_account_id) DO NOTHING
      RETURNING ${COLUMNS}
    ) SELECT actor.id AS account_id, changed.* FROM actor LEFT JOIN changed ON true`,
  updateAssignment: `WITH actor AS MATERIALIZED (${ACTIVE_ACCOUNT}), changed AS (
      UPDATE platform_assistant_permissions p
      SET revision = p.revision + 1, create_personal_event = $2, prepare_food_order = $3,
        submit_assignment = $4, updated_at = now()
      FROM actor WHERE p.platform_account_id = actor.id AND p.revision = $5
      RETURNING ${COLUMNS}
    ) SELECT actor.id AS account_id, changed.* FROM actor LEFT JOIN changed ON true`,
  // A client that does not know the TronClass grant may still close assignment
  // submission. Closing the parent revokes the child in the same statement, and
  // reopening the parent never brings an earlier child grant back.
  updateAssignmentRevokingTronClass: `WITH actor AS MATERIALIZED (${ACTIVE_ACCOUNT}), changed AS (
      UPDATE platform_assistant_permissions p
      SET revision = p.revision + 1, create_personal_event = $2, prepare_food_order = $3,
        submit_assignment = $4,
        submit_tronclass_homework = (p.submit_tronclass_homework AND p.submit_assignment AND $4),
        updated_at = now()
      FROM actor WHERE p.platform_account_id = actor.id AND p.revision = $5
      RETURNING ${COLUMNS}
    ) SELECT actor.id AS account_id, changed.* FROM actor LEFT JOIN changed ON true`,
  insertTronClass: `WITH actor AS MATERIALIZED (${ACTIVE_ACCOUNT}), changed AS (
      INSERT INTO platform_assistant_permissions AS p
        (platform_account_id, revision, create_personal_event, prepare_food_order, submit_assignment,
         submit_tronclass_homework)
      SELECT id, 1, $2, $3, $4, $5 FROM actor
      ON CONFLICT (platform_account_id) DO NOTHING
      RETURNING ${COLUMNS}
    ) SELECT actor.id AS account_id, changed.* FROM actor LEFT JOIN changed ON true`,
  updateTronClass: `WITH actor AS MATERIALIZED (${ACTIVE_ACCOUNT}), changed AS (
      UPDATE platform_assistant_permissions p
      SET revision = p.revision + 1, create_personal_event = $2, prepare_food_order = $3,
        submit_assignment = $4, submit_tronclass_homework = $5, updated_at = now()
      FROM actor WHERE p.platform_account_id = actor.id AND p.revision = $6
      RETURNING ${COLUMNS}
    ) SELECT actor.id AS account_id, changed.* FROM actor LEFT JOIN changed ON true`,
} as const;

const undefinedColumn = (error: unknown) => (error as { code?: unknown } | null)?.code === '42703';

function unavailable(): never {
  throw new NuniError(503, 'ASSISTANT_PERMISSION_STORE_UNAVAILABLE');
}

/**
 * The database does not have this grant's column yet (migration 287 or 289).
 * PostgreSQL's undefined-column error proves nothing was written, so the
 * client may show the saved state again instead of an unknown outcome.
 */
export const ASSISTANT_ASSIGNMENT_PERMISSION_NOT_READY = 'ASSISTANT_ASSIGNMENT_PERMISSION_NOT_READY';
export const ASSISTANT_TRONCLASS_PERMISSION_NOT_READY = 'ASSISTANT_TRONCLASS_PERMISSION_NOT_READY';

function notReady(code: typeof ASSISTANT_ASSIGNMENT_PERMISSION_NOT_READY | typeof ASSISTANT_TRONCLASS_PERMISSION_NOT_READY): never {
  throw new NuniError(503, code);
}

function account(value: string) {
  if (!isPlatformAssistantAccountId(value)) throw new NuniError(401, 'SIGN_IN_REQUIRED');
}

function state(
  accountId: string,
  row: Record<string, unknown>,
  missing: boolean,
): PlatformAssistantPermissionState {
  if (row.account_id !== accountId) return unavailable();
  if (missing) {
    if (row.create_personal_event !== null || row.prepare_food_order !== null ||
        (row.submit_assignment !== null && row.submit_assignment !== undefined) ||
        (row.submit_tronclass_homework !== null && row.submit_tronclass_homework !== undefined))
      return unavailable();
    const defaults = createDefaultPlatformAssistantPermissions();
    const submitAssignment = defaults.submitAssignment && row.assignment_available === true;
    return {
      scope: 'platform-account',
      accountId,
      revision: 0,
      permissions: {
        ...defaults,
        submitAssignment,
        submitTronClassHomework: defaults.submitTronClassHomework && submitAssignment && row.tronclass_available === true,
      },
    };
  }
  try {
    if (typeof row.revision !== 'number' || row.revision < 1) return unavailable();
    const assignment = row.submit_assignment ?? false;
    const tronClass = row.submit_tronclass_homework ?? false;
    if (typeof assignment !== 'boolean' || typeof tronClass !== 'boolean') return unavailable();
    return parsePlatformAssistantPermissionState({
      scope: 'platform-account',
      accountId,
      revision: row.revision,
      permissions: {
        createPersonalEvent: row.create_personal_event,
        prepareFoodOrder: row.prepare_food_order,
        submitAssignment: assignment,
        // A row written before the pair rule existed never reads as a child
        // grant without its parent.
        submitTronClassHomework: assignment && tronClass,
      },
    });
  } catch {
    return unavailable();
  }
}

/** Server-side only: the query is parameterized and every read reaches PostgreSQL. */
export function createSqlPlatformAssistantPermissionStore(
  query: SqlQuery,
): PlatformAssistantPermissionStore {
  async function run(sql: string, params: unknown[]) {
    try {
      return await query(sql, params);
    } catch {
      return unavailable();
    }
  }
  return {
    async read(accountId) {
      account(accountId);
      const rows = await run(PLATFORM_ASSISTANT_PERMISSION_SQL.read, [accountId]);
      if (!rows.length) throw new NuniError(401, 'SIGN_IN_REQUIRED');
      if (rows.length !== 1) return unavailable();
      return state(accountId, rows[0], rows[0].revision === null);
    },
    async save(accountId, expectedRevision, permissions) {
      account(accountId);
      const validated = parsePlatformAssistantPermissionUpdate({ expectedRevision, permissions });
      const legacySql = expectedRevision === 0
          ? PLATFORM_ASSISTANT_PERMISSION_SQL.insert
          : PLATFORM_ASSISTANT_PERMISSION_SQL.update;
      const values = [accountId, validated.permissions.createPersonalEvent, validated.permissions.prepareFoodOrder];
      const revision = expectedRevision === 0 ? [] : [expectedRevision];
      const legacyParams = [...values, ...revision];
      let rows: Record<string, unknown>[];
      const assignmentWrite = async (assignment: boolean, tronClassColumn = true) => {
        try {
          if (expectedRevision !== 0 && tronClassColumn) {
            try {
              return await query(PLATFORM_ASSISTANT_PERMISSION_SQL.updateAssignmentRevokingTronClass,
                [...values, assignment, ...revision]);
            } catch (error) {
              // Before migration 289 there is no child grant to revoke.
              if (!undefinedColumn(error)) return unavailable();
            }
          }
          return await query(expectedRevision === 0
            ? PLATFORM_ASSISTANT_PERMISSION_SQL.insertAssignment
            : PLATFORM_ASSISTANT_PERMISSION_SQL.updateAssignment,
          [...values, assignment, ...revision]);
        } catch (error) {
          // PostgreSQL's undefined-column error proves the statement did not
          // commit. A legacy schema may still save the original preferences
          // when the new grant is explicitly false. Never retry unknown writes.
          if (!undefinedColumn(error)) return unavailable();
          if (assignment !== false) return notReady(ASSISTANT_ASSIGNMENT_PERMISSION_NOT_READY);
          return run(legacySql, legacyParams);
        }
      };
      if (validated.permissions.submitAssignment === undefined) {
        // This statement does not SET the third column. The preservation and
        // revision comparison happen in the same database operation.
        rows = await run(legacySql, legacyParams);
      } else if (validated.permissions.submitTronClassHomework === undefined) {
        // Older clients cannot see the TronClass grant; closing assignment
        // submission revokes it, and reopening it leaves it off.
        rows = await assignmentWrite(validated.permissions.submitAssignment);
      } else {
        try {
          rows = await query(expectedRevision === 0
            ? PLATFORM_ASSISTANT_PERMISSION_SQL.insertTronClass
            : PLATFORM_ASSISTANT_PERMISSION_SQL.updateTronClass,
          [...values, validated.permissions.submitAssignment,
            validated.permissions.submitTronClassHomework, ...revision]);
        } catch (error) {
          // Before migration 289 an explicit "off" can still save the other
          // choices; turning the TronClass grant on must wait for the column.
          if (!undefinedColumn(error)) return unavailable();
          if (validated.permissions.submitTronClassHomework !== false)
            return notReady(ASSISTANT_TRONCLASS_PERMISSION_NOT_READY);
          rows = await assignmentWrite(validated.permissions.submitAssignment, false);
        }
      }
      if (!rows.length) throw new NuniError(401, 'SIGN_IN_REQUIRED');
      if (rows.length !== 1 || rows[0].account_id !== accountId) return unavailable();
      if (rows[0].revision === null)
        throw new NuniError(409, 'ASSISTANT_PERMISSION_REVISION_CONFLICT');
      const saved = state(accountId, rows[0], false);
      if (
        saved.revision !== expectedRevision + 1 ||
        saved.permissions.createPersonalEvent !== validated.permissions.createPersonalEvent ||
        saved.permissions.prepareFoodOrder !== validated.permissions.prepareFoodOrder ||
        (validated.permissions.submitAssignment !== undefined &&
          saved.permissions.submitAssignment !== validated.permissions.submitAssignment) ||
        (validated.permissions.submitTronClassHomework !== undefined &&
          saved.permissions.submitTronClassHomework !== validated.permissions.submitTronClassHomework)
      )
        return unavailable();
      return saved;
    },
  };
}

export function resolvePlatformAssistantPermissionStore(
  env: Record<string, string | undefined> = process.env,
): PlatformAssistantPermissionStore {
  const databaseUrl =
    env.PLATFORM_ASSISTANT_DATABASE_URL?.trim() ||
    env.ASSIGNMENT_FILE_DATABASE_URL?.trim() ||
    env.DATABASE_URL?.trim();
  if (!databaseUrl) {
    return {
      async read(accountId) {
        account(accountId);
        return {
          scope: 'platform-account',
          accountId,
          revision: 0,
          permissions: createDefaultPlatformAssistantPermissions(),
        };
      },
      async save() {
        return unavailable();
      },
    };
  }
  return createSqlPlatformAssistantPermissionStore(postgresQuery(databaseUrl));
}

export async function readPlatformAssistantPermissions(accountId: string) {
  return resolvePlatformAssistantPermissionStore().read(accountId);
}

export async function savePlatformAssistantPermissions(
  accountId: string,
  expectedRevision: number,
  permissions: PlatformAssistantPermissionInput,
) {
  return resolvePlatformAssistantPermissionStore().save(accountId, expectedRevision, permissions);
}
