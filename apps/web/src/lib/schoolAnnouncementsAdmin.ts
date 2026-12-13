import {
  collection,
  getDocsFromServer,
  limit,
  orderBy,
  query,
} from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import { getDb, getFunctionsInstance, isFirebaseConfigured, type Announcement } from '@/lib/firebase';

export type SchoolAnnouncementDraft = {
  title: string;
  body: string;
  source: string;
  pinned: boolean;
};

export type UpsertSchoolAnnouncementInput = {
  schoolId: string;
  announcementId?: string | null;
  title: string;
  body?: string;
  source?: string;
  pinned?: boolean;
  startsAt?: string | null;
  endsAt?: string | null;
};

export type UpsertSchoolAnnouncementResult = {
  success: boolean;
  announcementId: string;
};

const TITLE_MAX = 160;
const BODY_MAX = 4000;
const SOURCE_MAX = 160;
const LIST_LIMIT = 80;

function publishedDate(value: unknown): string {
  const date =
    typeof value === 'string'
      ? new Date(value)
      : value &&
          typeof value === 'object' &&
          'toDate' in value &&
          typeof (value as { toDate?: unknown }).toDate === 'function'
        ? (value as { toDate: () => Date }).toDate()
        : null;
  return date instanceof Date && Number.isFinite(date.getTime()) ? date.toISOString() : '';
}

function normalizeAdminAnnouncement(
  document: { id: string; data: () => Record<string, unknown> },
  schoolId: string,
): Announcement {
  const data = document.data();
  const title = typeof data.title === 'string' ? data.title.trim() : '';
  if (!title) throw new Error('Invalid announcement');
  if (data.schoolId != null && data.schoolId !== schoolId) throw new Error('Invalid announcement');
  const body = typeof data.body === 'string' ? data.body : '';
  return {
    id: document.id,
    title,
    body,
    summary: body,
    publishedAt: publishedDate(data.publishedAt),
    ...(data.startsAt && data.endsAt ? { startsAt: publishedDate(data.startsAt), endsAt: publishedDate(data.endsAt) } : {}),
    source: typeof data.source === 'string' ? data.source : undefined,
    pinned: data.pinned === true,
    schoolId,
  };
}

/** 校管列表：直接讀 schools/{id}/announcements，不做公開牆過濾。 */
export async function listSchoolAnnouncementsForAdmin(
  schoolId: string,
): Promise<Announcement[]> {
  if (!schoolId.trim()) throw new Error('Missing schoolId');
  if (!isFirebaseConfigured()) throw new Error('Announcement source unavailable');
  const snapshot = await getDocsFromServer(
    query(
      collection(getDb(), 'schools', schoolId, 'announcements'),
      orderBy('publishedAt', 'desc'),
      limit(LIST_LIMIT),
    ),
  );
  return snapshot.docs.flatMap((document) => {
    try {
      return [normalizeAdminAnnouncement(document, schoolId)];
    } catch {
      return [];
    }
  });
}

export function validateSchoolAnnouncementDraft(
  draft: SchoolAnnouncementDraft,
): { ok: true; value: SchoolAnnouncementDraft } | { ok: false; error: string } {
  const title = draft.title.trim();
  if (!title) return { ok: false, error: '請輸入標題' };
  if (title.length > TITLE_MAX) return { ok: false, error: `標題最多 ${TITLE_MAX} 字` };
  const body = draft.body.trim();
  if (body.length > BODY_MAX) return { ok: false, error: `內容最多 ${BODY_MAX} 字` };
  const source = draft.source.trim();
  if (source.length > SOURCE_MAX) return { ok: false, error: `來源最多 ${SOURCE_MAX} 字` };
  return {
    ok: true,
    value: {
      title,
      body,
      source,
      pinned: draft.pinned === true,
    },
  };
}

/** 與手機 AdminDashboard 相同的既有 callable。授權由後端既有檢查負責。 */
export async function upsertSchoolAnnouncement(
  input: UpsertSchoolAnnouncementInput,
): Promise<UpsertSchoolAnnouncementResult> {
  const schoolId = input.schoolId?.trim() ?? '';
  if (!schoolId) throw new Error('Missing schoolId');
  const validated = validateSchoolAnnouncementDraft({
    title: input.title ?? '',
    body: input.body ?? '',
    source: input.source ?? '',
    pinned: input.pinned === true,
  });
  if (!validated.ok) throw new Error(validated.error);
  if (!isFirebaseConfigured()) throw new Error('Functions unavailable');

  const callable = httpsCallable<
    UpsertSchoolAnnouncementInput,
    UpsertSchoolAnnouncementResult
  >(getFunctionsInstance(), 'upsertSchoolAnnouncement');
  const result = await callable({
    schoolId,
    announcementId: input.announcementId ?? null,
    title: validated.value.title,
    body: validated.value.body,
    source: validated.value.source || undefined,
    pinned: validated.value.pinned,
    ...(input.startsAt !== undefined || input.endsAt !== undefined ? { startsAt: input.startsAt, endsAt: input.endsAt } : {}),
  });
  if (!result.data?.success || !result.data.announcementId) {
    throw new Error('Announcement save not confirmed');
  }
  return result.data;
}

export function announcementPublicHref(announcementId: string, schoolId: string): string {
  const params = new URLSearchParams({ schoolId, campus: schoolId });
  return `/announcements/${encodeURIComponent(announcementId)}?${params.toString()}`;
}

/** 後端 bulkUpdateSchoolAnnouncements 單次上限；超過時不送出。 */
export const ANNOUNCEMENT_BATCH_LIMIT = 200;

export type AnnouncementBatchAction = 'pin' | 'unpin' | 'delete';

/** 既有 callable：自動同步的公告刪除時由後端留下 tombstone。 */
export async function deleteSchoolAnnouncement(input: {
  schoolId: string;
  announcementId: string;
}): Promise<void> {
  const schoolId = input.schoolId.trim();
  const announcementId = input.announcementId.trim();
  if (!schoolId || !announcementId) throw new Error('Missing schoolId or announcementId');
  if (!isFirebaseConfigured()) throw new Error('Functions unavailable');
  const callable = httpsCallable<typeof input, { success?: boolean }>(
    getFunctionsInstance(),
    'deleteSchoolAnnouncement',
  );
  const result = await callable({ schoolId, announcementId });
  if (result.data?.success !== true) throw new Error('Announcement delete not confirmed');
}

export async function bulkUpdateSchoolAnnouncements(input: {
  schoolId: string;
  announcementIds: string[];
  action: AnnouncementBatchAction;
}): Promise<void> {
  const schoolId = input.schoolId.trim();
  const announcementIds = Array.from(new Set(input.announcementIds.filter(Boolean)));
  if (!schoolId || announcementIds.length === 0) throw new Error('Missing announcements');
  if (announcementIds.length > ANNOUNCEMENT_BATCH_LIMIT) throw new Error('Too many announcements');
  if (!isFirebaseConfigured()) throw new Error('Functions unavailable');
  const callable = httpsCallable<typeof input, { success?: boolean }>(
    getFunctionsInstance(),
    'bulkUpdateSchoolAnnouncements',
  );
  const result = await callable({ schoolId, announcementIds, action: input.action });
  if (result.data?.success !== true) throw new Error('Announcement batch not confirmed');
}

/** Rejections the server definitely refused; anything else may have been applied. */
export function isDefiniteAnnouncementRefusal(failure: unknown): boolean {
  const code = (failure as { code?: unknown } | null)?.code;
  return (
    typeof code === 'string' &&
    /(permission-denied|invalid-argument|unauthenticated|failed-precondition|not-found)$/.test(code)
  );
}

/**
 * A save whose outcome is unknown: the callable was reached (it carries a Functions code that is
 * not a definite refusal) or answered without a receipt. Local precondition errors carry no code.
 */
export function isAnnouncementSaveUnconfirmed(failure: unknown): boolean {
  if (failure instanceof Error && failure.message === 'Announcement save not confirmed') return true;
  const code = (failure as { code?: unknown } | null)?.code;
  return typeof code === 'string' && !isDefiniteAnnouncementRefusal(failure);
}

// Quote every cell and neutralise leading formula characters so spreadsheets do not execute titles.
const csvCell = (value: string) => {
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return `"${safe.replace(/"/g, '""')}"`;
};

/** 只輸出目前已載入且符合篩選的公告。 */
export function announcementsCsv(items: Announcement[]): string {
  const rows = items.map((item) =>
    [item.title, item.source ?? '', item.publishedAt, item.pinned ? '是' : '否', item.body ?? '']
      .map((value) => csvCell(String(value)))
      .join(','),
  );
  return [['標題', '來源', '發布時間', '置頂', '內容'].map(csvCell).join(','), ...rows].join('\n');
}

export function matchesAnnouncementSearch(item: Announcement, search: string): boolean {
  const needle = search.trim().toLowerCase();
  if (!needle) return true;
  return [item.title, item.body ?? '', item.source ?? ''].some((value) =>
    value.toLowerCase().includes(needle),
  );
}
