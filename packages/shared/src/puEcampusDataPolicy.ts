/**
 * E校園資料讀取政策。
 *
 * 2026-12-15 擁有者核准開放全部 E校園資料，包含歷年成績。讀取方式：
 * - TronClass 登入靜宜時，以同一次登入建立的學校連線只讀一次：
 *   課表（alcat query_course）、正式學分試算（MYPU grade_review）、
 *   歷年成績（MYPU score_query/score_all）。
 * - 之後顯示保存的資料；手動更新只沿用伺服器保管的連線 cookie，不重新登入。
 * - 絕不保存密碼，也不做背景輪詢或排程讀取。
 * - 每一種來源都有獨立的嚴格連線範圍（來源主機、方法、完整路徑與查詢參數）。
 * - 個別來源失敗只省略該資料，不影響 TronClass 登入。
 *
 * 歷年成績另有開關：環境變數 PU_ECAMPUS_HISTORICAL_GRADES_ENABLED
 * 設為 false、0、off 或 no（不分大小寫）時關閉；未設定時開啟。
 * 關閉後不讀取、不回傳歷年成績，課表與學分試算不受影響。
 *
 * 仍然關閉的是「每次請求都自行重新登入」的舊式讀取器，
 * 由 isPuEcampusDataFetchEnabled() 控制。保留已匯入資料；
 * TronClass 與其他學校的獨立資料來源不受此政策控制。
 */
export const PU_ECAMPUS_DATA_PAUSED_MESSAGE =
  'E校園資料擷取已暫停，已匯入的資料仍可使用。';
export const PU_ECAMPUS_DATA_PAUSED_CODE = 'PU_ECAMPUS_DATA_PAUSED';

/**
 * Gates only the unbounded legacy readers that perform their own login per
 * request (and the relays' open-door short-circuit). The owner-approved,
 * session-bound sources below have their own narrow capabilities instead.
 */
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

const HISTORICAL_GRADES_OFF = new Set(['false', '0', 'off', 'no']);

/**
 * Historical grades (歷年成績), read only with an existing school session.
 * PU_ECAMPUS_HISTORICAL_GRADES_ENABLED=false|0|off|no switches it off; unset means on.
 * This file also runs in edge/Deno relays, so process may not exist; Deno.env
 * is consulted only when the process value is undefined.
 */
export function isPuEcampusHistoricalGradesFetchEnabled(): boolean {
  const value = historicalGradesSwitch();
  return !(typeof value === 'string' && HISTORICAL_GRADES_OFF.has(value.trim().toLowerCase()));
}

function historicalGradesSwitch(): string | undefined {
  const env = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env;
  const value = env?.PU_ECAMPUS_HISTORICAL_GRADES_ENABLED;
  if (value !== undefined) return value;
  try {
    // Deno throws when the env permission is not granted.
    return (globalThis as { Deno?: { env?: { get(name: string): string | undefined } } })
      .Deno?.env?.get?.('PU_ECAMPUS_HISTORICAL_GRADES_ENABLED');
  } catch {
    return undefined;
  }
}

export const PU_HISTORICAL_GRADES_URL = 'https://mypu.pu.edu.tw/score_query/score_all.php';
const PU_MYPU_SSO_POST_URL = 'https://mypu.pu.edu.tw/index_redirect_mypu.php';

/**
 * Only the existing score SSO bridge and the score_all page. No credential
 * POST (index_check.php) is ever part of this capability.
 */
export function isPuEcampusHistoricalGradesRequestAllowed(target: string, method = 'GET'): boolean {
  if (!isPuEcampusHistoricalGradesFetchEnabled()) return false;
  let url: URL;
  try { url = new URL(target); } catch { return false; }
  if (url.username || url.password || url.hash || url.protocol !== 'https:' ||
      (url.port && url.port !== '443')) return false;
  const verb = method.toUpperCase();
  if (url.origin === 'https://alcat.pu.edu.tw') {
    const entries = [...url.searchParams.entries()];
    if (verb !== 'GET' || entries.length !== 1) return false;
    return (url.pathname === '/index_chkLogin.php' &&
        url.searchParams.get('link') === 'index_ToNewPlt.php?sysID=score_query') ||
      (url.pathname === '/index_ToNewPlt.php' && url.searchParams.get('sysID') === 'score_query');
  }
  if (url.origin !== 'https://mypu.pu.edu.tw') return false;
  // Exact href comparison also rejects an empty trailing "?" query.
  if (verb === 'POST') return url.href === PU_MYPU_SSO_POST_URL;
  if (verb === 'GET') return url.href === PU_HISTORICAL_GRADES_URL;
  return false;
}

export function assertPuEcampusHistoricalGradesRequestAllowed(target: string, method = 'GET'): void {
  if (!isPuEcampusHistoricalGradesRequestAllowed(target, method)) {
    throw Object.assign(new Error('歷年成績連線範圍不符。'), { code: 'PU_ECAMPUS_GRADES_SCOPE' });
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
