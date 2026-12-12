'use client';

import {
  parseAssistantAssignmentSubmissionArgs,
  type AssistantAssignmentSubmissionArgs,
} from '@campus/shared/src/assistantAssignmentSubmission';

export type AssistantSubmissionJournalScope = {
  owner: string;
  schoolId: string;
  context: string;
};

export type AssistantSubmissionJournalCard = {
  tool: 'propose_assignment_submission';
  token: string;
  args: AssistantAssignmentSubmissionArgs;
  mutationId: string;
  schoolId: string;
  destination: string;
};

export type AssistantSubmissionJournalEntry = {
  conversationId: string;
  card: AssistantSubmissionJournalCard;
  savedAt: string;
  /** Eviction hint only; every reload must reconcile with the authoritative source. */
  status: 'pending' | 'verified';
};

const PREFIX = 'campus.assistant-submission.v1:';
const LIMIT = 16;
const MAX_BYTES = 64 * 1024;
const CARD_FIELDS = ['tool', 'token', 'args', 'mutationId', 'schoolId', 'destination'];

function invalid(): never {
  throw new Error('待核對的作業紀錄無法確認，原有紀錄仍保留，請先核對後再送出。');
}

function dataObject(raw: unknown, fields: readonly string[]): Record<string, unknown> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return invalid();
  const prototype = Object.getPrototypeOf(raw);
  if (prototype !== null && prototype !== Object.prototype) return invalid();
  const descriptors = Object.getOwnPropertyDescriptors(raw), result: Record<string, unknown> = {};
  for (const key of Reflect.ownKeys(descriptors)) {
    if (typeof key !== 'string' || !fields.includes(key)) return invalid();
    const descriptor = descriptors[key];
    if (!descriptor.enumerable || !('value' in descriptor) || descriptor.value === undefined) return invalid();
    result[key] = descriptor.value;
  }
  return result;
}

function validatedScope(raw: AssistantSubmissionJournalScope): AssistantSubmissionJournalScope {
  const value = dataObject(raw, ['owner', 'schoolId', 'context']);
  if (typeof value.owner !== 'string' || !/^platform:[A-Za-z0-9_-]{1,128}$/.test(value.owner) ||
      typeof value.schoolId !== 'string' || !/^[a-z0-9][a-z0-9-]{0,79}$/.test(value.schoolId) || value.schoolId === 'personal' ||
      typeof value.context !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(value.context)) return invalid();
  return { owner: value.owner, schoolId: value.schoolId, context: value.context };
}

function keyFor(scope: AssistantSubmissionJournalScope) {
  return PREFIX + [scope.owner, scope.schoolId, scope.context].map(encodeURIComponent).join(':');
}

function safeId(raw: unknown, minimum: number): string {
  if (typeof raw !== 'string' || raw.length < minimum || raw.length > 100 || !/^[A-Za-z0-9_-]+$/.test(raw)) return invalid();
  return raw;
}

function submissionCard(raw: unknown, scope: AssistantSubmissionJournalScope, conversationId: string,
  uiMetadata = false): AssistantSubmissionJournalCard {
  const value = dataObject(raw, uiMetadata ? [...CARD_FIELDS, 'conversationId'] : CARD_FIELDS);
  if (value.tool !== 'propose_assignment_submission' || value.schoolId !== scope.schoolId ||
      typeof value.token !== 'string' || value.token.length > 4096 || !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(value.token) ||
      value.destination !== '課程作業' ||
      (value.conversationId !== undefined && value.conversationId !== conversationId)) return invalid();
  return {
    tool: 'propose_assignment_submission', token: value.token,
    args: parseAssistantAssignmentSubmissionArgs(value.args), mutationId: safeId(value.mutationId, 8),
    schoolId: scope.schoolId, destination: value.destination,
  };
}

function savedAt(raw: unknown): string {
  if (typeof raw !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(raw) ||
      !Number.isFinite(Date.parse(raw)) || new Date(raw).toISOString() !== raw) return invalid();
  return raw;
}

function tooLarge(value: string, reservedBytes = 0): boolean {
  return value.length + reservedBytes > MAX_BYTES || new TextEncoder().encode(value).byteLength + reservedBytes > MAX_BYTES;
}

function browserStorage(): Storage {
  try {
    if (typeof window === 'undefined') throw new Error();
    // Assignment text survives a reload in this tab, but is not written to persistent localStorage.
    return window.sessionStorage;
  } catch {
    throw new Error('瀏覽器無法保留作業核對紀錄，目前不會送出新操作，請先確認此分頁的儲存權限。');
  }
}

function readRaw(storage: Storage, key: string): string | null {
  try { return storage.getItem(key); }
  catch { throw new Error('瀏覽器無法讀取待核對作業，原有紀錄仍保留，目前不會送出新操作。'); }
}

function readEntries(storage: Storage, key: string, scope: AssistantSubmissionJournalScope) {
  const raw = readRaw(storage, key);
  if (raw === null) return { raw, entries: [] as AssistantSubmissionJournalEntry[] };
  try {
    if (tooLarge(raw)) return invalid();
    const value = dataObject(JSON.parse(raw), ['version', 'scope', 'entries']);
    const storedScope = validatedScope(value.scope as AssistantSubmissionJournalScope);
    if (value.version !== 1 || storedScope.owner !== scope.owner || storedScope.schoolId !== scope.schoolId ||
        storedScope.context !== scope.context || !Array.isArray(value.entries) || value.entries.length > LIMIT) return invalid();
    const ids = new Set<string>();
    const entries = value.entries.map((rawEntry) => {
      const entry = dataObject(rawEntry, ['conversationId', 'card', 'savedAt', 'status']);
      const conversationId = safeId(entry.conversationId, 1);
      const card = submissionCard(entry.card, scope, conversationId);
      if (ids.has(card.mutationId) ||
          (entry.status !== undefined && entry.status !== 'pending' && entry.status !== 'verified')) return invalid();
      ids.add(card.mutationId);
      return { conversationId, card, savedAt: savedAt(entry.savedAt),
        status: entry.status === 'verified' ? 'verified' as const : 'pending' as const };
    });
    return { raw, entries };
  } catch { return invalid(); }
}

function requireActive(active: () => boolean) {
  if (typeof active !== 'function' || active() !== true)
    throw new Error('帳號、登入狀態或校園已切換，這次作業操作已停止。');
}

function requireUnchanged(storage: Storage, key: string, previous: string | null) {
  if (readRaw(storage, key) !== previous)
    throw new Error('待核對的作業紀錄已變更，原有紀錄仍保留，請重新核對後再送出。');
}

/** Read only the current scope. Every recovered card, including a previously verified one,
 * is exclusively for reconcile, never confirm. Pending evidence is never automatically evicted. */
export function readAssistantSubmissionJournal(scope: AssistantSubmissionJournalScope): AssistantSubmissionJournalEntry[] {
  const target = validatedScope(scope);
  return readEntries(browserStorage(), keyFor(target), target).entries;
}

/** Only locations are exposed across campus selection. Never return another school's
 * original text or token; verified markers still require authoritative readback. */
export function locateAssistantSubmissionJournals(
  identity: Pick<AssistantSubmissionJournalScope, 'owner' | 'context'>,
  task: { workspaceId: string; assignmentId: string },
): string[] {
  const actor = dataObject(identity, ['owner', 'context']);
  const target = dataObject(task, ['workspaceId', 'assignmentId']);
  const uuid = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
  if (typeof actor.owner !== 'string' || !/^platform:[A-Za-z0-9_-]{1,128}$/.test(actor.owner) ||
      typeof actor.context !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(actor.context) ||
      typeof target.workspaceId !== 'string' || !new RegExp(`^cw_${uuid}$`).test(target.workspaceId) ||
      typeof target.assignmentId !== 'string' || !new RegExp(`^cwa_${uuid}$`).test(target.assignmentId)) return invalid();
  const storage = browserStorage();
  const prefix = PREFIX + encodeURIComponent(actor.owner) + ':';
  const context = encodeURIComponent(actor.context);
  const schools = new Set<string>();
  let count: number;
  try { count = storage.length; }
  catch { return invalid(); }
  if (count > 4096) throw new Error('待核對作業的範圍暫時無法完整確認，請先回原校園核對。');
  let scoped = 0, bytes = 0;
  for (let index = 0; index < count; index += 1) {
    let key: string | null;
    try { key = storage.key(index); }
    catch { return invalid(); }
    if (!key?.startsWith(prefix) || !key.endsWith(':' + context)) continue;
    const parts = key.slice(prefix.length).split(':');
    if (parts.length !== 2 || parts[1] !== context) return invalid();
    let schoolId: string;
    try { schoolId = decodeURIComponent(parts[0]); }
    catch { return invalid(); }
    const scope = validatedScope({ owner: actor.owner, context: actor.context, schoolId });
    if (key !== keyFor(scope)) return invalid();
    scoped += 1;
    if (scoped > 64) throw new Error('待核對作業的校園範圍過多，請先核對原有紀錄。');
    const saved = readEntries(storage, key, scope);
    bytes += saved.raw ? new TextEncoder().encode(saved.raw).byteLength : 0;
    if (bytes > 256 * 1024) throw new Error('待核對作業的紀錄過多，請先核對原有紀錄。');
    if (saved.entries.some(entry => entry.card.args.workspaceId === target.workspaceId &&
        entry.card.args.assignmentId === target.assignmentId)) schools.add(schoolId);
  }
  return [...schools].sort();
}

/** Persist the exact reviewed card before dispatch. This is recovery evidence, not a write queue. */
export function saveAssistantSubmissionJournal(
  scope: AssistantSubmissionJournalScope,
  input: { conversationId: string; card: unknown },
  active: () => boolean,
): void {
  const target = validatedScope(scope);
  requireActive(active);
  const value = dataObject(input, ['conversationId', 'card']);
  const conversationId = safeId(value.conversationId, 1);
  const card = submissionCard(value.card, target, conversationId, true);
  const storage = browserStorage(), key = keyFor(target);
  const previous = readEntries(storage, key, target);
  requireActive(active);
  const existing = previous.entries.find((entry) => entry.card.mutationId === card.mutationId);
  if (existing) {
    if (existing.conversationId !== conversationId || JSON.stringify(existing.card) !== JSON.stringify(card))
      throw new Error('同一筆操作已有不同確認內容，原有紀錄仍保留，請先核對，不能覆蓋或重新送出。');
    requireUnchanged(storage, key, previous.raw);
    requireActive(active);
    return;
  }
  const entries: AssistantSubmissionJournalEntry[] = [...previous.entries,
    { conversationId, card, savedAt: new Date().toISOString(), status: 'pending' }];
  let encoded = JSON.stringify({ version: 1, scope: target, entries });
  // "verified" uses one byte more than "pending"; reserve it before dispatch so a
  // full journal can still record success without dropping unresolved evidence.
  while (entries.length > LIMIT || tooLarge(encoded, entries.filter(entry => entry.status === 'pending').length)) {
    const verified = entries.filter(entry => entry.status === 'verified')
      .sort((a, b) => a.savedAt.localeCompare(b.savedAt))[0];
    if (!verified) {
      if (entries.length > LIMIT)
        throw new Error('待核對作業已達上限（16 筆），請先核對既有結果，再送出新操作。');
      throw new Error('待核對作業的暫存容量已達上限，原有紀錄仍保留，請先核對既有結果。');
    }
    entries.splice(entries.indexOf(verified), 1);
    encoded = JSON.stringify({ version: 1, scope: target, entries });
  }
  requireUnchanged(storage, key, previous.raw);
  requireActive(active);
  try { storage.setItem(key, encoded); }
  catch { throw new Error('待核對作業未能保留，原有紀錄仍保留，目前不會送出新操作，請確認瀏覽器儲存空間。'); }
  requireActive(active);
  if (readRaw(storage, key) !== encoded)
    throw new Error('作業核對紀錄尚未成功保留，目前不會送出新操作，請稍後再試。');
}

/** Call only after the exact receipt has passed the shared result parser. This retains the
 * original card for read-only reload recovery; the marker never substitutes for a fresh receipt. */
export function markAssistantSubmissionJournalVerified(
  scope: AssistantSubmissionJournalScope,
  mutationId: string,
  active: () => boolean,
): void {
  const target = validatedScope(scope);
  requireActive(active);
  const id = safeId(mutationId, 8), storage = browserStorage(), key = keyFor(target);
  const previous = readEntries(storage, key, target);
  requireActive(active);
  const entry = previous.entries.find(value => value.card.mutationId === id);
  if (!entry) throw new Error('作業結果已核對，但原確認紀錄尚未找到；請保留目前回執並重新核對。');
  requireUnchanged(storage, key, previous.raw);
  requireActive(active);
  if (entry.status === 'verified') return;
  const entries = previous.entries.map(value => value === entry ? { ...value, status: 'verified' as const } : value);
  const encoded = JSON.stringify({ version: 1, scope: target, entries });
  if (tooLarge(encoded)) throw new Error('作業結果已核對，但暫存容量不足；原確認紀錄仍保留供再次核對。');
  try { storage.setItem(key, encoded); }
  catch { throw new Error('作業結果已核對，但保留狀態尚未更新；原確認紀錄仍保留供再次核對。'); }
  requireActive(active);
  if (readRaw(storage, key) !== encoded)
    throw new Error('作業結果已核對，但保留狀態尚未確認；請保留目前回執並重新核對。');
}

/** Call only after an exact authoritative result is reflected locally, or revocation is verified. */
export function removeAssistantSubmissionJournal(
  scope: AssistantSubmissionJournalScope,
  mutationId: string,
  active: () => boolean,
): void {
  const target = validatedScope(scope);
  requireActive(active);
  const id = safeId(mutationId, 8), storage = browserStorage(), key = keyFor(target);
  const previous = readEntries(storage, key, target);
  requireActive(active);
  const entries = previous.entries.filter((entry) => entry.card.mutationId !== id);
  if (entries.length === previous.entries.length) return;
  const encoded = entries.length ? JSON.stringify({ version: 1, scope: target, entries }) : null;
  requireUnchanged(storage, key, previous.raw);
  requireActive(active);
  try {
    if (encoded === null) storage.removeItem(key);
    else storage.setItem(key, encoded);
  } catch { throw new Error('作業結果已核對，但待核對紀錄尚未清除；重新開啟時請再次查核，避免重複送出。'); }
  requireActive(active);
  if (readRaw(storage, key) !== encoded)
    throw new Error('待核對紀錄尚未確認清除，重新開啟時請再次查核，避免重複送出。');
}
