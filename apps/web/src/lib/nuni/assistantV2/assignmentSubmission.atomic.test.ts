// @vitest-environment node
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { runInNewContext } from 'node:vm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { insertFirstAssignmentSubmission } from '../../../../../../deploy/nuni-api/assignment-first-submission/assignment-first-submission';

// Opt-in to an explicitly disposable embedded PostgreSQL runtime; never read product DB credentials.
const modulePath = process.env.NUNI_ASSIGNMENT_TEST_PGLITE;
const root = resolve(process.cwd(), '../..');
const extension = resolve(root, 'deploy/nuni-api/assignment-first-submission');
type Sql = { query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<{ rows: T[] }> };
type Database = Sql & { exec(sql: string): Promise<unknown>; transaction<T>(work: (tx: Sql) => Promise<T>): Promise<T>; close(): Promise<void> };
type Actor = { platformAccountId: string };
type AssignmentResult = { id: string; workspaceId: string; mySubmission: { body: string } | null };
type Runtime = {
  db: Database;
  requireActivePlatformAccount(account: string): Promise<void>;
  loadMemberWorkspace(tx: Sql, account: string, workspace: string): Promise<{ member_role: string; state: string }>;
  loadAssignment(tx: Sql, assignment: string, account: string): Promise<AssignmentResult>;
  listAssignments(actor: Actor, workspace: string): Promise<{ assignments: AssignmentResult[] }>;
  submitAssignment(actor: Actor, workspace: string, assignment: string,
    input: { body: string; idempotencyKey: string }, firstOnly?: boolean): Promise<AssignmentResult>;
};
class DomainError extends Error {
  constructor(readonly code: string, message: string, readonly statusCode: number) { super(message); }
}
const student = { platformAccountId: 'pa_33333333-3333-4333-8333-333333333333' };
const other = { platformAccountId: 'pa_44444444-4444-4444-8444-444444444444' };
const workspace = 'cw_11111111-1111-4111-8111-111111111111';
const assignment = 'cwa_22222222-2222-4222-8222-222222222222';
const fullRoute = '/v1/auth/platform/class-workspaces/:workspaceId/assignments/:assignmentId/submit-first';
type Request = { headers: { authorization?: string }; params: unknown; body?: unknown; query: object };
type Handler = (request: Request, reply: { header(name: string, value: string): unknown; send(value: unknown): unknown }) => Promise<unknown>;
let db: Database, service: Runtime;
const handlers = new Map<string, Handler>();

describe.skipIf(!modulePath)('packaged first-submission route and actual PostgreSQL transaction', () => {
  beforeAll(async () => {
    const require = createRequire(import.meta.url);
    const { PGlite } = require(modulePath!) as { PGlite: new () => Database };
    db = new PGlite();
    await db.exec(`CREATE TABLE platform_accounts (id text PRIMARY KEY, state text NOT NULL);
      CREATE TABLE class_workspaces (id text PRIMARY KEY, state text NOT NULL);
      CREATE TABLE class_workspace_members (workspace_id text, platform_account_id text, role text, state text);
      CREATE TABLE class_workspace_assignments (id text PRIMARY KEY, workspace_id text, state text, due_at timestamptz);
      CREATE TABLE class_workspace_assignment_submissions (assignment_id text, platform_account_id text, body text,
        submitted_at timestamptz DEFAULT now(), updated_at timestamptz DEFAULT now(), PRIMARY KEY(assignment_id,platform_account_id));
      CREATE TABLE class_assignment_submission_files (id text PRIMARY KEY, assignment_id text,
        platform_account_id text, submitted_at timestamptz, superseded_at timestamptz);
      CREATE TABLE class_workspace_submission_idempotency (platform_account_id text, assignment_id text,
        idempotency_key text, PRIMARY KEY(platform_account_id,assignment_id,idempotency_key));`);
    const fixture = readFileSync(resolve(extension, 'testdata/submit-assignment.9de47b4.txt'), 'utf8');
    const source = `export class ClassWorkspaceService {\n${fixture}\n  async closeAssignment() {}\n}`;
    const patched = spawnSync('python3', ['-c',
      'import importlib.util,sys; s=importlib.util.spec_from_file_location("first",sys.argv[1]); m=importlib.util.module_from_spec(s); s.loader.exec_module(m); print(m.patch_service(sys.stdin.read()))',
      resolve(extension, 'prepare.py')], { input: source, encoding: 'utf8' });
    if (patched.status !== 0) throw new Error(patched.stderr);
    const ts = require('typescript') as { transpileModule(source: string, options: object): { outputText: string }; ModuleKind: { CommonJS: number }; ScriptTarget: { ES2022: number } };
    const compiled = ts.transpileModule(patched.stdout, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
    const exported: { ClassWorkspaceService?: new () => Runtime } = {};
    runInNewContext(compiled, { exports: exported, DomainError, Date,
      require: (name: string) => {
        if (name !== './assignment-first-submission') throw new Error(`Unexpected import ${name}`);
        return { insertFirstAssignmentSubmission };
      } });
    service = new exported.ClassWorkspaceService!();
    service.db = db;
    service.requireActivePlatformAccount = async (id) => {
      if (!(await db.query("SELECT id FROM platform_accounts WHERE id=$1 AND state='active'", [id])).rows.length)
        throw new DomainError('SIGN_IN_REQUIRED', 'Synthetic account inactive', 401);
    };
    service.loadMemberWorkspace = async (tx, id, target) => {
      const row = (await tx.query<{ member_role: string; state: string }>(`SELECT m.role AS member_role,w.state
        FROM class_workspaces w JOIN class_workspace_members m ON m.workspace_id=w.id
        WHERE w.id=$1 AND m.platform_account_id=$2 AND m.state='active'`, [target, id])).rows[0];
      if (!row) throw new DomainError('CLASS_WORKSPACE_NOT_FOUND', 'Synthetic scope denied', 404);
      return row;
    };
    service.loadAssignment = async (tx, target, id) => {
      const row = (await tx.query<{ id: string; workspace_id: string; body: string | null }>(`SELECT a.id,a.workspace_id,s.body
        FROM class_workspace_assignments a LEFT JOIN class_workspace_assignment_submissions s
        ON s.assignment_id=a.id AND s.platform_account_id=$2 WHERE a.id=$1`, [target, id])).rows[0];
      return { id: row.id, workspaceId: row.workspace_id, mySubmission: row.body === null ? null : { body: row.body } };
    };
    service.listAssignments = async (actor, target) => {
      await service.requireActivePlatformAccount(actor.platformAccountId);
      await service.loadMemberWorkspace(db, actor.platformAccountId, target);
      return { assignments: [await service.loadAssignment(db, assignment, actor.platformAccountId)] };
    };
    const fragment = readFileSync(resolve(extension, 'routes.fragment.ts'), 'utf8');
    const routeCode = ts.transpileModule(fragment, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
    runInNewContext(routeCode, { DomainError, z: require('zod').z, classWorkspaces: service, publicAuthRateLimit: {},
      app: { get: (path: string, _options: unknown, handler: Handler) => handlers.set(`GET ${path}`, handler),
        post: (path: string, _options: unknown, handler: Handler) => handlers.set(`POST ${path}`, handler) },
      platformAccounts: { resolveSession: async (authorization?: string) => {
        if (authorization !== 'Platform synthetic-current-session') throw new DomainError('UNAUTHENTICATED', 'Missing session', 401);
        return student;
      } } });
  }, 30000);
  beforeEach(async () => {
    await db.exec(`TRUNCATE platform_accounts, class_workspaces, class_workspace_members, class_workspace_assignments,
      class_workspace_assignment_submissions, class_assignment_submission_files, class_workspace_submission_idempotency;`);
    await db.query("INSERT INTO platform_accounts VALUES ($1,'active'),($2,'active')", [student.platformAccountId, other.platformAccountId]);
    await db.query("INSERT INTO class_workspaces VALUES ($1,'active')", [workspace]);
    await db.query("INSERT INTO class_workspace_members VALUES ($1,$2,'student','active')", [workspace, student.platformAccountId]);
    await db.query("INSERT INTO class_workspace_assignments VALUES ($1,$2,'open','2099-12-31T00:00:00Z')", [assignment, workspace]);
  });
  afterAll(async () => { await db?.close(); });
  const submit = (key: string, body = '使用者原文') => service.submitAssignment(student, workspace, assignment, { body, idempotencyKey: key }, true);
  async function route(method: 'GET' | 'POST', body?: unknown, authorization: string | undefined = 'Platform synthetic-current-session') {
    const reply = { header: () => reply, send: (value: unknown) => value };
    return handlers.get(`${method} ${fullRoute}`)!({ headers: { authorization }, params: { workspaceId: workspace, assignmentId: assignment }, query: {}, body }, reply);
  }
  it('serves authenticated capability without a submission and runs the registered POST against the real SQL writer', async () => {
    await expect(route('GET', undefined, '')).rejects.toMatchObject({ statusCode: 401 });
    expect(await route('GET')).toEqual({ version: 1, atomicIfUnsubmitted: true, workspaceId: workspace, assignmentId: assignment });
    expect((await db.query('SELECT * FROM class_workspace_assignment_submissions')).rows).toHaveLength(0);
    expect(await route('POST', { body: '原始段落\n第二行', idempotencyKey: 'synthetic-route-submit' })).toMatchObject({ mySubmission: { body: '原始段落\n第二行' } });
    expect((await db.query('SELECT body FROM class_workspace_assignment_submissions')).rows).toEqual([{ body: '原始段落\n第二行' }]);
  });
  it('admits exactly one concurrent first submission and preserves its body', async () => {
    const results = await Promise.allSettled([submit('first-operation-a', '甲方原文'), submit('first-operation-b', '乙方原文')]);
    expect(results.filter(value => value.status === 'fulfilled')).toHaveLength(1);
    const rejected = results.find(value => value.status === 'rejected') as PromiseRejectedResult;
    expect(rejected.reason).toMatchObject({ code: 'ASSIGNMENT_ALREADY_SUBMITTED' });
    const rows = (await db.query<{ body: string }>('SELECT body FROM class_workspace_assignment_submissions')).rows;
    expect(rows).toHaveLength(1);
    expect(['甲方原文', '乙方原文']).toContain(rows[0].body);
    expect((await db.query('SELECT * FROM class_workspace_submission_idempotency')).rows).toHaveLength(1);
  });
  it('rejects an existing text or attachment without modifying either', async () => {
    await service.submitAssignment(student, workspace, assignment, { body: '已交原文', idempotencyKey: 'manual-first-operation' });
    await db.query('INSERT INTO class_assignment_submission_files VALUES ($1,$2,$3,now(),NULL)', ['synthetic-file', assignment, student.platformAccountId]);
    await expect(submit('agent-new-operation')).rejects.toMatchObject({ code: 'ASSIGNMENT_ALREADY_SUBMITTED' });
    expect((await db.query('SELECT body FROM class_workspace_assignment_submissions')).rows).toEqual([{ body: '已交原文' }]);
    expect((await db.query('SELECT superseded_at FROM class_assignment_submission_files')).rows).toEqual([{ superseded_at: null }]);
  });
  it('retains old manual update behavior while first-only idempotent replay cannot overwrite a later revision', async () => {
    await submit('first-idempotent-key');
    expect(await submit('first-idempotent-key')).toMatchObject({ mySubmission: { body: '使用者原文' } });
    await service.submitAssignment(student, workspace, assignment, { body: '使用者手動修改', idempotencyKey: 'manual-update-operation' });
    await expect(submit('first-idempotent-key')).rejects.toMatchObject({ code: 'ASSIGNMENT_SUBMISSION_SUPERSEDED' });
    expect((await db.query('SELECT body FROM class_workspace_assignment_submissions')).rows).toEqual([{ body: '使用者手動修改' }]);
  });
  it('rejects other accounts, teachers, revoked members, archived workspaces and expired deadlines', async () => {
    await expect(service.submitAssignment(other, workspace, assignment, { body: 'x', idempotencyKey: 'outside-operation' }, true)).rejects.toMatchObject({ statusCode: 404 });
    await db.query("UPDATE class_workspace_members SET role='owner-teacher'");
    await expect(submit('teacher-operation')).rejects.toMatchObject({ statusCode: 403 });
    await db.query("UPDATE class_workspace_members SET role='student',state='revoked'");
    await expect(submit('revoked-operation')).rejects.toMatchObject({ statusCode: 404 });
    await db.query("UPDATE class_workspace_members SET state='active'");
    await db.query("UPDATE class_workspaces SET state='archived'");
    await expect(submit('archived-operation')).rejects.toMatchObject({ code: 'CLASS_WORKSPACE_CLOSED' });
    await db.query("UPDATE class_workspaces SET state='active'");
    await db.query("UPDATE class_workspace_assignments SET due_at='2000-01-01T00:00:00Z'");
    await expect(submit('expired-operation')).rejects.toMatchObject({ code: 'ASSIGNMENT_SUBMISSION_DEADLINE_PASSED' });
    expect((await db.query('SELECT * FROM class_workspace_assignment_submissions')).rows).toHaveLength(0);
  });
  it('rejects an authority injection at the registered route before writes', async () => {
    await expect(route('POST', { body: 'x', idempotencyKey: 'injected-account-key', platformAccountId: other.platformAccountId })).rejects.toBeDefined();
    expect((await db.query('SELECT * FROM class_workspace_assignment_submissions')).rows).toHaveLength(0);
  });
});
