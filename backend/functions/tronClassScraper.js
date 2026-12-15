/**
 * Providence University (靜宜大學) TronClass scraper.
 *
 * Why this exists:
 *   - `tronclass.pu.edu.tw` / `identity.pu.edu.tw` currently publish IPv6 AAAA
 *     records, but some client environments cannot reach those IPv6 paths.
 *   - React Native fetch on iOS cannot force IPv4, so we proxy the login/data
 *     flow through Cloud Functions and pin Node's HTTPS requests to IPv4.
 *
 * Verified against public login endpoints on 2026-03-27.
 */

const https = require('https');
const { parseFragment } = require('parse5');
const { sendWithCampusFetch, setCampusHttpFetch } = require('./lib/puCampusTransport');
const { readTronClassProfileDetails } = require('./generated/shared/tronClassProfile');
const { readCourseCredit } = require('./generated/shared/courseCredits');
const { decodeTronClassDatedMeetings, isTronClassMeetingDate, MAX_TRONCLASS_DATED_MEETINGS } = require('./generated/shared/tronClassSchedule');
const { parseTronClassSchedule, normalizeTronClassScheduleText } = require('./generated/shared/imports/tronClassTimetable');
const { taipeiDayKey, taipeiParts } = require('./generated/shared/taipeiTime');

const { AsyncLocalStorage } = require('async_hooks');

const PU_TC_BASE = 'https://tronclass.pu.edu.tw';
/**
 * 讀取時的 TronClass 網址。預設靜宜；別校的讀取由呼叫端用
 * runWithTronClassOrigin 指定該校網址，整段讀取（含 await 之後）都用同一個網址。
 * 登入流程（tcLogin 等）仍只走靜宜。
 */
const tcOriginStore = new AsyncLocalStorage();
const TRONCLASS_ORIGIN_PATTERN = /^https:\/\/[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$/;
function tcBase() {
  return tcOriginStore.getStore() || PU_TC_BASE;
}
/**
 * 在指定學校的 TronClass 網址下執行一段讀取。網址必須是純 https 來源
 * （不含路徑、帳密、連接埠），學校名單由呼叫端檢查。
 */
function runWithTronClassOrigin(origin, run) {
  if (typeof origin !== 'string' || !TRONCLASS_ORIGIN_PATTERN.test(origin) || typeof run !== 'function') {
    throw new Error('TronClass origin is invalid');
  }
  return tcOriginStore.run(origin, run);
}
/** @typedef {{ signal?: AbortSignal, timeoutMs?: number }} TronClassReadOptions */
const COMMON_HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
  Accept: 'application/json, text/html, */*',
  'Accept-Language': 'zh-TW,zh;q=0.9,en-US;q=0.8,en;q=0.7',
};

function parseCookies(setCookieHeaders, jar) {
  if (!setCookieHeaders) return;
  const headers = Array.isArray(setCookieHeaders) ? setCookieHeaders : [setCookieHeaders];
  headers.forEach((header) => {
    const pair = String(header).split(';')[0].trim();
    const index = pair.indexOf('=');
    if (index > 0) {
      jar[pair.slice(0, index)] = pair.slice(index + 1);
    }
  });
}

function cookieString(jar) {
  return Object.entries(jar)
    .map(([key, value]) => `${key}=${value}`)
    .join('; ');
}

function normalizeRequestUrl(url) {
  return url instanceof URL ? url : new URL(String(url));
}

function resolveAbsoluteUrl(location, baseUrl) {
  return new URL(location, baseUrl).toString();
}

function hasHtmlForm(body) {
  return /<form[\s>]/i.test(body);
}

function extractLoginForm(body, fallbackUrl) {
  const formActionMatch = body.match(/<form[^>]+action=["']([^"']+)["']/i);
  const action = formActionMatch?.[1]?.replace(/&amp;/g, '&') || fallbackUrl;
  const hiddenFields = {};
  const hiddenRegex = /<input[^>]+type=["']hidden["'][^>]*>/gi;
  let match;
  while ((match = hiddenRegex.exec(body)) !== null) {
    const nameMatch = match[0].match(/name=["']([^"']+)["']/i);
    const valueMatch = match[0].match(/value=["']([^"']*?)["']/i);
    if (nameMatch?.[1]) {
      hiddenFields[nameMatch[1]] = valueMatch?.[1] ?? '';
    }
  }

  return {
    action: resolveAbsoluteUrl(action, fallbackUrl),
    hiddenFields,
  };
}

function parseUserIdFromHtml(body) {
  // 優先從 script 中的 JS 變數擷取 userId（2026-04 實測確認此格式）
  const userIdMatch =
    body.match(/userId['":\s]+(\d+)/) ||
    body.match(/user_id['":\s]+(\d+)/i) ||
    body.match(/id=["']userId["'][^>]*value=["'](\d+)["']/i) ||
    body.match(/value=["'](\d+)["'][^>]*id=["']userId["']/i);

  return userIdMatch?.[1] ? parseInt(userIdMatch[1], 10) : null;
}

function parseUserNameFromHtml(body, fallback) {
  const nameMatch =
    body.match(/class=["']user-?name["'][^>]*>([^<]+)</i) || body.match(/"name"\s*:\s*"([^"]+)"/);
  return nameMatch?.[1]?.trim() || fallback || null;
}

function isCredentialError(body) {
  // 精確匹配 Keycloak 認證錯誤訊息，避免誤判。
  // 原邏輯會把包含 "error" 或 "Invalid" 的任何 HTML 判為帳密錯誤，
  // 但 Keycloak 表單頁本身就有 "error-message" id 等 HTML 屬性。
  return (
    body.includes('無效的使用者名稱或密碼') ||
    body.includes('Invalid username or password') ||
    body.includes('Invalid credentials') ||
    body.includes('帳號或密碼錯誤')
  );
}

const LOGIN_ERROR_NON_TEXT = new Set([
  '#comment', 'script', 'style', 'template', 'noscript', 'input', 'textarea', 'select', 'button',
]);

function parseLoginErrorText(html) {
  const pending = [{ node: parseFragment(html), inError: false }];
  const parts = [];
  while (pending.length > 0) {
    const { node, inError } = pending.pop();
    if (LOGIN_ERROR_NON_TEXT.has(node.nodeName) || node.attrs?.some(({ name, value }) =>
      name === 'hidden' ||
      (name === 'aria-hidden' && value.toLowerCase() === 'true') ||
      (name === 'style' && /(?:^|;)\s*(?:display\s*:\s*none|visibility\s*:\s*hidden)\b/i.test(value)),
    )) continue;
    const isError = inError || (node.nodeName === 'span' &&
      node.attrs?.some(({ name, value }) => name === 'id' && value === 'error-message'));
    if (isError && node.nodeName === '#text') parts.push(node.value);
    if (isError && node.nodeName === 'br') parts.push(' ');
    for (let index = (node.childNodes?.length ?? 0) - 1; index >= 0; index -= 1) {
      pending.push({ node: node.childNodes[index], inError: isError });
    }
  }
  // Extract text from the complete parse tree, never strip tags with regex.
  // Entities are decoded once by parse5. Remove individual angle brackets
  // left in malformed/literal text so concatenation cannot recreate markup.
  return parts.join('').replace(/[<>]/g, '').replace(/\s+/g, ' ').trim();
}

function cancelledRead() {
  const error = new Error('TronClass request cancelled');
  error.name = 'AbortError';
  error.code = 'ABORT_ERR';
  return error;
}

function assertReadActive(signal) {
  if (signal?.aborted) throw cancelledRead();
}

/** @param {TronClassReadOptions} options */
function checkedReadOptions(options, defaultTimeoutMs) {
  if (!options || typeof options !== 'object' || Array.isArray(options) ||
    (options.timeoutMs !== undefined && (!Number.isSafeInteger(options.timeoutMs) || options.timeoutMs < 1)) ||
    (options.signal !== undefined && (!options.signal || typeof options.signal.aborted !== 'boolean' ||
      typeof options.signal.addEventListener !== 'function' || typeof options.signal.removeEventListener !== 'function'))) {
    const error = new Error('TC_READ_INVALID_OPTIONS');
    error.code = 'TC_READ_INVALID_OPTIONS';
    throw error;
  }
  assertReadActive(options.signal);
  return { signal: options.signal, timeoutMs: Math.min(defaultTimeoutMs, options.timeoutMs ?? defaultTimeoutMs) };
}

function httpsRequest(url, { method = 'GET', body, cookies = {}, headers = {}, timeoutMs, maxResponseBytes, signal } = {}) {
  if (signal?.aborted) return Promise.reject(cancelledRead());
  const parsed = normalizeRequestUrl(url);
  return sendWithCampusFetch({
    url: parsed.toString(),
    method,
    body,
    cookies,
    headers: { ...COMMON_HEADERS, ...headers },
    timeoutMs,
    maxResponseBytes,
    signal,
    timeoutMessage: 'TronClass request timed out',
  }).then((relayed) => {
    assertReadActive(signal);
    if (relayed) {
      return {
        status: relayed.status,
        headers: relayed.headers,
        body: relayed.body,
        cookies: relayed.cookies,
        url: parsed.toString(),
      };
    }
    return httpsRequestDirect(parsed, { method, body, cookies, headers, timeoutMs, maxResponseBytes, signal });
  });
}

function httpsRequestDirect(parsed, { method = 'GET', body, cookies = {}, headers = {}, timeoutMs, maxResponseBytes, signal } = {}) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) { reject(cancelledRead()); return; }
    const bodyBuffer = body ? Buffer.from(body, 'utf8') : null;
    const requestHeaders = {
      ...COMMON_HEADERS,
      ...headers,
    };

    if (bodyBuffer) {
      requestHeaders['Content-Length'] = String(bodyBuffer.length);
    }

    if (cookies && Object.keys(cookies).length > 0) {
      requestHeaders.Cookie = cookieString(cookies);
    }

    let request;
    let settled = false;
    let timer;
    const finish = (error, result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
      if (error) reject(error);
      else resolve(result);
    };
    const abort = () => {
      finish(cancelledRead());
      request?.destroy?.();
    };
    signal?.addEventListener('abort', abort, { once: true });
    if (signal?.aborted) { abort(); return; }
    if (timeoutMs) {
      timer = setTimeout(() => {
        finish(new Error('TronClass request timed out'));
        request?.destroy?.();
      }, timeoutMs);
      timer.unref?.();
    }
    try { request = https.request(
      {
        protocol: parsed.protocol,
        hostname: parsed.hostname,
        port: parsed.port ? Number(parsed.port) : 443,
        path: `${parsed.pathname}${parsed.search}`,
        method,
        headers: requestHeaders,
        family: 4,
        servername: parsed.hostname,
      },
      (response) => {
        if (settled) { response.destroy?.(); return; }
        const chunks = [];
        let responseBytes = 0;
        const jar = { ...cookies };
        parseCookies(response.headers['set-cookie'], jar);

        response.on('error', error => finish(error));
        response.on('aborted', () => finish(new Error('TronClass response interrupted')));
        response.on('data', (chunk) => {
          if (settled) return;
          responseBytes += chunk.length;
          if (maxResponseBytes && responseBytes > maxResponseBytes) {
            finish(new Error('TronClass response is too large'));
            request?.destroy?.();
            return;
          }
          if (!settled) chunks.push(chunk);
        });
        response.on('end', () => {
          finish(null, {
            status: response.statusCode || 0,
            headers: response.headers,
            body: Buffer.concat(chunks).toString('utf8'),
            cookies: jar,
            url: parsed.toString(),
          });
        });
      },
    ); } catch (error) { finish(error); return; }

    request.on('error', error => finish(error));

    if (settled) { request.destroy?.(); return; }

    if (bodyBuffer) {
      request.write(bodyBuffer);
    }

    request.end();
  });
}

async function requestFollowRedirects(
  url,
  { method = 'GET', body, cookies = {}, headers = {}, maxRedirects = 8 } = {},
) {
  let currentUrl = normalizeRequestUrl(url).toString();
  let currentMethod = method;
  let currentBody = body;
  let currentCookies = { ...cookies };
  let currentHeaders = { ...headers };

  for (let redirects = 0; redirects <= maxRedirects; redirects += 1) {
    const result = await httpsRequest(currentUrl, {
      method: currentMethod,
      body: currentBody,
      cookies: currentCookies,
      headers: currentHeaders,
    });

    currentCookies = result.cookies;

    const location = result.headers.location;
    if (!location || ![301, 302, 303, 307, 308].includes(result.status)) {
      return {
        ...result,
        cookies: currentCookies,
      };
    }

    currentUrl = resolveAbsoluteUrl(location, result.url);
    currentHeaders = {
      ...currentHeaders,
      Referer: result.url,
    };

    if (result.status === 307 || result.status === 308) {
      continue;
    }

    currentMethod = 'GET';
    currentBody = undefined;
  }

  throw new Error('TronClass redirect chain exceeded limit');
}

function isSessionInvalidStatus(status) {
  return status === 302 || status === 401 || status === 403;
}

function isSessionExpiredError(error) {
  return String(error?.message || '').includes('session 已失效');
}

function toNumberOrNull(value) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

function parseTcJsonResponse(result) {
  if (isSessionInvalidStatus(result.status)) {
    throw new Error('TronClass session 已失效，請重新登入');
  }

  if (result.status !== 200) {
    const error = new Error(`HTTP ${result.status}`);
    error.status = result.status;
    error.code = 'TC_HTTP';
    throw error;
  }

  if (result.body.trimStart().startsWith('<')) {
    throw new Error('TronClass session 已失效，請重新登入');
  }

  return JSON.parse(result.body);
}

async function tcFetchJson(url, cookies, options = {}) {
  const result = await httpsRequest(url, {
    method: options.method || 'GET',
    body: options.body,
    cookies,
    timeoutMs: options.timeoutMs,
    maxResponseBytes: options.maxResponseBytes,
    signal: options.signal,
    headers: {
      Accept: 'application/json',
      ...(options.headers || {}),
    },
  });
  assertReadActive(options.signal);
  return parseTcJsonResponse(result);
}

async function tcFetchAllPages(basePath, dataKey, cookies, params = {}, pageSize = 20) {
  const allItems = [];
  let page = 1;

  while (true) {
    const query = new URLSearchParams({
      ...params,
      page: String(page),
      page_size: String(pageSize),
    });
    const url = `${tcBase()}/${basePath}?${query.toString()}`;
    const data = await tcFetchJson(url, cookies);
    const items = data?.[dataKey];
    if (!Array.isArray(items) || items.length === 0) {
      break;
    }

    allItems.push(...items);

    const totalPages =
      typeof data.pages === 'number'
        ? data.pages
        : typeof data.paging?.pages === 'number'
          ? data.paging.pages
          : 1;
    if (page >= totalPages) {
      break;
    }
    page += 1;
  }

  return allItems;
}

async function tcEnsureUserId(cookies, knownUserId = null, requestLimits = {}) {
  const limits = () => typeof requestLimits === 'function' ? requestLimits() : requestLimits;
  assertReadActive(limits().signal);
  if (knownUserId) return knownUserId;

  const profile = await tcFetchJson(`${tcBase()}/api/profile`, cookies, limits()).catch((error) => {
    assertReadActive(limits().signal);
    if (isSessionExpiredError(error) || error?.name === 'AbortError' || error?.code === 'ABORT_ERR') {
      throw error;
    }
    return null;
  });
  const profileUserId = toNumberOrNull(profile?.id ?? profile?.user_id ?? profile?.userId);
  if (profileUserId) return profileUserId;

  const indexPage = await httpsRequest(`${tcBase()}/user/index`, {
    ...limits(),
    cookies,
    headers: {
      Accept: 'text/html',
    },
  });

  if (isSessionInvalidStatus(indexPage.status) || indexPage.body.includes('/auth/realms/pu')) {
    throw new Error('TronClass session 已失效，請重新登入');
  }

  const userId = parseUserIdFromHtml(indexPage.body);
  return userId || null;
}

/**
 * 策略 A：TronClass 原生 API 登入（/api/login）
 *
 * 直接 POST JSON { user_name, password } 到 TronClass，不經 Keycloak CAS。
 * 優點：一個 HTTP 請求、無 redirect chain、無跨域 cookie 問題。
 *
 * 成功時回傳 200 + JSON（含 user id/name 等），並 Set-Cookie: session=…
 * 失敗時回傳 400 + JSON：
 *   - _NO_USER_NAME_  / _NO_PASSWORD_    → 欄位缺漏
 *   - _INVALID_PASSWORD_ (password key)  → 密碼錯
 *   - _INVALID_PASSWORD_ (user_name key) → 帳號不存在
 */
async function tcLoginNativeApi(uid, password) {
  const body = JSON.stringify({ user_name: uid, password });
  const result = await httpsRequest(`${tcBase()}/api/login`, {
    method: 'POST',
    body,
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
  });

  console.log(`[tcLoginNativeApi] POST /api/login → HTTP ${result.status}`);

  if (result.status === 200) {
    // 成功！解析回傳的使用者資訊
    let data;
    try {
      data = JSON.parse(result.body);
    } catch {
      data = {};
    }

    const userId =
      data.user_id ||
      data.id ||
      data.userId ||
      (typeof data.user === 'object' ? data.user.id || data.user.user_id : null);
    const userName =
      data.name ||
      data.user_name ||
      data.display_name ||
      (typeof data.user === 'object' ? data.user.name || data.user.display_name : null) ||
      uid;

    return {
      success: true,
      cookies: result.cookies,
      session: {
        loggedIn: true,
        userId: userId ? Number(userId) : null,
        userName: String(userName).trim() || uid,
      },
      raw: data,
    };
  }

  // 原生 API 失敗 → 回傳失敗但不阻斷（讓 tcLogin 繼續嘗試 CAS）
  // 原生 API 帳號系統可能跟 Keycloak CAS 不同
  console.warn('[tcLoginNativeApi] Failed:', result.status, result.body.substring(0, 200));
  return {
    success: false,
    cookies: {},
    session: null,
    error: `TronClass 原生 API 失敗（HTTP ${result.status}）`,
  };
}

/**
 * 策略 B：Keycloak CAS 登入（identity.pu.edu.tw）
 *
 * 傳統 redirect chain：TronClass → Keycloak form → POST credentials → redirect back
 */
async function tcLoginCas(uid, password) {
  const loginPage = await requestFollowRedirects(`${PU_TC_BASE}/login?next=/user/index`, {
    headers: { Accept: 'text/html' },
    maxRedirects: 5,
  });

  if (loginPage.status !== 200 || !hasHtmlForm(loginPage.body)) {
    return {
      success: false,
      cookies: loginPage.cookies,
      session: null,
      error: `TronClass CAS 登入頁載入失敗（HTTP ${loginPage.status}）`,
    };
  }

  const { action, hiddenFields } = extractLoginForm(loginPage.body, loginPage.url);
  const formData = new URLSearchParams({
    ...hiddenFields,
    username: uid,
    password,
    login: '',
  }).toString();

  const loginResult = await requestFollowRedirects(action, {
    method: 'POST',
    body: formData,
    cookies: loginPage.cookies,
    headers: {
      Accept: 'text/html',
      'Content-Type': 'application/x-www-form-urlencoded',
      Referer: loginPage.url,
    },
    maxRedirects: 8,
  });

  const indexPage = await requestFollowRedirects(`${tcBase()}/user/index`, {
    cookies: loginResult.cookies,
    headers: { Accept: 'text/html' },
    maxRedirects: 3,
  });

  let userId = parseUserIdFromHtml(indexPage.body);
  let userName = parseUserNameFromHtml(indexPage.body, uid);
  if (!userId) {
    const profile = await tcFetchJson(`${tcBase()}/api/profile`, indexPage.cookies).catch(() => null);
    const profileUserId = toNumberOrNull(profile?.id ?? profile?.user_id ?? profile?.userId);
    if (profileUserId) {
      userId = profileUserId;
      userName = profile.name ?? profile.display_name ?? userName;
    }
  }

  if (!userId) {
    if (isCredentialError(loginResult.body) || isCredentialError(indexPage.body)) {
      return { success: false, cookies: {}, session: null, error: 'TronClass CAS 帳號或密碼錯誤' };
    }

    const keycloakErrorText = parseLoginErrorText(loginResult.body);

    if (keycloakErrorText) {
      return {
        success: false,
        cookies: {},
        session: null,
        error: `TronClass CAS：${keycloakErrorText}`,
      };
    }

    if (
      indexPage.url.includes('identity.pu.edu.tw') ||
      indexPage.body.includes('/auth/realms/pu')
    ) {
      return { success: false, cookies: {}, session: null, error: 'TronClass CAS session 未建立' };
    }

    return {
      success: false,
      cookies: {},
      session: null,
      error: 'TronClass CAS 登入失敗，無法取得使用者 ID',
    };
  }

  return {
    success: true,
    cookies: indexPage.cookies,
    session: {
      loggedIn: true,
      userId,
      userName,
    },
  };
}

/**
 * TronClass 登入（自動選擇策略）
 *
 * 1. 先嘗試原生 API 登入 /api/login（快速、穩定）
 * 2. 若原生 API 不可用、沒有拿到 cookie，fallback 到 Keycloak CAS
 * 3. 若兩者都失敗，回傳最後錯誤
 */
async function tcLogin(uid, password) {
  try {
    if (!uid || !password) {
      return { success: false, cookies: {}, session: null, error: '請輸入帳號密碼' };
    }

    // ── 策略 A：原生 API ──
    console.log('[tcLogin] Trying native API login…');
    try {
      const nativeResult = await tcLoginNativeApi(uid, password);
      if (nativeResult.success) {
        const hasCookies = nativeResult.cookies && Object.keys(nativeResult.cookies).length > 0;

        if (hasCookies) {
          console.log(
            '[tcLogin] Native API login succeeded with cookies, userId:',
            nativeResult.session?.userId,
          );

          if (!nativeResult.session?.userId) {
            const fallbackUserId = await tcEnsureUserId(nativeResult.cookies);
            if (fallbackUserId) {
              nativeResult.session.userId = fallbackUserId;
            }
          }
          return nativeResult;
        }

        // 原生 API 回傳 200 但沒有 cookie → session 無法持久化，改用 CAS
        console.warn('[tcLogin] Native API returned 200 but no cookies → falling through to CAS');
      } else {
        console.warn('[tcLogin] Native API failed:', nativeResult.error, '→ trying CAS…');
      }
    } catch (nativeErr) {
      console.warn('[tcLogin] Native API threw:', nativeErr?.message || nativeErr, '→ trying CAS…');
    }

    // ── 策略 B：Keycloak CAS（與 E 校園相同帳密，走 identity.pu.edu.tw） ──
    console.log('[tcLogin] Trying CAS login…');
    return await tcLoginCas(uid, password);
  } catch (error) {
    return {
      success: false,
      cookies: {},
      session: null,
      error: error instanceof Error ? error.message : 'TronClass 連線失敗',
    };
  }
}

/** @param {TronClassReadOptions} readOptions */
async function tcFetchCourses(cookies, { userId, status = 'ongoing', includeSchedule = false } = {}, readOptions = {}) {
  const { signal, timeoutMs } = checkedReadOptions(readOptions, 25_000);
  const deadline = Date.now() + timeoutMs;
  let items;
  try {
    items = await tcFetchMyCourses(cookies, status, deadline, signal);
  } catch (error) {
    courseRequestLimits(deadline, signal);
    if (isSessionExpiredError(error) || error.code === 'TC_COURSES_INVALID' || error instanceof SyntaxError) {
      throw error;
    }
    if (error?.name === 'AbortError' || error?.code === 'ABORT_ERR') throw error;
    console.warn('[TronClass] /api/my-courses failed, falling back to user courses');
  }

  if (!items) {
    const knownUserId = Number.isSafeInteger(Number(userId)) && Number(userId) > 0 ? Number(userId) : null;
    const resolvedUserId = await tcEnsureUserId(cookies, knownUserId, () => courseRequestLimits(deadline, signal));
    if (!resolvedUserId) {
      throw new Error('TronClass session 已失效，請重新登入');
    }

    const conditions = JSON.stringify({ status: [status === 'upcoming' ? 'notStarted' : status] });
    const fields =
      'id,name,course_code,department(id,name),teachers(id,name,avatar_url),cover_image_url,student_count,status,role,semester(id,name,code),classroom_schedule,credit';
    items = await tcFetchCoursePages(async (page, pageSize) => {
      const query = new URLSearchParams({ conditions, fields, page: String(page), page_size: String(pageSize) });
      return tcFetchJson(`${tcBase()}/api/users/${resolvedUserId}/courses?${query}`, cookies, courseRequestLimits(deadline, signal));
    });
  }
  courseRequestLimits(deadline, signal);
  const courses = items.map((course) => normalizeTcCourse(course, status));
  // Course listings can omit a timetable that exists on the course itself.
  // Only an explicit timetable/overview read enriches already-listed courses.
  if (includeSchedule) await tcEnrichCourseSchedules(cookies, courses,
    Math.min(deadline, Date.now() + 12_000), signal, status);
  assertReadActive(signal);
  return courses;
}

function hasClassroomSchedule(value, depth = 0) {
  if (depth > 4) return false;
  if (Array.isArray(value)) return value.length > 0 && value.length <= 40 &&
    value.every((part) => hasClassroomSchedule(part, depth + 1));
  if (value && typeof value === 'object') {
    for (const key of ['classroom_schedule', 'schedules', 'meetings', 'schedule_text', 'scheduleText', 'schedule', 'text']) {
      if (Object.hasOwn(value, key)) return hasClassroomSchedule(value[key], depth + 1);
    }
  }
  const source = normalizeTronClassScheduleText(value).normalize('NFKC');
  // Every explicit segment must be readable before weekly text can recover a
  // failed date source; one valid item must not hide another missing end time.
  const segments = source.split(/(?=(?:星期|週|周|禮拜|礼拜)\s*[一二三四五六日天1-7]|\b(?:mon(?:day)?|tue(?:sday)?|wed(?:nesday)?|thu(?:rsday)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?)\b|\([一二三四五六日天]\))|[;；\r\n]+/i)
    .map((part) => part.trim()).filter(Boolean);
  return segments.length > 0 && segments.every((part) => parseTronClassSchedule(part, 'pu').length > 0);
}

// These are school-supplied instants, not recurring weekday/period definitions.
// A timestamp without an offset has no proven timezone in the public API contract.
function tcTimetableInstant(value) {
  if (typeof value !== 'string') return null;
  const match = /^(\d{4}-\d{2}-\d{2})T([01]\d|2[0-3]):([0-5]\d)(?::([0-5]\d)(?:\.(\d{1,9}))?)?(Z|[+-](?:0\d|1[0-4]):[0-5]\d)$/.exec(value);
  if (!match || !isTronClassMeetingDate(match[1]) || (match[4] && match[4] !== '00') ||
    (match[5] && /[1-9]/.test(match[5])) || /[+-]14:(?!00)/.test(match[6]) || match[6] === '-00:00') return null;
  const instant = Date.parse(value);
  return Number.isFinite(instant) ? instant : null;
}

function tcTimetableMatchesCourse(row, course) {
  if (Object.hasOwn(row, 'course_id') && String(row.course_id) !== String(course.id)) return false;
  if (Object.hasOwn(row, 'course') && row.course !== null &&
    (!row.course || typeof row.course !== 'object' || Array.isArray(row.course) ||
      String(row.course.id) !== String(course.id))) return false;
  if (Object.hasOwn(row, 'course_code') && row.course_code !== course.course_code) return false;
  return true;
}

/** Retain valid occurrences while reporting every unsupported/incomplete row. */
function tcReadDatedTimetables(value, course) {
  if (!Array.isArray(value) || value.length > MAX_TRONCLASS_DATED_MEETINGS) {
    return { meetings: null, incomplete: true };
  }
  const meetings = [];
  let incomplete = false;
  for (const row of value) {
    if (!row || typeof row !== 'object' || Array.isArray(row) || !tcTimetableMatchesCourse(row, course) ||
      (Object.hasOwn(row, 'repeat_type') && row.repeat_type !== 'no_repeat')) {
      incomplete = true;
      continue;
    }
    const start = tcTimetableInstant(row.start_time);
    const end = tcTimetableInstant(row.end_time);
    if (start === null || end === null || end <= start || taipeiDayKey(start) !== taipeiDayKey(end)) {
      incomplete = true;
      continue;
    }
    const startParts = taipeiParts(start);
    const endParts = taipeiParts(end);
    const date = taipeiDayKey(start);
    if (course.scheduleWindow &&
      (date < course.scheduleWindow.startDate || date > course.scheduleWindow.endDate)) continue;
    const clock = (parts) => `${String(parts.hour24).padStart(2, '0')}:${String(parts.minute).padStart(2, '0')}`;
    const room = typeof row.room?.room_name === 'string' ? row.room.room_name.trim() : '';
    if (room.length > 300 || Array.from(room).some(character => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127)) {
      incomplete = true;
      continue;
    }
    meetings.push({ date, startTime: clock(startParts), endTime: clock(endParts),
      ...(room ? { location: room } : {}) });
  }
  return { meetings: decodeTronClassDatedMeetings(meetings), incomplete };
}

function tcApplyDatedTimetables(course, value) {
  const parsed = tcReadDatedTimetables(value, course);
  const previous = course.datedMeetings ?? [];
  if (previous.length) {
    const incoming = parsed.meetings ?? [];
    const containsPrevious = previous.every((known) => incoming.some((meeting) =>
      meeting.date === known.date && meeting.startTime === known.startTime && meeting.endTime === known.endTime &&
      (!known.location || meeting.location === known.location)));
    if (!containsPrevious || parsed.incomplete) {
      // Another endpoint may be incomplete too. Preserve every confirmed occurrence
      // and only declare recovery when its complete answer includes the known set.
      course.datedMeetings = decodeTronClassDatedMeetings([...previous, ...incoming]) ?? previous;
      course.scheduleReadError = 'invalid-response';
      return;
    }
  }
  if (parsed.meetings !== null && (parsed.meetings.length || !parsed.incomplete)) {
    course.datedMeetings = parsed.meetings;
  }
  if (parsed.incomplete || parsed.meetings === null) course.scheduleReadError = 'invalid-response';
  else delete course.scheduleReadError;
}

function tcScheduleReadFailure(error) {
  if (isSessionExpiredError(error) || error?.name === 'AbortError' || error?.code === 'ABORT_ERR') throw error;
  return error?.code === 'ETIMEDOUT' ? 'timeout' : 'unavailable';
}

function tcInvalidScheduleEnvelope(data) {
  return !data || typeof data !== 'object' || Array.isArray(data) ||
    Object.hasOwn(data, 'error') || Object.hasOwn(data, 'errors') || data.success === false ||
    (typeof data.status === 'number' && data.status >= 400);
}

function tcCurrentWeekDates() {
  const today = taipeiDayKey(Date.now());
  const date = new Date(`${today}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() - (date.getUTCDay() + 6) % 7);
  return Array.from({ length: 14 }, (_, offset) => new Date(date.getTime() + offset * 86_400_000).toISOString().slice(0, 10));
}

function tcLessonClock(value, date) {
  if (typeof value !== 'string') return null;
  const match = /^([01]\d|2[0-3]):([0-5]\d)(?::00(?:\.0{1,9})?)?$/.exec(value);
  if (match) return `${match[1]}:${match[2]}`;
  const instant = tcTimetableInstant(value);
  if (instant === null || taipeiDayKey(instant) !== date) return null;
  const parts = taipeiParts(instant);
  return `${String(parts.hour24).padStart(2, '0')}:${String(parts.minute).padStart(2, '0')}`;
}

/** Read the date-specific source used by the school's normal user-time-table. */
async function tcEnrichCourseWeek(cookies, courses, deadline, signal, status) {
  const dates = tcCurrentWeekDates();
  const knownCourses = new Map(courses.map((course) => [String(course.id), course]));
  const results = new Map(courses.map((course) => [String(course.id), []]));
  const errors = new Map();
  let cursor = 0;
  let stopped = false;
  let fatal;
  await Promise.all(Array.from({ length: 4 }, async () => {
    while (!stopped && cursor < dates.length && Date.now() < deadline) {
      const date = dates[cursor++];
      try {
        const items = await tcFetchMyCourses(cookies, status, deadline, signal, date);
        for (const row of items) {
          const course = knownCourses.get(String(row.id));
          if (!course) {
            // A changed enrollment or out-of-scope response cannot establish a
            // complete schedule for the enrollment set we actually validated.
            for (const id of knownCourses.keys()) errors.set(id, 'invalid-response');
            continue;
          }
          const lessons = row.lesson_info_lst;
          if (!Array.isArray(lessons) || lessons.length > MAX_TRONCLASS_DATED_MEETINGS) {
            errors.set(String(course.id), 'invalid-response');
            continue;
          }
          for (const lesson of lessons) {
            const slot = lesson?.lesson_slot_info;
            const startTime = tcLessonClock(slot?.start_time, date);
            const endTime = tcLessonClock(slot?.end_time, date);
            if (!lesson || typeof lesson !== 'object' || Array.isArray(lesson) ||
              !slot || typeof slot !== 'object' || Array.isArray(slot) ||
              !tcTimetableMatchesCourse(lesson, course) || !startTime || !endTime || endTime <= startTime) {
              errors.set(String(course.id), 'invalid-response');
              continue;
            }
            // Keep the query's date and each explicit slot. One date or multiple
            // slots do not imply weekly recurrence, adjacent slots, or a room.
            const collected = results.get(String(course.id));
            if (collected.length >= MAX_TRONCLASS_DATED_MEETINGS) {
              errors.set(String(course.id), 'invalid-response');
            } else {
              collected.push({ date, startTime, endTime });
            }
          }
        }
      } catch (error) {
        try {
          const reason = tcScheduleReadFailure(error);
          for (const id of knownCourses.keys()) errors.set(id, reason);
        } catch (error) {
          stopped = true;
          fatal = error;
        }
      }
    }
  }));
  if (fatal) throw fatal;
  if (cursor < dates.length) for (const id of knownCourses.keys()) errors.set(id, 'timeout');
  for (const course of courses) {
    const id = String(course.id);
    course.scheduleWindow = { startDate: dates[0], endDate: dates[dates.length - 1] };
    const meetings = decodeTronClassDatedMeetings(results.get(id));
    if (meetings !== null && (meetings.length || !errors.has(id))) course.datedMeetings = meetings;
    if (meetings === null || errors.has(id)) course.scheduleReadError = errors.get(id) ?? 'invalid-response';
  }
  assertReadActive(signal);
}

/** Add only schedule data; course identity and enrollment stay from the checked course list. */
async function tcEnrichCourseSchedules(cookies, courses, deadline, signal, status) {
  if (!courses.length) return;
  // The bounded current window must not turn historical courses into current classes.
  if (status === 'ended') return;
  await tcEnrichCourseWeek(cookies, courses, deadline, signal, status);
  // A successful date source supersedes older weekly text, including cancelled
  // classes. Use complete weekly text only if no date occurrences were recovered.
  for (const course of courses) {
    if (course.scheduleReadError && !course.datedMeetings?.length && hasClassroomSchedule(course.classroom_schedule)) {
      delete course.datedMeetings;
      delete course.scheduleWindow;
      delete course.scheduleReadError;
    }
  }
  const unresolved = courses.filter((course) => course.scheduleReadError);
  const pending = unresolved.slice(0, 40);
  for (const course of unresolved.slice(40)) course.scheduleReadError = 'course-limit';
  if (!pending.length) return;

  // The official timetableHelper also supports an enrolled course-ID batch.
  // Try it before individual details when the general date reader is incomplete.
  const conditions = JSON.stringify({ course_ids: pending.map((course) => Number(course.id)) });
  const query = new URLSearchParams({ conditions });
  try {
    const data = await tcFetchJson(`${tcBase()}/api/courses/lesson-timetable?${query}`, cookies,
      courseRequestLimits(deadline, signal));
    const timetableMap = data?.course_id_timetables;
    const knownIds = new Set(pending.map((course) => String(course.id)));
    const invalidMap = tcInvalidScheduleEnvelope(data) || !timetableMap ||
      typeof timetableMap !== 'object' || Array.isArray(timetableMap) ||
      Object.keys(timetableMap).some((id) => !knownIds.has(id));
    for (const course of pending) {
      if (invalidMap || !Object.hasOwn(timetableMap, String(course.id))) {
        course.scheduleReadError = 'invalid-response';
      } else {
        tcApplyDatedTimetables(course, timetableMap[String(course.id)]);
      }
    }
  } catch (error) {
    const failure = tcScheduleReadFailure(error);
    for (const course of pending) course.scheduleReadError = failure;
  }

  // The general course API explicitly exposes timetables as an optional field.
  // A missing or unsupported source stays partial; it never means "no classes".
  const details = pending.filter((course) => !course.datedMeetings?.length || course.scheduleReadError);
  let cursor = 0;
  let stopped = false;
  let failure;
  await Promise.all(Array.from({ length: Math.min(4, details.length) }, async () => {
    while (!stopped && cursor < details.length && Date.now() < deadline) {
      const course = details[cursor++];
      try {
        const data = await tcFetchJson(`${tcBase()}/api/courses/${course.id}?fields=id,classroom_schedule,timetables`, cookies,
          courseRequestLimits(deadline, signal));
        // A wrong-course or malformed response must never populate this course's time.
        if (tcInvalidScheduleEnvelope(data) ||
          !/^[1-9]\d*$/.test(String(data.id ?? '')) || Number(data.id) !== Number(course.id)) {
          course.scheduleReadError = 'invalid-response';
          continue;
        }
        if (Object.hasOwn(data, 'timetables')) tcApplyDatedTimetables(course, data.timetables);
        if (hasClassroomSchedule(data.classroom_schedule)) {
          course.classroom_schedule = data.classroom_schedule;
          // A complete explicit weekly schedule can recover a failed optional
          // source. Keep a partial set of date occurrences marked incomplete.
          if (!course.datedMeetings?.length && !Object.hasOwn(data, 'timetables')) delete course.scheduleReadError;
          if (!course.datedMeetings?.length) {
            delete course.datedMeetings;
            delete course.scheduleWindow;
          }
        }
      } catch (error) {
        if (isSessionExpiredError(error) || error?.name === 'AbortError' || error?.code === 'ABORT_ERR') {
          stopped = true;
          failure = error;
        } else if (course.datedMeetings === undefined) {
          course.scheduleReadError = tcScheduleReadFailure(error);
        }
      }
    }
  }));
  if (failure) throw failure;
  for (const course of details.slice(cursor)) {
    if (course.datedMeetings === undefined) course.scheduleReadError = 'timeout';
  }
  assertReadActive(signal);
}

function invalidCourseResponse(message) {
  const error = new Error(message);
  error.code = 'TC_COURSES_INVALID';
  return error;
}

function courseRequestLimits(deadline, signal) {
  assertReadActive(signal);
  const remaining = deadline - Date.now();
  if (remaining <= 0) {
    const error = new Error('TronClass course request timed out');
    error.code = 'ETIMEDOUT';
    throw error;
  }
  return { signal, timeoutMs: Math.min(8_000, remaining), maxResponseBytes: 2 * 1024 * 1024 };
}

async function tcFetchCoursePages(fetchPage) {
  const allCourses = [];
  const seen = new Set();
  const pageSize = 50;
  const maxPages = 20;
  for (let page = 1; page <= maxPages; page += 1) {
    const data = await fetchPage(page, pageSize);
    if (!data || typeof data !== 'object' || !Array.isArray(data.courses)) {
      throw invalidCourseResponse('TronClass course response has no course list');
    }
    const courses = data.courses;
    const pageCount = data.paging?.pages ?? data.pages;
    const totalPages = pageCount === undefined || pageCount === null ? null : Number(pageCount);
    if (totalPages !== null && (!Number.isSafeInteger(totalPages) || totalPages < 0 || totalPages > maxPages ||
      (typeof pageCount !== 'number' && (typeof pageCount !== 'string' || !/^\d+$/.test(pageCount))))) {
      throw invalidCourseResponse('TronClass course pagination is invalid or exceeds its limit');
    }
    if (courses.length > pageSize || (courses.length === 0 && totalPages !== null && totalPages > page) ||
      (courses.length > 0 && totalPages === 0)) {
      throw invalidCourseResponse('TronClass course page is incomplete or oversized');
    }
    for (const course of courses) {
      if (!course || typeof course !== 'object' || Array.isArray(course) ||
        !/^[1-9]\d*$/.test(String(course.id ?? '')) || !Number.isSafeInteger(Number(course.id)) ||
        typeof course.name !== 'string' || !course.name.trim()) {
        throw invalidCourseResponse('TronClass returned an invalid course');
      }
      const id = String(course.id);
      if (seen.has(id)) throw invalidCourseResponse('TronClass returned a repeated course page');
      seen.add(id);
      allCourses.push(course);
    }
    if (totalPages !== null ? page >= Math.max(1, totalPages) : courses.length < pageSize) return allCourses;
  }
  throw invalidCourseResponse('TronClass course pagination exceeded its limit');
}

async function tcFetchMyCourses(cookies, status = 'ongoing', deadline, signal, courseDate) {
  const tronStatus = status === 'upcoming' ? 'notStarted' : status;
  // Match courseRepository.initCoursesWithPage's ordinary field selection for
  // date reads. lesson_info_lst is added by the course_date response contract;
  // the official client does not send it as a selectable course model field.
  const dateFields = 'id,name,course_code,department(id,name),grade(id,name),klass(id,name),course_type,cover,small_cover,' +
    'start_date,end_date,is_started,is_closed,academic_year_id,semester_id,credit,compulsory,second_name,display_name,' +
    'created_user(id,name),org(is_enterprise_or_organization),org_id,public_scope,audit_status,audit_remark,' +
    'can_withdraw_course,imported_from,allow_clone,is_instructor,is_team_teaching,is_default_course_cover,archived,' +
    'instructors(id,name,email,avatar_small_url),' +
    'course_attributes(teaching_class_name,is_during_publish_period,copy_status,tip,data,audience_type,graduate_method)';
  return tcFetchCoursePages(async (page, pageSize) => {
    const data = await tcFetchJson(`${tcBase()}/api/my-courses`, cookies, {
      ...courseRequestLimits(deadline, signal),
      method: 'POST',
      body: JSON.stringify({ conditions: { status: [tronStatus],
        ...(courseDate ? { course_date: courseDate, sort_rule: 'time_table_sort_rule' } : {}) }, page, page_size: pageSize,
      ...(courseDate ? { fields: dateFields } : {}) }),
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    });
    if (courseDate && tcInvalidScheduleEnvelope(data)) throw invalidCourseResponse('TronClass date timetable response is incomplete');
    return data;
  });
}

// Each instructor alias is role evidence for the course-context check, so keep
// both raw lists. Only a missing or null alias borrows the other for display;
// a present non-list alias fails the whole course read closed.
function courseInstructorAlias(course, key) {
  const value = Object.hasOwn(course, key) ? course[key] : undefined;
  if (value === undefined || value === null) return null;
  if (!Array.isArray(value)) throw invalidCourseResponse(`TronClass course ${key} is not a list`);
  return value;
}

function normalizeTcCourse(course, fallbackStatus) {
  const department =
    course.department && typeof course.department === 'object' ? course.department : null;
  const rawTeachers = courseInstructorAlias(course, 'teachers');
  const rawInstructors = courseInstructorAlias(course, 'instructors');
  const credit = readCourseCredit(course.credit ?? course.credits);

  return {
    id: course.id,
    name: course.name,
    course_code: course.course_code || '',
    department,
    department_name: department?.name ?? course.department_name ?? null,
    department_id: department?.id ?? course.department_id ?? null,
    instructors: rawInstructors ?? rawTeachers ?? [],
    teachers: rawTeachers ?? rawInstructors ?? [],
    credit,
    semester: course.semester ?? null,
    klass: course.klass ?? null,
    grade: course.grade ?? null,
    course_outline: course.course_outline ?? null,
    start_date: course.start_date ?? null,
    end_date: course.end_date ?? null,
    status: course.status ?? fallbackStatus,
    // Preserve explicit aliases for the course-context parser. Missing or
    // conflicting evidence must not silently become a student enrollment.
    ...(Object.hasOwn(course, 'role') ? { role: course.role }
      : Object.hasOwn(course, 'enroll_role') ? { role: course.enroll_role } : {}),
    ...(Object.hasOwn(course, 'enroll_role') ? { enroll_role: course.enroll_role } : {}),
    cover_image_url: course.cover_image_url ?? course.cover?.url ?? null,
    student_count: course.student_count ?? course.course_attributes?.student_count ?? 0,
    classroom_schedule: course.classroom_schedule ?? null,
  };
}

async function tcFetchModules(cookies, courseId) {
  try {
    const data = await tcFetchJson(`${tcBase()}/api/courses/${courseId}/modules`, cookies);
    const modules = data?.modules;
    if (Array.isArray(modules) && modules.length > 0) {
      return modules.map((module) => ({
        id: module.id,
        course_id: courseId,
        name: module.name ?? `Module ${module.sort ?? 0}`,
        sort: module.sort ?? 0,
        is_hidden: module.is_hidden ?? false,
        syllabuses: module.syllabuses ?? [],
      }));
    }
  } catch (error) {
    if (String(error?.message || '').includes('session 已失效')) {
      throw error;
    }
  }
}

async function tcFetchActivities(cookies, courseId) {
  const activityData = await tcFetchJson(
    `${tcBase()}/api/courses/${courseId}/activities?sub_course_id=0`,
    cookies,
  ).catch(() => ({ activities: [] }));

  const examData = await tcFetchJson(`${tcBase()}/api/courses/${courseId}/exams`, cookies)
    .catch(() => ({ exams: [] }));

  const seen = new Set();
  const activities = [];

  for (const activity of (activityData.activities ?? [])) {
    if (seen.has(activity.id)) continue;
    seen.add(activity.id);
    activities.push({
      id: activity.id,
      course_id: courseId,
      type: activity.type ?? 'material',
      title: activity.title ?? '',
      description: activity.data?.description ?? activity.description ?? null,
      start_time: activity.start_time ?? null,
      end_time: activity.end_time ?? null,
      score: activity.score ?? null,
      total_score: null,
      status: 'pending',
      weight: activity.score_percentage ? parseFloat(activity.score_percentage) : null,
      module_id: activity.module_id ?? null,
      completion_criterion: activity.completion_criterion_key ?? null,
    });
  }

  for (const exam of (examData.exams ?? [])) {
    if (seen.has(exam.id)) continue;
    seen.add(exam.id);
    activities.push({
      id: exam.id,
      course_id: courseId,
      type: 'exam',
      title: exam.title ?? '',
      description: null,
      begin_date: exam.start_time ?? null,
      end_date: exam.end_time ?? null,
      score: exam.score ?? null,
      total_score: exam.total_score ?? null,
      status: 'pending',
      weight: null,
      module_id: exam.module_id ?? null,
      completion_criterion: null,
    });
  }

  return activities;
}

async function tcFetchAttendance(cookies, { userId: _userId } = {}) {
  // All attendance endpoints (/api/users/{id}/attendances, /api/users/me/attendances, /api/attendance/summary)
  // currently return 404. Attendance data is not available via API.
  console.log('[TronClass] Attendance endpoints not available (404). Returning empty array.');
  return [];
}

async function tcFetchProfile(cookies, { userId } = {}) {
  const profile = await tcFetchJson(`${tcBase()}/api/profile`, cookies).catch((error) => {
    if (isSessionExpiredError(error)) {
      throw error;
    }
    return null;
  });
  const profileId = toNumberOrNull(profile?.id ?? profile?.user_id ?? profile?.userId);
  if (profileId) {
    const details = readTronClassProfileDetails(profile, tcBase());
    return {
      id: profileId,
      name: details.displayName ?? '',
      login_name: details.loginName ?? details.userNo ?? '',
      user_no: details.userNo,
      email: details.email,
      avatar_url: details.avatarUrl,
      role: typeof profile.role === 'string' ? profile.role : 'unknown',
      department: details.affiliation?.department ?? null,
      grade: details.affiliation?.grade ?? null,
      className: details.affiliation?.className ?? null,
      program: details.affiliation?.program ?? null,
    };
  }

  const resolvedUserId = await tcEnsureUserId(cookies, userId);
  if (!resolvedUserId) {
    throw new Error('TronClass session 已失效，請重新登入');
  }

  // GET /api/users/{id} endpoint returns 403. Return constructed profile from known userId.
  return {
    id: resolvedUserId,
    name: '',
    login_name: '',
    user_no: null,
    email: null,
    avatar_url: null,
    role: 'unknown',
    department: null,
    grade: null,
    className: null,
    program: null,
  };
}

// Account linking requires a fresh authenticated profile, not tcFetchProfile's
// display-only fallback constructed from a previously known numeric user ID.
async function tcFetchIdentityProfile(cookies) {
  const response = await httpsRequest(`${tcBase()}/api/profile`, {
    cookies,
    headers: { Accept: 'application/json' },
    timeoutMs: 8000,
    maxResponseBytes: 1024 * 1024,
  });
  return { profile: parseTcJsonResponse(response), cookies: response.cookies };
}

async function tcFetchTodos(cookies) {
  const data = await tcFetchJson(`${tcBase()}/api/todos`, cookies).catch((error) => {
    if (String(error?.message || '').includes('session 已失效')) {
      throw error;
    }
    return { todo_list: [] };
  });

  const items = data?.todo_list;
  if (!Array.isArray(items)) {
    return [];
  }

  return items.map((item) => ({
    id: item.id,
    course_id: item.course_id ?? item.course?.id ?? 0,
    course_name: item.course_name ?? item.course?.name ?? '',
    type: item.type ?? 'homework',
    title: item.title ?? '',
    description: item.description ?? null,
    start_time: item.start_time ?? null,
    end_time: item.end_time ?? null,
    score: item.score ?? null,
    total_score: item.total_score ?? null,
    status: item.status ?? 'pending',
    weight: item.weight ?? null,
  }));
}

async function tcFetchCourseDetail(cookies, courseId) {
  try {
    const data = await tcFetchJson(`${tcBase()}/api/courses/${courseId}`, cookies);
    return data;
  } catch (error) {
    if (String(error?.message || '').includes('session 已失效')) {
      throw error;
    }
    return null;
  }
}

async function readCourseGradeJson(cookies, path, key, readOptions) {
  let data;
  try {
    data = await tcFetchJson(`${tcBase()}${path}`, cookies, {
      method: 'GET', ...checkedReadOptions(readOptions, 8000), maxResponseBytes: 64 * 1024,
    });
  } catch (error) {
    // Malformed JSON can contain private school data; never echo its parser error.
    if (error instanceof SyntaxError) throw httpError(502);
    throw error;
  }
  if (!isHomeworkResponseObject(data) || !isHomeworkResponseObject(data[key]) ||
    'error' in data || 'errors' in data || data.success === false ||
    (typeof data.status === 'number' && data.status >= 400)) throw httpError(502);
  return data;
}

// Official score API module 703066, main-portal-cc072a5a.js (2026-12-06).
// No user ID, guessed gradebook route, redirects, or fallback after a failed read.
async function tcFetchSelfScoreStrict(cookies, courseId, readOptions = {}) {
  if (!Number.isSafeInteger(courseId) || courseId < 1) throw httpError(400);
  return readCourseGradeJson(cookies, `/api/course/${courseId}/student-self-score`, 'self_score', readOptions);
}

async function tcFetchAnnounceScoreSettingsStrict(cookies, courseId, readOptions = {}) {
  if (!Number.isSafeInteger(courseId) || courseId < 1) throw httpError(400);
  return readCourseGradeJson(cookies, `/api/courses/${courseId}/announce-score-settings`, 'announce_score_settings', readOptions);
}

async function tcFetchExams(cookies, courseId) {
  try {
    const data = await tcFetchJson(`${tcBase()}/api/courses/${courseId}/exams`, cookies);
    return data?.exams ?? [];
  } catch (error) {
    if (String(error?.message || '').includes('session 已失效')) {
      throw error;
    }
    return [];
  }
}

async function tcFetchScoreItems(cookies, courseId) {
  try {
    const data = await tcFetchJson(`${tcBase()}/api/courses/${courseId}/score-items`, cookies);
    return data?.items ?? [];
  } catch (error) {
    if (String(error?.message || '').includes('session 已失效')) {
      throw error;
    }
    return [];
  }
}

async function tcFetchSelfScore(cookies, courseId) {
  try {
    const data = await tcFetchJson(`${tcBase()}/api/course/${courseId}/student-self-score`, cookies);
    return data?.self_score ?? null;
  } catch (error) {
    if (String(error?.message || '').includes('session 已失效')) {
      throw error;
    }
    return null;
  }
}

function httpError(status) {
  const error = new Error(`HTTP ${status}`);
  error.status = status;
  error.code = 'TC_HTTP';
  return error;
}

const SITE_ANNOUNCEMENT_PAGE_SIZE = 50;
const SITE_ANNOUNCEMENT_MAX_PAGES = 20;
const SITE_ANNOUNCEMENT_MAX_ITEMS = 5000;

/** Empty `errors: []` / `error: null` are success envelopes, not failed pages. */
function tronClassJsonEnvelopeFailed(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return true;
  if (data.success === false) return true;
  if (typeof data.status === 'number' && data.status >= 400) return true;
  if (data.error != null && data.error !== false && data.error !== '') return true;
  if (!Object.hasOwn(data, 'errors')) return false;
  if (Array.isArray(data.errors)) return data.errors.length > 0;
  return data.errors != null && data.errors !== false;
}

function tronClassAnnouncementNeedsAnotherPage(data, accumulated) {
  if (data.has_next === true || data.has_more === true || data.next_page != null || data.next_cursor != null) {
    return true;
  }
  if (data.total == null) return false;
  const total = homeworkPaginationNumber(data.total, false);
  if (total === null) return true;
  return accumulated < total;
}

function isLegacyPaginationNumberInput(value) {
  if (Array.isArray(value)) return value.every(isLegacyPaginationNumberInput);
  return value == null || ['number', 'string', 'boolean', 'bigint'].includes(typeof value);
}

function homeworkPaginationNumber(value, required = true) {
  if (value === undefined || value === null) return null;
  if (!required) {
    try {
      if (!isLegacyPaginationNumberInput(value)) return null;
      const parsed = Number(value);
      return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : null;
    } catch {
      return null;
    }
  }
  const parsed = typeof value === 'number' ? value
    : typeof value === 'string' && /^(?:0|[1-9]\d*)$/.test(value) ? Number(value) : NaN;
  if (!Number.isSafeInteger(parsed) || parsed < 0) {
    throw homeworkReadError('TC_HOMEWORK_RESPONSE_INVALID', 502);
  }
  return parsed;
}

/** School empty lists often echo page 0 instead of the requested 1. */
function emptyTronClassPageEchoOk(rows, total, sourcePage, requestedPage) {
  if (!Array.isArray(rows) || rows.length !== 0 || total !== 0) return false;
  return sourcePage === null || sourcePage === 0 || sourcePage === 1
    || (requestedPage !== null && sourcePage === requestedPage);
}

/** @param {TronClassReadOptions=} readOptions */
async function tcFetchHomeworkActivitiesPage(cookies, courseId, page, pageSize = 50, readOptions) {
  const strict = readOptions !== undefined;
  const data = await tcFetchJson(
    `${tcBase()}/api/courses/${courseId}/homework-activities?page=${page}&page_size=${pageSize}`,
    cookies,
    strict
      ? { ...checkedReadOptions(readOptions, 8_000), maxResponseBytes: 2 * 1024 * 1024 }
      : {},
  );
  if (!data || typeof data !== 'object' || Array.isArray(data) || !Array.isArray(data.homework_activities)) {
    // Legacy callers (no readOptions) keep merge-base behaviour: a 200 body
    // without an activities array is still reported as HTTP 200.
    throw strict ? homeworkReadError('TC_HOMEWORK_RESPONSE_INVALID', 502) : httpError(200);
  }
  // On the integration path, invalid metadata is not an absent total: treating it
  // as null can make a short or empty response appear complete and hide remaining
  // assignments. Legacy callers keep the older missing-total compatibility.
  const total = homeworkPaginationNumber(data.total, strict);
  const emptyHomework = data.homework_activities.length === 0 && total === 0;
  const sourcePage = strict
    ? homeworkPaginationNumber(data.page, !emptyHomework)
    : homeworkPaginationNumber(data.page, false);
  // page_size echo can disagree with the request; completeness uses row count + total.
  const sourcePageSize = homeworkPaginationNumber(data.page_size, false);
  const requestedPage = homeworkPaginationNumber(page, false);
  const requestedPageSize = homeworkPaginationNumber(pageSize, false);
  const pageLimit = requestedPageSize ?? 50;
  if ((strict && sourcePage !== null && requestedPage !== null && sourcePage !== requestedPage
      && !emptyTronClassPageEchoOk(data.homework_activities, total, sourcePage, requestedPage)) ||
    (strict && data.homework_activities.length > pageLimit) ||
    (strict && total !== null && data.homework_activities.length > total)) {
    throw homeworkReadError('TC_HOMEWORK_RESPONSE_INVALID', 502);
  }
  return {
    homework_activities: strict ? data.homework_activities : data.homework_activities.slice(0, pageLimit),
    total,
    page: strict ? (sourcePage ?? requestedPage ?? page) : (data.page ?? page),
    page_size: strict ? (sourcePageSize ?? requestedPageSize ?? pageSize) : (data.page_size ?? pageSize),
  };
}

/** @param {TronClassReadOptions=} readOptions */
async function tcFetchActivitiesRaw(cookies, courseId, query = '', readOptions) {
  const suffix = query ? `?${query}` : '';
  const data = await tcFetchJson(`${tcBase()}/api/courses/${courseId}/activities${suffix}`, cookies,
    readOptions !== undefined
      ? { ...checkedReadOptions(readOptions, 8_000), maxResponseBytes: 2 * 1024 * 1024 }
      : {});
  const activities = data?.activities;
  if (!Array.isArray(activities)) {
    throw httpError(200);
  }
  return activities;
}

const HOMEWORK_DETAIL_READ_LIMITS = { timeoutMs: 8000, maxResponseBytes: 1024 * 1024 };
const HOMEWORK_SUBMISSION_LIST_MAX_ITEMS = 1000;

function homeworkReadError(code, status) {
  const error = new Error(code);
  error.code = code;
  error.status = status;
  return error;
}

function requireHomeworkReadId(id) {
  if (!Number.isSafeInteger(id) || id <= 0) throw homeworkReadError('TC_HOMEWORK_INVALID_ID', 400);
}

function isHomeworkResponseObject(value) {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

async function readHomeworkJson(url, cookies, readOptions = {}) {
  try {
    return await tcFetchJson(url, cookies, { method: 'GET', ...HOMEWORK_DETAIL_READ_LIMITS,
      ...checkedReadOptions(readOptions, HOMEWORK_DETAIL_READ_LIMITS.timeoutMs) });
  } catch (error) {
    // JSON parser errors can quote a student's source content. Expose a fixed
    // failure instead; never convert malformed or failed reads into no history.
    if (error instanceof SyntaxError) throw homeworkReadError('TC_HOMEWORK_RESPONSE_INVALID', 502);
    throw error;
  }
}

// Official Providence activityApi.getActivity (98133-ef5ebb8f.js, 2026-11-16).
// This is a raw read only: callers must still verify course/type/visibility.
/** @param {TronClassReadOptions} readOptions */
async function tcFetchHomeworkActivityStrict(cookies, activityId, readOptions = {}) {
  requireHomeworkReadId(activityId);
  const data = await readHomeworkJson(`${tcBase()}/api/activities/${activityId}`, cookies, readOptions);
  const id = isHomeworkResponseObject(data) && (
    typeof data.id === 'number' ? data.id : typeof data.id === 'string' && /^[1-9]\d*$/.test(data.id) ? Number(data.id) : NaN
  );
  if (!Number.isSafeInteger(id) || id <= 0) throw homeworkReadError('TC_HOMEWORK_RESPONSE_INVALID', 502);
  return data;
}

// The official prerequisite controller reads the server-rendered courseId and
// enrollment-is-student hidden inputs. This is raw read-only evidence, never a
// student-role inference from normalizeTcCourse's display fallback.
/** @param {TronClassReadOptions} readOptions @returns {Promise<string>} */
async function tcFetchCoursePageForAuthorization(cookies, courseId, readOptions = {}) {
  requireHomeworkReadId(courseId);
  const response = await httpsRequest(`${tcBase()}/course/${courseId}`, {
    method: 'GET', cookies,
    headers: { Accept: 'text/html', 'Accept-Encoding': 'identity' },
    ...checkedReadOptions(readOptions, 8000),
    maxResponseBytes: 2 * 1024 * 1024,
  });
  assertReadActive(readOptions.signal);
  // Do not follow a login/other redirect or probe an alternative course URL.
  if (response.status !== 200) throw httpError(response.status);
  const contentType = response.headers['content-type'];
  const encoding = response.headers['content-encoding'];
  const length = response.headers['content-length'];
  if (typeof contentType !== 'string' || contentType.split(';')[0].trim().toLowerCase() !== 'text/html' ||
    (encoding !== undefined && encoding !== 'identity') || typeof response.body !== 'string' ||
    !response.body.trim() || Buffer.byteLength(response.body, 'utf8') > 2 * 1024 * 1024 ||
    (length !== undefined && (typeof length !== 'string' || !/^(?:0|[1-9]\d*)$/.test(length) ||
      !Number.isSafeInteger(Number(length)) || Number(length) !== Buffer.byteLength(response.body, 'utf8')))) {
    throw homeworkReadError('TC_COURSE_CONTEXT_INVALID', 502);
  }
  return response.body;
}

// Official student homework detail (55200.e380810d.js / 88788.161d6b6a.js).
// Preserve the exact { list: [...] } envelope. Do not probe alternate endpoints,
// add pagination, infer a final status, or fall back to another student's data.
/** @param {TronClassReadOptions} readOptions */
async function tcFetchStudentHomeworkSubmissionList(cookies, activityId, studentId, readOptions = {}) {
  requireHomeworkReadId(activityId);
  requireHomeworkReadId(studentId);
  return readSubmissionList(`${tcBase()}/api/activities/${activityId}/students/${studentId}/submission_list`, cookies, readOptions);
}

async function readSubmissionList(url, cookies, readOptions) {
  const data = await readHomeworkJson(url, cookies, readOptions);
  if (!isHomeworkResponseObject(data) || !Array.isArray(data.list) || data.list.length > HOMEWORK_SUBMISSION_LIST_MAX_ITEMS) {
    throw homeworkReadError('TC_HOMEWORK_RESPONSE_INVALID', 502);
  }
  return data;
}

/** @param {TronClassReadOptions} readOptions */
async function tcFetchMyHomeworkGroup(cookies, groupSetId, readOptions = {}) {
  requireHomeworkReadId(groupSetId);
  return readHomeworkJson(`${tcBase()}/api/group-sets/${groupSetId}/group`, cookies, readOptions);
}

/** @param {TronClassReadOptions} readOptions */
async function tcFetchGroupHomeworkSubmissionList(cookies, activityId, groupId, readOptions = {}) {
  requireHomeworkReadId(activityId);
  requireHomeworkReadId(groupId);
  return readSubmissionList(`${tcBase()}/api/activities/${activityId}/groups/${groupId}/submission_list`, cookies, readOptions);
}

// Official student homeworkRepository / homeworkApi in 55200.e380810d.js.
// A successful exact {} resolves to an absent record in the official client;
// explicit null does too. Neither an HTTP failure nor another missing-key
// envelope establishes that no personal record exists.
// These read-only envelopes do not authorize a write by themselves.
async function readStudentHomeworkPermissionRecord(cookies, activityId, studentId, kind, readOptions) {
  requireHomeworkReadId(activityId);
  requireHomeworkReadId(studentId);
  const key = kind === 'make-up' ? 'make_up_record' : 'resubmit_record';
  const data = await readHomeworkJson(`${tcBase()}/api/homework/${activityId}/students/${studentId}/${kind}-record`, cookies, readOptions);
  if (!isHomeworkResponseObject(data)) throw homeworkReadError('TC_HOMEWORK_RESPONSE_INVALID', 502);
  if (Object.keys(data).length === 0) return data;
  if (!Object.prototype.hasOwnProperty.call(data, key) || !(data[key] === null || isHomeworkResponseObject(data[key]))) {
    throw homeworkReadError('TC_HOMEWORK_RESPONSE_INVALID', 502);
  }
  return data;
}

/** @param {TronClassReadOptions} readOptions */
async function tcFetchStudentMakeUpHomeworkRecord(cookies, activityId, studentId, readOptions = {}) {
  return readStudentHomeworkPermissionRecord(cookies, activityId, studentId, 'make-up', readOptions);
}

/** @param {TronClassReadOptions} readOptions */
async function tcFetchStudentResubmitHomeworkRecord(cookies, activityId, studentId, readOptions = {}) {
  return readStudentHomeworkPermissionRecord(cookies, activityId, studentId, 'resubmit', readOptions);
}

async function tcFetchHomeworkStatus(cookies, courseId) {
  try {
    const data = await tcFetchJson(
      `${tcBase()}/api/course/${courseId}/homework-student-status`,
      cookies,
    );
    return data;
  } catch (error) {
    if (String(error?.message || '').includes('session 已失效')) {
      throw error;
    }
    return null;
  }
}

async function tcFetchHomeworkScores(cookies, courseId) {
  try {
    const data = await tcFetchJson(`${tcBase()}/api/course/${courseId}/homework-scores`, cookies);
    return data;
  } catch (error) {
    if (String(error?.message || '').includes('session 已失效')) {
      throw error;
    }
    return null;
  }
}

async function tcFetchExamStatus(cookies, courseId) {
  try {
    const data = await tcFetchJson(
      `${tcBase()}/api/course/${courseId}/exam-student-status`,
      cookies,
    );
    return data;
  } catch (error) {
    if (String(error?.message || '').includes('session 已失效')) {
      throw error;
    }
    return null;
  }
}

async function tcFetchAnnouncements(cookies) {
  try {
    return await tcFetchAnnouncementsStrict(cookies);
  } catch (error) {
    if (String(error?.message || '').includes('session 已失效')) {
      throw error;
    }
    return [];
  }
}

/** @param {TronClassReadOptions=} readOptions */
async function tcFetchAnnouncementsStrict(cookies, readOptions) {
  const strict = readOptions !== undefined;
  // 未帶讀取選項的舊呼叫端維持原本行為，不套用新的逾時、分頁與大小上限。
  const limits = strict
    ? { ...checkedReadOptions(readOptions, 8_000), maxResponseBytes: 2 * 1024 * 1024 }
    : {};
  const seen = new Set();
  const items = [];
  let requestPage = 1;
  let lastReported = 0;
  for (let iteration = 1; iteration <= SITE_ANNOUNCEMENT_MAX_PAGES; iteration += 1) {
    const path = requestPage === 1
      ? '/api/announcement'
      : `/api/announcement?page=${requestPage}&page_size=${SITE_ANNOUNCEMENT_PAGE_SIZE}`;
    const data = await tcFetchJson(`${tcBase()}${path}`, cookies, limits);
    const pageItems = data?.announcements;
    if (!Array.isArray(pageItems) || (strict && tronClassJsonEnvelopeFailed(data))) throw httpError(502);
    if (strict && requestPage > 1 && pageItems.length > SITE_ANNOUNCEMENT_PAGE_SIZE) throw httpError(502);
    let added = 0;
    for (const row of pageItems) {
      const id = row && typeof row === 'object' && Number.isSafeInteger(row.id) ? row.id : null;
      if (id != null) {
        if (seen.has(id)) continue;
        seen.add(id);
      }
      items.push(row);
      added += 1;
    }
    if (!strict) return items;
    if (items.length > SITE_ANNOUNCEMENT_MAX_ITEMS) throw httpError(502);
    const reportedPage = homeworkPaginationNumber(data.page, false);
    if (requestPage === 1 && pageItems.length === 0
      && (reportedPage === null || reportedPage === 0 || reportedPage === 1)
      && !tronClassAnnouncementNeedsAnotherPage(data, items.length)) {
      return items;
    }
    if (reportedPage !== null) {
      if (reportedPage <= lastReported) throw httpError(502);
      lastReported = reportedPage;
    }
    if (!tronClassAnnouncementNeedsAnotherPage(data, items.length)) return items;
    if (added === 0 && iteration > 1) throw httpError(502);
    requestPage = (reportedPage ?? requestPage) + 1;
  }
  throw httpError(502);
}

/**
 * 課程公告。TronClass 學生端「公告」分頁讀的是 `/api/courses/{id}/bulletins`
 *（2026-12-12 線上確認回 `{ bulletins: [...] }`）；`/announcements` 在靜宜回 404。
 * @param {TronClassReadOptions=} readOptions
 */
async function tcFetchCourseAnnouncementsStrict(cookies, courseId, readOptions) {
  const data = await tcFetchJson(`${tcBase()}/api/courses/${courseId}/bulletins`, cookies,
    readOptions === undefined ? {}
      : { ...checkedReadOptions(readOptions, 8_000), maxResponseBytes: 2 * 1024 * 1024 });
  const items =
    data?.bulletins ??
    data?.announcements ??
    (Array.isArray(data) ? data : null);
  if (!Array.isArray(items)) throw httpError(200);
  return items;
}

/**
 * 課程測驗清單（2026-05-13 線上驗證的 `{ exams: [...] }` 形狀）。只讀取，不開始或送出作答。
 * @param {TronClassReadOptions=} readOptions
 */
async function tcFetchExamsStrict(cookies, courseId, readOptions) {
  if (!Number.isSafeInteger(courseId) || courseId < 1) throw httpError(400);
  const data = await tcFetchJson(`${tcBase()}/api/courses/${courseId}/exams`, cookies,
    { ...checkedReadOptions(readOptions ?? {}, 8_000), maxResponseBytes: 2 * 1024 * 1024 });
  const exams = data?.exams;
  const total = data?.total;
  // Never turn an error envelope or a page of a longer list into "these are all the exams".
  if (!Array.isArray(exams) || exams.length > 1000 || 'error' in data || 'errors' in data ||
    data.success === false || (typeof data.status === 'number' && data.status >= 400) ||
    (data.has_next !== undefined && data.has_next !== false) ||
    (data.has_more !== undefined && data.has_more !== false) || data.next_page != null || data.next_cursor != null ||
    (total != null && total !== exams.length && total !== String(exams.length))) throw httpError(502);
  return exams;
}

/**
 * 目前登入學生本人在一份測驗的作答紀錄與分數。
 * @param {TronClassReadOptions=} readOptions
 */
async function tcFetchExamSubmissionsStrict(cookies, examId, readOptions) {
  requireHomeworkReadId(examId);
  let data;
  try {
    data = await tcFetchJson(`${tcBase()}/api/exams/${examId}/submissions`, cookies,
      { ...checkedReadOptions(readOptions ?? {}, 8_000), maxResponseBytes: 1024 * 1024 });
  } catch (error) {
    // A parser error can quote the student's own answers; never echo it.
    if (error instanceof SyntaxError) throw httpError(502);
    throw error;
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw httpError(502);
  return data;
}

// ---------------------------------------------------------------------------
// 新增: 詳細資料端點 (評量/作業/考試/討論/教材/成績)
// ---------------------------------------------------------------------------

/**
 * 取得單一活動詳情 (含完整描述、附件、評分規則)
 */
async function tcFetchActivityDetail(cookies, courseId, activityId) {
  try {
    const data = await tcFetchJson(
      `${tcBase()}/api/courses/${courseId}/activities/${activityId}`,
      cookies,
    );
    return data ?? null;
  } catch (error) {
    if (String(error?.message || '').includes('session 已失效')) throw error;
    return null;
  }
}

/**
 * 取得單一作業活動詳情 (含完整描述、附件、截止日、評分規則、配分)
 */
async function tcFetchHomeworkDetail(cookies, courseId, homeworkId) {
  try {
    const data = await tcFetchJson(
      `${tcBase()}/api/courses/${courseId}/homework-activities/${homeworkId}`,
      cookies,
    );
    return data ?? null;
  } catch (error) {
    if (String(error?.message || '').includes('session 已失效')) throw error;

    // 部分版本用 activities 端點
    try {
      const fallback = await tcFetchJson(
        `${tcBase()}/api/courses/${courseId}/activities/${homeworkId}`,
        cookies,
      );
      return fallback ?? null;
    } catch {
      return null;
    }
  }
}

/**
 * 取得作業的學生提交記錄 (自己的)
 * 回傳: 提交時間、檔案、批改結果、教師評語
 */
async function tcFetchHomeworkSubmissions(cookies, courseId, homeworkId) {
  const endpoints = [
    `${tcBase()}/api/courses/${courseId}/homework-activities/${homeworkId}/student-submissions`,
    `${tcBase()}/api/courses/${courseId}/homework-activities/${homeworkId}/submissions`,
    `${tcBase()}/api/courses/${courseId}/activities/${homeworkId}/student-submissions`,
  ];

  for (const url of endpoints) {
    try {
      const data = await tcFetchJson(url, cookies);
      if (data) {
        // 回傳可能是 { submissions: [...] } 或直接是 array
        const submissions =
          data.submissions ?? data.student_submissions ?? (Array.isArray(data) ? data : null);
        if (submissions) return submissions;
      }
    } catch (error) {
      if (String(error?.message || '').includes('session 已失效')) throw error;
    }
  }
  return [];
}

/**
 * 取得單一考試詳情 (含考試說明、時長、題數、作答次數限制)
 */
async function tcFetchExamDetail(cookies, courseId, examId) {
  try {
    const data = await tcFetchJson(`${tcBase()}/api/courses/${courseId}/exams/${examId}`, cookies);
    return data ?? null;
  } catch (error) {
    if (String(error?.message || '').includes('session 已失效')) throw error;
    return null;
  }
}

/**
 * 取得考試作答記錄 / 考試結果
 */
async function tcFetchExamAttempts(cookies, courseId, examId) {
  const endpoints = [
    `${tcBase()}/api/courses/${courseId}/exams/${examId}/student-submissions`,
    `${tcBase()}/api/courses/${courseId}/exams/${examId}/submissions`,
    `${tcBase()}/api/courses/${courseId}/exams/${examId}/attempts`,
  ];

  for (const url of endpoints) {
    try {
      const data = await tcFetchJson(url, cookies);
      if (data) {
        const attempts =
          data.submissions ??
          data.attempts ??
          data.student_submissions ??
          (Array.isArray(data) ? data : null);
        if (attempts) return attempts;
      }
    } catch (error) {
      if (String(error?.message || '').includes('session 已失效')) throw error;
    }
  }
  return [];
}

/**
 * 取得課程討論區列表
 */
async function tcFetchDiscussions(cookies, courseId) {
  const endpoints = [
    `${tcBase()}/api/courses/${courseId}/discussions`,
    `${tcBase()}/api/courses/${courseId}/forums`,
    `${tcBase()}/api/courses/${courseId}/activities?type=forum`,
  ];

  for (const url of endpoints) {
    try {
      const data = await tcFetchJson(url, cookies);
      if (data) {
        const items =
          data.discussions ?? data.forums ?? data.activities ?? (Array.isArray(data) ? data : null);
        if (items && Array.isArray(items)) return items;
      }
    } catch (error) {
      if (String(error?.message || '').includes('session 已失效')) throw error;
    }
  }
  return [];
}

/**
 * 取得討論區內的貼文
 */
async function tcFetchDiscussionPosts(cookies, courseId, discussionId) {
  const endpoints = [
    `${tcBase()}/api/courses/${courseId}/discussions/${discussionId}/posts`,
    `${tcBase()}/api/courses/${courseId}/forums/${discussionId}/posts`,
    `${tcBase()}/api/courses/${courseId}/activities/${discussionId}/posts`,
  ];

  for (const url of endpoints) {
    try {
      const data = await tcFetchJson(url, cookies);
      if (data) {
        const posts = data.posts ?? data.replies ?? (Array.isArray(data) ? data : null);
        if (posts) return posts;
      }
    } catch (error) {
      if (String(error?.message || '').includes('session 已失效')) throw error;
    }
  }
  return [];
}

/**
 * 取得課程公告 (課程級別，非全站)
 */
async function tcFetchCourseAnnouncements(cookies, courseId) {
  const endpoints = [
    `${tcBase()}/api/courses/${courseId}/bulletins`,
    `${tcBase()}/api/courses/${courseId}/announcements`,
    `${tcBase()}/api/courses/${courseId}/notifications`,
    `${tcBase()}/api/courses/${courseId}/activities?type=announcement`,
  ];

  for (const url of endpoints) {
    try {
      const data = await tcFetchJson(url, cookies);
      if (data) {
        const items =
          data.bulletins ??
          data.announcements ??
          data.notifications ??
          data.activities ??
          (Array.isArray(data) ? data : null);
        if (items && Array.isArray(items)) return items;
      }
    } catch (error) {
      if (String(error?.message || '').includes('session 已失效')) throw error;
    }
  }
  return [];
}

/**
 * 取得課程教材/資源清單 (檔案、連結、影片等)
 */
async function tcFetchMaterials(cookies, courseId) {
  const endpoints = [
    `${tcBase()}/api/courses/${courseId}/resources`,
    `${tcBase()}/api/courses/${courseId}/materials`,
    `${tcBase()}/api/courses/${courseId}/activities?type=material`,
  ];

  for (const url of endpoints) {
    try {
      const data = await tcFetchJson(url, cookies);
      if (data) {
        const items =
          data.resources ??
          data.materials ??
          data.activities ??
          (Array.isArray(data) ? data : null);
        if (items && Array.isArray(items)) return items;
      }
    } catch (error) {
      if (String(error?.message || '').includes('session 已失效')) throw error;
    }
  }
  return [];
}

/**
 * 取得課程成績明細 (每項評量的分數、權重、排名)
 * 比 score-items 更詳細：含學生實際得分
 */
async function tcFetchGradeDetails(cookies, courseId) {
  const endpoints = [
    `${tcBase()}/api/courses/${courseId}/gradebook`,
    `${tcBase()}/api/courses/${courseId}/grade-items`,
    `${tcBase()}/api/courses/${courseId}/score-groups`,
  ];

  for (const url of endpoints) {
    try {
      const data = await tcFetchJson(url, cookies);
      if (data) return data;
    } catch (error) {
      if (String(error?.message || '').includes('session 已失效')) throw error;
    }
  }

  // Fallback: 組合 score-items + self-score
  try {
    const scoreItems = await tcFetchScoreItems(cookies, courseId);
    const selfScore = await tcFetchSelfScore(cookies, courseId);
    return {
      score_items: scoreItems,
      self_score: selfScore,
      source: 'combined',
    };
  } catch {
    return null;
  }
}

/**
 * 取得課程成員清單 (同學、老師、助教)
 */
async function tcFetchCourseMembers(cookies, courseId) {
  try {
    const data = await tcFetchAllPages(
      `api/courses/${courseId}/members`,
      'members',
      cookies,
      {},
      50,
    );
    return data;
  } catch (error) {
    if (String(error?.message || '').includes('session 已失效')) throw error;
    return [];
  }
}

/**
 * 取得課程的所有學習活動 (完整版，含進度追蹤)
 */
async function tcFetchLearningActivities(cookies, courseId) {
  try {
    const data = await tcFetchJson(
      `${tcBase()}/api/courses/${courseId}/learning-activities`,
      cookies,
    );
    return data?.learning_activities ?? data?.activities ?? (Array.isArray(data) ? data : []);
  } catch (error) {
    if (String(error?.message || '').includes('session 已失效')) throw error;
    return [];
  }
}

/**
 * 取得課程的 Syllabus / 教學大綱 (有些學校在 modules 下有額外的 syllabus 資料)
 */
async function tcFetchSyllabus(cookies, courseId) {
  const endpoints = [
    `${tcBase()}/api/courses/${courseId}/syllabus`,
    `${tcBase()}/api/courses/${courseId}/outline`,
  ];

  for (const url of endpoints) {
    try {
      const data = await tcFetchJson(url, cookies);
      if (data) return data;
    } catch (error) {
      if (String(error?.message || '').includes('session 已失效')) throw error;
    }
  }
  return null;
}

/**
 * 一次性取得課程的完整詳細資料 (聚合多個端點)
 * 適合課程頁面一次載入所有資料
 */
async function tcFetchCourseFullData(cookies, courseId) {
  const results = await Promise.allSettled([
    tcFetchCourseDetail(cookies, courseId),
    tcFetchActivities(cookies, courseId),
    tcFetchModules(cookies, courseId),
    tcFetchExams(cookies, courseId),
    tcFetchScoreItems(cookies, courseId),
    tcFetchSelfScore(cookies, courseId),
    tcFetchHomeworkStatus(cookies, courseId),
    tcFetchHomeworkScores(cookies, courseId),
    tcFetchExamStatus(cookies, courseId),
    tcFetchCourseAnnouncements(cookies, courseId),
    tcFetchMaterials(cookies, courseId),
    tcFetchDiscussions(cookies, courseId),
    tcFetchGradeDetails(cookies, courseId),
    tcFetchLearningActivities(cookies, courseId),
  ]);

  const val = (idx) => (results[idx]?.status === 'fulfilled' ? results[idx].value : null);

  return {
    courseDetail: val(0),
    activities: val(1) ?? [],
    modules: val(2) ?? [],
    exams: val(3) ?? [],
    scoreItems: val(4) ?? [],
    selfScore: val(5),
    homeworkStatus: val(6),
    homeworkScores: val(7) ?? [],
    examStatus: val(8),
    courseAnnouncements: val(9) ?? [],
    materials: val(10) ?? [],
    discussions: val(11) ?? [],
    gradeDetails: val(12),
    learningActivities: val(13) ?? [],
  };
}

module.exports = {
  runWithTronClassOrigin,
  setCampusHttpFetch,
  tcLogin,
  tcFetchCourses,
  normalizeTcCourse,
  tcFetchModules,
  tcFetchActivities,
  tcFetchAttendance,
  tcFetchProfile,
  tcFetchIdentityProfile,
  tcFetchTodos,
  tcFetchCourseDetail,
  tcFetchExams,
  tcFetchSelfScoreStrict,
  tcFetchAnnounceScoreSettingsStrict,
  tcFetchScoreItems,
  tcFetchSelfScore,
  tcFetchHomeworkStatus,
  tcFetchHomeworkActivitiesPage,
  tcFetchActivitiesRaw,
  tcFetchHomeworkActivityStrict,
  tcFetchCoursePageForAuthorization,
  tcFetchStudentHomeworkSubmissionList,
  tcFetchMyHomeworkGroup,
  tcFetchGroupHomeworkSubmissionList,
  tcFetchStudentMakeUpHomeworkRecord,
  tcFetchStudentResubmitHomeworkRecord,
  tcFetchHomeworkScores,
  tcFetchExamStatus,
  tcFetchAnnouncements,
  tcFetchAnnouncementsStrict,
  tcFetchCourseAnnouncementsStrict,
  tcFetchExamsStrict,
  tcFetchExamSubmissionsStrict,
  // ── 新增端點 ──
  tcFetchActivityDetail,
  tcFetchHomeworkDetail,
  tcFetchHomeworkSubmissions,
  tcFetchExamDetail,
  tcFetchExamAttempts,
  tcFetchDiscussions,
  tcFetchDiscussionPosts,
  tcFetchCourseAnnouncements,
  tcFetchMaterials,
  tcFetchGradeDetails,
  tcFetchCourseMembers,
  tcFetchLearningActivities,
  tcFetchSyllabus,
  tcFetchCourseFullData,
};
