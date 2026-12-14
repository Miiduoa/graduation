/**
 * E校園資料擷取暫停中（2026-10-30）。恢復前須取得專案擁有者明確指示。
 * 保留已匯入資料；TronClass 與其他學校的獨立資料來源不受此政策控制。
 *
 * 唯一例外（擁有者 2026-12-14 指示「恢復，但只在登入時讀取一次就好」）：
 * 使用者用 TronClass 登入靜宜時，用同一組帳密讀一次 E校園課表的上課時間。
 * 不保存帳密與 E校園連線、不在背景同步；讀不到不影響 TronClass 登入。
 */
export const PU_ECAMPUS_DATA_PAUSED_MESSAGE =
  'E校園資料擷取已暫停，已匯入的資料仍可使用。';
export const PU_ECAMPUS_DATA_PAUSED_CODE = 'PU_ECAMPUS_DATA_PAUSED';

export function isPuEcampusDataFetchEnabled(): boolean {
  return false;
}

/** 見上方例外：只在 TronClass 登入時讀一次 E校園課表。關掉就改回 false。 */
export function isPuEcampusLoginCourseReadEnabled(): boolean {
  return true;
}

export function isPuEcampusDataHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/\.+$/, '');
  return host === 'alcat.pu.edu.tw' || host === 'mypu.pu.edu.tw';
}

export function assertPuEcampusDataFetchEnabled(): void {
  if (!isPuEcampusDataFetchEnabled()) {
    const error = new Error(PU_ECAMPUS_DATA_PAUSED_MESSAGE);
    Object.assign(error, { code: PU_ECAMPUS_DATA_PAUSED_CODE });
    throw error;
  }
}
