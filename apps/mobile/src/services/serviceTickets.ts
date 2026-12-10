/**
 * 設施與工單 — 校方工作人員處理報修備忘與列印紀錄
 * ═══════════════════════════════════════════════════════════════════════
 * 授權與伺服器一致（backend/functions/authz.js 的 assertServiceRole、
 * firestore.rules 的 repairRequests／printJobs）：
 * - 本校有效 membership，且 membership 為 admin（管理員可處理所有領域），或
 * - schools/{schoolId}/serviceRoles/{uid} 為 active，且對應領域為 true
 *   （repairs → repairRequests／updateRepairStatus；printing → printJobs／updatePrintJobStatus）。
 * 入口只決定是否顯示；讀取與更新仍由規則與 callable 各自授權。
 */
import {
  collection,
  getDocs,
  limit,
  query,
  startAfter,
  where,
  type QueryDocumentSnapshot,
} from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import { getDb, getFunctionsInstance } from '../firebase';

export type ServiceTicketKind = 'repairs' | 'printing';

export const SERVICE_TICKET_KIND_ORDER: readonly ServiceTicketKind[] = ['repairs', 'printing'];

type KindConfig = {
  label: string;
  collection: 'repairRequests' | 'printJobs';
  callable: 'updateRepairStatus' | 'updatePrintJobStatus';
  idField: 'requestId' | 'jobId';
  /** 伺服器接受的狀態，順序即篩選列順序。 */
  statuses: readonly string[];
  labels: Record<string, string>;
  /** 畫面提供的下一步；伺服器只檢查狀態是否有效，這裡不放寬也不新增狀態。 */
  next: Record<string, readonly string[]>;
};

export const SERVICE_TICKET_KINDS: Record<ServiceTicketKind, KindConfig> = {
  repairs: {
    label: '報修備忘',
    collection: 'repairRequests',
    callable: 'updateRepairStatus',
    idField: 'requestId',
    statuses: ['pending', 'assigned', 'in_progress', 'completed', 'cancelled'],
    labels: {
      pending: '待處理',
      assigned: '已指派',
      in_progress: '處理中',
      completed: '已完成',
      cancelled: '已取消',
    },
    next: {
      pending: ['assigned', 'in_progress', 'cancelled'],
      assigned: ['in_progress', 'pending', 'cancelled'],
      in_progress: ['completed', 'assigned'],
      completed: ['in_progress'],
      cancelled: ['pending'],
    },
  },
  printing: {
    label: '列印紀錄',
    collection: 'printJobs',
    callable: 'updatePrintJobStatus',
    idField: 'jobId',
    statuses: ['pending', 'queued', 'printing', 'completed', 'failed', 'cancelled'],
    labels: {
      pending: '待處理',
      queued: '已排入佇列',
      printing: '列印中',
      completed: '已完成',
      failed: '列印失敗',
      cancelled: '已取消',
    },
    next: {
      pending: ['queued', 'cancelled'],
      queued: ['printing', 'cancelled'],
      printing: ['completed', 'failed'],
      failed: ['queued', 'cancelled'],
      completed: [],
      cancelled: [],
    },
  },
};

export function nextServiceTicketStatuses(kind: ServiceTicketKind, status: string): readonly string[] {
  return SERVICE_TICKET_KINDS[kind].next[status] ?? [];
}

export function serviceTicketStatusLabel(kind: ServiceTicketKind, status: string): string {
  return SERVICE_TICKET_KINDS[kind].labels[status] ?? '狀態未知';
}

type ServiceTicketAuth = {
  user?: { uid?: string | null } | null;
  profile?: {
    uid?: string | null;
    schoolMembershipSchoolId?: string | null;
    serviceRoles?: readonly string[] | null;
  } | null;
  profileLoading?: boolean;
  /** 本校有效 membership 為 admin（auth 內已比對目前學校）。 */
  isAdmin?: boolean;
};

/**
 * 這個帳號可處理的工單領域。只看伺服器證據：本校有效 membership 與 serviceRoles。
 * auth 載入的 serviceRoles 已要求 membership 與 serviceRole 都是 active。
 * 主要角色（users.role = staff）不算數：沒有 serviceRoles 的職員，callable 一定拒絕。
 */
export function serviceTicketAccess(
  auth: ServiceTicketAuth,
): { schoolId: string; kinds: ServiceTicketKind[] } | null {
  const uid = auth.user?.uid;
  const profile = auth.profile;
  if (auth.profileLoading || !uid || !profile || profile.uid !== uid) return null;
  const schoolId = profile.schoolMembershipSchoolId;
  if (!schoolId) return null;
  const kinds = auth.isAdmin
    ? [...SERVICE_TICKET_KIND_ORDER]
    : SERVICE_TICKET_KIND_ORDER.filter((kind) => profile.serviceRoles?.includes(kind));
  return kinds.length ? { schoolId, kinds } : null;
}

export type ServiceTicket = {
  id: string;
  kind: ServiceTicketKind;
  status: string;
  title: string;
  location: string;
  detail: string;
  urgent: boolean;
  createdAt: number | null;
};

function text(value: unknown, max = 200): string {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

function millis(value: unknown): number | null {
  if (value && typeof value === 'object' && 'toMillis' in value) {
    const fn = (value as { toMillis?: unknown }).toMillis;
    if (typeof fn === 'function') {
      const result = fn.call(value);
      return typeof result === 'number' && Number.isFinite(result) ? result : null;
    }
  }
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string') {
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

/** 只投影處理工單需要的欄位；不帶出申請人帳號或其他個資。 */
export function projectServiceTicket(
  kind: ServiceTicketKind,
  id: string,
  data: Record<string, unknown>,
): ServiceTicket {
  if (kind === 'repairs') {
    return {
      id,
      kind,
      status: text(data.status, 40),
      title: text(data.category, 60) || '報修',
      location: [text(data.dormitory, 70), text(data.room, 50)].filter(Boolean).join(' '),
      detail: text(data.description, 1000),
      urgent: data.urgency === 'high',
      createdAt: millis(data.createdAt),
    };
  }
  const copies = typeof data.copies === 'number' && data.copies > 0 ? Math.floor(data.copies) : 1;
  return {
    id,
    kind,
    status: text(data.status, 40),
    title: text(data.fileName, 120) || '列印檔案',
    location: text(data.printerName, 80) || text(data.printerId, 80),
    detail: [
      `${copies} 份`,
      data.color === true ? '彩色' : '黑白',
      data.duplex === true ? '雙面' : '單面',
    ].join(' · '),
    urgent: false,
    createdAt: millis(data.createdAt),
  };
}

export const SERVICE_TICKET_PAGE_LIMIT = 100;
/**
 * 最多讀幾頁。宿舍輔導員流程的工單不在這裡列出，略過它們可能要多讀幾頁才湊得到一般工單；
 * 這個上限避免宿舍工單很多時無限制讀取。讀到上限仍沒讀完時，結果標示為 truncated。
 */
export const SERVICE_TICKET_MAX_SCAN_PAGES = 10;

/**
 * 只用單一欄位等值查詢（自動索引），不依賴不存在的複合索引；排序在用戶端進行。
 * 規則允許本校管理員與該領域工作人員列出整個集合，失敗原樣丟出，由畫面分辨權限與網路。
 * 宿舍輔導員流程的工單先排除再計數：一頁全是宿舍工單時會接著讀下一頁，
 * 直到湊滿 SERVICE_TICKET_PAGE_LIMIT 筆以上、讀完，或讀到 SERVICE_TICKET_MAX_SCAN_PAGES 頁。
 */
export async function listServiceTickets(
  schoolId: string,
  kind: ServiceTicketKind,
  status: string,
): Promise<{ tickets: ServiceTicket[]; truncated: boolean }> {
  const config = SERVICE_TICKET_KINDS[kind];
  const pageSize = SERVICE_TICKET_PAGE_LIMIT + 1;
  const tickets: ServiceTicket[] = [];
  let cursor: QueryDocumentSnapshot | undefined;
  let exhausted = false;
  for (
    let page = 0;
    page < SERVICE_TICKET_MAX_SCAN_PAGES && tickets.length <= SERVICE_TICKET_PAGE_LIMIT;
    page += 1
  ) {
    const snap = await getDocs(
      query(
        collection(getDb(), 'schools', schoolId, config.collection),
        where('status', '==', status),
        ...(cursor ? [startAfter(cursor)] : []),
        limit(pageSize),
      ),
    );
    for (const doc of snap.docs) {
      const data = doc.data() as Record<string, unknown>;
      // 宿舍輔導員流程的工單由宿舍工作台處理，狀態對應不同，這裡不重複提供操作。
      if (data.workflow !== 'dorm_staff') tickets.push(projectServiceTicket(kind, doc.id, data));
    }
    if (snap.docs.length < pageSize) {
      exhausted = true;
      break;
    }
    cursor = snap.docs[snap.docs.length - 1];
  }
  return {
    tickets: tickets
      .slice(0, SERVICE_TICKET_PAGE_LIMIT)
      .sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0) || a.id.localeCompare(b.id)),
    truncated: tickets.length > SERVICE_TICKET_PAGE_LIMIT || !exhausted,
  };
}

export type ServiceTicketUpdateOutcome =
  /** 伺服器回覆 success: true，狀態已寫入。 */
  | 'confirmed'
  /** 伺服器拒絕：這個帳號沒有該領域的處理權限。 */
  | 'denied'
  /** 需要重新登入。 */
  | 'signed-out'
  /** 工單已不存在。 */
  | 'missing'
  /** 伺服器明確拒絕這次變更（狀態無效等），沒有寫入。 */
  | 'rejected'
  /** 連線中斷、逾時或伺服器內部錯誤：不能確定是否已寫入。 */
  | 'unknown';

function errorCode(error: unknown): string {
  const code =
    error && typeof error === 'object' && 'code' in error
      ? String((error as { code?: unknown }).code ?? '')
      : '';
  return code.split('/').at(-1) ?? '';
}

export function classifyServiceTicketUpdateError(error: unknown): ServiceTicketUpdateOutcome {
  switch (errorCode(error)) {
    case 'permission-denied':
      return 'denied';
    case 'unauthenticated':
      return 'signed-out';
    case 'not-found':
      return 'missing';
    case 'invalid-argument':
    case 'failed-precondition':
      return 'rejected';
    default:
      // internal 也可能發生在寫入之後（例如通知送出失敗），不能當成沒更新。
      return 'unknown';
  }
}

export async function updateServiceTicketStatus(
  schoolId: string,
  kind: ServiceTicketKind,
  id: string,
  status: string,
): Promise<ServiceTicketUpdateOutcome> {
  const config = SERVICE_TICKET_KINDS[kind];
  try {
    const result = await httpsCallable<Record<string, unknown>, { success?: unknown } | null>(
      getFunctionsInstance(),
      config.callable,
    )({ schoolId, [config.idField]: id, status });
    return result?.data?.success === true ? 'confirmed' : 'unknown';
  } catch (error) {
    return classifyServiceTicketUpdateError(error);
  }
}
