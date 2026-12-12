import type { NavigatorScreenParams } from '@react-navigation/native';
import type { RootTabName } from './rootNavigation';
import type { PreAuthStackParamList } from '../screens/preAuthTypes';

/**
 * 公開殼層（訪客與只登入 nuni 帳號）的五個分頁與全域助理。
 *
 * 畫面上的分頁名稱、圖示與順序和學校殼層相同（見 CampusTabBar／ShellTabBar），但 route key 刻意不同：
 * 公開容器裡沒有任何學校分頁，safeNavigate／canNavigateToMobileService 依 routeRegistry
 * 推得的學校分頁名稱（Today、助理…）在這裡找不到，就不會把學校專屬路由派送到公開容器。
 */
export type PublicTabParamList = {
  PublicToday: NavigatorScreenParams<PreAuthStackParamList> | undefined;
  PublicExplore: NavigatorScreenParams<PreAuthStackParamList> | undefined;
  PublicAssistant: NavigatorScreenParams<PreAuthStackParamList> | undefined;
  PublicConnect: NavigatorScreenParams<PreAuthStackParamList> | undefined;
  PublicLearn: NavigatorScreenParams<PreAuthStackParamList> | undefined;
  PublicMe: NavigatorScreenParams<PreAuthStackParamList> | undefined;
};

export type PublicTabName = keyof PublicTabParamList;
export type PublicRouteName = keyof PreAuthStackParamList;

type PublicTab = {
  name: PublicTabName;
  /** 對應的學校殼層分頁；兩個殼層切換時用來保留目前分頁。 */
  shellTab: RootTabName;
  /** 這個分頁堆疊的首頁。 */
  home: PublicRouteName;
};

/** 順序與學校殼層的分頁列一致：今天｜課務｜校園｜交流｜我的。 */
export const PUBLIC_TABS: readonly PublicTab[] = [
  { name: 'PublicToday', shellTab: 'Today', home: 'PublicTodayHome' },
  { name: 'PublicLearn', shellTab: '學習', home: 'PublicLearnHome' },
  { name: 'PublicExplore', shellTab: '校園', home: 'CampusDirectory' },
  { name: 'PublicConnect', shellTab: '訊息', home: 'PublicConnectHome' },
  { name: 'PublicMe', shellTab: '我的', home: 'LoginLanding' },
];

export const PUBLIC_STACKS: readonly PublicTab[] = [
  ...PUBLIC_TABS,
  { name: 'PublicAssistant', shellTab: '助理', home: 'AIChat' },
];

export function publicTabForShellTab(tab: RootTabName): PublicTabName {
  return PUBLIC_STACKS.find((entry) => entry.shellTab === tab)?.name ?? 'PublicToday';
}

export function shellTabForPublicTab(name: string | undefined): RootTabName | null {
  return PUBLIC_STACKS.find((entry) => entry.name === name)?.shellTab ?? null;
}

export function publicTabHome(name: PublicTabName): PublicRouteName {
  return PUBLIC_STACKS.find((entry) => entry.name === name)!.home;
}

/** 公開分頁首頁：導覽重新掛載後停在這裡，代表使用者還沒有開啟其他頁面。 */
export function isPublicTabHome(route: string | undefined): boolean {
  return PUBLIC_STACKS.some((entry) => entry.home === route);
}
