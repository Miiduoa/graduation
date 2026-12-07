/**
 * TronClass API Client for Providence University (靜宜大學)
 *
 * TronClass (tronclass.pu.edu.tw) 是靜宜使用的 LMS，
 * 資料走 REST JSON API (/api/...)。
 *
 * 登入流程（Mobile 端）：
 *   1. GET  identity.pu.edu.tw CAS login page → 拿到 form action + hidden fields
 *   2. POST credentials → CAS 給 ticket 然後 redirect 回 TronClass
 *   3. TronClass 驗票後給 session cookie
 *   4. 驗證 session：/api/users/me (JSON) 或 /user/index (HTML)
 *   5. 後續所有 /api/ 請求用 credentials:"include" 帶 cookie
 *
 * 每個 fetch 加上 AbortController timeout 避免 IPv6 DNS 問題卡住。
 *
 * === 2026-04 API 端點修正 ===
 * 透過瀏覽器實測確認的正確 API 端點：
 *   - POST /api/my-courses → 課程清單（取代舊的 /api/users/{id}/courses）
 *   - GET  /api/courses/{id}/modules → { modules: [...] }
 *   - GET  /api/courses/{id}/activities?sub_course_id=0 → { activities: [...] }
 *   - GET  /api/courses/{id}/exams → { exams: [...] }
 *   - GET  /api/course/{id}/homework-scores → 作業成績
 *   - GET  /api/course/{id}/performance-score → 總成績
 *   - GET  /api/course/{id}/rollcall-score → 點名成績
 *   - GET  /api/course/{id}/student/{userId}/rollcalls → 點名紀錄
 *   - GET  /api/todos → { todo_list: [...] }
 *   - GET  /api/my-academic-years → 學年
 *   - GET  /api/my-semesters → 學期
 *
 * === 失敗時的回傳值（呼叫端必讀）===
 * 多數讀取函式在失敗時回傳 `[]` 或 `null`，而不是丟出錯誤或回傳有型別的失敗結果
 * （約 50 個回傳點、大量呼叫端，改成 typed failure 牽動過大，暫不改）。因此：
 *   - 先檢查 `isTronClassDataFetchEnabled()`：關閉時的 `[]` 代表「沒有讀」，不是「沒有資料」。
 *   - `null` 一律視為「這次沒有取得」，畫面要顯示可重試的錯誤，不能顯示成空清單。
 *   - `[]` 只有在請求確實成功時才代表沒有資料；需要分辨時請改用會丟出錯誤的函式
 *     （例如 `loadTronClassBackendCourses`），並統計失敗次數，不要把失敗算成 0 筆。
 *   - 寫入函式回傳 `TCWriteResult`：只有 `success: true` 才能顯示成功。
 */

import AsyncStorage from '@react-native-async-storage/async-storage';

import { getCloudFunctionUrl, getFirebaseAuthHeaders } from './cloudFunctions';
import { loadTronClassBackendCourses } from './ownedTronClassCourses';
import { secureDeleteItem, secureGetItem, secureSetItem } from './secureStorage';
import {
  TRONCLASS_DATA_DISABLED_MESSAGE,
  isTronClassBackendMutation,
  isTronClassDataFetchEnabled,
  tronClassBackendReadWhenDisabled,
} from './tronClassDataEnabled';
import { isHomeworkSubmitted, isMaterialActivityType, isMobileUploadDownloadable } from '@campus/shared/src/puLmsReadonly';

// ─── Constants ───────────────────────────────────────────

const TC_BASE = 'https://tronclass.pu.edu.tw';
const TC_BACKEND_SESSION_KEY = 'campus.tronclass.backend-session.v1';
const TC_LEGACY_SESSION_KEY = '@pu_cache:tc_backend_session';
const TC_SESSION_CHANGED_MESSAGE = '課程連線已變更，請重新讀取課程。';

/** Preserve optional school text without coercing missing or structured values into strings. */
function readOptionalString(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

class TCSessionChangedError extends Error {
  constructor() {
    super(TC_SESSION_CHANGED_MESSAGE);
    this.name = 'TCSessionChangedError';
  }
}

const COMMON_HEADERS: Record<string, string> = {
  'User-Agent':
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1',
  Accept: 'application/json, text/html, */*',
  'Accept-Language': 'zh-TW,zh;q=0.9,en-US;q=0.8,en;q=0.7',
};

// ─── 全域狀態 ────────────────────────────────────────────
let _tcUserId: number | null = null;
let _tcBackendSessionId: string | null = null;
let _tcBackendSessionLoaded = false;
let _tcBackendSessionLoading: Promise<void> | null = null;
let _tcBackendSessionRevision = 0;
let _tcBackendSessionStorage = Promise.resolve();

/**
 * TronClass X-SESSION-ID — 原生 API 登入後取得的 session token。
 * 用於所有 TronClass API 呼叫的 header 認證（取代 cookie）。
 */
let _tcXSessionId: string | null = null;

// ─── Types ───────────────────────────────────────────────

export type TCSession = {
  loggedIn: true;
  userId: number | null;
  userName: string | null;
};

export type TCCourse = {
  id: number;
  name: string;
  course_code: string;
  department: { id: number; name: string } | null;
  instructors: Array<{ id?: number; name: string; avatar_big_url?: string }>;
  credit: number | null;
  semester: { code?: string; id?: number; name: string } | null;
  klass: { id: number; name: string } | null;
  grade: { id: number; name: string } | null;
  course_outline: string | null;
  start_date: string | null;
  end_date: string | null;
  status: string;
  role: string; // student, teacher, ta
  student_count?: number;
  classroom_schedule: unknown | null;
};

export type TCCourseDetail = TCCourse;

export type TCActivity = {
  id: number;
  course_id: number;
  type: string; // homework, forum, web_link, material, etc.
  title: string;
  description: string | null;
  start_time: string | null;
  end_time: string | null; // due date
  score: number | null;
  total_score: number | null;
  status: string; // submitted, graded, pending, etc.
  weight: number | null; // percentage weight in final grade
  score_percentage: number | null;
  published: boolean;
  data?: Record<string, unknown>; // nested data object from API
};

export type TCModule = {
  id: number;
  course_id: number;
  name: string;
  sort: number;
  is_hidden: boolean;
  syllabuses: Array<{ id: number; name?: string }>;
};

export type TCUserProfile = {
  id: number;
  name: string;
  login_name: string;
  email: string | null;
  avatar_url: string | null;
  role: string;
};

export type TCAttendance = {
  course_id: number;
  course_name: string;
  total_sessions: number;
  attended: number;
  absent: number;
  late: number;
  leave: number;
  rate: number; // 0-100
};

export type TCGradeItem = {
  course_id: number;
  course_name: string;
  final_score: number | null;
  final_grade: string | null; // A, B+, etc.
  grade_point: number | null; // 4.0, 3.7, etc.
  credits: number;
  semester: string;
};

export type TCExam = {
  id: number;
  title: string;
  start_time: string;
  end_time: string;
  [key: string]: unknown;
};

export type TCScoreItem = {
  id: number;
  name: string;
  percentage: number;
  group_id: number | null;
  [key: string]: unknown;
};

export type TCSelfScore = {
  total_score: number;
  raw_score: number;
  exceptional_case: unknown | null;
};

export type TCHomeworkStatus = Record<number, Record<number, string>>; // {activityId: {studentId: status}}

export type TCAnnouncementItem = {
  id: number;
  title?: string;
  content?: string;
  created_at?: string;
  [key: string]: unknown;
};

// ── 新增詳細型別 ────────────────────────────────────────────

export type TCAttachment = {
  id: number;
  name: string;
  url: string;
  size: number | null;
  mime_type: string | null;
  [key: string]: unknown;
};

export type TCRubric = {
  id: number;
  title: string | null;
  criteria: Array<{
    id: number;
    description: string;
    max_score: number;
    levels?: Array<{ score: number; description: string }>;
  }>;
  [key: string]: unknown;
};

export type TCHomeworkDetail = {
  id: number;
  course_id: number;
  type: string;
  title: string;
  description: string | null;
  start_time: string | null;
  end_time: string | null;
  score: number | null;
  total_score: number | null;
  status: string;
  weight: number | null;
  allow_late: boolean;
  late_penalty_percent: number | null;
  attachments: TCAttachment[];
  rubric: TCRubric | null;
  submission_type: string | null;
  max_submissions: number | null;
  [key: string]: unknown;
};

export type TCHomeworkSubmission = {
  id: number;
  homework_id: number;
  student_id: number;
  submitted_at: string | null;
  status: string;
  score: number | null;
  total_score: number | null;
  feedback: string | null;
  attachments: TCAttachment[];
  is_late: boolean;
  graded_at: string | null;
  [key: string]: unknown;
};

export type TCExamDetail = {
  id: number;
  course_id: number;
  title: string;
  description: string | null;
  start_time: string;
  end_time: string;
  duration_minutes: number | null;
  question_count: number | null;
  total_score: number | null;
  max_attempts: number | null;
  show_answers: boolean;
  attempted: boolean;
  [key: string]: unknown;
};

export type TCExamAttempt = {
  id: number;
  exam_id: number;
  student_id: number;
  started_at: string | null;
  submitted_at: string | null;
  score: number | null;
  total_score: number | null;
  status: string;
  answers: Array<{
    question_id: number;
    answer: unknown;
    score: number | null;
    correct: boolean | null;
  }> | null;
  [key: string]: unknown;
};

export type TCDiscussion = {
  id: number;
  course_id: number;
  title: string;
  description: string | null;
  post_count: number;
  created_at: string | null;
  last_post_at: string | null;
  is_locked: boolean;
  [key: string]: unknown;
};

export type TCDiscussionPost = {
  id: number;
  discussion_id: number;
  author_id: number;
  author_name: string | null;
  content: string;
  created_at: string;
  updated_at: string | null;
  parent_id: number | null;
  likes_count: number;
  attachments: TCAttachment[];
  [key: string]: unknown;
};

export type TCMaterial = {
  id: number;
  course_id: number;
  title: string;
  type: string;
  url: string | null;
  file_name: string | null;
  file_size: number | null;
  mime_type: string | null;
  description: string | null;
  module_id: number | null;
  created_at: string | null;
  [key: string]: unknown;
};

export type TCGradeDetail = {
  score_items: TCScoreItem[];
  self_score: TCSelfScore | null;
  item_scores: Array<{
    item_id: number;
    item_name: string;
    score: number | null;
    total_score: number | null;
    weight: number | null;
    weighted_score: number | null;
  }> | null;
  source: string;
  [key: string]: unknown;
};

export type TCCourseMember = {
  id: number;
  name: string;
  role: string;
  avatar_url: string | null;
  [key: string]: unknown;
};

export type TCCourseFullData = {
  courseDetail: TCCourseDetail | null;
  activities: TCActivity[];
  modules: TCModule[];
  exams: TCExam[];
  scoreItems: TCScoreItem[];
  selfScore: TCSelfScore | null;
  homeworkStatus: TCHomeworkStatus | null;
  homeworkScores: TCActivity[];
  examStatus: unknown | null;
  courseAnnouncements: TCAnnouncementItem[];
  materials: TCMaterial[];
  discussions: TCDiscussion[];
  gradeDetails: TCGradeDetail | null;
  learningActivities: TCActivity[];
};

function updateBackendSessionStorage(revision: number, update: () => Promise<void>): Promise<void> {
  // Keychain writes may finish out of order. A later logout or login must be the final write.
  const pending = _tcBackendSessionStorage.then(async () => {
    if (revision === _tcBackendSessionRevision) await update();
  });
  _tcBackendSessionStorage = pending.catch(() => undefined);
  return _tcBackendSessionStorage;
}

// Current Expo SecureStore rejects the old key syntax before accessing native storage.
function ignoreUnsupportedLegacyKey(error: unknown): null {
  if (error instanceof Error && error.message.startsWith('Invalid key provided to SecureStore.')) return null;
  throw error;
}

async function clearLegacyTCSessionStorage(): Promise<void> {
  await Promise.all([
    secureDeleteItem(TC_LEGACY_SESSION_KEY).catch(ignoreUnsupportedLegacyKey),
    AsyncStorage.removeItem(TC_LEGACY_SESSION_KEY),
  ]);
}

async function ensureBackendSessionLoaded(): Promise<void> {
  if (_tcBackendSessionLoaded) return;
  if (_tcBackendSessionLoading) return _tcBackendSessionLoading;
  const revision = _tcBackendSessionRevision;

  const loading = (async () => {
    try {
      const current = await secureGetItem(TC_BACKEND_SESSION_KEY);
      if (revision !== _tcBackendSessionRevision) return;
      let raw = current;
      if (!raw) {
        raw = await secureGetItem(TC_LEGACY_SESSION_KEY).catch(ignoreUnsupportedLegacyKey);
        if (revision !== _tcBackendSessionRevision) return;
        raw ??= await AsyncStorage.getItem(TC_LEGACY_SESSION_KEY);
        if (revision !== _tcBackendSessionRevision) return;
      }

      if (raw) {
        const parsed = JSON.parse(raw) as { sessionId?: string; userId?: number | null };
        if (typeof parsed.sessionId === 'string' && parsed.sessionId.trim()) {
          _tcBackendSessionId = parsed.sessionId.trim();
          _tcUserId = typeof parsed.userId === 'number' && Number.isFinite(parsed.userId)
            ? parsed.userId : null;
          const payload = raw;
          await updateBackendSessionStorage(revision, async () => {
            if (!current) await secureSetItem(TC_BACKEND_SESSION_KEY, payload);
            // Only retire the legacy copy once the active session is in secure storage.
            await clearLegacyTCSessionStorage();
          });
        }
      }
      if (revision === _tcBackendSessionRevision) _tcBackendSessionLoaded = true;
    } catch (error) {
      console.warn('[TronClass] Failed to restore backend session:', error);
    }
  })();
  _tcBackendSessionLoading = loading;
  try {
    await loading;
  } finally {
    if (_tcBackendSessionLoading === loading) _tcBackendSessionLoading = null;
  }
}

function shouldUseBackendSession(): boolean {
  return !!_tcBackendSessionId;
}

export async function setTCBackendSession(
  sessionId: string,
  userId?: number | null,
): Promise<void> {
  const normalized = sessionId.trim();
  if (!normalized) {
    throw new Error('Invalid TronClass backend session');
  }

  const revision = ++_tcBackendSessionRevision;
  _tcBackendSessionId = normalized;
  _tcBackendSessionLoaded = true;
  _tcUserId = typeof userId === 'number' && Number.isFinite(userId) ? userId : null;

  const payload = JSON.stringify({ sessionId: normalized, userId: _tcUserId });
  await updateBackendSessionStorage(revision, async () => {
    await secureSetItem(TC_BACKEND_SESSION_KEY, payload);
    await clearLegacyTCSessionStorage();
  });
}

export async function clearTCSession(): Promise<void> {
  const revision = ++_tcBackendSessionRevision;
  _tcUserId = null;
  _tcXSessionId = null;
  _tcBackendSessionId = null;
  _tcBackendSessionLoaded = true;
  await updateBackendSessionStorage(revision, async () => {
    await secureDeleteItem(TC_BACKEND_SESSION_KEY).catch(() => undefined);
    await clearLegacyTCSessionStorage().catch(() => undefined);
  });
}

/** 移除舊版保存的可重複使用帳密。有效的授權工作階段由既有機制還原及遷移。 */
export async function purgeLegacyTCSensitiveStorage(): Promise<void> {
  await Promise.all([
    secureDeleteItem('@pu_tc_cred').catch(ignoreUnsupportedLegacyKey),
    AsyncStorage.removeItem('@pu_tc_cred_fb'),
    AsyncStorage.removeItem('@pu_cache:tc_credentials'),
    ensureBackendSessionLoaded(),
  ]);
}

/** 檢查是否有 TronClass session（不驗證有效性，只檢查是否存在） */
export async function hasTCSession(): Promise<boolean> {
  await ensureBackendSessionLoaded();
  return !!_tcBackendSessionId;
}

/**
 * 目前玩課雲 session 記錄的成員編號。只讀本機的 session 紀錄，不連線；
 * 沒有 session 或還不知道編號時回傳 null。
 */
export async function getTCSessionUserId(): Promise<number | null> {
  await ensureBackendSessionLoaded();
  return _tcUserId;
}

/** 後端 `_puTronClassSessions` 的 session id（供 finalizePostLogin 等使用） */
export async function getTCBackendSessionId(): Promise<string | null> {
  await ensureBackendSessionLoaded();
  return _tcBackendSessionId;
}

/**
 * 驗證 TronClass session 是否仍然有效。
 * 嘗試呼叫 profile API — 如果 401/403 代表 session 已過期。
 * 回傳 true 表示有效，false 表示已過期或不存在。
 */
export async function validateTCSession(): Promise<boolean> {
  if (!isTronClassDataFetchEnabled()) return false;
  await ensureBackendSessionLoaded();
  if (!_tcBackendSessionId) return false;

  try {
    const profile = await fetchTronClassBackend<TCUserProfile>('profile');
    return !!profile?.id;
  } catch {
    return false;
  }
}

/**
 * 重新建立 TronClass 後端 session。
 * 需要學號和密碼來重新登入 TronClass。
 */
export async function refreshTCBackendSession(
  studentId: string,
  password: string,
): Promise<{ success: boolean; error?: string; cancelled?: boolean; proxyUnavailable?: boolean }> {
  let revision = _tcBackendSessionRevision;
  const cancelled = { success: false, error: TC_SESSION_CHANGED_MESSAGE, cancelled: true };
  try {
    if (!isTronClassDataFetchEnabled()) {
      return { success: false, error: TRONCLASS_DATA_DISABLED_MESSAGE };
    }
    const controller = new AbortController();
    const abortTimer = setTimeout(() => controller.abort(), 20000); // 20 秒逾時（Cloud Functions cold-start 需要時間）

    let response: Response;
    try {
      const authHeaders = await getFirebaseAuthHeaders();
      if (revision !== _tcBackendSessionRevision) return cancelled;
      response = await fetch(getCloudFunctionUrl('puRefreshTronClassSession'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders },
        body: JSON.stringify({ studentId, password }),
        signal: controller.signal,
      });
    } finally {
      clearTimeout(abortTimer);
    }

    const text = await response.text();
    if (revision !== _tcBackendSessionRevision) return cancelled;
    let data: {
      success?: boolean;
      tronClassSessionId?: string;
      tronClassUserId?: number | null;
      error?: string;
    } | null = null;
    if (text.trim()) {
      try {
        data = JSON.parse(text);
      } catch {
        data = null;
      }
    }

    if (!response.ok || !data?.success || !data?.tronClassSessionId) {
      return {
        success: false,
        error: data?.error || 'TronClass session 刷新失敗',
        proxyUnavailable: response.status === 404 || response.status === 503,
      };
    }

    const saving = setTCBackendSession(data.tronClassSessionId, data.tronClassUserId ?? null);
    revision = _tcBackendSessionRevision;
    await saving;
    if (revision !== _tcBackendSessionRevision) return cancelled;
    return { success: true };
  } catch (error) {
    if (revision !== _tcBackendSessionRevision) return cancelled;
    const msg = error instanceof Error ? error.message : '連線失敗';
    return { success: false, error: msg };
  }
}

async function fetchTronClassBackend<T>(
  dataType:
    | 'profile'
    | 'courses'
    | 'activities'
    | 'modules'
    | 'attendance'
    | 'todos'
    | 'courseDetail'
    | 'exams'
    | 'scoreItems'
    | 'selfScore'
    | 'homeworkStatus'
    | 'homeworkScores'
    | 'examStatus'
    | 'announcements'
    | 'activityDetail'
    | 'homeworkDetail'
    | 'homeworkSubmissions'
    | 'examDetail'
    | 'examAttempts'
    | 'discussions'
    | 'discussionPosts'
    | 'courseAnnouncements'
    | 'materials'
    | 'gradeDetails'
    | 'courseMembers'
    | 'learningActivities'
    | 'syllabus'
    | 'courseFullData'
    | 'postDiscussion'
    | 'postDiscussionReply'
    | 'submitHomework'
    | 'surveys'
    | 'submitSurvey'
    | 'peerReviews'
    | 'submitPeerReview',
  extra: Record<string, unknown> = {},
): Promise<T> {
  if (!isTronClassDataFetchEnabled()) {
    if (isTronClassBackendMutation(dataType)) {
      return { success: false, error: TRONCLASS_DATA_DISABLED_MESSAGE } as T;
    }
    return tronClassBackendReadWhenDisabled(dataType) as T;
  }

  await ensureBackendSessionLoaded();
  if (!shouldUseBackendSession()) {
    throw new Error('No TronClass backend session');
  }
  const revision = _tcBackendSessionRevision;
  const sessionId = _tcBackendSessionId;
  const assertCurrentSession = () => {
    if (revision !== _tcBackendSessionRevision || sessionId !== _tcBackendSessionId) {
      throw new TCSessionChangedError();
    }
  };

  const controller = new AbortController();
  const abortTimer = setTimeout(() => controller.abort(), 20000); // 20 秒逾時（含 cold-start）

  let response: Response;
  try {
    const authHeaders = await getFirebaseAuthHeaders();
    assertCurrentSession();
    response = await fetch(getCloudFunctionUrl('puFetchTronClassData'), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...authHeaders,
      },
      body: JSON.stringify({
        sessionId,
        dataType,
        ...extra,
      }),
      signal: controller.signal,
    });
  } catch (error) {
    assertCurrentSession();
    throw error;
  } finally {
    clearTimeout(abortTimer);
  }

  let text: string;
  try {
    text = await response.text();
  } catch (error) {
    assertCurrentSession();
    throw error;
  }
  assertCurrentSession();
  let data: { success?: boolean; result?: T; error?: string; userId?: number | null } | null = null;

  if (text.trim()) {
    try {
      data = JSON.parse(text) as {
        success?: boolean;
        result?: T;
        error?: string;
        userId?: number | null;
      };
    } catch {
      console.warn(`[TronClass] fetchTronClassBackend(${dataType}) invalid JSON:`, text.slice(0, 200));
      data = null;
    }
  }

  if (!response.ok || data?.success !== true) {
    const isSessionExpired = response.status === 401 || response.status === 403;

    const errorMessage =
      data?.error ||
      (isSessionExpired
        ? 'TronClass session 已失效，請重新登入'
        : `TronClass 代理請求失敗（HTTP ${response.status}）`);

    if (isSessionExpired && revision === _tcBackendSessionRevision) {
      await clearTCSession().catch(() => undefined);
    }

    throw new Error(errorMessage);
  }

  if (typeof data.userId === 'number' && Number.isFinite(data.userId)) {
    _tcUserId = data.userId;
    const payload = JSON.stringify({ sessionId, userId: _tcUserId });
    await updateBackendSessionStorage(revision, () => secureSetItem(TC_BACKEND_SESSION_KEY, payload));
    assertCurrentSession();
  }

  console.log(`[TronClass] fetchTronClassBackend(${dataType}) success`);
  return data.result as T;
}

// ─── Helper: Native Fetch ────────────────────────────────

async function tcFetch(
  url: string,
  options: {
    method?: string;
    body?: string;
    contentType?: string;
    accept?: string;
    timeoutMs?: number;
  } = {},
): Promise<{ body: string; status: number; url: string }> {
  if (!isTronClassDataFetchEnabled()) {
    return { body: '', status: 503, url };
  }

  const headers: Record<string, string> = { ...COMMON_HEADERS };
  if (options.contentType) headers['Content-Type'] = options.contentType;
  if (options.accept) headers.Accept = options.accept;

  // 如果有 X-SESSION-ID，用 header 認證（不靠 cookie）
  if (_tcXSessionId) {
    headers['X-SESSION-ID'] = _tcXSessionId;
  }

  // AbortController timeout（預設 15 秒，避免 DNS/TCP 卡住）
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), options.timeoutMs ?? 15000);

  try {
    const response = await fetch(url, {
      method: options.method ?? 'GET',
      headers,
      body: options.body,
      credentials: _tcXSessionId ? 'omit' : 'include',
      redirect: 'follow',
      signal: controller.signal,
    });

    const body = await response.text();
    return { body, status: response.status, url: response.url };
  } catch (err) {
    if (controller.signal.aborted) {
      throw new Error(`連線逾時 (${Math.round((options.timeoutMs ?? 15000) / 1000)}s)：${url}`);
    }
    throw err;
  } finally {
    clearTimeout(timeout);
  }
}

async function tcFetchJSON<T>(
  url: string,
  options?: { method?: string; body?: string; contentType?: string },
  _retried = false,
): Promise<T | null> {
  try {
    const result = await tcFetch(url, { accept: 'application/json' });
    if (result.status !== 200) {
      console.warn(`[TronClass] API ${result.status}: ${url}`);
      return null;
    }
    // 如果被 redirect 到登入頁，body 會是 HTML
    if (result.body.trimStart().startsWith('<')) {
      console.warn('[TronClass] Got HTML instead of JSON, session might be expired');
      return null;
    }

    return JSON.parse(result.body) as T;
  } catch (err) {
    console.warn('[TronClass] fetch error:', url, err);
    return null;
  }
}

// ─── Login ───────────────────────────────────────────────

/**
 * TronClass 登入
 *
 * 帳密跟 E校園 相同。策略：
 *   1. 優先嘗試後端代理（Cloud Functions）— 繞過手機端 DNS/IPv6/跨域問題
 *   2. 降級為手機直連 Keycloak CAS（原始流程）
 */

const IDENTITY_BASE = 'https://identity.pu.edu.tw';
const CAS_LOGIN_PATH = '/auth/realms/pu/protocol/cas/login';

export async function tcLogin(
  uid: string,
  password: string,
): Promise<{ success: boolean; session: TCSession | null; error?: string }> {
  if (!uid || !password) return { success: false, session: null, error: '請輸入帳號密碼' };

  if (!isTronClassDataFetchEnabled()) {
    return { success: false, session: null, error: TRONCLASS_DATA_DISABLED_MESSAGE };
  }

  // ── 策略 1: 後端代理（Cloud Functions 可以穩定連 identity.pu.edu.tw）──
  try {
    console.log('[TronClass] Trying backend proxy login…');
    const backendResult = await refreshTCBackendSession(uid, password);
    if (!backendResult.success && !backendResult.proxyUnavailable) {
      return { success: false, session: null, error: backendResult.error };
    }
    if (backendResult.success) {
      console.log('[TronClass] Backend proxy login succeeded!');
      // 驗證 session 有效性
      const profile = await fetchTronClassBackend<TCUserProfile>('profile');
      if (profile?.id) {
        _tcUserId = profile.id;
        return {
          success: true,
          session: { loggedIn: true, userId: profile.id, userName: profile.name },
        };
      }
      // session 回來了但 profile 拿不到，仍算成功（userId 可能還沒初始化）
      return {
        success: true,
        session: { loggedIn: true, userId: _tcUserId, userName: null },
      };
    }
    console.warn('[TronClass] Backend proxy failed:', backendResult.error);
  } catch (err) {
    return { success: false, session: null, error: err instanceof Error ? err.message : '課程平台連線失敗' };
  }

  // 直連成功後的請求必須使用原生 Cookie，不能繼續送往剛失效的後端 session。
  const clearing = clearTCSession();
  const revision = _tcBackendSessionRevision;
  await clearing;
  if (revision !== _tcBackendSessionRevision) {
    return { success: false, session: null, error: TC_SESSION_CHANGED_MESSAGE };
  }
  return await tcLoginDirectCAS(uid, password, revision);
}

function puLmsLoginKey(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const local = value.trim().toLowerCase().replace(/@pu\.edu\.tw$/, '');
  if (!/^[a-z0-9][a-z0-9._-]{0,63}$/.test(local)) return null;
  return local.replace(/^s(\d{7,10})$/, '$1');
}

/**
 * 直連 Keycloak CAS 登入（還原 b8a6338 能動版本的流程）
 * 用 tcFetch (credentials:"include") 維持 cookie chain。
 *
 * 重要：不要在 CAS 前嘗試 /api/login — 那會設錯誤的 cookie 狀態，
 *       干擾後續 CAS 的 redirect chain。
 */
async function tcLoginDirectCAS(
  uid: string,
  password: string,
  revision: number,
): Promise<{ success: boolean; session: TCSession | null; error?: string }> {
  const assertCurrent = () => {
    if (revision !== _tcBackendSessionRevision) throw new TCSessionChangedError();
  };
  try {
    // 清除之前的 X-SESSION-ID，避免 tcFetch 跳過 cookie（CAS 靠 cookie 運作）
    _tcXSessionId = null;

    const serviceUrl = `${TC_BASE}/login`;
    const casUrl = `${IDENTITY_BASE}${CAS_LOGIN_PATH}?service=${encodeURIComponent(serviceUrl)}&locale=zh_TW`;

    // Step 1: GET CAS login page
    console.log('[TronClass] Direct CAS Step 1: GET CAS login page…');
    const loginPage = await tcFetch(casUrl, { accept: 'text/html', timeoutMs: 12000 });
    assertCurrent();
    if (loginPage.status < 200 || loginPage.status >= 300) {
      throw new Error(`無法開啟學校登入頁面（HTTP ${loginPage.status}）`);
    }

    // 解析 form action URL
    const formActionMatch = loginPage.body.match(/<form[^>]+action=["']([^"']+)["']/i);
    const formAction = formActionMatch?.[1]?.replace(/&amp;/g, '&') ?? loginPage.url;

    // 解析隱藏欄位
    const hiddenFields: Record<string, string> = {};
    const hiddenRegex = /<input[^>]+type=["']hidden["'][^>]*>/gi;
    let hMatch: RegExpExecArray | null;
    while ((hMatch = hiddenRegex.exec(loginPage.body)) !== null) {
      const nameMatch = hMatch[0].match(/name=["']([^"']+)["']/);
      const valueMatch = hMatch[0].match(/value=["']([^"']*?)["']/);
      if (nameMatch?.[1]) {
        hiddenFields[nameMatch[1]] = valueMatch?.[1] ?? '';
      }
    }

    // Step 2: POST credentials
    console.log('[TronClass] Direct CAS Step 2: POST credentials…');
    const formData = new URLSearchParams({
      ...hiddenFields,
      username: uid,
      password: password,
    });

    const postTarget = new URL(formAction, loginPage.url || casUrl);
    if (postTarget.protocol !== 'https:' || postTarget.hostname !== 'identity.pu.edu.tw' ||
        postTarget.username || postTarget.password || (postTarget.port && postTarget.port !== '443')) {
      return { success: false, session: null, error: '學校登入頁面的來源無法確認，請稍後重試' };
    }
    const postUrl = postTarget.href;

    const loginResult = await tcFetch(postUrl, {
      method: 'POST',
      body: formData.toString(),
      contentType: 'application/x-www-form-urlencoded',
      accept: 'text/html',
      timeoutMs: 12000,
    });
    assertCurrent();
    if (loginResult.status < 200 || loginResult.status >= 300) {
      throw new Error(`學校未完成登入（HTTP ${loginResult.status}）`);
    }

    // Step 3: 驗證登入 — 先檢查帳密是否錯誤
    if (
      loginResult.body.includes('無效的使用者名稱或密碼') ||
      loginResult.body.includes('Invalid username or password') ||
      loginResult.body.includes('Invalid credentials') ||
      loginResult.body.includes('帳號或密碼')
    ) {
      return { success: false, session: null, error: 'TronClass 帳號或密碼錯誤' };
    }

    // Step 4: 驗證 session — 用 /api/profile
    console.log('[TronClass] Direct CAS Step 4: verifying session via /api/profile…');
    const profile = await tcFetchJSON<{ id?: number; name?: string; login_name?: string; user_no?: string }>(
      `${TC_BASE}/api/profile`,
    );
    assertCurrent();
    const accountKey = puLmsLoginKey(uid);
    const subject = puLmsLoginKey(profile?.login_name || profile?.user_no);
    if (!accountKey || subject !== accountKey || !Number.isSafeInteger(profile?.id) || profile.id <= 0) {
      return { success: false, session: null, error: '無法確認這次登入的玩課雲帳號，請重新連線。' };
    }
    _tcUserId = profile.id;
    return {
      success: true,
      session: { loggedIn: true, userId: profile.id, userName: typeof profile.name === 'string' ? profile.name : null },
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : '連線失敗';
    console.warn('[TronClass] Direct CAS login error:', err);
    return { success: false, session: null, error: `TronClass 直連登入失敗：${msg}` };
  }
}

// ─── API Endpoints ───────────────────────────────────────

/** 取得 userId（登入後才能呼叫） */
async function ensureUserId(): Promise<number | null> {
  await ensureBackendSessionLoaded();
  if (_tcUserId) return _tcUserId;

  // 優先走後端代理（不受跨域 cookie 限制）
  if (shouldUseBackendSession()) {
    const profile = await fetchTronClassBackend<TCUserProfile>('profile');
    if (profile?.id) {
      _tcUserId = profile.id;
    }
    return _tcUserId;
  }

  // Fallback: 嘗試從 /user/index 抓取（直連模式）
  try {
    const page = await tcFetch(`${TC_BASE}/user/index`, { accept: 'text/html' });
    const match =
      page.body.match(/userId['":\s]+(\d+)/) ??
      page.body.match(/user_id['":\s]+(\d+)/i) ??
      page.body.match(/id=["']userId["'][^>]*value=["'](\d+)["']/i) ??
      page.body.match(/value=["'](\d+)["'][^>]*id=["']userId["']/i);
    if (match?.[1]) {
      _tcUserId = parseInt(match[1], 10);
    }
  } catch {
    /* ignore */
  }

  return _tcUserId;
}

/** 分頁取得所有資料 */
async function tcFetchAllPages<T>(
  basePath: string,
  dataKey: string,
  params: Record<string, string> = {},
  pageSize = 20,
  assertCurrentSession?: () => void,
): Promise<T[]> {
  const allItems: T[] = [];
  let page = 1;

  while (true) {
    assertCurrentSession?.();
    const queryParams = new URLSearchParams({
      ...params,
      page: String(page),
      page_size: String(pageSize),
    });
    const url = `${TC_BASE}/${basePath}?${queryParams.toString()}`;
    const data = await tcFetchJSON<Record<string, unknown>>(url);
    assertCurrentSession?.();
    if (!data) break;

    const items = data[dataKey];
    if (!Array.isArray(items) || items.length === 0) break;

    allItems.push(...(items as T[]));

    const totalPages = typeof data.pages === 'number' ? data.pages : 1;
    if (page >= totalPages) break;
    page++;
  }

  assertCurrentSession?.();
  return allItems;
}

/** 取得已選課程清單 — 使用 POST /api/my-courses（玩課雲版本） */
export async function tcFetchCourses(
  status: 'ongoing' | 'ended' | 'upcoming' = 'ongoing',
): Promise<TCCourse[]> {
  if (!isTronClassDataFetchEnabled()) return [];

  const revision = _tcBackendSessionRevision;
  await ensureBackendSessionLoaded();
  if (revision !== _tcBackendSessionRevision) throw new TCSessionChangedError();
  if (shouldUseBackendSession()) {
    const sessionId = _tcBackendSessionId;
    const courses = await loadTronClassBackendCourses(sessionId, status);
    if (revision !== _tcBackendSessionRevision) throw new TCSessionChangedError();
    return courses;
  }

  // 玩課雲用 POST /api/my-courses，不是 GET /api/users/{id}/courses
  console.log('[TronClass] Fetching courses via POST /api/my-courses…');
  const allCourses: TCCourse[] = [];
  const seen = new Set<number>();
  const pageSize = 50;
  const maxPages = 100;
  let expectedPages: number | undefined;

  for (let page = 1; page <= maxPages; page++) {
    const result = await tcFetch(`${TC_BASE}/api/my-courses`, {
      method: 'POST',
      body: JSON.stringify({
        conditions: { status: [status === 'upcoming' ? 'notStarted' : status] },
        page,
        page_size: pageSize,
      }),
      contentType: 'application/json',
      accept: 'application/json',
    });

    if (revision !== _tcBackendSessionRevision) throw new TCSessionChangedError();
    if (result.status !== 200) {
      throw new Error(`課程讀取未完成（HTTP ${result.status}），請重新連線課程平台`);
    }

    let data: {
      courses?: Array<{
        id: number;
        name: string;
        course_code?: string;
        department?: { id: number; name: string };
        instructors?: Array<{ id: number; name: string; avatar_big_url?: string }>;
        credit?: string | number;
        semester?: { code: string; id: number; name: string };
        klass?: { id: number; name: string };
        grade?: { id: number; name: string };
        course_outline?: string;
        start_date?: string;
        end_date?: string;
        status?: string;
        role?: string;
        course_attributes?: { student_count?: number };
        classroom_schedule?: unknown;
      }>;
      pages?: number | string;
      paging?: { pages?: number | string };
    };
    try {
      data = JSON.parse(result.body);
    } catch {
      throw new Error('課程平台未回傳可讀取的資料，請重新登入');
    }

    if (!data || !Array.isArray(data.courses)) {
      throw new Error('課程平台回應缺少課程清單，請稍後重試');
    }
    const courses = data.courses;
    const reported = data.paging?.pages ?? data.pages;
    if (reported != null) {
      const count = Number(reported);
      if ((typeof reported !== 'number' && typeof reported !== 'string') ||
          !/^\d+$/.test(String(reported)) || !Number.isSafeInteger(count) || count > maxPages ||
          (expectedPages !== undefined && count !== expectedPages)) {
        throw new Error('課程平台的分頁資訊異常，請稍後重試');
      }
      expectedPages = count;
    }
    if (courses.length > pageSize ||
        (expectedPages !== undefined &&
          ((courses.length === 0 && (page > 1 || expectedPages > 1)) ||
           (courses.length > 0 && page > expectedPages)))) {
      throw new Error('課程清單分頁不完整，請稍後重試');
    }

    for (const c of courses) {
      const id = Number(c?.id);
      if ((typeof c?.id !== 'number' && typeof c?.id !== 'string') ||
          !/^[1-9]\d*$/.test(String(c.id)) || !Number.isSafeInteger(id) ||
          typeof c?.name !== 'string' || !c.name.trim() || seen.has(id)) {
        throw new Error('課程清單資料不完整或重複，請稍後重試');
      }
      seen.add(id);
      allCourses.push({
        id,
        name: c.name,
        course_code: c.course_code ?? '',
        department: c.department ?? null,
        instructors: c.instructors ?? [],
        credit: typeof c.credit === 'string' ? parseFloat(c.credit) || null : (c.credit ?? null),
        semester: c.semester ?? null,
        klass: c.klass ?? null,
        grade: c.grade ?? null,
        course_outline: c.course_outline ?? null,
        start_date: c.start_date ?? null,
        end_date: c.end_date ?? null,
        status: c.status ?? status,
        role: c.role ?? 'student',
        student_count: c.course_attributes?.student_count ?? 0,
        classroom_schedule: c.classroom_schedule ?? null,
      });
    }

    if (expectedPages !== undefined ? page >= expectedPages : courses.length < pageSize) {
      return allCourses;
    }
  }
  throw new Error('課程平台的分頁超出讀取範圍，請稍後重試');
}

/** 取得課程的模組（週次/單元）*/
export async function tcFetchModules(courseId: number): Promise<TCModule[]> {
  const revision = _tcBackendSessionRevision;
  const assertCurrentSession = () => {
    if (revision !== _tcBackendSessionRevision) throw new TCSessionChangedError();
  };
  await ensureBackendSessionLoaded();
  assertCurrentSession();
  if (shouldUseBackendSession()) {
    const modules = await fetchTronClassBackend<TCModule[]>('modules', { courseId });
    assertCurrentSession();
    return modules;
  }

  // 只使用 /api/courses/{id}/modules （not /course-modules）
  const url = `${TC_BASE}/api/courses/${courseId}/modules`;

  type APIResponse = {
    modules?: Array<{
      id: number;
      name?: string;
      sort?: number;
      is_hidden?: boolean;
      syllabuses?: Array<{ id: number; name?: string }>;
    }>;
  };

  const data = await tcFetchJSON<APIResponse>(url);
  assertCurrentSession();
  const modules = data?.modules;
  if (!Array.isArray(modules)) throw new Error('課程章節資料不完整，請重新讀取。');
  return modules.map(
      (m): TCModule => ({
        id: m.id,
        course_id: courseId,
        name: m.name ?? `Module ${m.sort ?? 0}`,
        sort: m.sort ?? 0,
        // 注意：真實 schema 中 is_hidden 是 number (0/1) 不是 boolean
        is_hidden: Boolean(m.is_hidden ?? false),
        syllabuses: m.syllabuses ?? [],
      }),
    );
}

/**
 * 取得課程活動（作業、測驗、教材等）
 * 使用 GET /api/courses/{id}/activities?sub_course_id=0
 */
export async function tcFetchActivities(courseId: number): Promise<TCActivity[]> {
  const revision = _tcBackendSessionRevision;
  const assertCurrentSession = () => {
    if (revision !== _tcBackendSessionRevision) throw new TCSessionChangedError();
  };
  await ensureBackendSessionLoaded();
  assertCurrentSession();
  if (shouldUseBackendSession()) {
    const activities = await fetchTronClassBackend<TCActivity[]>('activities', { courseId });
    assertCurrentSession();
    return activities;
  }

  // 先抓一般活動 (note: sub_course_id=0)
  const url = `${TC_BASE}/api/courses/${courseId}/activities?sub_course_id=0`;
  type RawActivity = {
    id: number;
    type?: string;
    title?: string;
    description?: string;
    start_time?: string;
    end_time?: string;
    score?: number;
    total_score?: number;
    status?: string;
    weight?: number;
    score_percentage?: number;
    published?: boolean;
    data?: Record<string, unknown>;
    // legacy field names for compatibility
    begin_date?: string;
    end_date?: string;
  };

  // Main activities endpoint
  const data = await tcFetchJSON<{ activities?: RawActivity[] }>(
    `${TC_BASE}/api/courses/${courseId}/activities?sub_course_id=0`
  );
  assertCurrentSession();
  if (!Array.isArray(data?.activities)) throw new Error('課程活動資料不完整，請重新讀取。');
  const activities = data.activities;

  // 也抓作業活動（可能是另一個 endpoint）
  const hwData = await tcFetchAllPages<RawActivity>(
    `api/courses/${courseId}/homework-activities`,
    'homework_activities',
    {},
    50,
    assertCurrentSession,
  ).catch(() => { assertCurrentSession(); return [] as RawActivity[]; });
  assertCurrentSession();

  // Combine the two collections already read; exams have their own reader.
  const homeworkIds = new Set(hwData.map(row => row.id));
  const seen = new Set<number>();
  const all: TCActivity[] = [];

  for (const a of [...activities, ...hwData.map(row => ({ ...row, type: row.type ?? 'homework' }))]) {
    if (seen.has(a.id)) continue;
    seen.add(a.id);

    // Use start_time/end_time if available, fallback to begin_date/end_date for backwards compatibility
    const startTime = a.start_time ?? a.begin_date ?? null;
    const endTime = a.end_time ?? a.end_date ?? null;

    all.push({
      id: a.id,
      course_id: courseId,
      type: a.type ?? (homeworkIds.has(a.id) ? 'homework' : 'material'),
      title: a.title ?? '',
      description:
        readOptionalString(a.description) ?? readOptionalString(a.data?.description) ?? null,
      start_time: startTime,
      end_time: endTime,
      score: a.score ?? null,
      total_score: a.total_score ?? null,
      status: a.status ?? 'pending',
      weight: a.weight ?? null,
      score_percentage: a.score_percentage ?? null,
      published: a.published ?? true,
      data: a.data,
    });
  }

  assertCurrentSession();
  console.log(`[TronClass] Got ${all.length} activities for course ${courseId}`);
  return all;
}

/** 取出缺席統計 — 注意: 所有出缺席 endpoint 都已停用 (404/403)，回傳空陣列 */
export async function tcFetchAttendance(): Promise<TCAttendance[]> {
  console.log('[TronClass] tcFetchAttendance: All attendance endpoints are unavailable (404/403)');

  // 所有出缺席 API 都不可用，直接回傳空陣列
  return [];
}

/** 取得成績（TronClass 沒有全域成績 API，所有端點都已停用） */
export async function tcFetchGrades(): Promise<TCGradeItem[]> {
  // TronClass 沒有全域成績 API — 成績主要從 e校園 (alcat.pu.edu.tw) 取得
  console.log(
    '[TronClass] tcFetchGrades: No grades endpoint available (grades come from e-Campus)',
  );
  return [];
}

/** 取得使用者 Profile — 使用 /api/profile（玩課雲版本） */
export async function tcFetchProfile(): Promise<TCUserProfile | null> {
  if (!isTronClassDataFetchEnabled()) return null;

  await ensureBackendSessionLoaded();
  if (shouldUseBackendSession()) {
    return await fetchTronClassBackend<TCUserProfile>('profile');
  }

  // 直連模式：用 /api/profile（玩課雲沒有 /api/users/me）
  const data = await tcFetchJSON<{
    id?: number;
    name?: string;
    user_no?: string;
    email?: string;
    avatar_big_url?: string;
    role?: string;
    login_name?: string;
  }>(`${TC_BASE}/api/profile`);

  if (data?.id) {
    _tcUserId = data.id;
    return {
      id: data.id,
      name: data.name ?? '',
      login_name: data.login_name ?? data.user_no ?? '',
      email: data.email ?? null,
      avatar_url: data.avatar_big_url ?? null,
      role: data.role ?? 'student',
    };
  }

  return null;
}

/** 取得待辦事項（即將到期的作業/測驗） */
export async function tcFetchTodos(): Promise<TCActivity[]> {
  await ensureBackendSessionLoaded();
  if (shouldUseBackendSession()) {
    return await fetchTronClassBackend<TCActivity[]>('todos');
  }

  // endpoint 是 api/todos → { todo_list: [...] }
  const url = `${TC_BASE}/api/todos`;

  type RawTodo = {
    id: number;
    course_id?: number;
    course_name?: string;
    course_code?: string;
    type?: string;
    title?: string;
    description?: string;
    start_time?: string;
    end_time?: string;
    score?: number;
    total_score?: number;
    status?: string;
    weight?: number;
    is_locked?: boolean;
    is_student?: boolean;
    // legacy field names for compatibility
    begin_date?: string;
    end_date?: string;
  };

  const data = await tcFetchJSON<{ todo_list?: RawTodo[] }>(url);
  const items = data?.todo_list;

  if (!items || !Array.isArray(items)) {
    console.warn('[TronClass] No todo_list in response');
    return [];
  }

  return items.map(
    (a): TCActivity => ({
      id: a.id,
      course_id: a.course_id ?? 0,
      type: a.type ?? 'homework',
      title: a.title ?? '',
      description: a.description ?? null,
      start_time: a.start_time ?? a.begin_date ?? null,
      end_time: a.end_time ?? a.end_date ?? null,
      score: a.score ?? null,
      total_score: a.total_score ?? null,
      status: a.status ?? 'pending',
      weight: a.weight ?? null,
      score_percentage: null,
      published: true,
    }),
  );
}

/** 取得課程詳細資訊 */
export async function tcFetchCourseDetail(courseId: number): Promise<TCCourseDetail | null> {
  await ensureBackendSessionLoaded();
  if (shouldUseBackendSession()) {
    return await fetchTronClassBackend<TCCourseDetail>('courseDetail', { courseId });
  }

  const url = `${TC_BASE}/api/courses/${courseId}`;

  type RawCourseDetail = {
    id: number;
    name: string;
    display_name?: string;
    course_code?: string;
    credit?: number;
    semester?: { code: string; id: number; name: string };
    academic_year?: { code: string; id: number; name: string };
    grade?: { id: number; name: string };
    klass?: { id: number; name: string };
    compulsory?: boolean;
    course_type?: string;
    start_date?: string;
    end_date?: string;
    department?: { id: number; name: string };
    instructors?: Array<{ id: number; name: string; avatar_big_url?: string }>;
    teachers?: Array<{ id: number; name: string; avatar_url?: string }>;
    classroom_schedule?: unknown;
    course_outline?: string;
    modules?: unknown[];
    subject_code?: string;
    status?: string;
    role?: string;
    student_count?: number;
    cover_image_url?: string;
  };

  const data = await tcFetchJSON<RawCourseDetail>(url);
  if (!data?.id) return null;

  return {
    id: data.id,
    name: data.name,
    course_code: data.course_code ?? '',
    department: data.department ?? null,
    instructors: data.instructors ?? data.teachers ?? [],
    credit: data.credit ?? null,
    semester: data.semester ?? null,
    klass: data.klass ?? null,
    grade: data.grade ?? null,
    course_outline: data.course_outline ?? null,
    start_date: data.start_date ?? null,
    end_date: data.end_date ?? null,
    status: data.status ?? 'ongoing',
    role: data.role ?? 'student',
    student_count: data.student_count ?? 0,
    classroom_schedule: data.classroom_schedule ?? null,
  };
}

/** 取得課程考試清單 */
export async function tcFetchExams(courseId: number): Promise<TCExam[]> {
  await ensureBackendSessionLoaded();
  if (shouldUseBackendSession()) {
    return await fetchTronClassBackend<TCExam[]>('exams', { courseId });
  }

  const url = `${TC_BASE}/api/courses/${courseId}/exams`;

  type RawExam = {
    id: number;
    title?: string;
    start_time?: string;
    end_time?: string;
    [key: string]: unknown;
  };

  const data = await tcFetchJSON<{ exams?: RawExam[] }>(url);
  const exams = data?.exams;

  if (!exams || !Array.isArray(exams)) return [];

  return exams.map(
    (e): TCExam => ({
      id: e.id,
      title: e.title ?? '',
      start_time: e.start_time ?? '',
      end_time: e.end_time ?? '',
      ...e,
    }),
  );
}

/** 取得課程評分項目 */
export async function tcFetchScoreItems(courseId: number): Promise<TCScoreItem[]> {
  await ensureBackendSessionLoaded();
  if (shouldUseBackendSession()) {
    return await fetchTronClassBackend<TCScoreItem[]>('scoreItems', { courseId });
  }

  const url = `${TC_BASE}/api/courses/${courseId}/score-items`;

  type RawScoreItem = {
    id: number;
    name?: string;
    percentage?: number;
    group_id?: number | null;
    [key: string]: unknown;
  };

  const data = await tcFetchJSON<{ items?: RawScoreItem[] }>(url);
  const items = data?.items;

  if (!items || !Array.isArray(items)) return [];

  return items.map(
    (i): TCScoreItem => ({
      id: i.id,
      name: i.name ?? '',
      percentage: i.percentage ?? 0,
      group_id: i.group_id ?? null,
      ...i,
    }),
  );
}

/** 取得自評分數 */
export async function tcFetchSelfScore(courseId: number): Promise<TCSelfScore | null> {
  await ensureBackendSessionLoaded();
  if (shouldUseBackendSession()) {
    return await fetchTronClassBackend<TCSelfScore>('selfScore', { courseId });
  }

  // 注意：此 endpoint 用的是單數 "course" 而非複數 "courses"
  const url = `${TC_BASE}/api/course/${courseId}/student-self-score`;

  type RawSelfScore = {
    self_score?: {
      total_score?: number;
      raw_score?: number;
      exceptional_case?: unknown;
    };
    total_score?: number;
    raw_score?: number;
    exceptional_case?: unknown;
  };

  const data = await tcFetchJSON<RawSelfScore>(url);

  if (!data) return null;

  const score = data.self_score ?? data;

  return {
    total_score: score.total_score ?? 0,
    raw_score: score.raw_score ?? 0,
    exceptional_case: score.exceptional_case ?? null,
  };
}

/** 取得作業提交狀態 */
export async function tcFetchHomeworkStatus(courseId: number): Promise<TCHomeworkStatus | null> {
  await ensureBackendSessionLoaded();
  if (shouldUseBackendSession()) {
    return await fetchTronClassBackend<TCHomeworkStatus>('homeworkStatus', { courseId });
  }

  // 注意：此 endpoint 用的是單數 "course" 而非複數 "courses"
  const url = `${TC_BASE}/api/course/${courseId}/homework-student-status`;

  const data = await tcFetchJSON<TCHomeworkStatus>(url);
  return data ?? null;
}

/** 取得作業成績 */
export async function tcFetchHomeworkScores(courseId: number): Promise<TCActivity[]> {
  await ensureBackendSessionLoaded();
  if (shouldUseBackendSession()) {
    return await fetchTronClassBackend<TCActivity[]>('homeworkScores', { courseId });
  }

  // 注意：此 endpoint 用的是單數 "course" 而非複數 "courses"
  const url = `${TC_BASE}/api/course/${courseId}/homework-scores`;

  type RawHomeworkScore = {
    id: number;
    type?: string;
    title?: string;
    description?: string;
    start_time?: string;
    end_time?: string;
    score?: number;
    total_score?: number;
    status?: string;
    weight?: number;
    score_percentage?: number;
    published?: boolean;
    [key: string]: unknown;
  };

  const data = await tcFetchJSON<{ homework_activities?: RawHomeworkScore[] }>(url);
  const homeworks = data?.homework_activities;

  if (!homeworks || !Array.isArray(homeworks)) return [];

  return homeworks.map(
    (h): TCActivity => ({
      id: h.id,
      course_id: courseId,
      type: h.type ?? 'homework',
      title: h.title ?? '',
      description: h.description ?? null,
      start_time: h.start_time ?? null,
      end_time: h.end_time ?? null,
      score: h.score ?? null,
      total_score: h.total_score ?? null,
      status: h.status ?? 'pending',
      weight: h.weight ?? null,
      score_percentage: h.score_percentage ?? null,
      published: h.published ?? true,
    }),
  );
}

/** 取得課程作業列表（含提交狀態）
 *
 * 已對齊靜宜 TronClass 真實 schema（2026-05-13 抓取）：
 *   - `submitted: boolean` ← 直接這欄
 *   - `submitted_status: string`（空字串 / 'submitted' / ...）
 *   - `score_percentage: string`（'85.00'）
 *   - `score_published: boolean`
 *   - `deadline / end_time`
 *   - `is_closed / is_in_progress`
 *   - `uploads[]`
 */
export async function tcFetchHomeworkActivities(courseId: number): Promise<any[]> {
  await ensureBackendSessionLoaded();
  const seen = new Set<number>();
  const result: any[] = [];
  let page = 1;
  // 真實 schema：response 是 { homework_activities, total, page, page_size, ... }
  while (true) {
    const url = `${TC_BASE}/api/courses/${courseId}/homework-activities?page=${page}&page_size=50`;
    let data: { homework_activities?: any[]; total?: number } | null = null;
    try {
      data = await tcFetchJSON<{ homework_activities?: any[]; total?: number }>(url);
    } catch {
      break;
    }
    const list = data?.homework_activities ?? [];
    if (list.length === 0) break;
    for (const hw of list) {
      const id = Number(hw.id ?? 0);
      if (!id || seen.has(id)) continue;
      seen.add(id);
      const scorePct = parseFloat(hw.score_percentage ?? '0');
      result.push({
        ...hw,
        // 標準化欄位給 UI 用
        submitted: isHomeworkSubmitted(hw),
        graded: hw.score_published === true && Number.isFinite(scorePct) && scorePct > 0,
        student_score_percentage: scorePct,
        student_submitted_at: hw.updated_at ?? null,
        student_is_late: hw.is_closed === true && hw.submitted !== true,
        student_feedback: null, // 須呼 homework-activities/{id}/submissions 才有
      });
    }
    if (result.length >= (data?.total ?? 0)) break;
    page += 1;
    if (page > 20) break; // safety
  }
  return result;
}

/** 取得考試狀態 */
export async function tcFetchExamStatus(courseId: number): Promise<unknown | null> {
  await ensureBackendSessionLoaded();
  if (shouldUseBackendSession()) {
    return await fetchTronClassBackend('examStatus', { courseId });
  }

  // 注意：此 endpoint 用的是單數 "course" 而非複數 "courses"
  const url = `${TC_BASE}/api/course/${courseId}/exam-student-status`;

  const data = await tcFetchJSON(url);
  return data ?? null;
}

/** 取得公告 */
export async function tcFetchAnnouncements(): Promise<TCAnnouncementItem[]> {
  await ensureBackendSessionLoaded();
  if (shouldUseBackendSession()) {
    return await fetchTronClassBackend<TCAnnouncementItem[]>('announcements');
  }

  const url = `${TC_BASE}/api/announcement`;

  type RawAnnouncement = {
    id: number;
    title?: string;
    content?: string;
    created_at?: string;
    [key: string]: unknown;
  };

  const data = await tcFetchJSON<{ announcements?: RawAnnouncement[] }>(url);
  const announcements = data?.announcements;

  if (!announcements || !Array.isArray(announcements)) return [];

  return announcements.map(
    (a): TCAnnouncementItem => ({
      id: a.id,
      title: a.title ?? '',
      content: a.content ?? '',
      created_at: a.created_at,
      ...a,
    }),
  );
}

// ── 新增：詳細資料 fetch 函數 ────────────────────────────────

/** 取得單一活動詳情 */
export async function tcFetchActivityDetail(
  courseId: number,
  activityId: number,
): Promise<unknown | null> {
  await ensureBackendSessionLoaded();
  if (shouldUseBackendSession()) {
    return await fetchTronClassBackend('activityDetail', { courseId, activityId });
  }
  return await tcFetchJSON(`${TC_BASE}/api/courses/${courseId}/activities/${activityId}`);
}

/** 取得作業詳情 (含描述、附件、rubric、配分) */
export async function tcFetchHomeworkDetail(
  courseId: number,
  homeworkId: number,
): Promise<TCHomeworkDetail | null> {
  await ensureBackendSessionLoaded();
  if (shouldUseBackendSession()) {
    return await fetchTronClassBackend<TCHomeworkDetail>('homeworkDetail', {
      courseId,
      homeworkId,
    });
  }

  const data = await tcFetchJSON<Record<string, unknown>>(
    `${TC_BASE}/api/courses/${courseId}/homework-activities/${homeworkId}`,
  );
  if (!data) {
    // fallback
    const fb = await tcFetchJSON<Record<string, unknown>>(
      `${TC_BASE}/api/courses/${courseId}/activities/${homeworkId}`,
    );
    if (!fb) return null;
    return normalizeHomeworkDetail(fb, courseId);
  }
  return normalizeHomeworkDetail(data, courseId);
}

function normalizeHomeworkDetail(raw: Record<string, unknown>, courseId: number): TCHomeworkDetail {
  return {
    id: Number(raw.id) || 0,
    course_id: courseId,
    type: String(raw.type ?? 'homework'),
    title: String(raw.title ?? ''),
    description:
      readOptionalString(raw.description) ??
      readOptionalString((raw.data as Record<string, unknown>)?.description) ??
      null,
    start_time: readOptionalString(raw.start_time) ?? readOptionalString(raw.begin_date) ?? null,
    end_time: readOptionalString(raw.end_time) ?? readOptionalString(raw.end_date) ?? null,
    score: typeof raw.score === 'number' ? raw.score : null,
    total_score: typeof raw.total_score === 'number' ? raw.total_score : null,
    status: String(raw.status ?? 'pending'),
    weight: typeof raw.weight === 'number' ? raw.weight : null,
    allow_late: Boolean(raw.allow_late ?? raw.allow_late_submission ?? false),
    late_penalty_percent:
      typeof raw.late_penalty_percent === 'number' ? raw.late_penalty_percent : null,
    attachments: normalizeAttachments(raw.attachments ?? raw.files ?? raw.resources),
    rubric: raw.rubric ? (raw.rubric as TCRubric) : null,
    submission_type:
      readOptionalString(raw.submission_type) ?? readOptionalString(raw.submit_type) ?? null,
    max_submissions: typeof raw.max_submissions === 'number' ? raw.max_submissions : null,
    ...raw,
  };
}

function normalizeAttachments(raw: unknown): TCAttachment[] {
  if (!Array.isArray(raw)) return [];
  return raw.map((a: Record<string, unknown>) => ({
    id: Number(a.id ?? 0),
    name: String(a.name ?? a.file_name ?? a.title ?? ''),
    url: String(a.url ?? a.download_url ?? a.file_url ?? ''),
    size:
      typeof a.size === 'number' ? a.size : typeof a.file_size === 'number' ? a.file_size : null,
    mime_type: readOptionalString(a.mime_type) ?? readOptionalString(a.content_type) ?? null,
    ...a,
  }));
}

/** 取得作業提交記錄 (自己的) */
export async function tcFetchHomeworkSubmissions(
  courseId: number,
  homeworkId: number,
): Promise<TCHomeworkSubmission[]> {
  await ensureBackendSessionLoaded();
  if (shouldUseBackendSession()) {
    return await fetchTronClassBackend<TCHomeworkSubmission[]>('homeworkSubmissions', {
      courseId,
      homeworkId,
    });
  }

  const endpoints = [
    `${TC_BASE}/api/courses/${courseId}/homework-activities/${homeworkId}/student-submissions`,
    `${TC_BASE}/api/courses/${courseId}/homework-activities/${homeworkId}/submissions`,
    `${TC_BASE}/api/courses/${courseId}/activities/${homeworkId}/student-submissions`,
  ];

  for (const url of endpoints) {
    const data = await tcFetchJSON<Record<string, unknown>>(url);
    if (data) {
      const items = (data.submissions ??
        data.student_submissions ??
        (Array.isArray(data) ? data : null)) as Record<string, unknown>[] | null;
      if (items && Array.isArray(items)) {
        return items.map(
          (s): TCHomeworkSubmission => ({
            id: Number(s.id ?? 0),
            homework_id: homeworkId,
            student_id: Number(s.student_id ?? s.user_id ?? 0),
            submitted_at:
              readOptionalString(s.submitted_at) ?? readOptionalString(s.created_at) ?? null,
            status: String(s.status ?? 'submitted'),
            score: typeof s.score === 'number' ? s.score : null,
            total_score: typeof s.total_score === 'number' ? s.total_score : null,
            feedback: readOptionalString(s.feedback) ?? readOptionalString(s.comment) ?? null,
            attachments: normalizeAttachments(s.attachments ?? s.files),
            is_late: Boolean(s.is_late ?? s.late ?? false),
            graded_at: readOptionalString(s.graded_at) ?? null,
            ...s,
          }),
        );
      }
    }
  }
  return [];
}

/** 取得考試詳情 */
export async function tcFetchExamDetail(
  courseId: number,
  examId: number,
): Promise<TCExamDetail | null> {
  await ensureBackendSessionLoaded();
  if (shouldUseBackendSession()) {
    return await fetchTronClassBackend<TCExamDetail>('examDetail', { courseId, examId });
  }

  const data = await tcFetchJSON<Record<string, unknown>>(
    `${TC_BASE}/api/courses/${courseId}/exams/${examId}`,
  );
  if (!data) return null;

  return {
    id: Number(data.id ?? 0),
    course_id: courseId,
    title: String(data.title ?? ''),
    description: readOptionalString(data.description) ?? null,
    start_time: String(data.start_time ?? ''),
    end_time: String(data.end_time ?? ''),
    duration_minutes:
      typeof data.duration === 'number'
        ? data.duration
        : typeof data.duration_minutes === 'number'
          ? data.duration_minutes
          : null,
    question_count:
      typeof data.question_count === 'number'
        ? data.question_count
        : typeof data.total_questions === 'number'
          ? data.total_questions
          : null,
    total_score: typeof data.total_score === 'number' ? data.total_score : null,
    max_attempts:
      typeof data.max_attempts === 'number'
        ? data.max_attempts
        : typeof data.attempt_count === 'number'
          ? data.attempt_count
          : null,
    show_answers: Boolean(data.show_answers ?? data.show_answer ?? false),
    attempted: Boolean(data.attempted ?? data.has_attempted ?? false),
    ...data,
  };
}

/** 取得考試作答記錄 */
export async function tcFetchExamAttempts(
  courseId: number,
  examId: number,
): Promise<TCExamAttempt[]> {
  await ensureBackendSessionLoaded();
  if (shouldUseBackendSession()) {
    return await fetchTronClassBackend<TCExamAttempt[]>('examAttempts', { courseId, examId });
  }

  const endpoints = [
    `${TC_BASE}/api/courses/${courseId}/exams/${examId}/student-submissions`,
    `${TC_BASE}/api/courses/${courseId}/exams/${examId}/submissions`,
    `${TC_BASE}/api/courses/${courseId}/exams/${examId}/attempts`,
  ];

  for (const url of endpoints) {
    const data = await tcFetchJSON<Record<string, unknown>>(url);
    if (data) {
      const items = (data.submissions ??
        data.attempts ??
        data.student_submissions ??
        (Array.isArray(data) ? data : null)) as Record<string, unknown>[] | null;
      if (items && Array.isArray(items)) {
        return items.map(
          (a): TCExamAttempt => ({
            id: Number(a.id ?? 0),
            exam_id: examId,
            student_id: Number(a.student_id ?? a.user_id ?? 0),
            started_at:
              readOptionalString(a.started_at) ?? readOptionalString(a.start_time) ?? null,
            submitted_at:
              readOptionalString(a.submitted_at) ?? readOptionalString(a.end_time) ?? null,
            score: typeof a.score === 'number' ? a.score : null,
            total_score: typeof a.total_score === 'number' ? a.total_score : null,
            status: String(a.status ?? 'submitted'),
            answers: Array.isArray(a.answers) ? (a.answers as TCExamAttempt['answers']) : null,
            ...a,
          }),
        );
      }
    }
  }
  return [];
}

/** 取得課程討論區列表 */
export async function tcFetchDiscussions(courseId: number): Promise<TCDiscussion[]> {
  await ensureBackendSessionLoaded();
  if (shouldUseBackendSession()) {
    return await fetchTronClassBackend<TCDiscussion[]>('discussions', { courseId });
  }

  const endpoints = [
    `${TC_BASE}/api/courses/${courseId}/discussions`,
    `${TC_BASE}/api/courses/${courseId}/forums`,
  ];

  for (const url of endpoints) {
    const data = await tcFetchJSON<Record<string, unknown>>(url);
    if (data) {
      const items = (data.discussions ?? data.forums ?? (Array.isArray(data) ? data : null)) as
        | Record<string, unknown>[]
        | null;
      if (items && Array.isArray(items)) {
        return items.map(
          (d): TCDiscussion => ({
            id: Number(d.id ?? 0),
            course_id: courseId,
            title: String(d.title ?? d.name ?? ''),
            description: readOptionalString(d.description) ?? null,
            post_count: Number(d.post_count ?? d.reply_count ?? 0),
            created_at: readOptionalString(d.created_at) ?? null,
            last_post_at:
              readOptionalString(d.last_post_at) ?? readOptionalString(d.updated_at) ?? null,
            is_locked: Boolean(d.is_locked ?? d.locked ?? false),
            ...d,
          }),
        );
      }
    }
  }
  return [];
}

/** 取得討論區貼文 */
export async function tcFetchDiscussionPosts(
  courseId: number,
  discussionId: number,
): Promise<TCDiscussionPost[]> {
  await ensureBackendSessionLoaded();
  if (shouldUseBackendSession()) {
    return await fetchTronClassBackend<TCDiscussionPost[]>('discussionPosts', {
      courseId,
      discussionId,
    });
  }

  const endpoints = [
    `${TC_BASE}/api/courses/${courseId}/discussions/${discussionId}/posts`,
    `${TC_BASE}/api/courses/${courseId}/forums/${discussionId}/posts`,
  ];

  for (const url of endpoints) {
    const data = await tcFetchJSON<Record<string, unknown>>(url);
    if (data) {
      const items = (data.posts ?? data.replies ?? (Array.isArray(data) ? data : null)) as
        | Record<string, unknown>[]
        | null;
      if (items && Array.isArray(items)) {
        return items.map(
          (p): TCDiscussionPost => ({
            id: Number(p.id ?? 0),
            discussion_id: discussionId,
            author_id: Number(p.author_id ?? p.user_id ?? p.creator_id ?? 0),
            author_name:
              readOptionalString(p.author_name) ??
              readOptionalString(p.user_name) ??
              readOptionalString(p.creator_name) ??
              null,
            content: String(p.content ?? p.body ?? p.text ?? ''),
            created_at: String(p.created_at ?? ''),
            updated_at: readOptionalString(p.updated_at) ?? null,
            parent_id: typeof p.parent_id === 'number' ? p.parent_id : null,
            likes_count: Number(p.likes_count ?? p.like_count ?? 0),
            attachments: normalizeAttachments(p.attachments ?? p.files),
            ...p,
          }),
        );
      }
    }
  }
  return [];
}

/** 取得課程公告 (課程級別) */
export async function tcFetchCourseAnnouncements(courseId: number): Promise<TCAnnouncementItem[]> {
  await ensureBackendSessionLoaded();
  if (shouldUseBackendSession()) {
    return await fetchTronClassBackend<TCAnnouncementItem[]>('courseAnnouncements', { courseId });
  }

  const endpoints = [
    `${TC_BASE}/api/courses/${courseId}/announcements`,
    `${TC_BASE}/api/courses/${courseId}/notifications`,
  ];

  for (const url of endpoints) {
    const data = await tcFetchJSON<Record<string, unknown>>(url);
    if (data) {
      const items = (data.announcements ??
        data.notifications ??
        (Array.isArray(data) ? data : null)) as Record<string, unknown>[] | null;
      if (items && Array.isArray(items)) {
        return items.map(
          (a): TCAnnouncementItem => ({
            id: Number(a.id ?? 0),
            title: String(a.title ?? ''),
            content: String(a.content ?? a.body ?? ''),
            created_at: readOptionalString(a.created_at) ?? undefined,
            ...a,
          }),
        );
      }
    }
  }
  return [];
}

/** 取得課程教材/資源 */
export async function tcFetchMaterials(courseId: number): Promise<TCMaterial[]> {
  await ensureBackendSessionLoaded();
  if (shouldUseBackendSession()) {
    return await fetchTronClassBackend<TCMaterial[]>('materials', { courseId });
  }

  const endpoints = [
    `${TC_BASE}/api/courses/${courseId}/resources`,
    `${TC_BASE}/api/courses/${courseId}/materials`,
  ];

  for (const url of endpoints) {
    const data = await tcFetchJSON<Record<string, unknown>>(url);
    if (data) {
      const items = (data.resources ?? data.materials ?? (Array.isArray(data) ? data : null)) as
        | Record<string, unknown>[]
        | null;
      if (items && Array.isArray(items)) {
        return items.map(
          (m): TCMaterial => ({
            id: Number(m.id ?? 0),
            course_id: courseId,
            title: String(m.title ?? m.name ?? ''),
            type: String(m.type ?? m.resource_type ?? 'file'),
            url: readOptionalString(m.url) ?? readOptionalString(m.download_url) ?? null,
            file_name: readOptionalString(m.file_name) ?? readOptionalString(m.name) ?? null,
            file_size:
              typeof m.file_size === 'number'
                ? m.file_size
                : typeof m.size === 'number'
                  ? m.size
                  : null,
            mime_type:
              readOptionalString(m.mime_type) ?? readOptionalString(m.content_type) ?? null,
            description: readOptionalString(m.description) ?? null,
            module_id: typeof m.module_id === 'number' ? m.module_id : null,
            created_at: readOptionalString(m.created_at) ?? null,
            ...m,
          }),
        );
      }
    }
  }
  return [];
}

/** 取得成績明細 */
export async function tcFetchGradeDetails(courseId: number): Promise<TCGradeDetail | null> {
  await ensureBackendSessionLoaded();
  if (shouldUseBackendSession()) {
    return await fetchTronClassBackend<TCGradeDetail>('gradeDetails', { courseId });
  }

  // 嘗試 gradebook / grade-items
  const endpoints = [
    `${TC_BASE}/api/courses/${courseId}/gradebook`,
    `${TC_BASE}/api/courses/${courseId}/grade-items`,
  ];

  for (const url of endpoints) {
    const data = await tcFetchJSON<Record<string, unknown>>(url);
    if (data) return data as unknown as TCGradeDetail;
  }

  // Fallback: 組合 score-items + self-score
  const scoreItems = await tcFetchScoreItems(courseId);
  const selfScore = await tcFetchSelfScore(courseId);
  return {
    score_items: scoreItems,
    self_score: selfScore,
    item_scores: null,
    source: 'combined',
  };
}

/** 取得課程成員 */
export async function tcFetchCourseMembers(courseId: number): Promise<TCCourseMember[]> {
  await ensureBackendSessionLoaded();
  if (shouldUseBackendSession()) {
    return await fetchTronClassBackend<TCCourseMember[]>('courseMembers', { courseId });
  }

  const data = await tcFetchJSON<Record<string, unknown>>(
    `${TC_BASE}/api/courses/${courseId}/members?page=1&page_size=200`,
  );
  const members = (data?.members ?? (Array.isArray(data) ? data : null)) as
    | Record<string, unknown>[]
    | null;
  if (!members) return [];

  return members.map(
    (m): TCCourseMember => ({
      id: Number(m.id ?? 0),
      name: String(m.name ?? m.display_name ?? ''),
      role: String(m.role ?? 'student'),
      avatar_url: readOptionalString(m.avatar_url) ?? readOptionalString(m.avatar_big_url) ?? null,
      ...m,
    }),
  );
}

/** 取得學習活動 (含進度追蹤) */
export async function tcFetchLearningActivities(courseId: number): Promise<TCActivity[]> {
  await ensureBackendSessionLoaded();
  if (shouldUseBackendSession()) {
    return await fetchTronClassBackend<TCActivity[]>('learningActivities', { courseId });
  }

  const data = await tcFetchJSON<Record<string, unknown>>(
    `${TC_BASE}/api/courses/${courseId}/learning-activities`,
  );
  const items = (data?.learning_activities ??
    data?.activities ??
    (Array.isArray(data) ? data : null)) as Record<string, unknown>[] | null;
  if (!items) return [];

  return items.map(
    (a): TCActivity => ({
      id: Number(a.id ?? 0),
      course_id: courseId,
      type: String(a.type ?? 'material'),
      title: String(a.title ?? ''),
      description: readOptionalString(a.description) ?? null,
      start_time: readOptionalString(a.start_time) ?? null,
      end_time: readOptionalString(a.end_time) ?? null,
      score: typeof a.score === 'number' ? a.score : null,
      total_score: typeof a.total_score === 'number' ? a.total_score : null,
      status: String(a.status ?? 'pending'),
      weight: typeof a.weight === 'number' ? a.weight : null,
      score_percentage: typeof a.score_percentage === 'number' ? a.score_percentage : null,
      published: Boolean(a.published ?? true),
    }),
  );
}

/** 取得教學大綱 */
export async function tcFetchSyllabus(courseId: number): Promise<unknown | null> {
  await ensureBackendSessionLoaded();
  if (shouldUseBackendSession()) {
    return await fetchTronClassBackend('syllabus', { courseId });
  }

  const endpoints = [
    `${TC_BASE}/api/courses/${courseId}/syllabus`,
    `${TC_BASE}/api/courses/${courseId}/outline`,
  ];

  for (const url of endpoints) {
    const data = await tcFetchJSON(url);
    if (data) return data;
  }
  return null;
}

/** 一次取得課程所有詳細資料 (聚合端點) */
export async function tcFetchCourseFullData(courseId: number): Promise<TCCourseFullData> {
  await ensureBackendSessionLoaded();
  if (shouldUseBackendSession()) {
    return await fetchTronClassBackend<TCCourseFullData>('courseFullData', { courseId });
  }

  // 平行呼叫所有端點
  const [
    courseDetail,
    activities,
    modules,
    exams,
    scoreItems,
    selfScore,
    homeworkStatus,
    homeworkScores,
    examStatus,
    courseAnnouncements,
    materials,
    discussions,
    gradeDetails,
    learningActivities,
  ] = await Promise.all([
    tcFetchCourseDetail(courseId).catch(() => null),
    tcFetchActivities(courseId).catch(() => []),
    tcFetchModules(courseId).catch(() => []),
    tcFetchExams(courseId).catch(() => []),
    tcFetchScoreItems(courseId).catch(() => []),
    tcFetchSelfScore(courseId).catch(() => null),
    tcFetchHomeworkStatus(courseId).catch(() => null),
    tcFetchHomeworkScores(courseId).catch(() => []),
    tcFetchExamStatus(courseId).catch(() => null),
    tcFetchCourseAnnouncements(courseId).catch(() => []),
    tcFetchMaterials(courseId).catch(() => []),
    tcFetchDiscussions(courseId).catch(() => []),
    tcFetchGradeDetails(courseId).catch(() => null),
    tcFetchLearningActivities(courseId).catch(() => []),
  ]);

  return {
    courseDetail,
    activities,
    modules,
    exams,
    scoreItems,
    selfScore,
    homeworkStatus,
    homeworkScores,
    examStatus,
    courseAnnouncements,
    materials,
    discussions,
    gradeDetails,
    learningActivities,
  };
}

// ── 新增：課程內容頁專用 API ───────────────────────────────────

/** 課程活動（含 uploads 檔案資訊） */
export type TCCourseActivity = {
  id: number;
  title: string;
  type: string; // "material" | "exam" | ...
  module_id: number;
  start_time: string | null;
  end_time: string | null;
  uploads: Array<{
    id: number;
    name: string;
    key: string;
    type: string;
    size: number;
    allow_download: boolean;
  }>;
};

/** 考試提交（含學生分數） */
export type TCExamSubmission = {
  exam_score: number | null;
  exam_final_score: number | null;
  exam_score_rule: string;
  submissions: Array<{
    id: number;
    exam_id: number;
    score: string;
    created_at: string;
    submitted_at: string;
    submit_method: string;
  }>;
};

/** 考試基本資訊 */
export type TCExamInfo = {
  id: number;
  title: string;
  type: string;
  module_id: number;
  start_time: string | null;
  end_time: string | null;
  total_score: number | null;
  submit_times: number;
  submitted_times: number;
  is_closed: boolean;
  score_percentage: string;
};

/** 取得課程教材活動列表（含 uploads）
 *
 * 修正：TronClass 教材有多種 type（material / video / online_video / audio / web_link / page / courseware_activity），
 * 不能只抓 `courseware_activity` 一種。改成抓全部 activities 再過濾「非作業非考試」。
 */
export async function tcFetchCourseActivities(courseId: number): Promise<TCCourseActivity[]> {
  const revision = _tcBackendSessionRevision;
  const assertCurrentSession = () => {
    if (revision !== _tcBackendSessionRevision) throw new TCSessionChangedError();
  };
  // 抓全部 activities（不加 type filter）
  const urls = [
    `${TC_BASE}/api/courses/${courseId}/activities`,
    `${TC_BASE}/api/courses/${courseId}/activities?sub_course_id=0`,
  ];

  const allActivities: Record<string, unknown>[] = [];
  const seen = new Set<number>();

  for (const url of urls) {
    assertCurrentSession();
    const data = await tcFetchJSON<{ activities?: Record<string, unknown>[] }>(url);
    assertCurrentSession();
    if (!data?.activities) continue;
    for (const a of data.activities) {
      const id = Number(a.id ?? 0);
      if (id && !seen.has(id)) {
        seen.add(id);
        allActivities.push(a);
      }
    }
  }

  // 同時抓 courseware_activity（有些回應只在這支才有 uploads）
  const cwData = await tcFetchJSON<{ activities?: Record<string, unknown>[] }>(
    `${TC_BASE}/api/courses/${courseId}/activities?type=courseware_activity`,
  );
  assertCurrentSession();
  if (cwData?.activities) {
    for (const a of cwData.activities) {
      const id = Number(a.id ?? 0);
      if (id && !seen.has(id)) {
        seen.add(id);
        allActivities.push(a);
      }
    }
  }

  assertCurrentSession();
  return allActivities
    .filter((a) => isMaterialActivityType(a.type))
    .map(
      (a): TCCourseActivity => ({
        id: Number(a.id ?? 0),
        title: String(a.title ?? a.name ?? ''),
        type: String(a.type ?? 'material'),
        module_id: Number(a.module_id ?? a.parent_id ?? 0),
        start_time: readOptionalString(a.start_time) ?? null,
        end_time: readOptionalString(a.end_time) ?? null,
        uploads: Array.isArray(a.uploads)
          ? (a.uploads as Record<string, unknown>[]).map((u) => ({
              id: Number(u.id ?? 0),
              name: String(u.name ?? ''),
              key: String(u.key ?? u.file_key ?? ''),
              type: String(u.type ?? u.mime_type ?? ''),
              size: Number(u.size ?? 0),
              allow_download: isMobileUploadDownloadable(u),
            }))
          : Array.isArray(a.attachments)
          ? (a.attachments as Record<string, unknown>[]).map((u) => ({
              id: Number(u.id ?? 0),
              name: String(u.name ?? u.filename ?? ''),
              key: String(u.key ?? u.upload_id ?? ''),
              type: String(u.type ?? u.mime_type ?? ''),
              size: Number(u.size ?? 0),
              allow_download: isMobileUploadDownloadable(u),
            }))
          : [],
      }),
    );
}

/** 取得課程考試列表 — 用 /api/courses/{id}/exams
 *
 * 真實 schema（2026-05-13 驗證）：
 *   - `exam_submissions: number[]` ← 學生已提交的 submission IDs；length > 0 = 已交
 *   - `submit_times: number`（已交次數）
 *   - `score_rule: 'highest' | 'latest'`
 *   - `score_type: 'percentage' | 'point'`
 *   - `score_percentage: string`（'85.00'，課程整體 weight）
 *   - `is_practice_mode: boolean`（true = 練習；false = 正式考試）
 *   - `is_closed / is_in_progress / is_started`
 *   - `module_id / end_time / start_time / publish_time`
 */
export async function tcFetchCourseExams(courseId: number): Promise<TCExamInfo[]> {
  const url = `${TC_BASE}/api/courses/${courseId}/exams`;
  const data = await tcFetchJSON<{ exams?: Record<string, unknown>[] }>(url);
  if (!data?.exams) return [];

  return data.exams.map((e): TCExamInfo => {
    const examSubmissions = Array.isArray(e.exam_submissions) ? e.exam_submissions : [];
    return {
      id: Number(e.id ?? 0),
      title: String(e.title ?? ''),
      // type 在 TronClass 回應裡是 'exam'（包含小考考試）— 用 is_practice_mode 區分
      type: e.is_practice_mode === true ? 'quiz' : 'exam',
      module_id: Number(e.module_id ?? 0),
      start_time: readOptionalString(e.start_time) ?? null,
      end_time: readOptionalString(e.end_time) ?? null,
      total_score: typeof e.total_score === 'number' ? e.total_score : null,
      submit_times: Number(e.submit_times ?? 0),
      // 已交 = exam_submissions 陣列有值，或 submit_times > 0
      submitted_times:
        examSubmissions.length > 0
          ? examSubmissions.length
          : Number(e.submit_times ?? 0),
      is_closed: e.is_closed === true,
      score_percentage: String(e.score_percentage ?? '0'),
    };
  });
}

/** 取得學生考試提交分數 — 用 /api/exams/{id}/submissions */
export async function tcFetchExamSubmissions(examId: number): Promise<TCExamSubmission | null> {
  const url = `${TC_BASE}/api/exams/${examId}/submissions`;
  const data = await tcFetchJSON<Record<string, unknown>>(url);
  if (!data) return null;

  return {
    exam_score: typeof data.exam_score === 'number' ? data.exam_score : null,
    exam_final_score: typeof data.exam_final_score === 'number' ? data.exam_final_score : null,
    exam_score_rule: String(data.exam_score_rule ?? 'highest'),
    submissions: Array.isArray(data.submissions)
      ? (data.submissions as Record<string, unknown>[]).map((s) => ({
          id: Number(s.id ?? 0),
          exam_id: Number(s.exam_id ?? 0),
          score: String(s.score ?? '0'),
          created_at: String(s.created_at ?? ''),
          submitted_at: String(s.submitted_at ?? ''),
          submit_method: String(s.submit_method ?? ''),
        }))
      : [],
  };
}

// ─────────────────────────────────────────────────────────
// Write endpoints — 寫入 TronClass（學生發討論 / 繳作業 / 答問卷 / 同儕互評）
// ─────────────────────────────────────────────────────────

export type TCWriteResult = {
  success: boolean;
  id?: number | string;
  error?: string;
};

/** 在課程討論區建立新討論串 */
export async function tcPostDiscussion(
  courseId: number,
  input: { title: string; content?: string },
): Promise<TCWriteResult> {
  if (!isTronClassDataFetchEnabled()) {
    return { success: false, error: TRONCLASS_DATA_DISABLED_MESSAGE };
  }
  await ensureBackendSessionLoaded();
  if (shouldUseBackendSession()) {
    return await fetchTronClassBackend<TCWriteResult>('postDiscussion', { courseId, input });
  }
  const endpoints = [
    `${TC_BASE}/api/courses/${courseId}/discussions`,
    `${TC_BASE}/api/courses/${courseId}/forums`,
  ];
  for (const url of endpoints) {
    try {
      const res = await fetch(url, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: input.title, content: input.content ?? '' }),
      });
      if (res.ok) {
        const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
        return { success: true, id: (data.id as number | string | undefined) };
      }
    } catch {
      /* try next endpoint */
    }
  }
  return { success: false, error: '無法建立討論（連線或權限失敗）' };
}

/** 在討論串底下回覆 */
export async function tcPostDiscussionReply(
  courseId: number,
  discussionId: number,
  content: string,
): Promise<TCWriteResult> {
  if (!isTronClassDataFetchEnabled()) {
    return { success: false, error: TRONCLASS_DATA_DISABLED_MESSAGE };
  }
  await ensureBackendSessionLoaded();
  if (shouldUseBackendSession()) {
    return await fetchTronClassBackend<TCWriteResult>('postDiscussionReply', {
      courseId,
      discussionId,
      content,
    });
  }
  const endpoints = [
    `${TC_BASE}/api/courses/${courseId}/discussions/${discussionId}/posts`,
    `${TC_BASE}/api/courses/${courseId}/forums/${discussionId}/posts`,
  ];
  for (const url of endpoints) {
    try {
      const res = await fetch(url, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ content }),
      });
      if (res.ok) {
        const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
        return { success: true, id: (data.id as number | string | undefined) };
      }
    } catch {
      /* try next */
    }
  }
  return { success: false, error: '回覆失敗' };
}

/** 繳交作業 */
export async function tcSubmitHomework(
  courseId: number,
  hwId: number,
  input: {
    content?: string;
    /** 附件 URI 列表，會分別上傳 */
    attachments?: Array<{ uri: string; name: string; type?: string }>;
  },
): Promise<TCWriteResult> {
  if (!isTronClassDataFetchEnabled()) {
    return { success: false, error: TRONCLASS_DATA_DISABLED_MESSAGE };
  }
  await ensureBackendSessionLoaded();
  if (shouldUseBackendSession()) {
    return await fetchTronClassBackend<TCWriteResult>('submitHomework', {
      courseId,
      hwId,
      input,
    });
  }
  try {
    // 1. 先把附件上傳（multipart）
    const uploadedKeys: string[] = [];
    for (const att of input.attachments ?? []) {
      const form = new FormData();
      form.append('file', {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        uri: att.uri,
        name: att.name,
        type: att.type ?? 'application/octet-stream',
      } as any);
      const upRes = await fetch(`${TC_BASE}/api/uploads`, {
        method: 'POST',
        credentials: 'include',
        body: form as unknown as BodyInit,
      });
      if (upRes.ok) {
        const upData = (await upRes.json().catch(() => ({}))) as Record<string, unknown>;
        const key = String(upData.key ?? upData.id ?? '');
        if (key) uploadedKeys.push(key);
      }
    }
    // 2. 建立繳交紀錄
    const res = await fetch(
      `${TC_BASE}/api/courses/${courseId}/homework/${hwId}/submissions`,
      {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          content: input.content ?? '',
          upload_keys: uploadedKeys,
        }),
      },
    );
    if (res.ok) {
      const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      return { success: true, id: (data.id as number | string | undefined) };
    }
    return { success: false, error: `送出失敗 (${res.status})` };
  } catch (e) {
    return { success: false, error: String((e as Error)?.message ?? e) };
  }
}

/** 取得課程問卷列表（TronClass survey endpoint，可能未公開；回傳空陣列代表沒有） */
export async function tcFetchSurveys(courseId: number): Promise<
  Array<{ id: number; title: string; questions: unknown[] }>
> {
  await ensureBackendSessionLoaded();
  if (shouldUseBackendSession()) {
    return await fetchTronClassBackend('surveys', { courseId });
  }
  const endpoints = [
    `${TC_BASE}/api/courses/${courseId}/surveys`,
    `${TC_BASE}/api/courses/${courseId}/questionnaires`,
  ];
  for (const url of endpoints) {
    const data = await tcFetchJSON<Record<string, unknown>>(url);
    if (data) {
      const items = (data.surveys ?? data.questionnaires ?? (Array.isArray(data) ? data : null)) as
        | Record<string, unknown>[]
        | null;
      if (Array.isArray(items)) {
        return items.map((s) => ({
          id: Number(s.id ?? 0),
          title: String(s.title ?? s.name ?? ''),
          questions: Array.isArray(s.questions) ? (s.questions as unknown[]) : [],
        }));
      }
    }
  }
  return [];
}

/** 送出問卷答案 */
export async function tcSubmitSurvey(
  courseId: number,
  surveyId: number,
  answers: Record<string, unknown>,
): Promise<TCWriteResult> {
  if (!isTronClassDataFetchEnabled()) {
    return { success: false, error: TRONCLASS_DATA_DISABLED_MESSAGE };
  }
  await ensureBackendSessionLoaded();
  if (shouldUseBackendSession()) {
    return await fetchTronClassBackend<TCWriteResult>('submitSurvey', {
      courseId,
      surveyId,
      answers,
    });
  }
  try {
    const res = await fetch(
      `${TC_BASE}/api/courses/${courseId}/surveys/${surveyId}/responses`,
      {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ answers }),
      },
    );
    return { success: res.ok };
  } catch (e) {
    return { success: false, error: String((e as Error)?.message ?? e) };
  }
}

/** 取得同儕互評任務 */
export async function tcFetchPeerReviews(courseId: number): Promise<
  Array<{
    id: number;
    assignment_title: string;
    target_submission_id: number;
    target_anonymous_name: string;
    rubric: unknown;
    submitted: boolean;
  }>
> {
  await ensureBackendSessionLoaded();
  if (shouldUseBackendSession()) {
    return await fetchTronClassBackend('peerReviews', { courseId });
  }
  const data = await tcFetchJSON<Record<string, unknown>>(
    `${TC_BASE}/api/courses/${courseId}/peer_reviews`,
  );
  const items = (data?.reviews ?? data?.assignments ?? (Array.isArray(data) ? data : null)) as
    | Record<string, unknown>[]
    | null;
  if (!Array.isArray(items)) return [];
  return items.map((r) => ({
    id: Number(r.id ?? 0),
    assignment_title: String(r.assignment_title ?? r.title ?? ''),
    target_submission_id: Number(r.target_submission_id ?? r.submission_id ?? 0),
    target_anonymous_name: String(r.anonymous_name ?? '匿名同學'),
    rubric: r.rubric ?? null,
    submitted: Boolean(r.submitted ?? false),
  }));
}

/** 送出同儕互評 */
export async function tcSubmitPeerReview(
  courseId: number,
  reviewId: number,
  payload: {
    scores: Record<string, string>;
    comments?: Record<string, string>;
    overallFeedback?: string;
    totalScore?: number;
  },
): Promise<TCWriteResult> {
  if (!isTronClassDataFetchEnabled()) {
    return { success: false, error: TRONCLASS_DATA_DISABLED_MESSAGE };
  }
  await ensureBackendSessionLoaded();
  if (shouldUseBackendSession()) {
    return await fetchTronClassBackend<TCWriteResult>('submitPeerReview', {
      courseId,
      reviewId,
      payload,
    });
  }
  try {
    const res = await fetch(
      `${TC_BASE}/api/courses/${courseId}/peer_reviews/${reviewId}/submissions`,
      {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      },
    );
    return { success: res.ok };
  } catch (e) {
    return { success: false, error: String((e as Error)?.message ?? e) };
  }
}

/** 構建教材檔案的下載/檢視 URL */
export function tcBuildFileViewUrl(courseId: number, activityId: number): string {
  return `${TC_BASE}/course/${courseId}/content#/activity/${activityId}`;
}

/** 構建教材檔案直接下載 URL（用 upload key）*/
export function tcBuildFileDownloadUrl(uploadKey: string): string {
  return `${TC_BASE}/api/uploads/${uploadKey}/blob`;
}

export { tcBuildExamViewUrl, tcBuildScoreUrl } from '@campus/shared/src/tronClassCourseLinks';
