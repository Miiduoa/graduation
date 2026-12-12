import type { Ionicons } from '@expo/vector-icons';
import type { GeneratedButtonIconId } from '../ui/generatedButtonIcons';

/**
 * Account and settings rows shared by the 我的 tab and the header drawer.
 *
 * Each surface keeps its own layout and navigation call, but a row that appears in
 * both has one label, one icon and one destination, so 「設定」 never turns into
 * 「一般設定」 one screen later.
 */
export type AccountRowId =
  | 'profile'
  | 'googleAccount'
  | 'timetableAssistant'
  | 'settings'
  | 'privacy'
  | 'notificationSettings'
  | 'accessibility'
  | 'savedEvents'
  | 'saved'
  | 'socialProfile'
  | 'publicSocialPage'
  | 'schoolAccount'
  | 'nfcAndScan'
  | 'socialAndMessages'
  | 'friends'
  | 'dorm'
  | 'assistantPermissions'
  | 'assistantAwareness'
  | 'assistantMemory'
  | 'deviceAwareness'
  | 'appearance'
  | 'help';

export type AccountRow = {
  id: AccountRowId;
  title: string;
  icon: GeneratedButtonIconId;
  /**
   * Glyph for 我的 when the generated icon would claim a state: the Google row must not
   * show a check mark whether or not the account is connected.
   */
  glyph?: keyof typeof Ionicons.glyphMap;
  /** Screen in the 我的 stack; rows without one navigate across tabs (see the consumer). */
  screen?: string;
  params?: Record<string, unknown>;
  /** Stable id for tests and Maestro, where one exists. */
  testID?: string;
};

export const accountRows = {
  profile: { id: 'profile', title: '個人資料', icon: 'ic_profile', screen: 'ProfileEdit' },
  googleAccount: {
    id: 'googleAccount',
    title: 'Google 帳號與連線',
    icon: 'ic_verify',
    glyph: 'link-outline',
    screen: 'NuniWorkspace',
    params: { tab: 'account' },
  },
  timetableAssistant: {
    id: 'timetableAssistant',
    title: '開啟課表助理',
    icon: 'ic_ai_sparkles',
    screen: 'NuniTimetableAssistant',
  },
  settings: {
    id: 'settings',
    title: '設定',
    icon: 'ic_settings',
    screen: 'Settings',
    testID: 'me-open-settings',
  },
  privacy: { id: 'privacy', title: '隱私與資料', icon: 'ic_options', screen: 'PrivacySettings' },
  notificationSettings: {
    id: 'notificationSettings',
    title: '通知設定',
    icon: 'ic_options',
    screen: 'NotificationSettings',
  },
  accessibility: {
    id: 'accessibility',
    title: '語言與無障礙',
    icon: 'ic_accessibility',
    screen: 'AccessibilitySettings',
  },
  savedEvents: {
    id: 'savedEvents',
    title: '收藏的活動',
    icon: 'ic_tab_today',
    screen: '活動總覽',
    params: { saved: '1' },
  },
  saved: { id: 'saved', title: '收藏', icon: 'ic_library', glyph: 'bookmark-outline', screen: 'Saved' },
  socialProfile: {
    id: 'socialProfile',
    title: '個人社群首頁',
    icon: 'ic_people_community',
    screen: 'MySocialProfile',
  },
  // Lives in the 訊息 tab; the consumer navigates across tabs with the member id.
  publicSocialPage: { id: 'publicSocialPage', title: '查看公開社群頁', icon: 'ic_globe_social' },
  schoolAccount: { id: 'schoolAccount', title: '學校帳號', icon: 'ic_school', screen: 'NuniWorkspace', params: { tab: 'account' } },
  nfcAndScan: { id: 'nfcAndScan', title: 'NFC 與掃描', icon: 'ic_options' },
  socialAndMessages: { id: 'socialAndMessages', title: '社群與訊息', icon: 'ic_tab_messages' },
  friends: { id: 'friends', title: '好友與邀約', icon: 'ic_people_community' },
  dorm: { id: 'dorm', title: '宿舍服務', icon: 'ic_dorm' },
  assistantPermissions: { id: 'assistantPermissions', title: '助理權限', icon: 'ic_options', screen: 'AssistantPermissions' },
  assistantAwareness: { id: 'assistantAwareness', title: '持續留意', icon: 'ic_notifications' },
  assistantMemory: { id: 'assistantMemory', title: '記憶', icon: 'ic_options' },
  deviceAwareness: { id: 'deviceAwareness', title: '留意與通知設定', icon: 'ic_notifications', screen: 'AgentPerceptionSettings' },
  appearance: { id: 'appearance', title: '外觀與語言', icon: 'ic_options', screen: 'LanguageSettings' },
  help: { id: 'help', title: '幫助與回饋', icon: 'ic_help', screen: 'Help' },
} as const satisfies Readonly<Record<AccountRowId, AccountRow>>;

/**
 * 我的 (M45) shows 學生證, two shortcuts, 任務與申請紀錄, 切換工作 and 設定. Profile,
 * Google, notifications, accessibility and help live in 設定 (M47); these rows stay for
 * the header drawer and the grouped account surfaces below.
 */
export type MeRowGroup = {
  id: 'account' | 'connections' | 'preferences' | 'content';
  title: string;
  rows: readonly AccountRowId[];
};

/** N13 groups; original account/content destinations stay available. */
export const meRowGroups: readonly MeRowGroup[] = [
  { id: 'connections', title: '連結', rows: ['socialAndMessages', 'friends', 'dorm'] },
  { id: 'preferences', title: '設定', rows: ['assistantPermissions', 'assistantAwareness', 'assistantMemory', 'deviceAwareness', 'appearance', 'privacy', 'notificationSettings', 'accessibility', 'settings'] },
  { id: 'account', title: '帳號', rows: ['profile', 'googleAccount', 'timetableAssistant'] },
  {
    id: 'content',
    title: '我的內容',
    rows: ['savedEvents', 'socialProfile', 'publicSocialPage', 'help'],
  },
];

/** Rows that depend on verified state; everything else is always shown. */
export function isMeRowVisible(
  id: AccountRowId,
  state: { platformReady: boolean; signedIn: boolean },
): boolean {
  if (id === 'timetableAssistant') return state.platformReady;
  if (id === 'publicSocialPage') return state.signedIn;
  return true;
}
