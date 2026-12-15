/**
 * E校園的一般資料擷取暫停中。只開放擁有者授權的課表與正式學分試算。
 * 保留已匯入資料；TronClass 與其他學校的獨立資料來源不受此政策控制。
 *
 * 擁有者授權：TronClass 登入靜宜時，同一組帳密只讀一次 E校園課表。
 * 後續讀保存資料，手動更新沿用伺服器保管的課表連線；不保存密碼或背景讀取。
 * 2026-12-15 擁有者另要求接入學校「學分試算」；同樣只在登入與手動更新讀取。
 * 個別來源失敗不影響 TronClass 登入，一般 E校園資料仍暫停。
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

/** The official audit is independent of historical grades and review writes. */
export function isPuEcampusCreditAuditFetchEnabled(): boolean {
  return true;
}

export const PU_OFFICIAL_CREDIT_AUDIT_URL =
  'https://mypu.pu.edu.tw/Framework/Academic/grade_review/';

export function isPuEcampusCreditAuditRequestAllowed(
  target: string,
  method = 'GET',
  expectedStudentId?: string,
): boolean {
  if (!isPuEcampusCreditAuditFetchEnabled()) return false;
  let url: URL;
  try { url = new URL(target); } catch { return false; }
  if (url.username || url.password || url.hash || url.protocol !== 'https:' ||
      (url.port && url.port !== '443')) return false;
  const verb = method.toUpperCase();
  // This existing SSO bridge establishes MYPU cookies only. The reader stops
  // after the fixed auto-POST and never follows the historical-score redirect.
  if (url.origin === 'https://alcat.pu.edu.tw' && verb === 'GET') {
    const entries = [...url.searchParams.entries()];
    return (url.pathname === '/index_chkLogin.php' && entries.length === 1 &&
      url.searchParams.get('link') === 'index_ToNewPlt.php?sysID=score_query') ||
      (url.pathname === '/index_ToNewPlt.php' && entries.length === 1 &&
        url.searchParams.get('sysID') === 'score_query');
  }
  if (url.origin !== 'https://mypu.pu.edu.tw') return false;
  if (verb === 'POST') return url.pathname === '/index_redirect_mypu.php' && !url.search;
  if (verb !== 'GET') return false;
  if (url.pathname === '/Framework/Academic/grade_review/') return !url.search;
  if (!/^\/Framework\/Academic\/grade_review\/grade\/tab\/[1-4]$/.test(url.pathname)) return false;
  const entries = [...url.searchParams.entries()];
  const studentId = url.searchParams.get('stno');
  const year = url.searchParams.get('year');
  return entries.length === 2 && entries.every(([key]) => key === 'stno' || key === 'year') &&
    typeof studentId === 'string' && /^[0-9]{7,10}$/.test(studentId) &&
    (expectedStudentId === undefined || studentId === expectedStudentId) &&
    typeof year === 'string' && /^[0-9]{3}$/.test(year);
}

export function assertPuEcampusCreditAuditRequestAllowed(
  target: string,
  method = 'GET',
  expectedStudentId?: string,
): void {
  if (!isPuEcampusCreditAuditRequestAllowed(target, method, expectedStudentId)) {
    throw Object.assign(new Error('學分試算連線範圍不符。'), { code: 'PU_ECAMPUS_CREDIT_AUDIT_SCOPE' });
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
