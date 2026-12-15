import { NuniError, nuniRecord } from '@campus/shared/src/nuni';

export type SchoolModules = { leave: boolean; identity: boolean; food: boolean };
export const schoolModuleIds = ['leave', 'identity', 'food'] as const;
export const schoolModuleLabels: Record<keyof SchoolModules, string> = {
  leave: '請假',
  identity: '證件',
  food: '校園點餐',
};
export type AdminSchool = {
  kind: 'application' | 'tenant';
  applicationId: string | null;
  tenantId: string | null;
  displayName: string;
  emailDomain: string | null;
  lifecycle: 'pending' | 'provisioned' | 'open' | 'suspended' | 'rejected';
  description: string;
  modules: SchoolModules;
  peopleCount: number;
  merchantCount: number;
  review?: {
    id: string;
    result: 'approved' | 'rejected';
    submittedAt: string;
    decidedAt: string;
    contactName: string | null;
    contactEmail: string | null;
    justification: string | null;
  };
};
export type AdminProxy = { tenantId: string; expiresAt: string; extended: boolean; ended: boolean };
export type AdminBoard = {
  tenantId: string;
  tenantName: string;
  id: string;
  name: string;
  description: string | null;
  joinPolicy: 'open' | 'request' | 'invite-only';
  postingPolicy: 'members' | 'moderators';
  canPost: boolean;
};
export type AdminAudit = {
  id: string;
  actionLabel: string;
  actorName: string;
  targetTenantId: string | null;
  targetSchoolName: string | null;
  detail: string;
  createdAt: string;
  via: 'proxy' | 'school_admin' | 'operator';
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
};

export type AdminReport = {
  id: string;
  tenantId: string;
  postId: string;
  state: 'open' | 'hidden' | 'dismissed';
  version: number;
  reason: 'harassment' | 'spam' | 'privacy' | 'hate' | 'violence' | 'other';
  createdAt: string;
  detail: string;
  snapshot: {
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
  decisionReason: string | null;
  canDecide: boolean;
};

function invalid(): never {
  throw new NuniError(502, 'INVALID_RESPONSE');
}
function text(value: unknown): string {
  return typeof value === 'string' ? value : invalid();
}
function nullableText(value: unknown): string | null {
  return value === null ? null : text(value);
}
function bool(value: unknown): boolean {
  return typeof value === 'boolean' ? value : invalid();
}
function count(value: unknown): number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : invalid();
}
function enumeration<T extends string>(value: unknown, options: readonly T[]): T {
  return typeof value === 'string' && options.includes(value as T) ? (value as T) : invalid();
}
export function parseSchool(value: unknown): AdminSchool {
  const row = nuniRecord(value),
    modules = nuniRecord(row.modules);
  const result: AdminSchool = {
    kind: enumeration(row.kind, ['application', 'tenant']),
    applicationId: nullableText(row.applicationId),
    tenantId: nullableText(row.tenantId),
    displayName: text(row.displayName),
    emailDomain: nullableText(row.emailDomain),
    lifecycle: enumeration(row.lifecycle, [
      'pending',
      'provisioned',
      'open',
      'suspended',
      'rejected',
    ]),
    description: text(row.description),
    modules: {
      leave: bool(modules.leave),
      identity: bool(modules.identity),
      food: bool(modules.food),
    },
    peopleCount: count(row.peopleCount),
    merchantCount: count(row.merchantCount),
  };
  if (
    result.kind === 'tenant' &&
    (!result.tenantId || !/^[a-z0-9][a-z0-9-]*[a-z0-9]$/.test(result.tenantId))
  )
    invalid();
  if (result.kind === 'application' && !result.applicationId) invalid();
  // The operator's schools projection includes decisions alongside manually created tenants.
  if (result.applicationId && row.decidedAt != null) {
    const decidedAt = text(row.decidedAt);
    const submittedAt = text(row.createdAt);
    if (!Number.isFinite(Date.parse(submittedAt)) || !Number.isFinite(Date.parse(decidedAt)))
      invalid();
    const approved =
      result.kind === 'tenant' && ['provisioned', 'open', 'suspended'].includes(result.lifecycle);
    const rejected =
      result.kind === 'application' && !result.tenantId && result.lifecycle === 'rejected';
    if (!approved && !rejected) invalid();
    result.review = {
      id: result.applicationId,
      result: approved ? 'approved' : 'rejected',
      submittedAt,
      decidedAt,
      contactName: nullableText(row.contactName ?? null),
      contactEmail: nullableText(row.contactEmail ?? null),
      justification: nullableText(row.justification ?? null),
    };
  }
  return result;
}
export function parseSchools(value: unknown): AdminSchool[] {
  const rows = nuniRecord(value).schools;
  return Array.isArray(rows) ? rows.map(parseSchool) : invalid();
}
export function parseProxy(value: unknown, tenantId: string): AdminProxy {
  const row = nuniRecord(value);
  if (row.tenantId !== tenantId || !Number.isFinite(Date.parse(text(row.expiresAt)))) invalid();
  return {
    tenantId,
    expiresAt: text(row.expiresAt),
    extended: bool(row.extended),
    ended: bool(row.ended),
  };
}
export function parseBoard(value: unknown): AdminBoard {
  const row = nuniRecord(value);
  return {
    tenantId: text(row.tenantId),
    tenantName: text(row.tenantName),
    id: text(row.id),
    name: text(row.name),
    description: nullableText(row.description),
    joinPolicy: enumeration(row.joinPolicy, ['open', 'request', 'invite-only']),
    postingPolicy: enumeration(row.postingPolicy, ['members', 'moderators']),
    canPost: bool(row.canPost),
  };
}
export function parseBoards(value: unknown): AdminBoard[] {
  const items = nuniRecord(value).items;
  return Array.isArray(items) ? items.map(parseBoard) : invalid();
}
export function parseAudit(value: unknown): AdminAudit[] {
  const rows = nuniRecord(value).records;
  if (!Array.isArray(rows)) invalid();
  return rows.map((value) => {
    const row = nuniRecord(value);
    const createdAt = text(row.createdAt);
    if (!Number.isFinite(Date.parse(createdAt))) invalid();
    return {
      id: text(row.id),
      actionLabel: text(row.actionLabel),
      actorName: text(row.actorName),
      targetTenantId: nullableText(row.targetTenantId ?? null),
      targetSchoolName: nullableText(row.targetSchoolName),
      detail: text(row.detail),
      createdAt,
      via: enumeration(row.via, ['proxy', 'school_admin', 'operator']),
      before: row.before === null ? null : nuniRecord(row.before),
      after: row.after === null ? null : nuniRecord(row.after),
    };
  });
}

export function parseReports(value: unknown): AdminReport[] {
  const items = nuniRecord(value).items;
  if (!Array.isArray(items)) invalid();
  return items.map((value) => {
    const row = nuniRecord(value),
      snapshot = nuniRecord(row.snapshot),
      author = nuniRecord(snapshot.author);
    const result: AdminReport = {
      id: text(row.id),
      tenantId: text(row.tenantId),
      postId: text(row.postId),
      state: enumeration(row.state, ['open', 'hidden', 'dismissed']),
      version: count(row.version),
      reason: enumeration(row.reason, [
        'harassment',
        'spam',
        'privacy',
        'hate',
        'violence',
        'other',
      ]),
      createdAt: text(row.createdAt),
      detail: text(row.detail),
      decisionReason: nullableText(row.decisionReason),
      canDecide: bool(row.canDecide),
      snapshot: {
        id: text(snapshot.id),
        tenantId: text(snapshot.tenantId),
        tenantName: text(snapshot.tenantName),
        communityId: text(snapshot.communityId),
        communityName: text(snapshot.communityName),
        text: text(snapshot.text),
        author: { displayName: text(author.displayName), isSelf: bool(author.isSelf) },
        publishedAt: text(snapshot.publishedAt),
        version: count(snapshot.version),
      },
    };
    if (
      result.version < 1 ||
      result.snapshot.version < 1 ||
      result.tenantId !== result.snapshot.tenantId ||
      result.postId !== result.snapshot.id ||
      !Number.isFinite(Date.parse(result.createdAt))
    )
      invalid();
    return result;
  });
}

/** One JSON call to a same-origin management door; failures become NuniError. */
export async function managementRequest(
  base: '/api/platform-admin' | '/api/school-admin',
  path: string,
  context?: string,
  input?: Record<string, unknown>,
  signal?: AbortSignal,
  method?: 'GET' | 'POST',
): Promise<unknown> {
  const timeout = AbortSignal.timeout(12000);
  const verb = method ?? (input !== undefined ? 'POST' : 'GET');
  const sendJson = verb !== 'GET';
  const response = await fetch(`${base}/${path}`, {
    method: verb,
    cache: 'no-store',
    credentials: 'same-origin',
    redirect: 'error',
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    headers: {
      ...(context ? { 'X-Campus-Session': context } : {}),
      ...(sendJson ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(sendJson ? { body: JSON.stringify(input ?? {}) } : {}),
  });
  const value: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const row = value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
    throw new NuniError(
      response.status,
      typeof row.error === 'string' ? row.error : 'REQUEST_FAILED',
    );
  }
  if (value === null) invalid();
  return value;
}

export type ManagementRequester = (
  path: string,
  context?: string,
  input?: Record<string, unknown>,
  signal?: AbortSignal,
) => Promise<unknown>;

export async function adminRequest(
  path: string,
  context?: string,
  input?: Record<string, unknown>,
  signal?: AbortSignal,
  method?: 'GET' | 'POST',
): Promise<unknown> {
  return managementRequest('/api/platform-admin', path, context, input, signal, method);
}

/** Upstream failures an administrator can act on, in plain words. */
const failureCopy: Record<string, string> = {
  PLATFORM_SOCIAL_POST_UNAVAILABLE: '原貼文已移除或不再公開，請重新讀取檢舉後再決定是否駁回。',
  SCHOOL_OPS_PROXY_EXPIRED: '代操作已到期或尚未開始，請先開始代操作再試一次。',
  SCHOOL_OPS_PROXY_REQUIRED: '代操作已到期或尚未開始，請先開始代操作再試一次。',
  SCHOOL_FIRST_TEACHER_ACCOUNT_NOT_FOUND:
    '找不到這個信箱的帳號。請對方先到登入頁用這個 Google 帳號登入一次，再回來新增。',
  SCHOOL_FIRST_TEACHER_PERSON_NOT_FOUND: '找不到這個人員代號，請改填對方的 Google 登入信箱。',
  SCHOOL_FIRST_TEACHER_EMAIL_INVALID: '信箱格式不正確，請檢查後再試。',
  SCHOOL_FIRST_TEACHER_TARGET_INVALID: '請填寫對方的 Google 登入信箱。',
  SCHOOL_PERSON_ALREADY_BOUND: '這個帳號已經是這所學校的校方人員。要調整角色，請直接在名單上操作。',
  SCHOOL_FIRST_PERSON_MUST_BE_ADMIN: '第一位校方人員必須是學校管理員。',
  SCHOOL_LAST_ADMIN_REQUIRED: '至少要保留一位學校管理員，請先指派另一位管理員。',
  SCHOOL_PERSON_STATE_INVALID: '這位人員目前的狀態不能做這項操作，請重新讀取名單。',
  SCHOOL_PERSON_NOT_FOUND: '找不到這位人員，請重新讀取名單。',
  SCHOOL_ADMIN_REQUIRED: '只有學校管理員可以管理校方人員。',
  SCHOOL_ADMIN_TENANT_LOCKED: '只能管理自己的學校。',
  SCHOOL_ROLE_REQUIRED: '這個帳號還不是任何學校的校方人員。',
  SCHOOL_INVITE_ACCOUNT_EXISTS: '這個信箱已經登入過，可以直接新增，不需要先保留身分。',
  SCHOOL_INVITE_ALREADY_PENDING:
    '這個信箱已經有一筆等待對方登入的身分。要更換角色，請先取消原本那筆。',
  SCHOOL_INVITE_EMAIL_INVALID: '信箱格式不正確，請檢查後再試。',
  SCHOOL_INVITE_LIMIT_REACHED: '等待對方登入的名額已滿。請先取消不需要的，再新增。',
  SCHOOL_INVITE_NOT_FOUND: '這筆等待登入的身分已經生效、取消或過期，請重新讀取名單。',
  SCHOOL_TENANT_NOT_FOUND: '找不到這所學校，請重新讀取。',
  SCHOOL_TENANT_OPEN_STATE_INVALID:
    '只有待開通的學校可以開通。已關閉的學校目前無法重新開通，請重新讀取確認狀態。',
  SCHOOL_TENANT_SUSPEND_STATE_INVALID: '只有已開通的學校可以關閉，請重新讀取確認狀態。',
  SCHOOL_TENANT_REOPEN_STATE_INVALID: '只有已關閉的學校可以重新開通，請重新讀取確認狀態。',
  SCHOOL_TENANT_DEMO_FORBIDDEN: '示範學校不開放這項操作。',
  SCHOOL_ONBOARDING_DOMAIN_TAKEN: '這個信箱網域已經屬於其他學校，請確認後再試。',
  SCHOOL_ONBOARDING_ALREADY_PENDING:
    '已有相同代號或網域的學校申請在等待審核，請到「學校申請」處理那一筆。',
  SCHOOL_ONBOARDING_TENANT_ID_INVALID: '學校代號只能用小寫英文、數字與連字號。',
  SCHOOL_ONBOARDING_DOMAIN_INVALID: '信箱網域格式不正確，例如 pu.edu.tw。',
  SCHOOL_ONBOARDING_DISPLAY_NAME_INVALID: '學校名稱需要 2 到 100 個字。',
  SCHOOL_ONBOARDING_CONTACT_INVALID: '請填寫聯絡人姓名與正確的聯絡信箱。',
  SCHOOL_ONBOARDING_TENANT_SUSPENDED:
    '同代號的學校已關閉，不能用同一個代號再建立。請改用其他代號，或聯絡系統維護人員恢復原本的學校。',
  SCHOOL_ONBOARDING_ALREADY_DECIDED: '這筆申請已經審核過了，請重新讀取。',
  MERCHANT_APPLICANT_ACCOUNT_NOT_FOUND:
    '找不到這個信箱的帳號。請店家先到登入頁用這個 Google 帳號登入一次，再回來送出。',
  FOOD_ONBOARDING_NOT_OPEN: '這所學校目前沒有開放店家申請。請先到該校頁面的「店家進駐」開放。',
  FOOD_ONBOARDING_SCHOOL_CLOSED: '這所學校目前是關閉的，要先重新開通，才能開放店家申請。',
  FOOD_ONBOARDING_CAMPUS_REQUIRED:
    '這所學校的校區都已停用，店家沒有校區可以選，所以還不能開放店家申請。',
  FOOD_ONBOARDING_NOTE_INVALID: '給店家的說明最多 400 字。',
  MERCHANT_APPLICANT_EMAIL_INVALID: '請填寫店家的 Google 登入信箱。',
  FOOD_LOCATION_NOT_FOUND: '找不到這家店，請重新讀取店家目錄。',
  FOOD_LOCATION_PUBLISH_STATE_INVALID: '這家店目前的狀態不能公開或下架，請重新讀取。',
  COURSE_NOT_FOUND: '找不到這門課，可能已刪除或不屬於本校。',
  COURSE_STATE_CHANGED: '這門課的認證狀態已被更新，請重新整理後再處理。',
  COURSE_ALREADY_VERIFIED: '這門課已經通過認證，不能在這裡拒絕或改判。',
  COURSE_OWNER_CHANGED: '建立者已不是這門課的擁有者，不能認證。',
  COURSE_OWNER_INACTIVE: '建立者已不是本校的有效成員，或帳號已停用，不能認證。',
  COURSE_MEMBERS_JOINED: '這門課已有其他成員加入，不能直接認證。',
  COURSE_SELF_REVIEW_FORBIDDEN: '不能認證自己建立的課程，請由另一位本校管理員處理。',
  PLATFORM_ACCOUNT_LOOKUP_INVALID: '請填完整的信箱或帳號代號，兩個擇一。',
  PLATFORM_ACCOUNT_NOT_FOUND: '找不到這個帳號，或這個帳號目前不是使用中。請重新查詢。',
  PLATFORM_ACCOUNT_ALREADY_CLOSED: '這個帳號已由本人關閉，不能再停用或恢復。',
  PLATFORM_ACCOUNT_SELF_SUSPEND: '不能停用自己的帳號。',
  PLATFORM_ACCOUNT_OPERATOR_SUSPEND: '這個帳號是平台管理員。要先移除管理員身分，才能停用。',
  PLATFORM_ACCOUNT_SUSPENSION_REASON_REQUIRED:
    '停用或恢復帳號都要寫下理由（至少 5 個字），這次操作沒有執行。',
  PLATFORM_OPERATOR_NOT_FOUND: '這個帳號不是平台管理員。',
  PLATFORM_OPERATOR_SELF_REVOKE: '不能移除自己的平台管理員身分，請另一位管理員處理。',
  PLATFORM_OPERATOR_LAST_ACTIVE: '這是最後一位平台管理員，至少要留一位。',
  PLATFORM_OPERATOR_REASON_REQUIRED:
    '新增或移除平台管理員都要寫下理由（至少 5 個字），這次操作沒有執行。',
};

export function adminError(error: unknown): string {
  if (error instanceof NuniError) {
    if (error.status === 401) return '登入已失效，請重新登入。';
    const specific = failureCopy[error.code];
    if (specific) return specific;
    if (error.status === 403) return '目前帳號沒有這項管理權限，請重新確認登入狀態。';
    if (error.status === 409) return '資料或操作狀態已變更，請重新讀取後再試。';
    if (error.status === 429) return '操作較頻繁，請稍候一分鐘再試。';
    if (error.status === 400 || error.status === 422) return '資料格式不符，請檢查欄位後再試。';
    if (error.code === 'INVALID_RESPONSE') return '收到的資料不完整，請重新讀取。';
  }
  return '目前無法完成操作，請確認連線後重試。';
}
