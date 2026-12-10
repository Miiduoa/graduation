/**
 * safeNavigate — 容錯 navigation 包裝（含 cross-tab 自動處理）
 *
 * 解決問題：
 *   1. React Navigation 的 `navigate('NotFoundRoute')` 不會 throw，按鈕看起來「沒反應」
 *   2. Cross-tab navigation：當前 navigator 沒有目標 route → 自動查 routeRegistry 找 tab，
 *      用 `navigate(tabName, { screen, params })` 跨 tab 跳轉
 *   3. 找不到 → 顯示明確 fallback Alert，不會 silent
 */
import { Alert } from 'react-native';
import { resolveDeprecatedNavigation } from '../app/deprecatedRouteRedirect';
import { isRouteRegistered, resolveNestForRoute, resolveTabForRoute } from './routeRegistry';

export interface SafeNavigateOptions {
  /** 首次開啟跨分頁堆疊時，從首頁或目的頁開始；不重設已開啟的堆疊。 */
  crossTabInitialRoute?: 'home' | 'destination';
  fallbackRoute?: string;
  fallbackParams?: Record<string, unknown>;
  /** 找不到 route 時顯示的提示文字；給 null 表示靜默 */
  fallbackMessage?: string | null;
  /** 改變 Alert 標題（預設「無法開啟」） */
  fallbackTitle?: string;
}

// Re-export 給其他模組使用
export { isRouteRegistered, resolveNestForRoute, resolveTabForRoute, ROUTE_TO_TAB } from './routeRegistry';

/** 依巢狀對照組成跨分頁導覽參數：巢狀 route 需多帶一層 screen。 */
function crossTabParams(
  route: string,
  params: Record<string, unknown> | undefined,
  initial: boolean,
): Record<string, unknown> {
  const nest = resolveNestForRoute(route);
  if (!nest) return { screen: route, params, initial };
  return {
    screen: nest,
    params: { screen: route, params, initial },
    initial,
  };
}

export function safeNavigate(
  navigation:
    | {
        navigate?: (route: string, params?: Record<string, unknown>) => void;
        getState?: () => unknown;
        getParent?: () => unknown;
      }
    | null
    | undefined,
  route: string,
  params?: Record<string, unknown>,
  options: SafeNavigateOptions = {},
): boolean {
  const navigate = navigation?.navigate;
  const showFallback = (msg?: string) => {
    if (options.fallbackMessage === null) return;
    const title = options.fallbackTitle ?? '無法開啟';
    Alert.alert(
      title,
      options.fallbackMessage ?? msg ?? `「${route}」目前無法存取，請稍後再試或回到主畫面。`,
    );
  };

  if (typeof navigate !== 'function') {
    showFallback(`navigation 物件不可用`);
    return false;
  }

  // Step 1: 試試當前 stack（最快）。訪客 PreAuth 仍註冊 Map，不可先改寫成 MapV2。
  if (isRouteRegistered(navigation, route)) {
    try {
      navigate(route, params);
      return true;
    } catch {
      /* fall through to fallback handling */
    }
  }

  const initial = options.crossTabInitialRoute === 'destination';

  // Step 1b: 未再掛在現行 navigator 的舊路由（Map、ARNavigation、CampusGame…）。
  // Clubs / Career / Dormitory 仍在 ROUTE_TO_TAB，不可被 deprecated 表蓋掉。
  const deprecated = resolveDeprecatedNavigation(route, params);
  if (deprecated && !resolveTabForRoute(route)) {
    try {
      navigate(
        deprecated.tab,
        deprecated.nest
          ? {
              screen: deprecated.nest,
              params: { screen: deprecated.screen, params: deprecated.params, initial },
              initial,
            }
          : { screen: deprecated.screen, params: deprecated.params, initial },
      );
      return true;
    } catch {
      /* fall through */
    }
  }

  // Step 2: route 不在當前 navigator → 看 routeRegistry 找 tab
  const targetTab = resolveTabForRoute(route);
  if (targetTab) {
    try {
      // navigate('TabName', { screen: 'RouteName', params: {...} })
      // 巢狀 route（例如助理分頁內的校園堆疊）需多帶一層 screen 參數。
      // 預設保留分頁首頁；明確的往返任務可讓首次返回直接回到來源。
      // 兩種模式都沿用已存在的 stack，不重設其路由、參數或返回順序。
      navigate(targetTab, crossTabParams(route, params, initial));
      return true;
    } catch {
      // fallback
    }
  }

  // Step 3: fallbackRoute（caller 指定的）
  if (options.fallbackRoute) {
    const fbTab = resolveTabForRoute(options.fallbackRoute);
    try {
      if (fbTab) {
        navigate(
          fbTab,
          crossTabParams(
            options.fallbackRoute,
            options.fallbackParams,
            options.crossTabInitialRoute === 'destination',
          ),
        );
      } else {
        navigate(options.fallbackRoute, options.fallbackParams);
      }
      return true;
    } catch {
      /* swallow */
    }
  }

  showFallback();
  return false;
}
