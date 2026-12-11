/**
 * The student workspace uses the nuni API. Both paths require a build-time opt-in.
 * app.config.ts emits both flags and makes an explicit DATA offline setting disable both paths.
 *
 * - DATA=true 保留舊版直接連線與工作區相容性；兩個旗標未設定時都關閉。
 * - WORKSPACE=true 可獨立開啟工作區，DATA 須未設定或空白；非空且非 true 的 DATA 優先停用兩者。
 * - 對應建置變數為 EXPO_PUBLIC_TRONCLASS_DATA_ENABLED 與 EXPO_PUBLIC_TRONCLASS_WORKSPACE_ENABLED。
 * - student-workspace 讀取還須 sign-in-options.tronClassWorkspace 為 true；兩邊都允許才開啟。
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

function buildAllowsStudentWorkspace(extra: Record<string, unknown>): boolean {
  return extra.tronClassDataEnabled === true || extra.tronClassWorkspaceEnabled === true;
}

export function isTronClassDataFetchEnabled(scope: TronClassAccessScope = 'legacy'): boolean {
  const extra = (Constants.expoConfig?.extra ?? {}) as Record<string, unknown>;
  if (scope === 'legacy') return extra.tronClassDataEnabled === true;
  return buildAllowsStudentWorkspace(extra) && serverStudentWorkspace === true;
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
