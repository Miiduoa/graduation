import type { TronClassLocalDraft } from '@/features/tronclass/tronClassLocalDraft';
import { isTronClassDraftHandoffId } from './tronClassWorkLanding';

/** Local editing data only; no upload state, permission or submission receipt. */
export type TronClassDraftHandoffScope = {
  owner: string;
  context: string;
  campus: 'pu';
  revision: string;
  courseId: number;
  homeworkId: number;
};

const LIFETIME_MS = 10 * 60_000;
const MAX_HANDOFFS = 5;
const MAX_FILES = 4;
const MAX_FILE_BYTES = 10 * 1024 * 1024;
const MAX_TOTAL_BYTES = 20 * 1024 * 1024;
type Handoff = { scope: string; createdAt: number; draft: TronClassLocalDraft; timer: number; sourceKey?: string };

// App Router navigation keeps this document's File handles. A reload or a new
// tab has a fresh module, so an opaque URL cannot recover private draft data.
const handoffs = new Map<string, Handoff>();
const preparationSources = new Map<string, string>();

function scopeKey(scope: TronClassDraftHandoffScope): string | null {
  if (!scope || scope.campus !== 'pu' || typeof scope.owner !== 'string' ||
      !/^platform:[A-Za-z0-9_-]{1,200}$/.test(scope.owner) ||
      typeof scope.context !== 'string' || !scope.context || scope.context.length > 4096 ||
      /[\s\u0000-\u001f\u007f]/.test(scope.context) ||
      typeof scope.revision !== 'string' || !/^[a-f0-9]{32}$/.test(scope.revision) ||
      !Number.isSafeInteger(scope.courseId) || scope.courseId <= 0 ||
      !Number.isSafeInteger(scope.homeworkId) || scope.homeworkId <= 0) return null;
  return JSON.stringify([scope.owner, scope.context, scope.campus, scope.revision, scope.courseId, scope.homeworkId]);
}

function copyDraft(draft: TronClassLocalDraft): TronClassLocalDraft {
  return { courseId: draft.courseId, homeworkId: draft.homeworkId, content: draft.content, files: [...draft.files] };
}

export function sameTronClassLocalDraft(left: TronClassLocalDraft, right: TronClassLocalDraft): boolean {
  return left.courseId === right.courseId && left.homeworkId === right.homeworkId &&
    left.content === right.content && left.files.length === right.files.length &&
    left.files.every((file, index) => file === right.files[index]);
}

function checkedDraft(scope: TronClassDraftHandoffScope, draft: TronClassLocalDraft): TronClassLocalDraft {
  if (!draft || draft.courseId !== scope.courseId || draft.homeworkId !== scope.homeworkId ||
      typeof draft.content !== 'string' || draft.content.length > 20000 ||
      !Array.isArray(draft.files) || draft.files.length > MAX_FILES ||
      typeof File === 'undefined' || draft.files.some(file => !(file instanceof File) ||
        !Number.isSafeInteger(file.size) || file.size < 0 || file.size > MAX_FILE_BYTES) ||
      draft.files.reduce((sum, file) => sum + file.size, 0) > MAX_TOTAL_BYTES) {
    throw new Error('作業草稿無法接續，請檢查文字與附件後再試。');
  }
  return copyDraft(draft);
}

export function discardTronClassDraftHandoff(id: string): void {
  const entry = handoffs.get(id);
  if (!entry) return;
  if (typeof window !== 'undefined') window.clearTimeout(entry.timer);
  if (entry.sourceKey && preparationSources.get(entry.sourceKey) === id) preparationSources.delete(entry.sourceKey);
  handoffs.delete(id);
}

/** Authentication boundaries retire pending transfers even while both pages are unmounted. */
export function clearTronClassDraftHandoffs(): void {
  for (const id of handoffs.keys()) discardTronClassDraftHandoff(id);
}

function prune(now: number): void {
  for (const [id, entry] of handoffs) {
    if (!Number.isSafeInteger(now) || now < entry.createdAt || now - entry.createdAt >= LIFETIME_MS)
      discardTronClassDraftHandoff(id);
  }
}

/** Called only by the explicit continue action in the preparation editor. */
export function createTronClassDraftHandoff(scope: TronClassDraftHandoffScope, draft: TronClassLocalDraft, sourceId?: string): string {
  const key = scopeKey(scope);
  if (typeof window === 'undefined' || !key || (sourceId !== undefined && !/^[A-Za-z0-9_-]{16,80}$/.test(sourceId)))
    throw new Error('目前的 TronClass 帳號尚未核對，請重新開啟作業。');
  const copied = checkedDraft(scope, draft);
  const now = Date.now();
  prune(now);
  if (!Number.isSafeInteger(now) || now < 0)
    throw new Error('目前無法核對草稿時間，請稍後再試。');
  if (handoffs.size >= MAX_HANDOFFS)
    throw new Error('已有五份作業草稿等待接續，請先完成其中一份。');
  const id = crypto.randomUUID();
  if (!isTronClassDraftHandoffId(id) || handoffs.has(id))
    throw new Error('目前無法建立草稿接續，請再試一次。');
  const timer = window.setTimeout(() => discardTronClassDraftHandoff(id), LIFETIME_MS);
  const sourceKey = sourceId ? JSON.stringify([key, sourceId]) : undefined;
  handoffs.set(id, { scope: key, createdAt: now, draft: copied, timer, sourceKey });
  if (sourceKey) preparationSources.set(sourceKey, id);
  return id;
}

/** Back from a conflict remounts the same preparation with the original File handles. */
export function readTronClassPreparationHandoff(scope: TronClassDraftHandoffScope, sourceId: string): { id: string; draft: TronClassLocalDraft } | null {
  const key = scopeKey(scope);
  if (!key || !/^[A-Za-z0-9_-]{16,80}$/.test(sourceId)) return null;
  const id = preparationSources.get(JSON.stringify([key, sourceId]));
  if (!id) return null;
  const draft = readTronClassDraftHandoff(id, scope);
  return draft ? { id, draft } : null;
}

/** The destination supplies its freshly verified identity, never URL identity. */
export function readTronClassDraftHandoff(id: string, scope: TronClassDraftHandoffScope): TronClassLocalDraft | null {
  prune(Date.now());
  if (!isTronClassDraftHandoffId(id)) return null;
  const entry = handoffs.get(id);
  if (!entry) return null;
  const key = scopeKey(scope);
  if (!key || entry.scope !== key) {
    discardTronClassDraftHandoff(id);
    return null;
  }
  return copyDraft(entry.draft);
}

/** Consume only after a fresh prepare accepts this exact draft and identity. */
export function acknowledgeTronClassDraftHandoff(id: string, scope: TronClassDraftHandoffScope): boolean {
  if (!readTronClassDraftHandoff(id, scope)) return false;
  discardTronClassDraftHandoff(id);
  return true;
}
