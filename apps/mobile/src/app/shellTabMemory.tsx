import React, { createContext, useContext, useMemo, useRef, type ReactNode } from 'react';
import type { NavigationState, PartialState } from '@react-navigation/native';
import type { RootTabName } from './rootNavigation';

/**
 * 學校連線就緒或失效時，App 會在公開殼層與學校殼層之間切換（兩個 NavigationContainer）。
 * 這裡記住使用者目前所在的分頁，讓下一個殼層從同一個分頁開始，而不是每次都回到「今天」。
 * 只記分頁，不記任何頁面參數或帳號資料。放在學校範圍重新掛載的 Provider 之外。
 */
type Memory = { current: RootTabName };

const ShellTabMemoryContext = createContext<Memory | null>(null);

export function ShellTabMemoryProvider({ children }: { children: ReactNode }) {
  const memory = useRef<RootTabName>('Today');
  return <ShellTabMemoryContext.Provider value={memory}>{children}</ShellTabMemoryContext.Provider>;
}

type ContainerState = NavigationState | PartialState<NavigationState> | undefined;

/** 根導覽狀態目前聚焦的分頁（交給 toShellTab 轉成學校殼層的分頁名稱）。 */
export function focusedTabName(state: ContainerState): string | undefined {
  if (!state?.routes?.length) return undefined;
  const index = typeof state.index === 'number' ? state.index : state.routes.length - 1;
  return state.routes[index]?.name;
}

export function useShellTabMemory() {
  const memory = useContext(ShellTabMemoryContext);
  return useMemo(
    () => ({
      /** 沒有 Provider（單獨測試導覽）時一律從「今天」開始。 */
      initial: (): RootTabName => memory?.current ?? 'Today',
      remember: (state: ContainerState, toShellTab: (name: string | undefined) => RootTabName | null) => {
        const tab = toShellTab(focusedTabName(state));
        if (memory && tab) memory.current = tab;
      },
    }),
    [memory],
  );
}
