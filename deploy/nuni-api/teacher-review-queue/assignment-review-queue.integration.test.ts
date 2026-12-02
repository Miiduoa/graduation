/** Run only in the isolated complete API checkout. All identities and evidence here are synthetic. */
import { randomUUID } from 'node:crypto';
import { SignJWT, exportJWK, generateKeyPair } from 'jose';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { createApp } from '../app';
import { createDatabase, type CampusDatabase } from '../database';

const secret = 'course-access-http-test-secret-over-thirty-two';
const prefix = '/v1/auth/platform/';
let db: CampusDatabase;
let app: Awaited<ReturnType<typeof createApp>>;
let privateKey: CryptoKey;
type Login = { sessionHandle: string; platformAccountId: string };
const metadata = { schoolId: 'campus-demo', academicYear: '115', semester: '1', title: 'HTTP測試課程', courseCode: 'TEST301', teacher: '合成測試授課者', className: '測試班' };

beforeAll(async () => {
  vi.stubEnv('CAMPUS_COURSE_ACCESS_ENABLED', 'true');
  const pair = await generateKeyPair('RS256', { extractable: true });
  privateKey = pair.privateKey;
  const jwk = { ...(await exportJWK(pair.publicKey)), kid: 'course-access-http', alg: 'RS256', use: 'sig' };
  db = await createDatabase({ attendanceCodeSecret: secret, seedDemo: true });
  await db.query(`INSERT INTO platform_identity_providers
    (kind,issuer,client_id,jwks_uri,authorization_endpoint,token_endpoint,state)
    VALUES ('google-consumer','https://accounts.google.com','course-access-http-client',
    'https://www.googleapis.com/oauth2/v3/certs','https://accounts.google.com/o/oauth2/v2/auth',
    'https://oauth2.googleapis.com/token','enabled')`);
  app = await createApp(db, { auth: { mode: 'demo', sessionSecret: secret }, attendanceCodeSecret: secret, enableDemoAuth: true,
    externalIdpJwksFetch: async () => new Response(JSON.stringify({ keys: [jwk] }), { status: 200, headers: { 'Content-Type': 'application/json' } }) });
}, 120_000);
afterAll(async () => { await app?.close(); await db?.close(); vi.unstubAllEnvs(); });
async function post(path: string, payload: unknown, actor?: Login) {
  return app.inject({ method: 'POST', url: prefix + path, headers: actor ? { authorization: `Platform ${actor.sessionHandle}` } : {}, payload: payload as Record<string, unknown> });
}
async function login(subject: string): Promise<Login> {
  const begin = await post('login-transactions', { kind: 'google-consumer' });
  expect(begin.statusCode).toBe(200);
  const transaction = begin.json();
  const idToken = await new SignJWT({ nonce: transaction.nonce, email: `${subject}@example.com`, email_verified: true })
    .setProtectedHeader({ alg: 'RS256', kid: 'course-access-http', typ: 'JWT' })
    .setIssuer('https://accounts.google.com').setAudience('course-access-http-client').setSubject(subject)
    .setIssuedAt().setExpirationTime('10m').sign(privateKey);
  const completed = await post('sessions', { kind: 'google-consumer', transactionId: transaction.transactionId, nonce: transaction.nonce, idToken, displayName: `Synthetic ${subject}` });
  expect(completed.statusCode).toBe(201);
  return completed.json();
}
const decision = (version: number, action = 'approve') => ({ version, decision: action, reason: '合成測試案件，非正式身分驗證', evidenceReference: 'SYNTHETIC-HTTP-TEST-ONLY', independentlyVerified: true, idempotencyKey: randomUUID() });

it('counts only visible assignment receipts for a currently reviewed owner-teacher', async () => {
  const teacher = await login('course-teacher'), operator = await login('course-operator'), student = await login('course-student');
  await db.query(`INSERT INTO platform_operator_assignments (platform_account_id,role_key,state) VALUES ($1,'platform-operator','active')`, [operator.platformAccountId]);
  const created = await post('class-workspaces', { title: 'HTTP 合成測試課班', idempotencyKey: randomUUID() }, teacher);
  expect(created.statusCode).toBe(201);
  const workspaceId = created.json().id;
  const queuePath = 'course-access/assignment-review-queue';
  const scope = { workspaceId, schoolId: metadata.schoolId };
  expect((await post(queuePath, scope)).statusCode).toBe(401);
  expect((await post(queuePath, scope, teacher)).statusCode).toBe(404);
  const section = (await db.query<{ id: string }>(`SELECT id FROM sections WHERE tenant_id='campus-demo' ORDER BY id LIMIT 1`)).rows[0]!.id;
  const affiliation = await post(`class-workspaces/${workspaceId}/affiliation-applications`, { tenantId: 'campus-demo', sectionId: section, justification: '獨立測試的正式班次掛靠流程', idempotencyKey: randomUUID() }, teacher);
  expect(affiliation.statusCode).toBe(201);
  expect((await post(`class-workspace-affiliation-applications/${affiliation.json().id}/decision`, { decision: 'approve', reason: '合成掛靠測試，非正式認證', idempotencyKey: randomUUID() }, operator)).statusCode).toBe(200);
  const applied = await post('course-access/teacher-requests', { workspaceId, metadata, statement: 'Synthetic integration test evidence only; not a real teacher identity.', confirmed: true, idempotencyKey: randomUUID() }, teacher);
  expect(applied.statusCode).toBe(200); expect(applied.json().state).toBe('pending');
  expect((await post(`course-access/requests/${applied.json().id}/decide`, decision(1), teacher)).statusCode).toBe(403);
  const approvedTeacher = await post(`course-access/requests/${applied.json().id}/decide`, decision(1), operator);
  expect(approvedTeacher.statusCode).toBe(200); expect(approvedTeacher.json().state).toBe('approved');
  const found = await post('course-access/match', metadata, student);
  expect(found.statusCode).toBe(200);
  const course = found.json().candidates.find((entry: { workspaceId: string }) => entry.workspaceId === workspaceId);
  expect(course).toMatchObject({ verification: 'administrator-reviewed', teacher: metadata.teacher });
  expect((await post('course-access/workspace-course', { workspaceId, schoolId: metadata.schoolId }, student)).statusCode).toBe(404);
  const requested = await post('course-access/student-requests', { courseId: course.id, version: course.version, metadata, confirmed: true, idempotencyKey: randomUUID() }, student);
  expect(requested.statusCode).toBe(200); expect(requested.json().membershipActive).toBe(false);
  const approvedStudent = await post(`course-access/requests/${requested.json().id}/decide`, decision(1), operator);
  expect(approvedStudent.statusCode).toBe(200); expect(approvedStudent.json().membershipActive).toBe(true);
  const queue = async (firstReviewCount: number, resubmissionCount: number) => {
    const response = await post(queuePath, scope, teacher);
    expect(response.statusCode).toBe(200);
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.json()).toEqual({ ...scope, courseId: course.id, courseVersion: course.version,
      firstReviewCount, resubmissionCount });
  };
  expect((await post(queuePath, { ...scope, schoolId: 'foreign' }, teacher)).statusCode).toBe(404);
  expect((await post(queuePath, scope, student)).statusCode).toBe(404);
  expect((await post(queuePath, scope, operator)).statusCode).toBe(404);
  await queue(0, 0);
  const assignments = `class-workspaces/${workspaceId}/assignments`;
  const assignment = await post(assignments, { title: '作業', instructions: '測試說明', idempotencyKey: randomUUID() }, teacher);
  expect(assignment.statusCode).toBe(201);
  const id = assignment.json().id;
  const submit = async (body: string) => {
    const response = await post(`${assignments}/${id}/submit`, { body, idempotencyKey: randomUUID() }, student);
    expect(response.statusCode).toBe(200);
  };
  await submit('PRIVATE FIRST SUBMISSION');
  await queue(1, 0);
  const feedback = await post(`${assignments}/${id}/submissions/${student.platformAccountId}/feedback`,
    { feedback: 'PRIVATE TEACHER FEEDBACK', idempotencyKey: randomUUID() }, teacher);
  expect(feedback.statusCode).toBe(200);
  await queue(0, 0);
  await submit('PRIVATE RESUBMISSION');
  await queue(0, 1);
  // The withdrawal receipt uses the API's millisecond timestamp, including for a microsecond PostgreSQL timestamp.
  await db.query(`INSERT INTO class_assignment_submission_withdrawals (assignment_id,platform_account_id,submitted_at)
    SELECT assignment_id,platform_account_id,date_trunc('milliseconds',submitted_at)
    FROM class_workspace_assignment_submissions WHERE assignment_id=$1 AND platform_account_id=$2`, [id, student.platformAccountId]);
  await queue(0, 0);
  await submit('PRIVATE NEW VERSION');
  await queue(0, 1);
  const revoked = await post(`course-access/requests/${applied.json().id}/decide`, decision(approvedTeacher.json().version, 'revoke'), operator);
  expect(revoked.statusCode).toBe(200);
  expect((await post(queuePath, scope, teacher)).statusCode).toBe(404);
}, 120_000);
