'use client';

import { createContext, useContext } from 'react';

/**
 * What Today already knows, so the home composer can offer starters that fit
 * the moment. Starters only prefill the draft; they never send.
 */
export type TodayAssistantSignals = {
  /** Taipei wall-clock hour, or null before the client clock is known. */
  hour: number | null;
  hasClassAhead: boolean;
  hasWork: boolean;
};

export const TodayAssistantContext = createContext<TodayAssistantSignals | null>(null);

export function useTodayAssistantSignals(): TodayAssistantSignals | null {
  return useContext(TodayAssistantContext);
}
