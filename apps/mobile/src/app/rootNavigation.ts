/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * Root tab 導向（給 Modal / _singleton_ 等非巢狀導頁環境）
 * ───────────────────────────────────────────────────────────────
 * HeaderDrawerHost、全域推播等非 Tab Screen 的子樹會拿不到 useNavigation，
 * 改由 NavigationContainer ref + CommonActions 一致地派送巢狀路由。
 */

import {
  CommonActions,
  createNavigationContainerRef,
  type NavigatorScreenParams,
  type ParamListBase,
} from '@react-navigation/native';

type NestedStackParams = NavigatorScreenParams<ParamListBase> | undefined;

/**
 * 巢狀堆疊的畫面清單（僅供深層連結型別推斷，params 以執行期為準）。
 * 必須列出 schoolLinking config 內的每一個畫面，否則該畫面的 initialRouteName
 * 會被推斷為 never。params 統一放寬為 Record，畫面各自驗證。
 */
export type CampusStackParamList = {
  CampusDirectory: undefined;
  Explore: Record<string, unknown> | undefined;
  CampusHome: Record<string, unknown> | undefined;
  MapV2: Record<string, unknown> | undefined;
  PoiDetail: Record<string, unknown> | undefined;
  AccessibleRoute: Record<string, unknown> | undefined;
  TripPlanner: Record<string, unknown> | undefined;
  TransportHub: Record<string, unknown> | undefined;
  StudentOrders: Record<string, unknown> | undefined;
  BusSchedule: Record<string, unknown> | undefined;
  餐廳總覽: Record<string, unknown> | undefined;
  MenuDetail: Record<string, unknown> | undefined;
  Ordering: Record<string, unknown> | undefined;
  MenuSubscription: Record<string, unknown> | undefined;
  Library: Record<string, unknown> | undefined;
  Dormitory: Record<string, unknown> | undefined;
  Career: Record<string, unknown> | undefined;
  Clubs: Record<string, unknown> | undefined;
  ClubDetail: Record<string, unknown> | undefined;
  SchoolInfo: Record<string, unknown> | undefined;
  Health: Record<string, unknown> | undefined;
  PrintService: Record<string, unknown> | undefined;
  LostFound: Record<string, unknown> | undefined;
  PlatformLostFound: Record<string, unknown> | undefined;
  LostFoundDetail: Record<string, unknown> | undefined;
  LostFoundPost: Record<string, unknown> | undefined;
  Payment: Record<string, unknown> | undefined;
};

export type MessagesStackParamList = {
  ConnectHome: Record<string, unknown> | undefined;
  ConnectServices: undefined;
  CampusSocialScreen: Record<string, unknown> | undefined;
  BoardDetail: Record<string, unknown> | undefined;
  PostCompose: Record<string, unknown> | undefined;
  StoryCompose: Record<string, unknown> | undefined;
  PostDetail: Record<string, unknown> | undefined;
  CreatorProfile: Record<string, unknown> | undefined;
  Notifications: Record<string, unknown> | undefined;
  Inbox: Record<string, unknown> | undefined;
  MessagesHome: Record<string, unknown> | undefined;
  Groups: Record<string, unknown> | undefined;
  GroupDetail: Record<string, unknown> | undefined;
  GroupPost: Record<string, unknown> | undefined;
  GroupAssignments: Record<string, unknown> | undefined;
  AssignmentDetail: Record<string, unknown> | undefined;
  Dms: Record<string, unknown> | undefined;
  FriendSearch: Record<string, unknown> | undefined;
  FriendsManage: Record<string, unknown> | undefined;
  FollowingLists: Record<string, unknown> | undefined;
  Chat: Record<string, unknown> | undefined;
  AdminCourseVerify: Record<string, unknown> | undefined;
};

/** 助理（隱藏分頁）：不在分頁列上，由頂部列「問 nuni」從任何畫面開啟。 */
export type AssistantTabParamList = {
  AssistantAwareness: undefined;
  AssistantMemory: undefined;
  AIChat: Record<string, unknown> | undefined;
  AssistantTaskLog: { tab?: 'active' | 'finished' } | undefined;
  AssistantExecutionResult: { kind?: 'event' | 'batch'; id?: string } | undefined;
  /** 相容仍使用助理 → 校園的舊版導覽容器。 */
  校園: NavigatorScreenParams<CampusStackParamList>;
};

/** 我的分頁：MeHome 為首頁。 */
export type MeTabParamList = {
  MeHome: Record<string, unknown> | undefined;
  PrivacySettings: undefined;
  Settings: Record<string, unknown> | undefined;
  LanguageSettings: undefined;
  NotificationSettings: Record<string, unknown> | undefined;
  ProfileEdit: Record<string, unknown> | undefined;
  QRCode: Record<string, unknown> | undefined;
  StudentCard: Record<string, unknown> | undefined;
  GlobalSearch: Record<string, unknown> | undefined;
  Achievements: Record<string, unknown> | undefined;
  DataExport: Record<string, unknown> | undefined;
  AccountDeletion: Record<string, unknown> | undefined;
  BlockedUsers: Record<string, unknown> | undefined;
  SyncStatus: Record<string, unknown> | undefined;
  SSOLogin: Record<string, unknown> | undefined;
  GoogleSignIn: Record<string, unknown> | undefined;
  LoginMethods: Record<string, unknown> | undefined;
  NuniWorkspace: Record<string, unknown> | undefined;
  PrivacyData: Record<string, unknown> | undefined;
  Support: Record<string, unknown> | undefined;
  RecordsHome: Record<string, unknown> | undefined;
  WorkspaceSwitch: Record<string, unknown> | undefined;
  /** 相容仍使用我的 → 訊息的舊版導覽容器。 */
  訊息: NavigatorScreenParams<MessagesStackParamList>;
};

/**
 * 根分頁（Figma 2026-12）：今天｜課務｜校園｜交流｜我的，加上不在分頁列上的「助理」。
 * route key 沿用既有名稱：學習＝課務、訊息＝交流。
 */
export type RootTabParamList = {
  Today: NestedStackParams;
  學習: NestedStackParams;
  校園: NavigatorScreenParams<CampusStackParamList> | undefined;
  訊息: NavigatorScreenParams<MessagesStackParamList> | undefined;
  我的: NavigatorScreenParams<MeTabParamList> | undefined;
  助理: NavigatorScreenParams<AssistantTabParamList> | undefined;
};

export type RootTabName = keyof RootTabParamList;

export const rootNavigationRef = createNavigationContainerRef<RootTabParamList>();

type SchoolReadyListener = () => void;
const schoolReadyListeners = new Set<SchoolReadyListener>();
let schoolNavigationReady = false;

/** Compose with SchoolNavigation onReady — no reminder-owned 300ms polling. */
export function markSchoolNavigationReady() {
  schoolNavigationReady = true;
  for (const listener of [...schoolReadyListeners]) {
    try {
      listener();
    } catch {
      /* readiness adapters must not throw into NavigationContainer */
    }
  }
}

export function markSchoolNavigationUnready() {
  schoolNavigationReady = false;
}

export function subscribeSchoolNavigationReady(listener: SchoolReadyListener) {
  schoolReadyListeners.add(listener);
  if (schoolNavigationReady && rootNavigationRef.isReady()) listener();
  return () => {
    schoolReadyListeners.delete(listener);
  };
}

export function isSchoolNavigationReady() {
  return schoolNavigationReady && rootNavigationRef.isReady();
}

function dispatchWhenReady(dispatch: () => void): boolean {
  if (rootNavigationRef.isReady()) {
    dispatch();
    return true;
  }
  requestAnimationFrame(() => {
    if (rootNavigationRef.isReady()) dispatch();
    else console.warn('[rootNavigation] NavigationContainer not ready');
  });
  return false;
}

/** 切換根 Tab（不開子螢幕） */
export function rootNavigate(tab: RootTabName) {
  return dispatchWhenReady(() => {
    rootNavigationRef.dispatch(CommonActions.navigate({ name: tab }));
  });
}

/** 根 Tab → 嵌 Stack 某一 screen（params 為子 screen 的 route params） */
export function rootNavigateNested(
  tab: RootTabName,
  screen: string,
  params?: Record<string, unknown>,
) {
  return dispatchWhenReady(() => {
    const nestPayload =
      params !== undefined && Object.keys(params).length > 0
        ? { screen, params, initial: false }
        : { screen, initial: false };
    rootNavigationRef.dispatch(
      CommonActions.navigate({
        name: tab as any,
        params: nestPayload as any,
      }),
    );
  });
}

/**
 * 根 Tab → 巢狀 Stack → 某一 screen：給掛在分頁堆疊內的巢狀堆疊使用
 *（例如通知目的地或代理路由帶有 nest 時）。
 */
export function rootNavigateNested2(
  tab: RootTabName,
  outer: string,
  screen: string,
  params?: Record<string, unknown>,
) {
  return dispatchWhenReady(() => {
    const innerPayload =
      params !== undefined && Object.keys(params).length > 0
        ? { screen, params, initial: false }
        : { screen, initial: false };
    // outer 指向的是巢狀堆疊，不是葉子畫面：若該堆疊已存在，
    // 必須回到它而不是再疊一個。React Navigation v7 的 NAVIGATE 預設不會回到已存在
    // 但非目前的 route（沒有 pop 時一律 push），因此這裡在外層 params 帶 pop: true；
    // 巢狀 builder 會把它轉成外層 NAVIGATE 的 pop，內層葉子畫面仍維持 push 新實例。
    rootNavigationRef.dispatch(
      CommonActions.navigate({
        name: tab as any,
        params: { screen: outer, params: innerPayload, initial: false, pop: true } as any,
      }),
    );
  });
}

/** 「我的」分頁內的 MeStack route */
export function rootNavigateMeScreen(screen: string, screenParams?: Record<string, unknown>) {
  return rootNavigateNested('我的', screen, screenParams);
}

/** 交流分頁 → 校園社群；Today 內的舊路由繼續支援既有程式導覽。 */
export function rootNavigateCampusCommunity() {
  return rootNavigateNested('訊息', 'CampusSocialScreen');
}

/** 頂部列「問 nuni」：從任何畫面開啟助理對話（隱藏的助理分頁）。 */
export function rootNavigateAssistant(params?: Record<string, unknown>) {
  return rootNavigateNested('助理', 'AIChat', params);
}
