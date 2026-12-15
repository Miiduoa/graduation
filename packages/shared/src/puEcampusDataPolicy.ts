/**
 * E校園的一般資料擷取暫停中。只開放擁有者授權的課表登入與手動同步。
 * 保留已匯入資料；TronClass 與其他學校的獨立資料來源不受此政策控制。
 *
 * 擁有者授權：TronClass 登入靜宜時，同一組帳密只讀一次 E校園課表。
 * 後續讀保存資料，手動更新沿用伺服器保管的課表連線；不保存密碼或背景讀取。
 * 讀不到課表不影響 TronClass 登入，一般 E校園資料仍暫停。
 */
export const PU_ECAMPUS_DATA_PAUSED_MESSAGE =
  'E校園資料擷取已暫停，已匯入的資料仍可使用。';
export const PU_ECAMPUS_DATA_PAUSED_CODE = 'PU_ECAMPUS_DATA_PAUSED';

export function isPuEcampusDataFetchEnabled(): boolean {
  return false;
}

/** A separate capability; it never enables the legacy login or grade readers. */
export function isPuEcampusTimetableFetchEnabled(): boolean {
  return true;
}

/** Login uses the same narrow timetable capability and request allowlist. */
export function isPuEcampusLoginCourseReadEnabled(): boolean {
  return isPuEcampusTimetableFetchEnabled();
}

export function isPuEcampusTimetableRequestAllowed(
  target: string,
  method = 'GET',
  phase: 'read' | 'login' = 'read',
): boolean {
  if (!isPuEcampusTimetableFetchEnabled()) return false;
  let url: URL;
  try { url = new URL(target); } catch { return false; }
  if (url.origin !== 'https://alcat.pu.edu.tw' || url.username || url.password ||
      url.search || url.hash) return false;
  const verb = method.toUpperCase();
  if (verb === 'GET' && url.pathname === '/stu_query/query_course.html') return true;
  if (phase !== 'login') return false;
  return (verb === 'GET' && (url.pathname === '/' ||
    url.pathname === '/index_menu.php' || url.pathname === '/stu_query/query_index.html')) ||
    (verb === 'POST' && url.pathname === '/index_check.php');
}

export function assertPuEcampusTimetableRequestAllowed(
  target: string,
  method = 'GET',
  phase: 'read' | 'login' = 'read',
): void {
  if (!isPuEcampusTimetableRequestAllowed(target, method, phase)) {
    throw Object.assign(new Error('E校園課表連線範圍不符。'), {
      code: 'PU_ECAMPUS_TIMETABLE_SCOPE',
    });
  }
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
