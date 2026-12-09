'use client';

import { sha256 } from 'js-sha256';
import { createPlanProtection } from './assistantPlanProtection';
import {
  createPlanDraftStorage,
  draftDataArray,
  draftDataObject,
  draftRawContent as rawContent,
  draftSourceValue as sourceValue,
  type PlanDraft,
  type PlanDraftClearResult,
  type PlanDraftReadResult,
  type PlanDraftSaveResult,
  type PlanDraftScope as RevisionDraftScope,
  type PlanDraftSource as RevisionDraftSource,
} from './assistantPlanDraftStorage';

export type {
  PlanDraftScope as RevisionDraftScope,
  PlanDraftSource as RevisionDraftSource,
} from './assistantPlanDraftStorage';
export type RevisionDraftContent = { instruction: string; protectedIndices: number[] };
export type RevisionDraft = PlanDraft<RevisionDraftContent>;
export type RevisionDraftReadResult = PlanDraftReadResult<RevisionDraft>;
export type RevisionDraftSaveResult = PlanDraftSaveResult<RevisionDraft>;
export type RevisionDraftClearResult = PlanDraftClearResult;

export const REVISION_DRAFT_TTL_MS = 30 * 60 * 1000;
const INVALID = '修改草稿內容無法核對，請重新編輯。';
const REMOVE = '修改草稿尚未確認清除，請保留目前頁面並稍後再試。';

function invalid(): never { throw new Error(INVALID); }
function contentValue(content: unknown, source: RevisionDraftSource): RevisionDraftContent {
  const value = draftDataObject(content, ['instruction', 'protectedIndices']);
  if (typeof value.instruction !== 'string' || value.instruction.length > 300) return invalid();
  const indices = draftDataArray(value.protectedIndices, 16), seen = new Set<number>();
  for (const index of indices) {
    if (typeof index !== 'number' || !Number.isInteger(index) || index < 0 ||
      index >= source.events.length || seen.has(index)) return invalid();
    seen.add(index);
  }
  return { instruction: value.instruction, protectedIndices: [...seen].sort((left, right) => left - right) };
}

const storage = createPlanDraftStorage<RevisionDraftContent>({
  prefix: 'campus.assistant-plan-draft.v1:',
  ttl: REVISION_DRAFT_TTL_MS,
  maxBytes: 16 * 1024,
  contentFields: ['instruction', 'protectedIndices'],
  contentValue,
  isEmpty: content => content.instruction === '' && content.protectedIndices.length === 0,
  // A supplied revision ID is a lease for this scope, even when the source differs.
  clearMatchOrder: 'id-first',
  messages: {
    invalid: INVALID,
    inactive: '帳號、登入狀態或校園已切換，這次草稿儲存已停止。',
    storage: '瀏覽器無法存取修改草稿；目前文字仍需由此頁保留，重新載入後可能遺失。',
    read: '瀏覽器無法讀取修改草稿，請保留目前頁面並稍後再試。',
    save: '修改草稿尚未確認儲存，請保留目前頁面並確認瀏覽器儲存空間。',
    remove: REMOVE,
    emptySave: REMOVE,
    changed: '修改草稿已有更新，這次沒有覆蓋或清除較新的內容。',
    expired: '修改草稿已超過 30 分鐘，請重新編輯。',
  },
});

/** The hash is cleanup ownership only. It does not authorize execution or preserve an old token. */
export function revisionDraftSource(cards: readonly { mutationId: string; tool: string; schoolId: string; args: unknown }[]): RevisionDraftSource {
  let rows: unknown[];
  try { rows = draftDataArray(cards, 16); }
  catch { return invalid(); }
  if (!rows.length) return invalid();
  const ids = new Set<string>();
  let school: string | undefined;
  const events = rows.map(raw => {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return invalid();
    // Real cards contain other UI/signature metadata; never read or persist those fields.
    const selected: Record<string, unknown> = {};
    for (const field of ['mutationId', 'tool', 'schoolId', 'args']) {
      const descriptor = Object.getOwnPropertyDescriptor(raw, field);
      if (!descriptor?.enumerable || !('value' in descriptor)) return invalid();
      selected[field] = descriptor.value;
    }
    if (selected.tool !== 'propose_personal_event' || typeof selected.mutationId !== 'string' ||
      !/^[A-Za-z0-9_-]{1,128}$/.test(selected.mutationId) || ids.has(selected.mutationId) ||
      typeof selected.schoolId !== 'string' || !/^[a-z0-9][a-z0-9-]{0,79}$/.test(selected.schoolId) || selected.schoolId === 'personal' ||
      (school !== undefined && selected.schoolId !== school)) return invalid();
    school = selected.schoolId;
    ids.add(selected.mutationId);
    return selected.args;
  });
  const validated = createPlanProtection(events, []).originalEvents;
  return { key: sha256(JSON.stringify([[...ids], rawContent(validated)])), events: validated };
}

/** Compare the complete ordered content, allowing fresh card IDs but never guessing by title. */
export function revisionDraftContentMatches(draft: RevisionDraft, source: RevisionDraftSource): boolean {
  try {
    const validated = storage.validate(draft);
    return rawContent(validated.source.events) === rawContent(sourceValue(source).events);
  } catch { return false; }
}

/** Read only this scope. Reads never renew the 30-minute lifetime. */
export const readRevisionDraft = storage.read;

/**
 * This stores unfinished input only; restoring it cannot confirm, cancel or send.
 * An empty edit returns draft:null even when another source remains untouched.
 */
export function saveRevisionDraft(
  scope: RevisionDraftScope, source: RevisionDraftSource, content: RevisionDraftContent,
  active: () => boolean, now = Date.now(),
): RevisionDraftSaveResult {
  return storage.save(scope, source, content, active, now);
}

/** Match an ID to reject late cleanup; a different source is an intentional safe no-op. */
export function clearRevisionDraft(
  scope: RevisionDraftScope, active: () => boolean, match?: { sourceKey?: string; id?: string },
): RevisionDraftClearResult {
  // Keep this public boundary narrower than the snapshot-aware precise/shift editors.
  if (match !== undefined) {
    try { draftDataObject(match, ['sourceKey', 'id']); }
    catch { return { ok: false, cleared: false, message: INVALID }; }
  }
  return storage.clear(scope, active, match);
}
