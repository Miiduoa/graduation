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
  | 'notificationSettings'
  | 'accessibility'
  | 'savedEvents'
  | 'saved'
  | 'socialProfile'
  | 'publicSocialPage'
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
  help: { id: 'help', title: '幫助與回饋', icon: 'ic_help', screen: 'Help' },
} as const satisfies Readonly<Record<AccountRowId, AccountRow>>;

/**
 * 我的 (M45) no longer lists account rows in groups: it shows 學生證, two shortcuts,
 * 任務與申請紀錄, 切換工作 and 設定. Profile, Google, notifications, accessibility and help
 * live in 設定 (M47); these rows stay for the header drawer.
 */
