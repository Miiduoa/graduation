import { motionDuration, motionEasing, motionSpring } from './motion/tokens';

export type ThemeMode = 'dark' | 'light';

export type ThemeColors = {
  bg: string;
  background: string;
  surface: string;
  surface2: string;
  surface3: string;
  surfaceElevated: string;
  surfaceInteractive: string;
  surfaceInteractiveStrong: string;
  /** 區塊／捲動區底色 — 介於 bg 與 surface 之間，強化分段感 */
  surfaceMuted: string;
  border: string;
  separator: string;
  text: string;
  textSecondary: string;
  muted: string;
  accent: string;
  accentSoft: string;
  accentHover: string;
  accentStrong: string;
  /** 用於獎勵與重點標示 */
  gold: string;
  goldSoft: string;
  gradientStart: string;
  gradientMid: string;
  gradientEnd: string;
  success: string;
  successSoft: string;
  danger: string;
  error: string;
  dangerSoft: string;
  warning: string;
  warningSoft: string;
  info: string;
  infoSoft: string;
  focusRing: string;
  overlay: string;
  disabledBg: string;
  disabledText: string;
  cardShadow: string;
  shimmer: string;
  /** 狀態、進度與提醒 */
  /** 成就／獎勵 */
  achievement: string;
  achievementSoft: string;
  /** 連續打卡 */
  streak: string;
  streakSoft: string;
  /** 成長／完成 */
  growth: string;
  growthSoft: string;
  /** 一般提醒 */
  calm: string;
  calmSoft: string;
  /** 非緊急警示 */
  gentleWarn: string;
  gentleWarnSoft: string;
  urgent: string;
  urgentSoft: string;
  fresh: string;
  freshSoft: string;
  /** 社交互動 */
  social: string;
  socialSoft: string;
  confidenceHigh: string;
  confidenceHighSoft: string;
  confidenceMedium: string;
  confidenceMediumSoft: string;
  confidenceLow: string;
  confidenceLowSoft: string;
  roleStudent: string;
  roleStudentSoft: string;
  roleTeacher: string;
  roleTeacherSoft: string;
  roleAdmin: string;
  roleAdminSoft: string;
  focusSurface: string;
  /** 語意別名：主色（同 accent，供元件語意化使用） */
  primary: string;
  /** 語意別名：輔色／獎勵色（同 gold） */
  secondary: string;
  /** 卡片／浮起區塊底色 */
  card: string;
  /** 鋪滿主色／accent 按鈕上的文字與圖示（維持對比） */
  onAccent: string;
  /** 實心狀態標籤上的文字與圖示 */
  onDanger: string;
  onSuccess: string;
  /** 底部導覽列半透明底 */
  chromeTabBar: string;
  chromeTabBorder: string;
  chromeTabItemActive: string;
  /**
   * nuni 存在感：只用於「AI 正在運作」（思考光點、步驟標記、nuni 標記、語音聆聽）。
   * 一般按鈕與連結不使用此色；看到綠色就代表 AI 在動作或剛完成動作。
   */
  presence: string;
  /** presence 的淡色光暈／底色 */
  presenceSoft: string;
};

export type ThemeShadow = {
  color: string;
  opacity: number;
  radius: number;
  offsetY: number;
  elevation: number;
};

/** 共用陰影，保留舊元件支援的屬性。 */
export type SoftShadow = {
  shadowColor?: string;
  shadowOpacity?: number;
  shadowRadius?: number;
  shadowOffset?: { width: number; height: number };
  color?: string;
  opacity?: number;
  radius?: number;
  offset?: { width: number; height: number };
  elevation: number;
};

export type ThemeShadows = {
  sm: ThemeShadow;
  md: ThemeShadow;
  lg: ThemeShadow;
  xl: ThemeShadow;
  glow: ThemeShadow;
  /** Legacy soft (kept for compatibility, now uses single-direction elevation) */
  soft: SoftShadow;
  /** Legacy inset (kept for compatibility, now minimal) */
  inset: SoftShadow;
};

export type ThemeRadius = {
  full: number;
  xl: number;
  lg: number;
  md: number;
  sm: number;
  xs: number;
};

export type ThemeSpace = {
  xxs: number;
  xs: number;
  sm: number;
  md: number;
  lg: number;
  xl: number;
  xxl: number;
  xxxl: number;
  /** 區塊間分隔 */
  section: number;
};

/**
 * 版面語意權杖：與 space 階梯對齊，避免各處魔法數字。
 * 留白取向：較鬆的垂直節奏、列表分隔與卡片內距，維持校園助手定位但降低壓迫感。
 */
export type ThemeLayout = {
  /** 畫面／捲動內容左右內縮 */
  screenPadding: number;
  /** 與 screenPadding 相同；語意化命名，方便閱讀版面程式 */
  screenHorizontalPadding: number;
  /** 垂直堆疊區塊之間的 gap（ScrollView / 設定列表節奏） */
  sectionGap: number;
  /** 主區塊之間較鬆的節奏（個人頁、公告列表分段） */
  sectionGapLarge: number;
  /** 卡片內距 */
  cardPadding: number;
  /** 列表列垂直內距（維持觸控高度） */
  listItemVertical: number;
  /** FlatList / 搜尋結果等列與列之間的垂直呼吸空間 */
  listSeparatorGap: number;
  /** Screen 內容區頂部與標題列下方的距離 */
  contentPaddingTop: number;
  /** 懸浮按鈕／Tab 中央 AI 球等相對導覽列的位移參考 */
  fabOffset: number;
  /** 浮動 Tab Bar 占用：ScrollView / FlatList 底部留白 */
  scrollBottomInset: number;
};

export type ThemeTypographyScale = {
  fontSize: number;
  lineHeight: number;
  letterSpacing?: number;
  fontWeight?: '400' | '500' | '600' | '700' | '800' | '900';
};

/**
 * Text roles follow the Apple text-style ramp. The legacy keys (hero, display, h1…)
 * stay as aliases so existing screens keep their sizes. CJK headings use
 * letterSpacing 0: Chinese is set solid, and negative tracking crowds the glyphs.
 */
export type ThemeTypography = {
  largeTitle: ThemeTypographyScale;
  title1: ThemeTypographyScale;
  title2: ThemeTypographyScale;
  title3: ThemeTypographyScale;
  headline: ThemeTypographyScale;
  callout: ThemeTypographyScale;
  subhead: ThemeTypographyScale;
  footnote: ThemeTypographyScale;
  caption1: ThemeTypographyScale;
  caption2: ThemeTypographyScale;
  hero: ThemeTypographyScale;
  display: ThemeTypographyScale;
  h1: ThemeTypographyScale;
  h2: ThemeTypographyScale;
  h3: ThemeTypographyScale;
  body: ThemeTypographyScale;
  bodySmall: ThemeTypographyScale;
  label: ThemeTypographyScale;
  labelSmall: ThemeTypographyScale;
  caption: ThemeTypographyScale;
  /** Eyebrow / overline — 區塊標籤用 */
  overline: ThemeTypographyScale;
};

/** Motion tokens (see `./motion/tokens`); the legacy keys remain for existing callers. */
export type ThemeAnimation = {
  instant: number;
  fast: number;
  normal: number;
  enter: number;
  exit: number;
  move: number;
  sheet: number;
  slow: number;
  /** Legacy friction/tension spring; prefer `springs`. */
  spring: { friction: number; tension: number };
  springs: typeof motionSpring;
  easing: typeof motionEasing;
};

/** 全 App 共用的柔和漸層（抽屜頭、個人頁、AI 球） */
export type ThemeGradients = {
  drawerHeader: readonly [string, string];
  profileHero: readonly [string, string, string];
  avatar: readonly [string, string];
  aiOrbNormal: readonly [string, string, string];
  aiOrbUrgent: readonly [string, string, string];
};

export type SchoolBrand = {
  primary: string;
  secondary?: string;
  logo?: string;
};

export type Theme = {
  mode: ThemeMode;
  colors: ThemeColors;
  shadows: ThemeShadows;
  radius: ThemeRadius;
  space: ThemeSpace;
  layout: ThemeLayout;
  typography: ThemeTypography;
  animation: ThemeAnimation;
  gradients: ThemeGradients;
  schoolId?: string;
  brand?: SchoolBrand;
};

/** 4 / 8 / 12 / 16 / 20 and capsule — close to the web radius scale. */
const sharedRadius: ThemeRadius = {
  full: 9999,
  xl: 20,
  lg: 16,
  md: 12,
  sm: 8,
  xs: 4,
};

const sharedSpace: ThemeSpace = {
  xxs: 2,
  xs: 4,
  sm: 8,
  md: 16,
  lg: 24,
  xl: 32,
  xxl: 40,
  xxxl: 56,
  section: 32,
};

const sharedLayout: ThemeLayout = {
  screenPadding: 20,
  screenHorizontalPadding: 20,
  sectionGap: sharedSpace.lg,
  sectionGapLarge: sharedSpace.section,
  cardPadding: sharedSpace.md,
  listItemVertical: 13,
  listSeparatorGap: sharedSpace.sm,
  contentPaddingTop: sharedSpace.md,
  fabOffset: 18,
  scrollBottomInset: 96,
};

/**
 * Tab Bar 留白：source of truth 在 `./navigationTheme.ts`。
 * 這裡保留 re-export shim 給可能還在使用舊路徑的 bundle / stale Metro cache，
 * 避免 _theme.tabBarExtraScrollPadding undefined 的 runtime crash。
 *
 * 用普通 const + 普通 function（不再用 sharedLayout）確保不會 circular。
 */
export const TAB_BAR_SCROLL_BOTTOM_PADDING = 96;

export function tabBarExtraScrollPadding(insetsBottom: number): number {
  return Math.max(0, insetsBottom - 8);
}

const sharedTypography: ThemeTypography = {
  largeTitle: { fontSize: 30, lineHeight: 36, letterSpacing: 0, fontWeight: '700' },
  title1: { fontSize: 26, lineHeight: 33, letterSpacing: 0, fontWeight: '700' },
  title2: { fontSize: 22, lineHeight: 28, letterSpacing: 0, fontWeight: '700' },
  title3: { fontSize: 20, lineHeight: 26, letterSpacing: 0, fontWeight: '700' },
  headline: { fontSize: 17, lineHeight: 23, letterSpacing: 0, fontWeight: '600' },
  callout: { fontSize: 15, lineHeight: 21, letterSpacing: 0, fontWeight: '400' },
  subhead: { fontSize: 14, lineHeight: 20, letterSpacing: 0, fontWeight: '400' },
  footnote: { fontSize: 13, lineHeight: 18, letterSpacing: 0, fontWeight: '400' },
  caption1: { fontSize: 12, lineHeight: 16, letterSpacing: 0, fontWeight: '400' },
  caption2: { fontSize: 11, lineHeight: 14, letterSpacing: 0, fontWeight: '400' },
  /** Alias of title1. */
  hero: {
    fontSize: 26,
    lineHeight: 33,
    letterSpacing: 0,
    fontWeight: '700',
  },
  display: {
    fontSize: 23,
    lineHeight: 30,
    letterSpacing: 0,
    fontWeight: '700',
  },
  /** Alias of title3. */
  h1: {
    fontSize: 20,
    lineHeight: 26,
    letterSpacing: 0,
    fontWeight: '700',
  },
  /** Alias of headline. */
  h2: {
    fontSize: 17,
    lineHeight: 23,
    letterSpacing: 0,
    fontWeight: '600',
  },
  /** callout size, semibold. */
  h3: {
    fontSize: 15,
    lineHeight: 21,
    letterSpacing: 0,
    fontWeight: '600',
  },
  body: {
    fontSize: 16,
    lineHeight: 24,
    letterSpacing: 0,
    fontWeight: '400',
  },
  bodySmall: {
    fontSize: 14,
    lineHeight: 21,
    letterSpacing: 0,
    fontWeight: '400',
  },
  label: {
    fontSize: 14,
    lineHeight: 20,
    letterSpacing: 0,
    fontWeight: '600',
  },
  labelSmall: {
    fontSize: 12,
    lineHeight: 16,
    letterSpacing: 0,
    fontWeight: '600',
  },
  caption: {
    fontSize: 12,
    lineHeight: 16,
    letterSpacing: 0,
    fontWeight: '500',
  },
  overline: {
    fontSize: 11,
    lineHeight: 15,
    letterSpacing: 0,
    fontWeight: '600',
  },
};

const sharedAnimation: ThemeAnimation = {
  instant: motionDuration.instant,
  fast: motionDuration.fast,
  normal: motionDuration.normal,
  enter: motionDuration.enter,
  exit: motionDuration.exit,
  move: motionDuration.move,
  sheet: motionDuration.sheet,
  slow: motionDuration.sheet,
  spring: { friction: 7, tension: 80 },
  springs: motionSpring,
  easing: motionEasing,
};

// Product controls share one palette; school identity remains available as brand metadata.
// v2 視覺語言（與 Web globals.css 對齊）：主要操作為墨黑／白，介面以單色為主。
const DEFAULT_ACCENT = '#0D0D0D';
const DEFAULT_ACCENT_DARK = '#F3F3F3';
const DEFAULT_GOLD = '#7F5512';
const DEFAULT_GOLD_DARK = '#E2C17D';
/** 只代表「AI 正在運作」的存在感綠（Web --presence）。 */
const PRESENCE_LIGHT = '#1F7A5A';
const PRESENCE_DARK = '#5FD0A4';

function hexToRgb(hex: string): { r: number; g: number; b: number } | null {
  const result = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(hex);
  return result
    ? {
        r: parseInt(result[1], 16),
        g: parseInt(result[2], 16),
        b: parseInt(result[3], 16),
      }
    : null;
}

function rgba(hex: string, opacity: number): string {
  const rgb = hexToRgb(hex);
  if (!rgb) return `rgba(40,72,59,${opacity})`;
  return `rgba(${rgb.r},${rgb.g},${rgb.b},${opacity})`;
}

function createAccentSoft(accent: string, opacity: number): string {
  return rgba(accent, opacity);
}

function lighten(hex: string, amount: number): string {
  const rgb = hexToRgb(hex);
  if (!rgb) return hex;
  const r = Math.min(255, Math.max(0, rgb.r + Math.round((255 - rgb.r) * amount)));
  const g = Math.min(255, Math.max(0, rgb.g + Math.round((255 - rgb.g) * amount)));
  const b = Math.min(255, Math.max(0, rgb.b + Math.round((255 - rgb.b) * amount)));
  return `#${r.toString(16).padStart(2, '0')}${g.toString(16).padStart(2, '0')}${b.toString(16).padStart(2, '0')}`;
}

export function createDarkTheme(
  accent: string = DEFAULT_ACCENT_DARK,
  schoolId?: string,
  brand?: SchoolBrand,
): Theme {
  const gold = brand?.secondary ?? DEFAULT_GOLD_DARK;
  // 預設主色是白色墨水：lighten 幾乎沒有差異，按下狀態改用固定灰階。
  const inkAccent = accent === DEFAULT_ACCENT_DARK;
  const presence = PRESENCE_DARK;
  return {
    mode: 'dark',
    colors: {
      // v2 暗色：#1a1a1a 主畫面、#131313 側欄、#212121 表面、#2a2a2a 面板
      bg: '#1A1A1A',
      background: '#1A1A1A',
      surface: '#212121',
      surface2: '#2A2A2A',
      surface3: '#333333',
      surfaceElevated: '#2A2A2A',
      surfaceInteractive: '#2A2A2A',
      surfaceInteractiveStrong: '#333333',
      surfaceMuted: '#131313',
      border: '#333333',
      separator: '#333333',
      text: '#ECECEC',
      textSecondary: '#CDCDCD',
      muted: '#B4B4B4',
      accent,
      accentSoft: inkAccent ? '#2F2F2F' : createAccentSoft(accent, 0.14),
      accentHover: inkAccent ? '#D9D9D9' : lighten(accent, 0.14),
      accentStrong: inkAccent ? '#FFFFFF' : lighten(accent, 0.24),
      gold,
      goldSoft: rgba(gold, 0.18),
      gradientStart: '#212121',
      gradientMid: '#1C1C1C',
      gradientEnd: '#1A1A1A',
      // Status labels
      success: '#93C7A1',
      successSoft: 'rgba(147,199,161,0.16)',
      danger: '#F2A79B',
      error: '#F2A79B',
      dangerSoft: 'rgba(242,167,155,0.16)',
      warning: '#E2C17D',
      warningSoft: 'rgba(226,193,125,0.16)',
      info: '#9AC5CB',
      infoSoft: 'rgba(154,197,203,0.16)',
      focusRing: accent,
      overlay: 'rgba(0,0,0,0.68)',
      disabledBg: '#2A2A2A',
      disabledText: 'rgba(236,236,236,0.34)',
      cardShadow: 'rgba(0,0,0,0.4)',
      shimmer: 'rgba(255,255,255,0.05)',
      achievement: gold,
      achievementSoft: rgba(gold, 0.18),
      streak: '#E2C17D',
      streakSoft: 'rgba(226,193,125,0.16)',
      growth: '#93C7A1',
      growthSoft: 'rgba(147,199,161,0.16)',
      calm: '#9AC5CB',
      calmSoft: 'rgba(154,197,203,0.16)',
      gentleWarn: '#E2C17D',
      gentleWarnSoft: 'rgba(226,193,125,0.16)',
      urgent: '#F2A79B',
      urgentSoft: 'rgba(242,167,155,0.16)',
      fresh: '#9AC5CB',
      freshSoft: 'rgba(154,197,203,0.16)',
      // Social labels
      social: '#CEB4C8',
      socialSoft: 'rgba(206,180,200,0.16)',
      confidenceHigh: '#93C7A1',
      confidenceHighSoft: 'rgba(147,199,161,0.16)',
      confidenceMedium: '#E2C17D',
      confidenceMediumSoft: 'rgba(226,193,125,0.16)',
      confidenceLow: '#F2A79B',
      confidenceLowSoft: 'rgba(242,167,155,0.16)',
      roleStudent: accent,
      roleStudentSoft: createAccentSoft(accent, 0.18),
      roleTeacher: accent,
      roleTeacherSoft: createAccentSoft(accent, 0.18),
      roleAdmin: gold,
      roleAdminSoft: rgba(gold, 0.18),
      focusSurface: '#212121',
      primary: accent,
      secondary: gold,
      card: '#212121',
      onAccent: inkAccent ? '#0D0D0D' : '#0B1610',
      onDanger: '#1A0B09',
      onSuccess: '#0B1610',
      chromeTabBar: '#1A1A1A',
      chromeTabBorder: '#333333',
      chromeTabItemActive: createAccentSoft(accent, 0.14),
      presence,
      presenceSoft: rgba(presence, 0.16),
    },
    shadows: {
      sm: { color: '#000000', opacity: 0.08, radius: 2, offsetY: 1, elevation: 0 },
      md: { color: '#000000', opacity: 0.12, radius: 4, offsetY: 1, elevation: 1 },
      lg: { color: '#000000', opacity: 0.16, radius: 8, offsetY: 2, elevation: 2 },
      xl: { color: '#000000', opacity: 0.2, radius: 12, offsetY: 3, elevation: 3 },
      glow: { color: accent, opacity: 0.04, radius: 6, offsetY: 0, elevation: 0 },
      soft: {
        shadowColor: '#000000',
        shadowOpacity: 0.08,
        shadowRadius: 3,
        shadowOffset: { width: 0, height: 1 },
        elevation: 0,
      },
      inset: {
        shadowColor: '#000000',
        shadowOpacity: 0.06,
        shadowRadius: 1,
        shadowOffset: { width: 0, height: 1 },
        elevation: 0,
      },
    },
    radius: sharedRadius,
    space: sharedSpace,
    layout: sharedLayout,
    typography: sharedTypography,
    animation: sharedAnimation,
    gradients: {
      drawerHeader: ['#212121', '#1A1A1A'] as const,
      profileHero: ['#212121', '#1C1C1C', '#1A1A1A'] as const,
      avatar: inkAccent ? (['#4A4A4A', '#2A2A2A'] as const) : ([lighten(accent, 0.18), accent] as const),
      // AI 球代表 nuni 存在感，不跟隨主要操作色。
      aiOrbNormal: [lighten(presence, 0.36), lighten(presence, 0.1), presence] as const,
      aiOrbUrgent: ['#FF6961', '#F2A79B', '#D70015'] as const,
    },
    schoolId,
    brand,
  };
}

export function createLightTheme(
  accent: string = DEFAULT_ACCENT,
  schoolId?: string,
  brand?: SchoolBrand,
): Theme {
  const gold = brand?.secondary ?? DEFAULT_GOLD;
  const inkAccent = accent === DEFAULT_ACCENT;
  /** AI 球代表 nuni 存在感：只用 presence 綠，不跟隨主要操作色。 */
  const presence = PRESENCE_LIGHT;
  return {
    mode: 'light',
    colors: {
      // v2 亮色：#ffffff 主畫面、#f9f9f9 側欄、#f4f4f4 面板、#e5e5e5 分隔
      bg: '#FFFFFF',
      background: '#FFFFFF',
      surface: '#FFFFFF',
      surface2: '#F4F4F4',
      surface3: '#ECECEC',
      surfaceElevated: '#FFFFFF',
      surfaceInteractive: '#F4F4F4',
      surfaceInteractiveStrong: '#ECECEC',
      surfaceMuted: '#F9F9F9',
      border: '#E5E5E5',
      separator: '#E5E5E5',
      text: '#0D0D0D',
      textSecondary: '#404040',
      // 白底對比 6.6:1
      muted: '#5D5D5D',
      accent,
      accentSoft: inkAccent ? '#EDEDED' : createAccentSoft(accent, 0.1),
      accentHover: inkAccent ? '#2A2A2A' : lighten(accent, 0.1),
      accentStrong: inkAccent ? '#3D3D3D' : lighten(accent, 0.2),
      gold,
      goldSoft: rgba(gold, 0.12),
      /** Neutral surfaces keep the campus accent on actions and identification. */
      gradientStart: '#F9F9F9',
      gradientMid: '#FCFCFC',
      gradientEnd: '#FFFFFF',
      // Status labels
      success: '#235C3E',
      successSoft: '#E7F1EB',
      danger: '#9E2F26',
      error: '#9E2F26',
      dangerSoft: '#F9EAE8',
      warning: '#7F5512',
      warningSoft: '#F7EFE0',
      info: '#285963',
      infoSoft: '#E7F0F2',
      focusRing: rgba(accent, 0.26),
      overlay: 'rgba(13,13,13,0.42)',
      disabledBg: '#F4F4F4',
      disabledText: 'rgba(13,13,13,0.38)',
      cardShadow: 'rgba(13,13,13,0.04)',
      shimmer: 'rgba(255,255,255,0.9)',
      achievement: gold,
      achievementSoft: rgba(gold, 0.12),
      streak: '#9A4322',
      streakSoft: '#F9EAE5',
      growth: '#235C3E',
      growthSoft: '#E7F1EB',
      calm: '#285963',
      calmSoft: '#E7F0F2',
      gentleWarn: '#7F5512',
      gentleWarnSoft: '#F7EFE0',
      urgent: '#9E2F26',
      urgentSoft: '#F9EAE8',
      fresh: '#285963',
      freshSoft: '#E7F0F2',
      // Social labels
      social: '#6B5267',
      socialSoft: '#F1EBF0',
      confidenceHigh: '#235C3E',
      confidenceHighSoft: '#E7F1EB',
      confidenceMedium: '#7F5512',
      confidenceMediumSoft: '#F7EFE0',
      confidenceLow: '#9E2F26',
      confidenceLowSoft: '#F9EAE8',
      roleStudent: accent,
      roleStudentSoft: createAccentSoft(accent, 0.1),
      roleTeacher: accent,
      roleTeacherSoft: createAccentSoft(accent, 0.1),
      roleAdmin: gold,
      roleAdminSoft: rgba(gold, 0.12),
      focusSurface: '#F9F9F9',
      primary: accent,
      secondary: gold,
      card: '#FFFFFF',
      onAccent: '#FFFFFF',
      onDanger: '#FFFFFF',
      onSuccess: '#FFFFFF',
      chromeTabBar: 'rgba(255,255,255,0.96)',
      chromeTabBorder: '#E5E5E5',
      chromeTabItemActive: createAccentSoft(accent, 0.1),
      presence,
      presenceSoft: '#E4F1EC',
    },
    // Borders carry the layering; floating surfaces (menus, dialogs, toasts) get a
    // shadow that is visible on white without turning into a grey halo.
    shadows: {
      sm: { color: '#0D0D0D', opacity: 0.05, radius: 2, offsetY: 1, elevation: 0 },
      md: { color: '#0D0D0D', opacity: 0.07, radius: 6, offsetY: 2, elevation: 1 },
      lg: { color: '#0D0D0D', opacity: 0.09, radius: 12, offsetY: 4, elevation: 3 },
      xl: { color: '#0D0D0D', opacity: 0.12, radius: 20, offsetY: 8, elevation: 6 },
      glow: { color: accent, opacity: 0.04, radius: 6, offsetY: 0, elevation: 0 },
      soft: {
        shadowColor: '#0D0D0D',
        shadowOpacity: 0.06,
        shadowRadius: 4,
        shadowOffset: { width: 0, height: 1 },
        elevation: 0,
      },
      inset: {
        shadowColor: '#0D0D0D',
        shadowOpacity: 0.03,
        shadowRadius: 1,
        shadowOffset: { width: 0, height: 1 },
        elevation: 0,
      },
    },
    radius: sharedRadius,
    space: sharedSpace,
    layout: sharedLayout,
    typography: sharedTypography,
    animation: sharedAnimation,
    gradients: {
      drawerHeader: ['#F9F9F9', '#FFFFFF'] as const,
      profileHero: ['#F9F9F9', '#FCFCFC', '#FFFFFF'] as const,
      avatar: [lighten(accent, 0.12), accent] as const,
      aiOrbNormal: [lighten(presence, 0.14), lighten(presence, 0.02), presence] as const,
      aiOrbUrgent: ['#FFD2D0', '#FF6961', '#9E2F26'] as const,
    },
    schoolId,
    brand,
  };
}

export const darkTheme: Theme = createDarkTheme();
export const lightTheme: Theme = createLightTheme();

export function getTheme(
  mode: ThemeMode,
  accent?: string,
  schoolId?: string,
  brand?: SchoolBrand,
): Theme {
  return mode === 'light'
    ? createLightTheme(accent, schoolId, brand)
    : createDarkTheme(accent, schoolId, brand);
}

export type SchoolThemeConfig = {
  schoolId: string;
  accent: string;
  secondary?: string;
  logo?: string;
};

const schoolThemeRegistry = new Map<string, SchoolThemeConfig>();

export function registerSchoolTheme(config: SchoolThemeConfig): void {
  schoolThemeRegistry.set(config.schoolId, config);
}

export function getSchoolThemeConfig(schoolId: string): SchoolThemeConfig | undefined {
  return schoolThemeRegistry.get(schoolId);
}

export function createSchoolTheme(
  mode: ThemeMode,
  schoolId: string,
  fallbackAccent: string = DEFAULT_ACCENT,
): Theme {
  const config = schoolThemeRegistry.get(schoolId);
  const accent = config?.accent ?? fallbackAccent;
  const brand: SchoolBrand = {
    primary: accent,
    secondary: config?.secondary,
    logo: config?.logo,
  };
  return getTheme(mode, undefined, schoolId, brand);
}

let _currentTheme: Theme = lightTheme;
let _themeVersion = 0;
let _currentSchoolId: string | undefined;
const _themeListeners = new Set<(theme: Theme) => void>();

export function subscribeToTheme(listener: (theme: Theme) => void): () => void {
  _themeListeners.add(listener);
  return () => _themeListeners.delete(listener);
}

export function getCurrentTheme(): Theme {
  return _currentTheme;
}

export function getThemeVersion(): number {
  return _themeVersion;
}

export function getCurrentSchoolId(): string | undefined {
  return _currentSchoolId;
}

export const theme: Theme = new Proxy({} as Theme, {
  get(_target, prop: keyof Theme) {
    return _currentTheme[prop];
  },
});

function notifyListeners(newTheme: Theme): void {
  _themeListeners.forEach((listener) => {
    try {
      listener(newTheme);
    } catch (e) {
      console.warn('[theme] Listener error:', e);
    }
  });
}

export function applyTheme(mode: ThemeMode, schoolId?: string, fallbackAccent?: string): void {
  const effectiveSchoolId = schoolId ?? _currentSchoolId;

  let next: Theme;
  if (effectiveSchoolId) {
    next = createSchoolTheme(mode, effectiveSchoolId, fallbackAccent);
  } else if (fallbackAccent) {
    next = getTheme(mode, fallbackAccent);
  } else {
    next = mode === 'light' ? lightTheme : darkTheme;
  }

  const sameCore =
    _currentTheme.mode === next.mode &&
    _currentTheme.schoolId === next.schoolId &&
    _currentTheme.colors.accent === next.colors.accent;
  /** 漸層／品牌球體 token 單獨改版時也要套用，否則 HMR 後仍握著舊 Theme 參考 */
  const sameGradients = JSON.stringify(_currentTheme.gradients) === JSON.stringify(next.gradients);
  if (sameCore && sameGradients) {
    return;
  }

  _currentTheme = next;
  _currentSchoolId = effectiveSchoolId;
  _themeVersion++;

  notifyListeners(next);
}

export function applySchoolTheme(schoolId: string, fallbackAccent?: string): void {
  _currentSchoolId = schoolId;
  applyTheme(_currentTheme.mode, schoolId, fallbackAccent);
}

export function clearSchoolTheme(): void {
  _currentSchoolId = undefined;
  applyTheme(_currentTheme.mode);
}

export function shadowStyle(shadow: ThemeShadow) {
  return {
    shadowColor: shadow.color,
    shadowOpacity: shadow.opacity,
    shadowRadius: shadow.radius,
    shadowOffset: { width: 0, height: shadow.offsetY },
    elevation: shadow.elevation,
  };
}

export function softShadowStyle(shadow: SoftShadow) {
  return {
    shadowColor: shadow.shadowColor ?? shadow.color ?? '#000',
    shadowOpacity: shadow.shadowOpacity ?? shadow.opacity ?? 0.16,
    shadowRadius: shadow.shadowRadius ?? shadow.radius ?? 12,
    shadowOffset: shadow.shadowOffset ?? shadow.offset ?? { width: 0, height: 4 },
    elevation: shadow.elevation,
  };
}
