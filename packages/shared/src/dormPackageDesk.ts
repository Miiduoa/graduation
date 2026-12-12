/**
 * 宿舍輔導員「本棟包裹」工作台的狀態與文案（Figma R491–R506、R960；dorm.access R460–R462）。
 * 手機與網頁共用：登錄、核對領取、逾期退件各自有 編輯 → 確認 → 伺服器回條／未完成 的流程。
 * 只有伺服器回傳後才顯示「已登錄／已核銷／已標記退件」；失敗時保留填寫內容。
 */
import { isDormPostalParcel } from './dormitoryCloud';
import type { DormResident, DormStaffParcel } from './dormWorkflow';

export const DORM_PARCEL_OVERDUE_MS = 3 * 86400000;

export const DORM_PACKAGE_DESK_COPY = {
  listTitle: '本棟包裹',
  searchTitle: '尋找包裹收件人',
  searchLabel: '學號末三碼或姓名',
  fullIdSearch: '完整學號查詢',
  noResidentTitle: '找不到本棟住宿生',
  noResidentMessage: '請重新核對完整學號或本棟住宿名冊。',
  clearFilter: '清除篩選',
  backToList: '返回包裹清單',
  registerTitle: '登錄包裹',
  registerAction: '登錄包裹',
  itemLabel: '品名',
  locationLabel: '領取地點',
  registeredTitle: '包裹已登錄',
  postalRegisteredTitle: '郵件已登錄，請依領取地點通知',
  postalRegisteredMessage: '這類郵件請學生依領取地點通知領取，學生的宿舍包裹清單不會列出。',
  registerFailedTitle: '登錄包裹未完成',
  continueRegister: '繼續登錄下一件',
  collectTitle: '核對身分並領取包裹',
  collectIdLabel: '核對領取碼上的完整學號',
  collectChecked: '已核對本人姓名與完整學號',
  collectConfirmTitle: '確認核對身分並領取包裹',
  collectAction: '全部核銷領取',
  collectedTitle: '包裹已核銷領取',
  collectPartialTitle: '包裹核銷部分完成',
  collectNoneTitle: '沒有包裹被核銷',
  collectFailedTitle: '核對身分並領取包裹未完成',
  recheckWaiting: '重新核對待領包裹',
  overdueTitle: '逾期待領包裹',
  overdueEmpty: '目前沒有逾期待領包裹',
  returnTitle: '標記包裹退件',
  returnChecked: '已確認此包裹退件',
  returnAction: '確認標記退件',
  returnedTitle: '包裹已標記退件',
  returnFailedTitle: '標記包裹退件未完成',
  returnSkippedTitle: '包裹未標記退件',
  returnSkippedStatus: '伺服器略過這件包裹：已不是待領狀態，或屬於郵局／掛號郵件。',
  listSearchLabel: '搜尋姓名或學號末三碼',
  noMatchTitle: '沒有符合的待領包裹',
  writeUnconfirmed: '資料未確認儲存，已保留本次填寫內容。',
  checkStatus: '查詢目前狀態',
  editAgain: '返回修改',
  confirmContent: '確認內容',
  cancel: '取消',
  emptyWaiting: '目前沒有待領包裹',
  status: '處理狀態',
} as const;

/** 工作台本身無法使用時的三種狀態（R460 權限、R461 未開通、R462 讀取失敗）。 */
export const DORM_STAFF_ACCESS_STATES = {
  denied: {
    title: '沒有此棟工作權限',
    row: { label: '存取狀態', value: '此帳號尚未取得此棟宿舍輔導員授權。' },
    action: '重新確認權限',
  },
  unavailable: {
    title: '本校宿舍服務尚未開通',
    row: { label: '服務狀態', value: '校方尚未啟用此項宿舍工作流程。' },
    action: '重新確認',
  },
  readFailed: {
    title: '無法讀取宿舍紀錄',
    row: { label: '讀取狀態', value: '這次讀取沒有完成。' },
    action: '重新讀取',
  },
} as const;
export type DormStaffAccessState = keyof typeof DORM_STAFF_ACCESS_STATES;

export function dormParcelArrivedAt(value: DormStaffParcel['arrivedAt']): number {
  return typeof value === 'number' ? value : (value?._seconds ?? 0) * 1000;
}

export function isDormParcelOverdue(parcel: DormStaffParcel, now = Date.now()): boolean {
  return parcel.status === 'waiting' && now - dormParcelArrivedAt(parcel.arrivedAt) >= DORM_PARCEL_OVERDUE_MS;
}

export function dormWaitingParcels(parcels: readonly DormStaffParcel[]): DormStaffParcel[] {
  return parcels.filter((p) => p.status === 'waiting');
}

export function dormOverdueParcels(parcels: readonly DormStaffParcel[], now = Date.now()): DormStaffParcel[] {
  return parcels.filter((p) => isDormParcelOverdue(p, now));
}

/** 只列末三碼相符的待領包裹；核銷時伺服器仍以輸入的完整學號為準。 */
export function dormParcelsForStudent(parcels: readonly DormStaffParcel[], studentId: string): DormStaffParcel[] {
  const id = studentId.trim();
  if (id.length < 3) return [];
  const suffix = id.slice(-3);
  return parcels.filter((p) => p.status === 'waiting' && String(p.studentId || '').endsWith(suffix));
}

/** 名冊中符合「末三碼或姓名」的住宿生；完整學號查詢的結果整批列出。 */
export function dormResidentMatches(
  residents: readonly DormResident[],
  query: string,
  fullIdQuery?: string | null,
): DormResident[] {
  const q = query.trim();
  if (!q) return [];
  if (fullIdQuery !== undefined && fullIdQuery !== null && fullIdQuery === query) return residents.slice(0, 8);
  return residents.filter((r) => r.studentId.includes(q) || r.name.includes(q)).slice(0, 8);
}

export function dormResidentLabel(resident: Pick<DormResident, 'name' | 'studentId' | 'room'>): string {
  return [resident.name, resident.studentId, resident.room].filter(Boolean).join(' · ');
}

export function dormParcelDate(parcel: DormStaffParcel): string {
  const at = dormParcelArrivedAt(parcel.arrivedAt);
  if (!at) return '';
  const d = new Date(at + 8 * 3600000);
  return `${d.getUTCMonth() + 1}/${d.getUTCDate()} 登錄`;
}

export function dormPackageRegisterError(input: {
  residentId: string;
  description: string;
  location: string;
}): string | null {
  if (!input.residentId) return '請先選擇本棟住宿生。';
  if (!input.description.trim()) return '請填寫品名。';
  if (!input.location.trim()) return '請填寫領取地點。';
  return null;
}

export type DormCollectOutcome = {
  kind: 'done' | 'partial' | 'none';
  title: string;
  summary: string;
  updated: number;
};

/** collectPackages 回條：只依伺服器的 updated / skipped 計數。 */
export function dormCollectOutcome(result: { updated?: number; skipped?: number }): DormCollectOutcome {
  const updated = result.updated ?? 0;
  const skipped = result.skipped ?? 0;
  const summary = `${updated} 件已更新，${skipped} 件略過`;
  if (updated > 0 && skipped === 0)
    return { kind: 'done', title: DORM_PACKAGE_DESK_COPY.collectedTitle, summary, updated };
  if (updated > 0)
    return { kind: 'partial', title: DORM_PACKAGE_DESK_COPY.collectPartialTitle, summary, updated };
  return { kind: 'none', title: DORM_PACKAGE_DESK_COPY.collectNoneTitle, summary, updated };
}

/**
 * 包裹只存末三碼遮罩學號；同棟可能有多位住宿生末三碼相同。
 * 只有唯一相符時才帶出姓名，否則顯示遮罩學號，避免核對身分時看到別人的名字。
 */
export function dormResidentForParcel(
  residents: readonly DormResident[],
  parcel: Pick<DormStaffParcel, 'studentId'>,
): DormResident | undefined {
  const suffix = String(parcel.studentId || '').slice(-3);
  if (suffix.length < 3) return undefined;
  const found = residents.filter((r) => r.studentId.endsWith(suffix));
  return found.length === 1 ? found[0] : undefined;
}

export function dormParcelHolder(residents: readonly DormResident[], parcel: DormStaffParcel): string {
  const resident = dormResidentForParcel(residents, parcel);
  return resident ? `${resident.name} · ${resident.room}` : parcel.studentId;
}

/** 清單篩選：姓名、房號、品名或學號末三碼。 */
export function dormFilterParcels(
  parcels: readonly DormStaffParcel[],
  residents: readonly DormResident[],
  query: string,
): DormStaffParcel[] {
  const q = query.trim();
  if (!q) return [...parcels];
  return parcels.filter((p) => {
    const resident = dormResidentForParcel(residents, p);
    return [p.description, String(p.studentId || ''), resident?.name, resident?.room]
      .filter(Boolean)
      .some((text) => String(text).includes(q));
  });
}

export function dormRegisterReceipt(location: string): { title: string; message?: string; postal: boolean } {
  const postal = isDormPostalParcel({ location });
  return postal
    ? {
        title: DORM_PACKAGE_DESK_COPY.postalRegisteredTitle,
        message: DORM_PACKAGE_DESK_COPY.postalRegisteredMessage,
        postal,
      }
    : { title: DORM_PACKAGE_DESK_COPY.registeredTitle, postal };
}

export type DormPackageDeskPhase =
  | { kind: 'list' }
  | { kind: 'search' }
  | { kind: 'register'; failed?: string }
  | { kind: 'registered'; resident: string; description: string; location: string }
  | { kind: 'collect'; failed?: string }
  | { kind: 'collectConfirm' }
  | {
      kind: 'collected';
      outcome: DormCollectOutcome;
      resident: string;
      /** Parcels listed at confirm time (suffix match); shown only when the server count agrees. */
      items: string;
      listed: number;
    }
  | { kind: 'overdue' }
  | { kind: 'return'; parcel: DormStaffParcel; failed?: string }
  /** The server answered but updated nothing (already handled, or postal mail). */
  | { kind: 'returnSkipped'; parcel: DormStaffParcel }
  | { kind: 'returned'; parcel: DormStaffParcel };

/** 錯誤訊息只取伺服器說明的第一行，沒有就用通用的「未完成」說明。 */
export function dormPackageWriteError(error: unknown): string {
  const message = error instanceof Error ? error.message.trim() : '';
  return message || '這次變更未完成，請核對內容與目前狀態。';
}
