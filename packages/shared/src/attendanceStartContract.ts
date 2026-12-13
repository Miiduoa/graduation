/**
 * 開啟點名時「教師確認過的進行中場次」前置條件。
 *
 * - 未帶 `expectedActiveSessionIds`：舊版用戶端，伺服器維持原本行為（結束其他進行中場次）。
 * - 帶 `expectedActiveSessionIds: []`：明確預期目前沒有進行中場次。
 * - 帶非空陣列：預期進行中場次恰好是這些 ID。
 *
 * 新版用戶端先呼叫 `listActiveAttendanceSessions` 取得伺服器端的完整進行中場次（含舊版、
 * 不受點名頁最新 50 場的限制），讓教師逐一確認後再把整組 ID 送出。伺服器在同一筆交易中
 * 比對這個群組全部進行中場次（liveSessions 與 attendanceSessions 的聯集，不限 schemaVersion）；
 * 不一致、紀錄異常或超過上限時不寫入任何資料並回傳 `aborted`。
 * Firebase 版（backend/functions/attendanceSessions.js）是 CommonJS，欄位名稱與版本號需與此檔一致。
 */
export const ATTENDANCE_ACTIVE_SESSION_CONTRACT = 1 as const;
/** 新版前置條件最多可確認、伺服器一次最多可結束的進行中場次數。 */
export const ATTENDANCE_MAX_EXPECTED_ACTIVE_SESSIONS = 50;
/** 網頁點名頁只讀 schemaVersion 2、依 startedAt 最新的這麼多場作為歷史紀錄；與開場確認無關。 */
export const ATTENDANCE_HISTORY_SESSION_WINDOW = 50;

export type AttendanceStartPrecondition = {
  activeSessionContract: typeof ATTENDANCE_ACTIVE_SESSION_CONTRACT;
  expectedActiveSessionIds: string[];
};

/** `listActiveAttendanceSessions` 回傳的單一進行中場次（只含開場確認需要的欄位）。 */
export type ActiveAttendanceSessionSummary = {
  id: string;
  schemaVersion: number | null;
  startedAt: string | null;
  teacherId: string | null;
  teacherName: string | null;
  title: string | null;
  own: boolean;
  /**
   * `needs-repair`：兩份場次紀錄缺漏、狀態不一致，或任一邊缺少 teacherId／兩邊 teacherId 不同；
   * 伺服器不會自動結束（新版回傳 `aborted`，舊版用戶端回傳 `failed-precondition`），
   * 且此時 `teacherId`、`teacherName` 為 null、`own` 為 false。
   */
  status: 'ok' | 'needs-repair';
};

export type ActiveAttendanceSessionsBlock = 'too-many' | 'needs-repair';

export type ActiveAttendanceSessionsResult = {
  success: true;
  sessions: ActiveAttendanceSessionSummary[];
  /** 進行中場次總數；`complete` 為 false 時代表至少這麼多場。 */
  total: number;
  complete: boolean;
  limit: number;
  /** 非 null 時新版開場一定會被拒絕，教師需先逐一結束或請管理員修復。 */
  blocked: ActiveAttendanceSessionsBlock | null;
};

/** 排序且去除重複，讓同一組場次永遠得到相同的請求內容與重送識別。 */
export function normalizeActiveSessionIds(ids: readonly string[]): string[] {
  return [...new Set(ids)].sort();
}

export function activeSessionSetKey(ids: readonly string[]): string {
  return JSON.stringify(normalizeActiveSessionIds(ids));
}

export function sameActiveSessionSet(left: readonly string[], right: readonly string[]): boolean {
  return activeSessionSetKey(left) === activeSessionSetKey(right);
}

export function attendanceStartPrecondition(
  activeSessionIds: readonly string[],
): AttendanceStartPrecondition {
  return {
    activeSessionContract: ATTENDANCE_ACTIVE_SESSION_CONTRACT,
    expectedActiveSessionIds: normalizeActiveSessionIds(activeSessionIds),
  };
}
