import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import * as Linking from 'expo-linking';

/**
 * 開啟 App 的連結（冷啟動 initial URL）每次啟動只處理一次。
 *
 * NavigationContainer 每次掛載都會呼叫 linking.getInitialURL；公開入口與學校分頁之間切換、
 * 換學校或重新讀取帳號資料都會重新掛載導覽，若每次都回傳同一個 initial URL，
 * 使用者早已離開的連結頁會一再被推回畫面。
 *
 * 冷啟動時帳號還在還原，公開入口只是過渡畫面：過渡期間讀到的連結先不算用掉，
 * 等確定停在哪一個導覽後（學校分頁，或狀態已確定的公開入口）才算處理過。
 */
export type LaunchLink = {
  /** provisional：這個導覽可能只是過渡畫面，讀取後仍保留給下一個導覽。 */
  initialURL(options?: { provisional?: boolean }): Promise<string | null>;
  /** 標記這次啟動的連結已由目前的導覽處理。 */
  settle(): void;
};

export function createLaunchLink(
  read: () => Promise<string | null> = () => Linking.getInitialURL(),
): LaunchLink {
  let url: Promise<string | null> | null = null;
  let settled = false;
  return {
    initialURL({ provisional = false } = {}) {
      if (settled) return Promise.resolve(null);
      if (!provisional) settled = true;
      url ??= read().catch(() => null);
      return url;
    },
    settle() {
      settled = true;
    },
  };
}

const LaunchLinkContext = createContext<LaunchLink | null>(null);

export function LaunchLinkProvider({ children }: { children: React.ReactNode }) {
  const [launchLink] = useState(() => createLaunchLink());
  return <LaunchLinkContext.Provider value={launchLink}>{children}</LaunchLinkContext.Provider>;
}

/**
 * 給導覽的 getInitialURL 使用。provisional 為 true 時讀取不算用掉；
 * 變成 false（狀態已確定且這個導覽仍在畫面上）時，視為這個導覽已處理這次啟動的連結。
 */
export function useLaunchInitialURL(provisional: boolean): () => Promise<string | null> {
  const launchLink = useContext(LaunchLinkContext);
  const provisionalRef = useRef(provisional);
  provisionalRef.current = provisional;

  useEffect(() => {
    if (launchLink && !provisional) launchLink.settle();
  }, [launchLink, provisional]);

  return useCallback(
    () =>
      launchLink
        ? launchLink.initialURL({ provisional: provisionalRef.current })
        : // 沒有 Provider（單獨測試導覽）時維持原本的行為。
          Linking.getInitialURL(),
    [launchLink],
  );
}
