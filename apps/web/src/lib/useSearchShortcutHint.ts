import { useSyncExternalStore } from 'react';

const subscribe = () => () => {};

function onApplePlatform() {
  const device = navigator as Navigator & { userAgentData?: { platform?: string } };
  const platform = device.userAgentData?.platform || device.platform || '';
  return /mac|iphone|ipad|ipod/i.test(platform);
}

const clientHint = () => (onApplePlatform() ? '⌘K' : 'Ctrl K');
const serverHint = () => null;

/**
 * The search shortcut as this device's keyboard labels it.
 * Null until the device is known, so the page never shows the other platform's keys.
 */
export function useSearchShortcutHint(): string | null {
  return useSyncExternalStore(subscribe, clientHint, serverHint);
}
