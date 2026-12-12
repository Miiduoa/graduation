/** 未登入導覽路由參數（獨立檔以避免 LoginLanding ↔ PreAuthStack 循環 import） */
import type { PublicCourseFilters } from '@campus/shared/src/publicCourseFilters';
import type { AssistantRoleProfileId } from '@campus/shared/src/assistantRoleProfiles';
import type { AssistantWorkContext } from '@campus/shared/src/assistantRoleWorkflows';
import type { TronClassWorkspaceParams } from '../utils/tronClassWorkspaceEntry';

export type AssistantDraftParams = { prompt?: string; taskProfile?: AssistantRoleProfileId; draftEntryId?: string } | undefined;

export type PreAuthStackParamList = {
  /** 「我的」分頁首頁：nuni 帳號、我的工作、學校帳號與公開服務入口。 */
  LoginLanding: undefined;
  /** 公開殼層其他分頁的首頁（見 app/publicShell）。 */
  PublicTodayHome: undefined;
  DeviceSettings: undefined;
  LanguageSettings: undefined;
  PublicLearnHome: undefined;
  PublicConnectHome: undefined;
  CampusDirectory: undefined;
  /**
   * 需要學校連線的頁面在公開殼層的替代說明。`feature` 只來自固定對照表，
   * 不帶任何連結參數或學校資料。
   */
  SchoolConnection: { feature?: string } | undefined;
  Explore: { workContext?: AssistantWorkContext } | undefined;
  AIChat: AssistantDraftParams;
  AssistantAwareness: undefined;
  AssistantMemory: undefined;
  AssistantPermissions: undefined;
  Map: undefined;
  Library: undefined;
  LibraryCatalog: { initialQuery?: string; autoSearch?: boolean } | undefined;
  SchoolInfo: undefined;
  StudentCard: undefined;
  BusSchedule: undefined;
  公告總覽: undefined;
  公告詳情: { id: string };
  活動總覽: { saved?: string } | undefined;
  活動詳情: { id: string; source?: string; schoolId?: string };
  CourseCatalog: { publicSchoolId?: 'ncnu' | 'nthu'; filter?: { keyword?: string } & PublicCourseFilters; autoSearch?: boolean } | undefined;
  Health: undefined;
  Dormitory: undefined;
  PlatformLostFound: { id?: string; schoolId?: string } | undefined;
  Career: undefined;
  SSOLogin: undefined;
  TronClassWorkspace: (NonNullable<TronClassWorkspaceParams> & {
    courseId?: number | string;
    homeworkId?: number | string;
    view?: 'materials' | 'announcements' | 'exams' | 'school';
    campus?: string;
    schoolId?: string;
    school?: string;
  }) | undefined;
  /** `prompt` only pre-fills the composer; the student still chooses to send it. */
  NuniTimetableAssistant: AssistantDraftParams;
  AgentPerceptionSettings: undefined;
  PersonalImport: { kind?: 'timetable' | 'grades' | 'events' } | undefined;
  PersonalTimetable: { term?: string; courseId?: string; schoolId?: string; date?: string; originalDate?: string; startAt?: number; reminderScope?: string } | undefined;
  PersonalCalendar: { eventId?: string; eventScope?: string } | undefined;
  OralExamDemo: undefined;
  NuniWorkspace: {
    returnTo?: 'TronClassWorkspace';
    tronClassTab?: 'attendance';
    tab?: 'courses' | 'food' | 'merchant' | 'account';
    assistantAccountId?: string;
    workspaceId?: string;
    assignmentId?: string;
    materialId?: string;
  } | undefined;
};
