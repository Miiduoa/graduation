// @vitest-environment node
import { beforeEach, expect, it, vi } from 'vitest';
import { NuniError } from '@campus/shared/src/nuni';
import { defaultAgentAwarenessPreferences, parseSourceObservation, parseAgentSourceSnapshot } from '@campus/shared/src/agentAwareness';
import { planAgentAttention } from '@campus/shared/src/agentAttentionPolicy';
import { createAgentAwarenessSourceCollector, AGENT_REVIEWED_COURSES_SQL } from './agentAwarenessSources';
import type { AgentAwarenessDatabase } from './agentAwarenessStore';
import type { TronClassSnapshot } from '@/lib/tronClassIntegrationTypes';

const scope = { accountId: 'pa_11111111-1111-4111-8111-111111111111', schoolId: 'pu' };
let now = Date.parse('2026-12-05T05:00:00.000Z');
const query = vi.fn<AgentAwarenessDatabase['query']>();
const database: AgentAwarenessDatabase = { query, transaction: run => run(query) };
const preferences = () => ({ ...defaultAgentAwarenessPreferences(), enabled: true,
  sources: { coursework: true, calendar: false, announcements: false, tronclass: false } });
const assignment = { id: 'cwa_one', workspace_id: 'cw_one', role: 'student', course_title: '資料庫', title: '期末作業',
  kind: 'assignment', state: 'open', due_at: '2026-12-05T14:00:00+00:00', submitted: false, pending_reviews: 0 };
const signal = () => new AbortController().signal;
const run = (extra: Partial<Parameters<typeof createAgentAwarenessSourceCollector>[0]> = {}, prefs = preferences()) =>
  createAgentAwarenessSourceCollector({ database, now: () => now, ...extra })(scope, prefs, signal());

beforeEach(() => {
  now = Date.parse('2026-12-05T05:00:00.000Z');
  query.mockReset().mockImplementation(async sql => sql === AGENT_REVIEWED_COURSES_SQL
    ? [{ workspace_count: 1, items: [assignment] }] : sql.includes('platform_accounts') ? [{ id: scope.accountId }] : []);
});

it('collects only scoped SQL facts and keeps semantic versions unchanged across polls', async () => {
  const first = await run();
  now += 60_000;
  const second = await run();
  expect(first.sources.map(parseAgentSourceSnapshot)).toHaveLength(4);
  expect(first.observations.map(row => parseSourceObservation(row, 'pu'))).toHaveLength(1);
  expect(first.observations[0]).toMatchObject({ state: 'pending', roles: ['student'], dueAt: '2026-12-05T14:00:00.000Z' });
  expect(first.observations[0].version).toBe(second.observations[0].version);
  expect(first.observations[0].observedAt).not.toBe(second.observations[0].observedAt);
  expect(query).toHaveBeenCalledWith(AGENT_REVIEWED_COURSES_SQL, [scope.accountId, scope.schoolId, 251]);
});

it('marks a bounded source partial and never infers omitted tasks have completed', async () => {
  query.mockImplementation(async sql => sql === AGENT_REVIEWED_COURSES_SQL
    ? [{ workspace_count: 1, items: Array.from({ length: 251 }, (_, index) => ({ ...assignment, id: `cwa_${index}` })) }] : [{ id: scope.accountId }]);
  const result = await run();
  expect(result.sources[0]).toMatchObject({ coverage: 'partial', itemCount: 250 });
  expect(result.observations.every(row => row.state === 'pending')).toBe(true);
});

it('keeps teacher review counts separate from student deadlines and private submissions', async () => {
  query.mockImplementation(async sql => sql === AGENT_REVIEWED_COURSES_SQL
    ? [{ workspace_count: 1, items: [{ ...assignment, role: 'owner-teacher', pending_reviews: 2, body: 'private student body' }] }] : [{ id: scope.accountId }]);
  const result = await run();
  expect(result.observations[0]).toMatchObject({ kind: 'review_queue', roles: ['teacher'], state: 'pending', dueAt: null });
  expect(result.observations[0].href).toBe('/classroom/course/cw_one?schoolId=pu&assignmentId=cwa_one&submissions=1#assignment-cwa_one');
  expect(JSON.stringify(result)).not.toContain('private student body');
});

it('does not turn an authorization gap or database outage into an empty complete source', async () => {
  query.mockImplementation(async sql => sql === AGENT_REVIEWED_COURSES_SQL ? [{ workspace_count: 0, items: [] }] : [{ id: scope.accountId }]);
  expect((await run()).sources[0].status).toBe('not_connected');
  query.mockImplementation(async sql => { if (sql === AGENT_REVIEWED_COURSES_SQL) throw new Error('db unavailable'); return [{ id: scope.accountId }]; });
  expect((await run()).sources[0]).toMatchObject({ status: 'unavailable', coverage: 'none', validUntil: null });
});

it('does not read disabled sources and fences account closure after remote reads', async () => {
  const tronclass = vi.fn();
  await run({ tronclass });
  expect(tronclass).not.toHaveBeenCalled();
  let reads = 0;
  query.mockImplementation(async sql => sql.includes('platform_accounts') ? ++reads === 1 ? [{ id: scope.accountId }] : []
    : [{ workspace_count: 1, items: [assignment] }]);
  await expect(run()).rejects.toMatchObject({ status: 401 });
});

it('retains unknown TronClass submissions and source failures without inventing completion', async () => {
  const prefs = preferences(); prefs.sources = { coursework: false, calendar: false, announcements: false, tronclass: true };
  const snapshot: TronClassSnapshot = { revision: 'binding-one', fetchedAt: new Date(now).toISOString(), courses: [], materials: [], announcements: [],
    partial: true, errors: [], homework: [{ id: 1, courseId: 2, courseName: '程式設計', title: '作業',
      deadline: '2026-12-05T15:00:00+08:00', deadlineLabel: '', submitted: null, description: 'untrusted private body', href: 'https://untrusted.invalid' }] };
  const result = await run({ tronclass: async () => snapshot }, prefs);
  expect(result.observations[0]).toMatchObject({ source: 'tronclass', state: 'unknown' });
  expect(result.observations[0].href).toBe('/tronclass?schoolId=pu#tronclass-homework-2-1');
  expect(JSON.stringify(result)).not.toMatch(/untrusted/);
  const disconnected = await run({ tronclass: async () => { throw new NuniError(403, 'TRONCLASS_AGENT_PERMISSION_REQUIRED'); } }, prefs);
  expect(disconnected.sources.find(row => row.source === 'tronclass')?.status).toBe('not_connected');
});

it('uses actual announcement publication time and isolates foreign-school records', async () => {
  const prefs = preferences(); prefs.sources = { coursework: false, calendar: false, announcements: true, tronclass: false };
  const result = await run({ announcements: async () => ({ partial: false, feed: { allUnavailable: false,
    officialAnnouncements: [], sources: [{ sourceId: 'office', office: '學務處', status: 'healthy', message: '' }],
    announcements: [
      { id: 'one', schoolId: 'pu', title: '舊公告', body: 'body', publishedAt: '2026-01-01T00:00:00.000Z' },
      { id: 'two', schoolId: 'foreign', title: '他校公告', body: '', publishedAt: '2026-12-05T04:00:00.000Z' },
    ],
  } }) }, prefs);
  expect(result.observations).toHaveLength(1);
  expect(result.observations[0].publishedAt).toBe('2026-01-01T00:00:00.000Z');
  expect(result.sources.find(row => row.source === 'announcements')?.coverage).toBe('partial');
  expect(planAgentAttention({ ...result, now, schoolId: 'pu', preferences: prefs }).candidates).toEqual([]);
});

it('retains all-day dates without turning them into appointments or conflicts', async () => {
  const prefs = preferences(); prefs.sources = { coursework: false, calendar: true, announcements: false, tronclass: false };
  query.mockImplementation(async sql => sql.includes('personal_import_ledgers') ? [{ revision: 1, updated_at: new Date(now), records: [{
    id: 'personal-event', kind: 'events', schoolId: 'pu', title: '期末週', academicYear: '115', semester: '1',
    date: '2026-12-05', endDate: '2026-12-07', allDay: true, batchId: 'test', importedAt: new Date(now).toISOString(),
    source: { type: 'paste', line: 1, rawText: 'not-for-context' },
  }] }] : [{ id: scope.accountId }]);
  const result = await run({}, prefs);
  expect(result.observations).toHaveLength(1);
  expect(parseSourceObservation(result.observations[0])).toMatchObject({ allDay: true,
    startsAt: '2026-12-04T16:00:00.000Z', endsAt: '2026-12-06T16:00:00.000Z' });
  expect(JSON.stringify(result)).not.toContain('not-for-context');
  expect(planAgentAttention({ ...result, now, schoolId: 'pu', preferences: prefs }).candidates).toEqual([]);
});

it('rejects cancellation instead of publishing a source-failure success snapshot', async () => {
  const controller = new AbortController(); controller.abort();
  await expect(createAgentAwarenessSourceCollector({ database })(scope, preferences(), controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
  expect(query).not.toHaveBeenCalled();
});
