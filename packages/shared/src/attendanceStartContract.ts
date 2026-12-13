/**
 * 開啟點名時「教師確認過的進行中場次」前置條件。
 *
 * - 未帶 `expectedActiveSessionIds`：舊版用戶端，伺服器維持原本行為（結束其他進行中場次）。
 * - 帶 `expectedActiveSessionIds: []`：明確預期目前沒有進行中場次。
 * - 帶非空陣列：預期進行中場次恰好是這些 ID。
 *
 * 伺服器在同一筆交易中比對教師看得到的完整進行中場次集合，不一致時不寫入任何資料並回傳 `aborted`。
 * Firebase 版（backend/functions/attendanceSessions.js）是 CommonJS，欄位名稱與版本號需與此檔一致。
 */
export const ATTENDANCE_ACTIVE_SESSION_CONTRACT = 1 as const;
export const ATTENDANCE_MAX_EXPECTED_ACTIVE_SESSIONS = 50;
/**
 * 網頁點名頁只讀 schemaVersion 2、依 startedAt 最新的這麼多場。伺服器只比對這個範圍內的進行中場次；
 * 範圍外或舊版的進行中場次教師看不到也無法確認，伺服器照舊版行為一併結束。
 */
export const ATTENDANCE_CONFIRMABLE_SESSION_WINDOW = 50;

export type AttendanceStartPrecondition = {
  activeSessionContract: typeof ATTENDANCE_ACTIVE_SESSION_CONTRACT;
  expectedActiveSessionIds: string[];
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
