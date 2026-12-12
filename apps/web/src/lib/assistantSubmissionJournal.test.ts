import { beforeEach, expect, it, vi } from 'vitest';
import {
  readAssistantSubmissionJournal,
  locateAssistantSubmissionJournals,
  markAssistantSubmissionJournalVerified,
  removeAssistantSubmissionJournal,
  saveAssistantSubmissionJournal,
  type AssistantSubmissionJournalScope,
} from './assistantSubmissionJournal';

const scope: AssistantSubmissionJournalScope = { owner: 'platform:account_one', schoolId: 'pu', context: 'A'.repeat(43) };
const active = () => true;
const args = {
  workspaceId: 'cw_11111111-1111-4111-8111-111111111111',
  assignmentId: 'cwa_22222222-2222-4222-8222-222222222222',
  body: '第一段：學生提供的文字。\n第二段包含「引號」、反斜線 \\ 與 emoji 📝。',
  courseTitle: '資料庫系統', assignmentTitle: '期末作業',
  bodyHash: 'a'.repeat(64), sourceFingerprint: 'b'.repeat(64), dueAt: '2026-12-31T15:59:00.000Z',
};
function input(id = 'av2_1234567890abcdef1234567890abcdef') {
  return { conversationId: 'conversation_one', card: {
    tool: 'propose_assignment_submission', token: 'signed_body.signature', args: { ...args },
    mutationId: id, schoolId: 'pu', destination: '課程作業',
  } };
}
function methods(): Storage {
  return Object.hasOwn(sessionStorage, 'setItem') ? sessionStorage : Object.getPrototypeOf(sessionStorage);
}
function storedKey() {
  expect(sessionStorage.length).toBe(1);
  return sessionStorage.key(0)!;
}
function snapshot() { return sessionStorage.getItem(storedKey()); }
beforeEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  sessionStorage.clear();
  localStorage.clear();
});

it('locates only exact task locations in this account and context without exposing other-school content', () => {
  saveAssistantSubmissionJournal(scope, input(), active);
  const second = { ...scope, schoolId: 'nthu' };
  saveAssistantSubmissionJournal(second, { ...input(), card: { ...input().card, schoolId: 'nthu' } }, active);
  markAssistantSubmissionJournalVerified(second, input().card.mutationId, active);
  const locations = locateAssistantSubmissionJournals({ owner: scope.owner, context: scope.context }, {
    workspaceId: args.workspaceId, assignmentId: args.assignmentId,
  });
  expect(locations).toEqual(['nthu', 'pu']);
  expect(JSON.stringify(locations)).not.toMatch(/token|第一段|signed_body|verified/);
});

it('does not read raw journal values belonging to another account or context during location lookup', () => {
  saveAssistantSubmissionJournal(scope, input(), active);
  const mine = storedKey();
  saveAssistantSubmissionJournal({ ...scope, owner: 'platform:another_account' }, input(), active);
  saveAssistantSubmissionJournal({ ...scope, context: 'B'.repeat(43) }, input(), active);
  const read = vi.spyOn(methods(), 'getItem');
  expect(locateAssistantSubmissionJournals({ owner: scope.owner, context: scope.context }, {
    workspaceId: args.workspaceId, assignmentId: args.assignmentId,
  })).toEqual(['pu']);
  expect(read.mock.calls.map(call => call[0])).toEqual([mine]);
});

it.each(['workspaceId', 'assignmentId'] as const)('does not block an unrelated %s', field => {
  saveAssistantSubmissionJournal(scope, input(), active);
  expect(locateAssistantSubmissionJournals({ owner: scope.owner, context: scope.context }, {
    workspaceId: args.workspaceId, assignmentId: args.assignmentId,
    [field]: `${field === 'workspaceId' ? 'cw' : 'cwa'}_99999999-9999-4999-8999-999999999999`,
  })).toEqual([]);
});

it('treats corrupt same-actor storage as a read failure instead of an empty lookup', () => {
  saveAssistantSubmissionJournal(scope, input(), active);
  sessionStorage.setItem(storedKey(), '{broken');
  expect(() => locateAssistantSubmissionJournals({ owner: scope.owner, context: scope.context }, {
    workspaceId: args.workspaceId, assignmentId: args.assignmentId,
  })).toThrow('無法確認');
});

it('rejects noncanonical campus keys for the same actor without reading their values', () => {
  const key = `campus.assistant-submission.v1:${encodeURIComponent(scope.owner)}:%70u:${scope.context}`;
  sessionStorage.setItem(key, 'not readable');
  const read = vi.spyOn(methods(), 'getItem');
  expect(() => locateAssistantSubmissionJournals({ owner: scope.owner, context: scope.context }, {
    workspaceId: args.workspaceId, assignmentId: args.assignmentId,
  })).toThrow();
  expect(read).not.toHaveBeenCalled();
});

it('bounds the number of matching campus journals', () => {
  for (let index = 0; index < 65; index += 1) {
    const schoolId = `school-${index}`;
    saveAssistantSubmissionJournal({ ...scope, schoolId }, { ...input(), card: { ...input().card, schoolId } }, active);
  }
  expect(() => locateAssistantSubmissionJournals({ owner: scope.owner, context: scope.context }, {
    workspaceId: args.workspaceId, assignmentId: args.assignmentId,
  })).toThrow('範圍過多');
});

it('bounds aggregate data read from the same actor', () => {
  for (let index = 0; index < 10; index += 1) {
    const schoolId = `school-${index}`;
    const value = input();
    value.card.schoolId = schoolId;
    value.card.args.body = '測'.repeat(8000);
    saveAssistantSubmissionJournal({ ...scope, schoolId }, value, active);
    const next = input('av2_other_1234567890abcdef1234567890');
    next.card.schoolId = schoolId;
    next.card.args.body = '測'.repeat(8000);
    saveAssistantSubmissionJournal({ ...scope, schoolId }, next, active);
  }
  expect(() => locateAssistantSubmissionJournals({ owner: scope.owner, context: scope.context }, {
    workspaceId: args.workspaceId, assignmentId: args.assignmentId,
  })).toThrow('紀錄過多');
});

it('retains the exact reviewed text and original card across reload without making a request', async () => {
  const fetch = vi.fn();
  vi.stubGlobal('fetch', fetch);
  saveAssistantSubmissionJournal(scope, input(), active);
  const expected = readAssistantSubmissionJournal(scope);
  expect(expected).toEqual([{ ...input(), savedAt: expect.any(String), status: 'pending' }]);
  expect(new Date(expected[0].savedAt).toISOString()).toBe(expected[0].savedAt);
  vi.resetModules();
  const reloaded = await import('./assistantSubmissionJournal');
  expect(reloaded.readAssistantSubmissionJournal(scope)).toEqual(expected);
  expect(localStorage.length).toBe(0);
  expect(fetch).not.toHaveBeenCalled();
  expect(snapshot()).not.toMatch(/history|question|sessionHandle|consent|grade|rawText/);
});

it('returns detached copies and never replaces an exact duplicate or changes its saved time', () => {
  const value = input();
  saveAssistantSubmissionJournal(scope, value, active);
  const before = snapshot();
  value.card.args.body = 'caller edit';
  const read = readAssistantSubmissionJournal(scope);
  read[0].card.args.body = 'consumer edit';
  read[0].conversationId = 'different';
  expect(readAssistantSubmissionJournal(scope)[0].card.args.body).toBe(args.body);
  saveAssistantSubmissionJournal(scope, input(), active);
  expect(snapshot()).toBe(before);
});

it.each(['token', 'args', 'conversationId'] as const)('refuses to replace the same mutation when %s changes', (field) => {
  saveAssistantSubmissionJournal(scope, input(), active);
  const before = snapshot(), next = input();
  if (field === 'token') next.card.token = 'different.signature';
  if (field === 'args') next.card.args.body = '另一份文字';
  if (field === 'conversationId') next.conversationId = 'different_conversation';
  expect(() => saveAssistantSubmissionJournal(scope, next, active)).toThrow('不同確認內容');
  expect(snapshot()).toBe(before);
});

it('accepts only matching UI conversation metadata and does not duplicate it in storage', () => {
  const value = input();
  saveAssistantSubmissionJournal(scope, { ...value, card: { ...value.card, conversationId: value.conversationId } }, active);
  expect(readAssistantSubmissionJournal(scope)[0].card).not.toHaveProperty('conversationId');
  const before = snapshot();
  expect(() => saveAssistantSubmissionJournal(scope, {
    ...value, card: { ...value.card, conversationId: 'another_conversation' },
  }, active)).toThrow();
  expect(snapshot()).toBe(before);
});

it('reads only the exact account, school and session without enumerating other namespaces', () => {
  saveAssistantSubmissionJournal(scope, input(), active);
  const oldKey = storedKey();
  const enumerate = vi.spyOn(methods(), 'key'), read = vi.spyOn(methods(), 'getItem');
  for (const changed of [
    { ...scope, owner: 'platform:account_two' }, { ...scope, schoolId: 'ntu' }, { ...scope, context: 'B'.repeat(43) },
  ]) expect(readAssistantSubmissionJournal(changed)).toEqual([]);
  expect(read).toHaveBeenCalledTimes(3);
  expect(read.mock.calls.every(([key]) => key !== oldKey)).toBe(true);
  expect(enumerate).not.toHaveBeenCalled();
  expect(readAssistantSubmissionJournal(scope)).toHaveLength(1);
});

it.each(['owner', 'schoolId', 'context'] as const)('rejects evidence copied into another %s namespace', (field) => {
  saveAssistantSubmissionJournal(scope, input(), active);
  const original = snapshot();
  const changed = { ...scope, [field]: field === 'owner' ? 'platform:account_two' : field === 'schoolId' ? 'ntu' : 'B'.repeat(43) };
  const get = vi.spyOn(methods(), 'getItem');
  readAssistantSubmissionJournal(changed);
  const otherKey = get.mock.calls.at(-1)![0];
  get.mockRestore();
  sessionStorage.setItem(otherKey, original!);
  expect(() => readAssistantSubmissionJournal(changed)).toThrow();
  expect(readAssistantSubmissionJournal(scope)).toHaveLength(1);
  expect(sessionStorage.getItem(otherKey)).toBe(original);
});

it.each([
  { ...scope, owner: 'school:account_one' }, { ...scope, owner: 'platform:' },
  { ...scope, owner: 'platform:one:two' }, { ...scope, context: 'ps_' + 'x'.repeat(43) },
  { ...scope, context: 'short' }, { ...scope, schoolId: 'personal' }, { ...scope, schoolId: '../pu' },
])('rejects invalid scope before touching storage: %j', (invalid) => {
  const get = vi.spyOn(methods(), 'getItem'), set = vi.spyOn(methods(), 'setItem'), remove = vi.spyOn(methods(), 'removeItem');
  expect(() => readAssistantSubmissionJournal(invalid)).toThrow();
  expect(() => saveAssistantSubmissionJournal(invalid, input(), active)).toThrow();
  expect(() => removeAssistantSubmissionJournal(invalid, input().card.mutationId, active)).toThrow();
  expect(get).not.toHaveBeenCalled(); expect(set).not.toHaveBeenCalled(); expect(remove).not.toHaveBeenCalled();
});

it.each([
  { tool: 'propose_personal_event' }, { tool: 'propose_food_order' }, { schoolId: 'ntu' },
  { mutationId: 'short' }, { mutationId: '../mutation' }, { token: '' }, { token: 'not_signed' },
  { token: 'body.signature.extra' }, { token: 'x'.repeat(4096) + '.s' }, { destination: '其他目的地' },
  { args: { ...args, grade: 'PRIVATE_GRADE' } }, { args: { ...args, body: ' padded ' } },
  { args: { ...args, body: 'x'.repeat(8001) } }, { args: { ...args, assignmentId: args.workspaceId } },
  { args: { ...args, bodyHash: 'unverified' } }, { args: { ...args, dueAt: '2026-02-30T00:00:00.000Z' } },
  { sourceBound: 'grading-queue' }, { coursework: true }, { consent: true },
])('rejects unsupported, malformed or extra card data without changing existing evidence: %j', (patch) => {
  saveAssistantSubmissionJournal(scope, input(), active);
  const before = snapshot(), next = input('av2_second_assignment');
  expect(() => saveAssistantSubmissionJournal(scope, { ...next, card: { ...next.card, ...patch } }, active)).toThrow();
  expect(snapshot()).toBe(before);
});

it('rejects unknown input fields, missing identity and accessors without invoking getters', () => {
  const getter = vi.fn(() => input().card);
  expect(() => saveAssistantSubmissionJournal(scope,
    Object.defineProperty({ conversationId: 'valid' }, 'card', { enumerable: true, get: getter }) as never, active)).toThrow();
  const argGetter = vi.fn(() => args.body);
  expect(() => saveAssistantSubmissionJournal(scope, { ...input(), card: {
    ...input().card, args: Object.defineProperty({ ...args }, 'body', { enumerable: true, get: argGetter }),
  } }, active)).toThrow();
  expect(getter).not.toHaveBeenCalled(); expect(argGetter).not.toHaveBeenCalled();
  expect(() => saveAssistantSubmissionJournal(scope, { ...input(), conversationId: '../other' }, active)).toThrow();
  expect(() => saveAssistantSubmissionJournal(scope, { ...input(), history: [] } as never, active)).toThrow();
  expect(() => saveAssistantSubmissionJournal(scope, { ...input(), card: { ...input().card, token: undefined } }, active)).toThrow();
  expect(sessionStorage.length).toBe(0);
});

it('does not discard old unresolved evidence, corrupt documents or duplicate operations', () => {
  saveAssistantSubmissionJournal(scope, input(), active);
  const key = storedKey(), valid = JSON.parse(snapshot()!);
  valid.entries[0].savedAt = '2020-01-01T00:00:00.000Z';
  sessionStorage.setItem(key, JSON.stringify(valid));
  expect(readAssistantSubmissionJournal(scope)[0].savedAt).toBe('2020-01-01T00:00:00.000Z');
  for (const corrupt of ['{broken', JSON.stringify({ ...valid, version: 2 }), JSON.stringify({ ...valid, history: [] }),
    JSON.stringify({ ...valid, entries: [...valid.entries, ...valid.entries] }),
    JSON.stringify({ ...valid, entries: [{ ...valid.entries[0], savedAt: 'not-a-date' }] }), 'x'.repeat(65537)]) {
    sessionStorage.setItem(key, corrupt);
    expect(() => readAssistantSubmissionJournal(scope)).toThrow();
    expect(() => saveAssistantSubmissionJournal(scope, input('av2_second_assignment'), active)).toThrow();
    expect(() => removeAssistantSubmissionJournal(scope, input().card.mutationId, active)).toThrow();
    expect(sessionStorage.getItem(key)).toBe(corrupt);
  }
});

it('caps unresolved cards at 16 without evicting an earlier operation', () => {
  for (let i = 0; i < 16; i++) saveAssistantSubmissionJournal(scope, input('mutation_' + i), active);
  const before = snapshot();
  expect(readAssistantSubmissionJournal(scope)).toHaveLength(16);
  expect(() => saveAssistantSubmissionJournal(scope, input('mutation_17'), active)).toThrow('上限');
  expect(snapshot()).toBe(before);
  saveAssistantSubmissionJournal(scope, input('mutation_0'), active);
  expect(snapshot()).toBe(before);
});

it('enforces 64 KiB in UTF-8 bytes while preserving every previously saved text', () => {
  let saved = 0, rejected = false;
  for (let i = 0; i < 16; i++) {
    const value = input('large_mutation_' + i), before = sessionStorage.length ? snapshot() : null;
    try {
      saveAssistantSubmissionJournal(scope, { ...value, card: { ...value.card, args: { ...args, body: '學'.repeat(8000) } } }, active);
      saved++;
    } catch (error) {
      expect(String(error)).toContain('容量');
      expect(snapshot()).toBe(before);
      rejected = true;
      break;
    }
  }
  expect(rejected).toBe(true);
  expect(saved).toBeGreaterThan(0);
  expect(readAssistantSubmissionJournal(scope)).toHaveLength(saved);
});

it('fails closed when storage throws or silently discards writes', () => {
  saveAssistantSubmissionJournal(scope, input(), active);
  const before = snapshot();
  const set = vi.spyOn(methods(), 'setItem').mockImplementation(() => { throw new DOMException('full', 'QuotaExceededError'); });
  expect(() => saveAssistantSubmissionJournal(scope, input('av2_second_assignment'), active)).toThrow();
  expect(snapshot()).toBe(before);
  set.mockImplementation(() => {});
  expect(() => saveAssistantSubmissionJournal(scope, input('av2_second_assignment'), active)).toThrow();
  expect(snapshot()).toBe(before);
  set.mockRestore();
  const get = vi.spyOn(methods(), 'getItem').mockImplementation(() => { throw new Error('disabled'); });
  expect(() => readAssistantSubmissionJournal(scope)).toThrow();
  expect(() => saveAssistantSubmissionJournal(scope, input(), active)).toThrow();
  get.mockRestore();
  expect(snapshot()).toBe(before);
});

it('checks active account, school and session before mutation and again after reading storage', () => {
  saveAssistantSubmissionJournal(scope, input(), active);
  const before = snapshot();
  expect(() => saveAssistantSubmissionJournal(scope, input('av2_second_assignment'), () => false)).toThrow('已切換');
  expect(() => removeAssistantSubmissionJournal(scope, input().card.mutationId, () => false)).toThrow('已切換');
  let current = true;
  const original = sessionStorage.getItem.bind(sessionStorage);
  const get = vi.spyOn(methods(), 'getItem').mockImplementation((key) => { current = false; return original(key); });
  expect(() => saveAssistantSubmissionJournal(scope, input('av2_second_assignment'), () => current)).toThrow('已切換');
  current = true;
  expect(() => removeAssistantSubmissionJournal(scope, input().card.mutationId, () => current)).toThrow('已切換');
  get.mockRestore();
  expect(snapshot()).toBe(before);
});

it('does not overwrite a journal changed between the initial read and storage mutation', () => {
  saveAssistantSubmissionJournal(scope, input(), active);
  const key = storedKey(), before = snapshot()!, changed = JSON.stringify({ ...JSON.parse(before), entries: [] });
  const original = sessionStorage.getItem.bind(sessionStorage);
  let reads = 0;
  const get = vi.spyOn(methods(), 'getItem').mockImplementation((target) => {
    if (target === key && ++reads === 2) sessionStorage.setItem(key, changed);
    return original(target);
  });
  expect(() => saveAssistantSubmissionJournal(scope, input('av2_second_assignment'), active)).toThrow('已變更');
  get.mockRestore();
  expect(sessionStorage.getItem(key)).toBe(changed);
});

it('removes only the verified mutation and preserves other operations and sessions', () => {
  saveAssistantSubmissionJournal(scope, input(), active);
  saveAssistantSubmissionJournal(scope, input('av2_second_assignment'), active);
  const other = { ...scope, context: 'B'.repeat(43) };
  saveAssistantSubmissionJournal(other, input(), active);
  const initial = readAssistantSubmissionJournal(other);
  removeAssistantSubmissionJournal(scope, input().card.mutationId, active);
  expect(readAssistantSubmissionJournal(scope).map((item) => item.card.mutationId)).toEqual(['av2_second_assignment']);
  removeAssistantSubmissionJournal(scope, input().card.mutationId, active);
  expect(readAssistantSubmissionJournal(scope)).toHaveLength(1);
  removeAssistantSubmissionJournal(scope, 'av2_second_assignment', active);
  expect(readAssistantSubmissionJournal(scope)).toEqual([]);
  expect(readAssistantSubmissionJournal(other)).toEqual(initial);
});

it('retains the original card when cleanup silently fails', () => {
  saveAssistantSubmissionJournal(scope, input(), active);
  const before = snapshot(), remove = vi.spyOn(methods(), 'removeItem').mockImplementation(() => {});
  expect(() => removeAssistantSubmissionJournal(scope, input().card.mutationId, active)).toThrow();
  remove.mockRestore();
  expect(snapshot()).toBe(before);
});

it('retains a verified card across reload exclusively for a new read-only receipt check', async () => {
  saveAssistantSubmissionJournal(scope, input(), active);
  const original = readAssistantSubmissionJournal(scope)[0];
  markAssistantSubmissionJournalVerified(scope, input().card.mutationId, active);
  const expected = { ...original, status: 'verified' };
  expect(readAssistantSubmissionJournal(scope)).toEqual([expected]);
  const before = snapshot();
  markAssistantSubmissionJournalVerified(scope, input().card.mutationId, active);
  saveAssistantSubmissionJournal(scope, input(), active);
  expect(snapshot()).toBe(before);
  vi.resetModules();
  const fetch = vi.fn(); vi.stubGlobal('fetch', fetch);
  const reloaded = await import('./assistantSubmissionJournal');
  expect(reloaded.readAssistantSubmissionJournal(scope)).toEqual([expected]);
  expect(fetch).not.toHaveBeenCalled();
  expect(localStorage.length).toBe(0);
});

it('reads old records without a status as pending and never infers that they succeeded', () => {
  saveAssistantSubmissionJournal(scope, input(), active);
  const key = storedKey(), saved = JSON.parse(snapshot()!);
  delete saved.entries[0].status;
  sessionStorage.setItem(key, JSON.stringify(saved));
  expect(readAssistantSubmissionJournal(scope)[0].status).toBe('pending');
  markAssistantSubmissionJournalVerified(scope, input().card.mutationId, active);
  expect(readAssistantSubmissionJournal(scope)[0].status).toBe('verified');
});

it.each([null, true, 'complete', 'executing'])('preserves invalid stored status %j and refuses to mark it verified', (status) => {
  saveAssistantSubmissionJournal(scope, input(), active);
  const key = storedKey(), saved = JSON.parse(snapshot()!);
  saved.entries[0].status = status;
  const corrupt = JSON.stringify(saved);
  sessionStorage.setItem(key, corrupt);
  expect(() => readAssistantSubmissionJournal(scope)).toThrow();
  expect(() => markAssistantSubmissionJournalVerified(scope, input().card.mutationId, active)).toThrow();
  expect(sessionStorage.getItem(key)).toBe(corrupt);
});

it('at 16 entries evicts only the oldest verified card and preserves every pending card', () => {
  for (let i = 0; i < 16; i++) saveAssistantSubmissionJournal(scope, input('mutation_' + i), active);
  const key = storedKey(), saved = JSON.parse(snapshot()!);
  saved.entries[1].savedAt = '2021-01-01T00:00:00.000Z';
  saved.entries[5].savedAt = '2020-01-01T00:00:00.000Z';
  sessionStorage.setItem(key, JSON.stringify(saved));
  markAssistantSubmissionJournalVerified(scope, 'mutation_1', active);
  markAssistantSubmissionJournalVerified(scope, 'mutation_5', active);
  saveAssistantSubmissionJournal(scope, input('mutation_16'), active);
  const first = readAssistantSubmissionJournal(scope);
  expect(first).toHaveLength(16);
  expect(first.some(entry => entry.card.mutationId === 'mutation_5')).toBe(false);
  expect(first.find(entry => entry.card.mutationId === 'mutation_1')?.status).toBe('verified');
  expect(first.filter(entry => entry.status === 'pending')).toHaveLength(15);
  saveAssistantSubmissionJournal(scope, input('mutation_17'), active);
  const second = readAssistantSubmissionJournal(scope);
  expect(second).toHaveLength(16);
  expect(second.every(entry => entry.status === 'pending')).toBe(true);
  expect(second.map(entry => entry.card.mutationId)).toContain('mutation_0');
  const before = snapshot();
  expect(() => saveAssistantSubmissionJournal(scope, input('mutation_18'), active)).toThrow('上限');
  expect(snapshot()).toBe(before);
});

it('makes room at the UTF-8 limit using only verified evidence', () => {
  const large = (id: string) => {
    const value = input(id);
    return { ...value, card: { ...value.card, args: { ...args, body: '學'.repeat(8000) } } };
  };
  saveAssistantSubmissionJournal(scope, large('av2_verified_text'), active);
  saveAssistantSubmissionJournal(scope, large('av2_pending_text'), active);
  markAssistantSubmissionJournalVerified(scope, 'av2_verified_text', active);
  saveAssistantSubmissionJournal(scope, large('av2_new_text'), active);
  expect(readAssistantSubmissionJournal(scope).map(entry => entry.card.mutationId))
    .toEqual(['av2_pending_text', 'av2_new_text']);
  expect(readAssistantSubmissionJournal(scope).every(entry => entry.card.args.body === '學'.repeat(8000))).toBe(true);
});

it('preserves all evidence when evicting verified cards still cannot fit the next submission', () => {
  for (const id of ['av2_first_pending', 'av2_second_pending']) {
    const value = input(id);
    saveAssistantSubmissionJournal(scope, { ...value, card: { ...value.card, args: { ...args, body: '學'.repeat(8000) } } }, active);
  }
  saveAssistantSubmissionJournal(scope, input('av2_small_verified'), active);
  markAssistantSubmissionJournalVerified(scope, 'av2_small_verified', active);
  const before = snapshot(), value = input('av2_third_pending');
  expect(() => saveAssistantSubmissionJournal(scope,
    { ...value, card: { ...value.card, args: { ...args, body: '學'.repeat(8000) } } }, active)).toThrow('容量');
  expect(snapshot()).toBe(before);
  expect(readAssistantSubmissionJournal(scope)).toHaveLength(3);
});

it('requires the original scoped card and an active session before marking verified', () => {
  saveAssistantSubmissionJournal(scope, input(), active);
  const before = snapshot();
  expect(() => markAssistantSubmissionJournalVerified(scope, 'av2_not_recorded', active)).toThrow('尚未找到');
  expect(() => markAssistantSubmissionJournalVerified(scope, input().card.mutationId, () => false)).toThrow('已切換');
  expect(() => markAssistantSubmissionJournalVerified({ ...scope, context: 'B'.repeat(43) }, input().card.mutationId, active)).toThrow('尚未找到');
  expect(snapshot()).toBe(before);
});

it('does not report a verified marker when storage rejects or discards it', () => {
  saveAssistantSubmissionJournal(scope, input(), active);
  const before = snapshot(), set = vi.spyOn(methods(), 'setItem').mockImplementation(() => { throw new Error('full'); });
  expect(() => markAssistantSubmissionJournalVerified(scope, input().card.mutationId, active)).toThrow();
  expect(snapshot()).toBe(before);
  set.mockImplementation(() => {});
  expect(() => markAssistantSubmissionJournalVerified(scope, input().card.mutationId, active)).toThrow();
  set.mockRestore();
  expect(snapshot()).toBe(before);
  expect(readAssistantSubmissionJournal(scope)[0].status).toBe('pending');
});

it('reserves enough capacity to mark every saved pending card verified even at the byte boundary', () => {
  const withBody = (id: string, length: number) => {
    const value = input(id);
    return { ...value, card: { ...value.card, args: { ...args, body: 'a'.repeat(length) } } };
  };
  for (let i = 0; i < 7; i++) saveAssistantSubmissionJournal(scope, withBody('boundary_' + i, 8000), active);
  saveAssistantSubmissionJournal(scope, withBody('boundary_7', 1), active);
  const remaining = 64 * 1024 - new TextEncoder().encode(snapshot()!).byteLength;
  expect(remaining).toBeGreaterThan(8);
  expect(remaining).toBeLessThan(8000);
  removeAssistantSubmissionJournal(scope, 'boundary_7', active);
  expect(() => saveAssistantSubmissionJournal(scope, withBody('boundary_7', 1 + remaining), active)).toThrow('容量');
  saveAssistantSubmissionJournal(scope, withBody('boundary_7', 1 + remaining - 8), active);
  for (let i = 0; i < 8; i++) markAssistantSubmissionJournalVerified(scope, 'boundary_' + i, active);
  expect(readAssistantSubmissionJournal(scope)).toHaveLength(8);
  expect(readAssistantSubmissionJournal(scope).every(entry => entry.status === 'verified')).toBe(true);
  expect(new TextEncoder().encode(snapshot()!).byteLength).toBe(64 * 1024);
});
