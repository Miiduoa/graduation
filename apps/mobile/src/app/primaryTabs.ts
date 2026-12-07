import type { GeneratedButtonIconId } from '../ui/generatedButtonIcons';
import { tabsWithMessages } from './tabsWithMessages';

/** 對話首頁的分頁 route key（新增；既有 route key 全部保留）。 */
export const NUNI_TAB_KEY = 'Nuni' as const;
export const TODAY_TAB_KEY = 'Today' as const;
export const ME_TAB_KEY = '我的' as const;

export type PrimaryTab = {
  key: string;
  label: string;
  /** null 代表 nuni 標記（存在感光點），不使用一般圖示。 */
  icon: GeneratedButtonIconId | null;
};

type RoleTab = { key: string; label: string; icon: GeneratedButtonIconId };

/**
 * 手機分頁列收斂為三個：今天｜nuni（中間、預設）｜我。
 * 角色差異沿用 usePermissions().tabs：每個角色原本能去的入口都還在，
 * 只是探索、課務（店家帳號顯示為「店家」）與交流改從「我」的應用清單進入；
 * route 仍註冊在分頁導覽中，深層連結、通知與 navigate('學習', …) 不受影響。
 */
export function primaryTabsForRole(roleTabs: RoleTab[]): { bar: PrimaryTab[]; apps: RoleTab[] } {
  const destinations = tabsWithMessages(roleTabs) as RoleTab[];
  const today = destinations.find((tab) => tab.key === TODAY_TAB_KEY);
  const me = destinations.find((tab) => tab.key === ME_TAB_KEY);
  const bar: PrimaryTab[] = [
    ...(today ? [{ key: today.key, label: '今天', icon: today.icon }] : []),
    { key: NUNI_TAB_KEY, label: 'nuni', icon: null },
    ...(me ? [{ key: me.key, label: '我', icon: me.icon }] : []),
  ];
  const apps = destinations.filter((tab) => tab.key !== TODAY_TAB_KEY && tab.key !== ME_TAB_KEY);
  return { bar, apps };
}

/**
 * 目前所在分頁對應到分頁列的哪一格：收進「我」的應用（探索、課務、交流）
 * 以「我」標示目前位置，點「我」即可回到應用清單。
 */
export function barKeyForRoute(
  routeName: string,
  tabs: { bar: PrimaryTab[]; apps: RoleTab[] },
): string | null {
  if (tabs.bar.some((tab) => tab.key === routeName)) return routeName;
  if (tabs.apps.some((tab) => tab.key === routeName)) {
    return tabs.bar.some((tab) => tab.key === ME_TAB_KEY) ? ME_TAB_KEY : null;
  }
  return null;
}
