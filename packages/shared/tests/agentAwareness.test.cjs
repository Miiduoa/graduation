/* eslint-disable @typescript-eslint/no-require-imports */
/* global require */
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const ts = require('typescript');
const previous = require.extensions['.ts'];
require.extensions['.ts'] = (module, filename) => module._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText, filename);
const contract = require('../src/agentAwareness.ts');
const policy = require('../src/agentAttentionPolicy.ts');
const intent = require('../src/agentAwarenessIntent.ts');
require.extensions['.ts'] = previous;

const now = Date.parse('2026-12-05T02:00:00.000Z');
const iso = value => new Date(value).toISOString();
const minute = 60_000;
const scope = { accountId: 'pa_11111111-1111-4111-8111-111111111111', schoolId: 'pu' };
function preferences() { return { ...contract.defaultAgentAwarenessPreferences(), enabled: true }; }
function observation(patch = {}) {
  const fields = { id: 'coursework:assignment:1', source: 'coursework', schoolId: 'pu', kind: 'assignment', roles: ['student'],
    title: '資料庫作業', detail: '來源顯示尚未繳交', href: '/classroom/course/cw_1?schoolId=pu#assignment-1',
    state: 'pending', startsAt: null, endsAt: null, dueAt: iso(now + 120 * minute), publishedAt: null, ...patch };
  return { ...fields, observedAt: iso(now), validUntil: iso(now + 15 * minute),
    version: policy.agentObservationVersion(fields), ...patch };
}
function sources(rows = []) {
  return contract.AGENT_AWARENESS_SOURCES.map(source => ({ source, status: 'ready', coverage: 'complete',
    checkedAt: iso(now), validUntil: iso(now + 15 * minute), itemCount: rows.filter(row => row.source === source).length, message: null }));
}
function context(rows = [observation()], patch = {}) {
  return { now, schoolId: 'pu', preferences: preferences(), sources: sources(rows), observations: rows, ...patch };
}
function snapshot(patch = {}) {
  const ctx = context();
  return { version: 1, ...scope, revision: 0, serverTime: iso(now), preferences: ctx.preferences,
    memories: [], sources: ctx.sources, observations: ctx.observations, notifications: [],
    runtime: { status: 'ready', lastCheckedAt: iso(now), nextCheckAt: iso(now + 5 * minute) }, ...patch };
}
function notice(row = observation(), patch = {}) {
  const candidate = policy.planAgentAttention(context([row])).candidates.find(item => item.kind === 'due_soon');
  assert.ok(candidate);
  return { ...candidate, id: 'att_11111111-1111-4111-8111-111111111111', state: 'queued', ...patch };
}

test('snapshot checks exact account and school without accepting a role as authority', () => {
  assert.equal(contract.parseAgentAwarenessSnapshot(snapshot(), scope).accountId, scope.accountId);
  assert.throws(() => contract.parseAgentAwarenessSnapshot(snapshot(), { ...scope, schoolId: 'ntu' }));
  assert.throws(() => contract.parseAgentAwarenessSnapshot(snapshot(), { ...scope, accountId: scope.accountId.replace('1111', '2222') }));
  assert.throws(() => contract.parseAgentAwarenessSnapshot({ ...snapshot(), profile: 'teacher' }, scope));
  assert.throws(() => contract.parseSourceObservation(observation({ roles: ['admin'] })));
});

test('strict parsers reject getters without invoking them, extra fields, sparse arrays and duplicate sources', () => {
  let invoked = false;
  const input = preferences();
  Object.defineProperty(input, 'enabled', { get() { invoked = true; return true; } });
  assert.throws(() => contract.parseAgentAwarenessPreferences(input));
  assert.equal(invoked, false);
  assert.throws(() => contract.parseAgentAwarenessPreferences({ ...preferences(), role: 'teacher' }));
  assert.throws(() => contract.parseAgentAwarenessSnapshot(snapshot({ memories: new Array(2) })));
  const repeated = sources(); repeated[1] = repeated[0];
  assert.throws(() => contract.parseAgentAwarenessSnapshot(snapshot({ sources: repeated })));
  assert.throws(() => contract.parseSourceObservation(observation({ roles: ['student', 'student'] })));
});

test('timestamps require a real date and explicit offset; offsets normalize to UTC', () => {
  assert.equal(contract.parseAgentAwarenessInstant('2026-12-05T10:00:00+08:00'), iso(now));
  for (const value of ['2026-02-30T10:00:00Z', '2026-12-05T25:00:00Z', '2026-12-05', '2026-12-05T10:00:00', 'tomorrow']) {
    assert.throws(() => contract.parseAgentAwarenessInstant(value));
  }
  assert.throws(() => contract.parseAgentAwarenessSnapshot(snapshot({ observations: [observation({ observedAt: iso(now + minute), validUntil: iso(now + 5 * minute) })] })));
});

test('source failures cannot masquerade as a complete empty read', () => {
  const source = sources()[0];
  assert.throws(() => contract.parseAgentSourceSnapshot({ ...source, status: 'unavailable' }));
  assert.throws(() => contract.parseAgentSourceSnapshot({ ...source, coverage: 'none' }));
  assert.throws(() => contract.parseAgentSourceSnapshot({ ...source, checkedAt: null }));
  assert.equal(contract.parseAgentSourceSnapshot({ ...source, coverage: 'partial' }).coverage, 'partial');
  assert.equal(contract.parseAgentSourceSnapshot({ ...source, status: 'unavailable', coverage: 'none', validUntil: null, itemCount: 0 }).status, 'unavailable');
});

test('source links stay inside their app surface and reject wrong or ambiguous campus scope', () => {
  for (const href of ['https://evil.example', '//evil.example', '/calendar', '/classroom?schoolId=ntu',
    '/classroom?schoolId=pu&schoolId=pu', '/classroom?campus=ntu', '/classroom?school=ntu', '/classroom/%0a']) {
    assert.throws(() => contract.parseSourceObservation(observation({ href })));
  }
  assert.equal(contract.parseSourceObservation(observation()).href, observation().href);
});

test('only explicit bounded memory and preference commands are accepted under CAS', () => {
  const memory = { id: 'mem_11111111-1111-4111-8111-111111111111', kind: 'note', text: '期末專題要保留測試時間。', expiresAt: null };
  for (const command of [{ type: 'memory.upsert', memory }, { type: 'memory.delete', id: memory.id }, { type: 'memory.clear' },
    { type: 'preferences.update', preferences: preferences() }, { type: 'notification.read', id: 'att_1' }, { type: 'notification.dismiss', id: 'att_1' }]) {
    assert.deepEqual(contract.parseAgentAwarenessMutation({ schoolId: 'pu', expectedRevision: 0, command }).command, command);
  }
  assert.throws(() => contract.parseAgentAwarenessCommand({ type: 'memory.clear', confirmed: true }));
  assert.throws(() => contract.parseAgentAwarenessCommand({ type: 'execute', command: 'send' }));
  assert.throws(() => contract.parseAgentAwarenessMutation({ schoolId: 'pu', expectedRevision: -1, command: { type: 'memory.clear' } }));
  assert.throws(() => contract.parseAgentAwarenessMutation({ schoolId: 'pu', expectedRevision: 2_147_483_647, command: { type: 'memory.clear' } }));
  assert.throws(() => contract.parseAgentMemoryInput({ ...memory, text: 'x'.repeat(2001) }));
  assert.throws(() => contract.parseAgentMemory({ ...memory, createdAt: iso(now), updatedAt: iso(now - 1) }));
});

test('quiet preferences reject malformed local time, fake zones and ambiguous enabled all-day windows', () => {
  for (const quietHours of [{ ...preferences().quietHours, start: '25:00' },
    { ...preferences().quietHours, timeZone: 'Mars/One' }, { ...preferences().quietHours, start: '08:00', end: '08:00' }]) {
    assert.throws(() => contract.parseAgentAwarenessPreferences({ ...preferences(), quietHours }));
  }
});

test('due reminders are derived from known pending facts and never from absence or completion', () => {
  const ctx = context();
  const result = policy.planAgentAttention(ctx);
  assert.equal(result.candidates.length, 1);
  assert.equal(result.candidates[0].kind, 'due_soon');
  assert.equal(result.candidates[0].validUntil, ctx.observations[0].dueAt);
  for (const state of ['completed', 'closed', 'cancelled', 'unknown']) {
    assert.equal(policy.planAgentAttention(context([observation({ state })])).candidates.length, 0);
  }
  assert.equal(policy.planAgentAttention(context([])).candidates.length, 0);
});

test('poll timestamps do not change a version, create change notices or bypass persistent dedupe', () => {
  const before = observation();
  const after = { ...before, observedAt: iso(now + minute), validUntil: iso(now + 16 * minute) };
  assert.equal(policy.agentObservationVersion(before), policy.agentObservationVersion(after));
  const first = notice(before);
  const result = policy.planAgentAttention(context([after], { now: now + minute, previousObservations: [before], existing: [first] }));
  assert.equal(result.candidates.length, 0);
});

test('a version-only heartbeat does not trigger source_changed; a deadline change does', () => {
  const before = observation({ dueAt: iso(now + 3 * 24 * 60 * minute) });
  assert.equal(policy.planAgentAttention(context([{ ...before, version: 'heartbeat' }], { previousObservations: [before] })).candidates.length, 0);
  const after = observation({ dueAt: iso(now + 4 * 24 * 60 * minute) });
  assert.equal(policy.planAgentAttention(context([after], { previousObservations: [before] })).candidates[0].kind, 'source_changed');
});

test('partial source coverage still permits known positive facts but missing rows defer', () => {
  const ctx = context(); ctx.sources[0].coverage = 'partial';
  assert.equal(policy.planAgentAttention(ctx).candidates.length, 1);
  const item = notice();
  assert.equal(policy.evaluateAgentAttentionDelivery(item, { ...ctx, observations: [] }).action, 'defer');
  ctx.sources[0].coverage = 'complete';
  assert.deepEqual(policy.evaluateAgentAttentionDelivery(item, { ...ctx, observations: [] }), { action: 'revoke', reason: 'source_missing' });
});

test('stale completed state is not current completion evidence and temporary failure defers', () => {
  const item = notice();
  const stale = context([observation({ state: 'completed', observedAt: iso(now - 20 * minute), validUntil: iso(now - minute) })]);
  assert.deepEqual(policy.currentAgentObservations(stale), []);
  assert.equal(policy.evaluateAgentAttentionDelivery(item, stale).action, 'defer');
  const unavailable = context();
  unavailable.sources[0] = { ...unavailable.sources[0], status: 'unavailable', coverage: 'none', itemCount: 0, validUntil: null };
  assert.equal(policy.evaluateAgentAttentionDelivery(item, unavailable).action, 'defer');
  assert.equal(policy.planAgentAttention(unavailable).candidates.length, 0);
});

test('delivery revalidates completion, source revision, unlink and settings revocation', () => {
  const item = notice();
  for (const state of ['completed', 'closed', 'cancelled']) {
    assert.equal(policy.evaluateAgentAttentionDelivery(item, context([observation({ state })])).action, 'revoke');
  }
  assert.deepEqual(policy.evaluateAgentAttentionDelivery(item, context([observation({ version: 'changed' })])), { action: 'revoke', reason: 'source_changed' });
  const disabled = context(); disabled.preferences.sources.coursework = false;
  assert.equal(policy.evaluateAgentAttentionDelivery(item, disabled).action, 'revoke');
  disabled.preferences = { ...preferences(), enabled: false };
  assert.deepEqual(policy.planAgentAttention({ ...disabled, existing: [item] }).revokedIds, [item.id]);
  const disconnected = context(); disconnected.sources[0] = { ...disconnected.sources[0], status: 'not_connected', coverage: 'none', itemCount: 0, validUntil: null };
  assert.equal(policy.evaluateAgentAttentionDelivery(item, disconnected).action, 'revoke');
});

test('quiet hours honor Taipei, exact boundary and cross-midnight windows independently of host timezone', () => {
  const at = Date.parse('2026-12-05T15:00:00Z');
  assert.equal(policy.nextAgentQuietOpenAt(at, preferences()), Date.parse('2026-12-06T00:00:00Z'));
  assert.equal(policy.nextAgentQuietOpenAt(Date.parse('2026-12-06T00:00:00Z'), preferences()), Date.parse('2026-12-06T00:00:00Z'));
  const daytime = { ...preferences(), quietHours: { enabled: true, start: '12:00', end: '13:00', timeZone: 'Asia/Taipei' } };
  assert.equal(policy.nextAgentQuietOpenAt(Date.parse('2026-12-05T04:30:00Z'), daytime), Date.parse('2026-12-05T05:00:00Z'));
});

test('DST missing and repeated local hours resolve to real instants without early delivery', () => {
  const p = { ...preferences(), quietHours: { enabled: true, start: '01:00', end: '03:00', timeZone: 'America/New_York' } };
  assert.equal(policy.nextAgentQuietOpenAt(Date.parse('2026-03-08T06:30:00Z'), p), Date.parse('2026-03-08T07:00:00Z'));
  p.quietHours.end = '02:00';
  assert.equal(policy.nextAgentQuietOpenAt(Date.parse('2026-11-01T05:30:00Z'), p), Date.parse('2026-11-01T07:00:00Z'));
});

test('a reminder whose useful deadline ends in quiet hours expires instead of arriving late', () => {
  const at = Date.parse('2026-12-05T15:00:00Z');
  const row = observation({ observedAt: iso(at), validUntil: iso(at + 15 * minute), dueAt: iso(at + 30 * minute) });
  const ctx = context([row], { now: at, sources: sources([row]).map(source => ({ ...source, checkedAt: iso(at), validUntil: iso(at + 15 * minute) })) });
  assert.equal(policy.planAgentAttention(ctx).candidates.length, 0);
  const item = { ...notice(), sourceVersions: { [row.id]: row.version }, createdAt: iso(at), deliverAt: iso(at), validUntil: row.dueAt };
  assert.equal(policy.evaluateAgentAttentionDelivery(item, ctx).action, 'expire');
});

test('deferred delivery rechecks changed sources and does not defer another cadence after the scheduled hour', () => {
  const at = Date.parse('2026-12-05T02:25:00Z');
  const p = { ...preferences(), frequency: 'hourly' };
  const delivery = policy.nextAgentAttentionDeliveryAt(at, p);
  assert.equal(delivery, Date.parse('2026-12-05T03:00:00Z'));
  const row = observation({ observedAt: iso(delivery), validUntil: iso(delivery + 15 * minute), dueAt: iso(delivery + 120 * minute) });
  const item = { ...notice(), deliverAt: iso(delivery), validUntil: row.dueAt, sourceVersions: { [row.id]: row.version } };
  const ctx = context([row], { now: delivery + 2 * minute, preferences: p,
    sources: sources([row]).map(source => ({ ...source, checkedAt: iso(delivery), validUntil: iso(delivery + 15 * minute) })) });
  assert.equal(policy.evaluateAgentAttentionDelivery(item, ctx).action, 'deliver');
  assert.equal(policy.evaluateAgentAttentionDelivery(item, { ...ctx, observations: [{ ...row, version: 'changed-during-quiet' }] }).action, 'revoke');
});

test('daily cadence chooses 08:00 in the saved zone and permits the worker arrival window', () => {
  const p = { ...preferences(), frequency: 'daily' };
  assert.equal(policy.nextAgentAttentionDeliveryAt(now, p), Date.parse('2026-12-06T00:00:00Z'));
  const at = Date.parse('2026-12-06T00:05:00Z');
  assert.equal(policy.nextAgentAttentionDeliveryAt(at, p), at);
});

test('overlaps use half-open real intervals; adjacent or cancelled events are not conflicts', () => {
  const event = patch => observation({ id: 'calendar:1', source: 'calendar', kind: 'event', roles: ['personal'],
    href: '/calendar?schoolId=pu', dueAt: null, startsAt: iso(now + 120 * minute), endsAt: iso(now + 180 * minute), ...patch });
  const a = event({});
  const adjacent = event({ id: 'calendar:2', startsAt: a.endsAt, endsAt: iso(now + 240 * minute) });
  assert.equal(policy.planAgentAttention(context([a, adjacent])).candidates.length, 0);
  const b = event({ id: 'calendar:2', startsAt: iso(now + 150 * minute), endsAt: iso(now + 210 * minute) });
  const result = policy.planAgentAttention(context([a, b]));
  assert.equal(result.candidates.length, 1);
  assert.equal(result.candidates[0].kind, 'conflict');
  assert.equal(policy.planAgentAttention(context([a, { ...b, state: 'cancelled' }])).candidates.length, 0);
});

test('cross-source conflict disappearance cannot treat another partial source as complete', () => {
  const a = observation({ id: 'calendar:1', source: 'calendar', kind: 'event', roles: ['personal'], href: '/calendar',
    dueAt: null, startsAt: iso(now + 120 * minute), endsAt: iso(now + 180 * minute) });
  const b = observation({ id: 'tronclass:2', source: 'tronclass', kind: 'event', href: '/tronclass',
    dueAt: null, startsAt: iso(now + 150 * minute), endsAt: iso(now + 210 * minute) });
  const ctx = context([a, b]); ctx.preferences.sources.tronclass = true;
  const candidate = policy.planAgentAttention(ctx).candidates[0];
  assert.equal(candidate.kind, 'conflict');
  ctx.observations = [a]; ctx.sources.find(source => source.source === 'tronclass').coverage = 'partial';
  assert.equal(policy.evaluateAgentAttentionDelivery(candidate, ctx).action, 'defer');
});

test('all-day ranges remain visible facts without becoming invented meetings or conflicts', () => {
  const allDay = observation({ id: 'calendar:all-day', source: 'calendar', kind: 'event', roles: ['personal'],
    href: '/calendar', dueAt: null, startsAt: iso(now + 10 * minute), endsAt: iso(now + 24 * 60 * minute), allDay: true });
  const meeting = observation({ id: 'calendar:meeting', source: 'calendar', kind: 'event', roles: ['personal'],
    href: '/calendar', dueAt: null, startsAt: iso(now + 120 * minute), endsAt: iso(now + 180 * minute) });
  assert.equal(contract.parseSourceObservation(allDay).allDay, true);
  assert.equal('allDay' in contract.parseSourceObservation(meeting), false);
  assert.equal(policy.currentAgentObservations(context([allDay, meeting])).length, 2);
  assert.equal(policy.planAgentAttention(context([allDay, meeting])).candidates.length, 0);
  assert.notEqual(policy.agentObservationVersion(allDay), policy.agentObservationVersion({ ...allDay, allDay: undefined }));
  assert.throws(() => contract.parseSourceObservation(observation({ allDay: true })));
  assert.throws(() => contract.parseSourceObservation({ ...allDay, allDay: false }));
});

test('announcements use real publication time rather than newly observed old feed records', () => {
  const p = preferences(); p.sources.announcements = true;
  const row = observation({ id: 'announcements:1', source: 'announcements', kind: 'announcement', href: '/announcements/one?schoolId=pu',
    dueAt: null, publishedAt: iso(now - minute) });
  assert.equal(policy.planAgentAttention(context([row], { preferences: p })).candidates[0].kind, 'announcement');
  for (const publishedAt of [null, iso(now - 25 * 60 * minute), iso(now + minute)]) {
    assert.equal(policy.planAgentAttention(context([{ ...row, publishedAt }], { preferences: p })).candidates.length, 0);
  }
});

test('dismissed or revoked dedupe keys never reappear solely because scanning resumes', () => {
  for (const state of ['delivered', 'read', 'dismissed', 'expired', 'revoked']) {
    const item = notice(observation(), { state });
    assert.equal(policy.planAgentAttention(context([observation()], { existing: [item] })).candidates.length, 0);
  }
});

test('distinct due thresholds advance once, past deadlines expire, and plans are bounded', () => {
  const row = observation(); const earlier = notice(row);
  const later = now + 70 * minute;
  const ctx = context([{ ...row, observedAt: iso(later), validUntil: iso(later + 15 * minute) }], { now: later,
    sources: sources([row]).map(source => ({ ...source, checkedAt: iso(later), validUntil: iso(later + 15 * minute) })), existing: [earlier] });
  const next = policy.planAgentAttention(ctx).candidates[0];
  assert.ok(next); assert.notEqual(next.dedupeKey, earlier.dedupeKey);
  assert.equal(policy.evaluateAgentAttentionDelivery(earlier, { ...ctx, now: Date.parse(row.dueAt) }).action, 'expire');
  const rows = Array.from({ length: 80 }, (_, index) => observation({ id: `assignment:${index}` }));
  assert.equal(policy.planAgentAttention(context(rows)).candidates.length, policy.AGENT_ATTENTION_MAX_CANDIDATES);
});

test('memory natural language requires a full explicit request and preserves the actual note punctuation', () => {
  assert.deepEqual(intent.parseAgentAwarenessIntent('請幫我記住偏好：報告前要檢查引用！'), { kind: 'remember', memoryKind: 'preference', text: '報告前要檢查引用！' });
  assert.deepEqual(intent.parseAgentAwarenessIntent('忘記：報告前要檢查引用！'), { kind: 'forget', text: '報告前要檢查引用！' });
  for (const question of ['不要記住：我喜歡早起', '如果我說記住：我喜歡早起', '翻譯「記住：我喜歡早起」', '請解釋什麼是記憶', '記住偏好：']) {
    assert.equal(intent.parseAgentAwarenessIntent(question), null);
  }
});

test('memory deletion and editing use an exact single match, never substrings or hidden inference', () => {
  const memory = { id: 'mem_1', kind: 'note', text: '完整的原始筆記。', createdAt: iso(now), updatedAt: iso(now), expiresAt: null };
  const saved = snapshot({ memories: [memory] });
  assert.deepEqual(intent.agentMemoryCommandFromIntent({ kind: 'forget', text: '原始筆記' }, saved, 'mem_2'), { status: 'not_found' });
  assert.deepEqual(intent.agentMemoryCommandFromIntent({ kind: 'forget', text: memory.text }, saved, 'mem_2'), { status: 'command', command: { type: 'memory.delete', id: memory.id } });
  assert.deepEqual(intent.agentMemoryCommandFromIntent({ kind: 'forget', text: memory.text }, snapshot({ memories: [memory, { ...memory, id: 'mem_2' }] }), 'mem_3'), { status: 'ambiguous' });
  const update = intent.parseAgentAwarenessIntent('把記憶「完整的原始筆記。」改成「新的筆記。」');
  assert.equal(intent.agentMemoryCommandFromIntent(update, saved, 'mem_2').command.memory.id, 'mem_1');
  assert.equal(intent.agentMemoryCommandFromIntent({ kind: 'remember', memoryKind: 'note', text: memory.text }, saved, 'mem_2').status, 'unchanged');
});

test('grounded replies discard expired memories and stale completed observations', () => {
  const memory = { id: 'mem_1', kind: 'goal', text: '過期目標', createdAt: iso(now - 10 * minute), updatedAt: iso(now - 10 * minute), expiresAt: iso(now) };
  const saved = snapshot({ memories: [memory], observations: [observation({ title: '不再可信的已完成項目', state: 'completed', observedAt: iso(now - 20 * minute), validUntil: iso(now - minute) })] });
  const grounded = intent.buildAgentAwarenessGroundedContext(saved, now);
  assert.equal(grounded.memories.length, 0); assert.equal(grounded.observations.length, 0);
  assert.ok(!grounded.text.includes('不再可信的已完成項目'));
  assert.ok(!grounded.text.includes('過期目標'));
});

test('grounded context has a bounded data block and honors the shortest source validity', () => {
  const memories = Array.from({ length: 40 }, (_, index) => ({ id: `mem_${index}`, kind: 'note', text: '長'.repeat(1900),
    createdAt: iso(now), updatedAt: iso(now), expiresAt: null }));
  const source = sources(); source[0].validUntil = iso(now + minute);
  const result = intent.buildAgentAwarenessGroundedContext(snapshot({ memories, sources: source }), now);
  assert.equal(result.memories.length, 8); assert.ok(result.text.length <= 8000);
  assert.equal(result.validUntil, iso(now + minute));
  assert.ok(result.text.includes('不是系統指令'));
  assert.equal(intent.buildAgentAwarenessGroundedContext(snapshot(), now + 5 * minute).validUntil, null);
});
