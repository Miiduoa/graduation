'use client';

import { createContext, useContext, type ReactNode } from 'react';
import { useTronClassConnectEntryVisible } from '@/lib/tronClassConnectEntry';

const TronClassConnectContext = createContext(false);

function TronClassConnectComputed({ children }: { children: ReactNode }) {
  const visible = useTronClassConnectEntryVisible();
  return (
    <TronClassConnectContext.Provider value={visible}>{children}</TronClassConnectContext.Provider>
  );
}

export function TronClassConnectProvider({
  enabled,
  children,
}: {
  enabled?: boolean;
  children: ReactNode;
}) {
  if (enabled !== undefined) {
    return (
      <TronClassConnectContext.Provider value={enabled}>{children}</TronClassConnectContext.Provider>
    );
  }
  return <TronClassConnectComputed>{children}</TronClassConnectComputed>;
}

export function useTronClassConnectEnabled() {
  return useContext(TronClassConnectContext);
}
