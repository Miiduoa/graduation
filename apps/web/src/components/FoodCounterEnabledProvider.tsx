'use client';

import { createContext, useContext } from 'react';

const FoodCounterEnabledContext = createContext(false);

/** 伺服器讀 FOOD_COUNTER_ENABLED 後傳入；沒包 Provider 時視為關。 */
export function FoodCounterEnabledProvider({
  enabled,
  children,
}: {
  enabled: boolean;
  children: React.ReactNode;
}) {
  return (
    <FoodCounterEnabledContext.Provider value={enabled}>{children}</FoodCounterEnabledContext.Provider>
  );
}

export function useFoodCounterEnabled() {
  return useContext(FoodCounterEnabledContext);
}
