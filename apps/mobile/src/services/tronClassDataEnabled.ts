/**
 * The release student workspace uses the nuni API. Legacy school clients require
 * an explicit build-time opt-in. An explicit offline build disables both paths.
 *
 * - `app.config.ts` 注入 `extra.tronClassDataEnabled` / `extra.tronClassWorkspaceEnabled`
 *   （來自 `EXPO_PUBLIC_TRONCLASS_DATA_ENABLED`，僅在明確為 true 時開啟，預設 false）
 * - student-workspace 也可在執行期依 sign-in-options.tronClassWorkspace 開啟
 * - `tronClassClient` / `studentIdAuth` / `puDataCache.ensureTronClassSession` 統一讀此旗標
 */
import Constants from 'expo-constants';

export const TRONCLASS_DATA_DISABLED_MESSAGE = '目前已停用 LMS（TronClass）連線';

export type TronClassAccessScope = 'legacy' | 'student-workspace';

let serverStudentWorkspace: boolean | null = null;

export function setTronClassWorkspaceServerEnabled(enabled: boolean | null) {
  serverStudentWorkspace = enabled === true ? true : enabled === false ? false : null;
}

export function isTronClassWorkspaceServerEnabled(): boolean {
  return serverStudentWorkspace === true;
}

export function isTronClassDataFetchEnabled(scope: TronClassAccessScope = 'legacy'): boolean {
  const extra = (Constants.expoConfig?.extra ?? {}) as Record<string, unknown>;
  return extra.tronClassDataEnabled === true ||
    (scope === 'student-workspace' && extra.tronClassWorkspaceEnabled === true) ||
    (scope === 'student-workspace' && serverStudentWorkspace === true);
}

const TRONCLASS_PU_HOST = 'tronclass.pu.edu.tw';

/** 判斷連結是否為靜宜 TronClass（玩課雲）站台，用於 WebView／系統瀏覽器與 API 同一套開關。 */
export function isTronClassPuHostedUrl(rawUrl: string | null | undefined): boolean {
  if (rawUrl == null || typeof rawUrl !== 'string') return false;
  return rawUrl.toLowerCase().includes(TRONCLASS_PU_HOST);
}

const TRONCLASS_BACKEND_MUTATIONS = new Set([
  'postDiscussion',
  'postDiscussionReply',
  'submitHomework',
  'submitSurvey',
  'submitPeerReview',
]);

export function isTronClassBackendMutation(dataType: string): boolean {
  return TRONCLASS_BACKEND_MUTATIONS.has(dataType);
}

/**
 * `puFetchTronClassData` read 型別在停用時回傳的安全空值（與各 screen 的 nullable／[] 慣例對齊）。
 */
export function tronClassBackendReadWhenDisabled(dataType: string): unknown {
  switch (dataType) {
    case 'profile':
    case 'courseDetail':
    case 'selfScore':
    case 'homeworkStatus':
    case 'examStatus':
    case 'activityDetail':
    case 'homeworkDetail':
    case 'examDetail':
    case 'gradeDetails':
    case 'syllabus':
      return null;
    case 'courses':
    case 'activities':
    case 'modules':
    case 'attendance':
    case 'todos':
    case 'exams':
    case 'scoreItems':
    case 'homeworkScores':
    case 'announcements':
    case 'homeworkSubmissions':
    case 'examAttempts':
    case 'discussions':
    case 'discussionPosts':
    case 'courseAnnouncements':
    case 'materials':
    case 'courseMembers':
    case 'learningActivities':
    case 'surveys':
    case 'peerReviews':
      return [];
    case 'courseFullData':
      return {
        courseDetail: null,
        activities: [],
        modules: [],
        exams: [],
        scoreItems: [],
        selfScore: null,
        homeworkStatus: null,
        homeworkScores: [],
        examStatus: null,
        courseAnnouncements: [],
        materials: [],
        discussions: [],
        gradeDetails: null,
        learningActivities: [],
      };
    default:
      return null;
  }
}
