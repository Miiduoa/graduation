import React, { createContext, useContext } from 'react';
import { useUnreadMessagingCount } from '../hooks/useUnreadMessagingCount';

const UnreadMessagingContext = createContext(0);

/**
 * 交流（訊息）收進「我」之後，未讀私訊數同時要顯示在分頁列「我」與「我」頁的交流列。
 * 只在這裡訂閱一次，兩處共用同一個即時數字。
 */
export function UnreadMessagingProvider({ children }: { children: React.ReactNode }) {
  const count = useUnreadMessagingCount();
  return <UnreadMessagingContext.Provider value={count}>{children}</UnreadMessagingContext.Provider>;
}

/** 沒有 Provider（例如訪客畫面或單元測試）時為 0。 */
export function useUnreadMessagingBadge(): number {
  return useContext(UnreadMessagingContext);
}

export function unreadBadgeLabel(count: number): string {
  return count > 99 ? '99+' : String(count);
}
