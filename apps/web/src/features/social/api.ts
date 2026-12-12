import { NuniError, nuniRecord } from '@campus/shared/src/nuni';

export type PublicBoard = {
  tenantId: string;
  tenantName: string;
  id: string;
  name: string;
  description: string | null;
  canPost: boolean;
};
export type PublicPost = {
  id: string;
  tenantId: string;
  tenantName: string;
  communityId: string;
  communityName: string;
  text: string;
  author: { displayName: string; isSelf: boolean };
  publishedAt: string;
  version: number;
};
export type PublicFeed = { items: PublicPost[]; nextCursor: string | null };
export type PublicBlock = { id: string; displayName: string; version: number; createdAt: string };
export type PublicReport = {
  id: string;
  tenantId: string;
  postId: string;
  state: 'open' | 'hidden' | 'dismissed';
  reason: string;
  createdAt: string;
  version: number;
};
type Translate = (chinese: string, english: string) => string;
export const reportReasons = (t: Translate) => [
  { value: 'harassment', label: t('騷擾或霸凌', 'Harassment or bullying') },
  { value: 'spam', label: t('垃圾訊息或詐騙', 'Spam or scams') },
  { value: 'privacy', label: t('洩漏個人資料', 'Personal information exposed') },
  { value: 'hate', label: t('仇恨或歧視', 'Hate or discrimination') },
  { value: 'violence', label: t('暴力或威脅', 'Violence or threats') },
  { value: 'other', label: t('其他問題', 'Other') },
];
function invalid(): never {
  throw new NuniError(502, 'INVALID_RESPONSE');
}
function text(value: unknown) {
  return typeof value === 'string' ? value : invalid();
}
function bool(value: unknown) {
  return typeof value === 'boolean' ? value : invalid();
}
function version(value: unknown) {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : invalid();
}
function date(value: unknown) {
  const result = text(value);
  return Number.isFinite(Date.parse(result)) ? result : invalid();
}
function rows(value: unknown) {
  const items = nuniRecord(value).items;
  return Array.isArray(items) ? items : invalid();
}
export function parseBoards(value: unknown): PublicBoard[] {
  return rows(value).map((value) => {
    const row = nuniRecord(value);
    return {
      tenantId: text(row.tenantId),
      tenantName: text(row.tenantName),
      id: text(row.id),
      name: text(row.name),
      description: row.description === null ? null : text(row.description),
      canPost: bool(row.canPost),
    };
  });
}
export function parsePost(value: unknown): PublicPost {
  const row = nuniRecord(value),
    author = nuniRecord(row.author);
  return {
    id: text(row.id),
    tenantId: text(row.tenantId),
    tenantName: text(row.tenantName),
    communityId: text(row.communityId),
    communityName: text(row.communityName),
    text: text(row.text),
    author: { displayName: text(author.displayName), isSelf: bool(author.isSelf) },
    publishedAt: date(row.publishedAt),
    version: version(row.version),
  };
}
export function parseFeed(value: unknown): PublicFeed {
  const row = nuniRecord(value);
  return {
    items: rows(value).map(parsePost),
    nextCursor: row.nextCursor === null ? null : text(row.nextCursor),
  };
}
export function parseBlocks(value: unknown): PublicBlock[] {
  return rows(value).map((value) => {
    const row = nuniRecord(value);
    return {
      id: text(row.id),
      displayName: text(row.displayName),
      version: version(row.version),
      createdAt: date(row.createdAt),
    };
  });
}
export function parseReport(value: unknown): PublicReport {
  const row = nuniRecord(value),
    state = text(row.state);
  if (state !== 'open' && state !== 'hidden' && state !== 'dismissed') invalid();
  return {
    id: text(row.id),
    tenantId: text(row.tenantId),
    postId: text(row.postId),
    state,
    reason: text(row.reason),
    createdAt: date(row.createdAt),
    version: version(row.version),
  };
}
export function parseReports(value: unknown): PublicReport[] {
  return rows(value).map(parseReport);
}
export async function socialRequest(
  path: string,
  context: string,
  input?: Record<string, unknown>,
  signal?: AbortSignal,
): Promise<unknown> {
  const response = await fetch(`/api/social/${path}`, {
    method: input ? 'POST' : 'GET',
    cache: 'no-store',
    credentials: 'same-origin',
    redirect: 'error',
    signal: signal
      ? AbortSignal.any([signal, AbortSignal.timeout(12000)])
      : AbortSignal.timeout(12000),
    headers: {
      'X-Campus-Session': context,
      ...(input ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(input ? { body: JSON.stringify(input) } : {}),
  });
  if (!response.ok) {
    let code = 'REQUEST_FAILED';
    try {
      const value = nuniRecord(await response.json());
      if (typeof value.error === 'string') code = value.error;
    } catch {}
    throw new NuniError(response.status, code);
  }
  return response.json() as Promise<unknown>;
}
export function sessionLost(error: unknown) {
  return error instanceof NuniError && (error.status === 401 || error.code === 'SESSION_CHANGED');
}
export function socialError(error: unknown, t: Translate) {
  if (sessionLost(error))
    return t(
      '登入已失效或帳號已變更，請重新登入。',
      'Your session expired or you changed accounts. Sign in again.',
    );
  if (error instanceof NuniError) {
    if (error.code === 'PLATFORM_SOCIAL_REPORT_PENDING')
      return t(
        '你已檢舉這則貼文，可在「我的檢舉」查看處理狀態。',
        'You already reported this post. See My reports for its status.',
      );
    if (error.code === 'PLATFORM_SOCIAL_MEMBERSHIP_REQUIRED')
      return t(
        '這個看板需要成員資格才能發表，請選擇其他公開看板。',
        'Only members can post on this board. Choose another public board.',
      );
    if (
      error.code === 'SOCIAL_PARTICIPATION_TEMPORARILY_RESTRICTED' ||
      error.code === 'SOCIAL_PARTICIPATION_SUSPENDED'
    )
      return t(
        '目前帳號暫時無法發表，請查看原社群的帳號狀態。',
        'Your account is temporarily restricted from posting. Check your status in the school community.',
      );
    if (error.status === 403)
      return t(
        '目前帳號沒有這項操作的權限。',
        'Your account does not have permission for this action.',
      );
    if (error.status === 404)
      return t(
        '這則公開內容已無法使用，請更新動態。',
        'This post is unavailable. Refresh the feed.',
      );
    if (error.status === 409)
      return t(
        '資料已變更，請更新內容後重試。',
        'This information has changed. Refresh it and try again.',
      );
    if (error.status === 422 || error.status === 400)
      return t('請確認填寫內容，再試一次。', 'Check your entries and try again.');
    if (error.status === 429)
      return t('操作過於頻繁，請稍後再試。', 'Too many requests. Please try again shortly.');
  }
  return t(
    '目前無法連線，請重試。尚未確認成功的操作不會顯示為完成。',
    'Connection failed. Try again to confirm the result.',
  );
}
