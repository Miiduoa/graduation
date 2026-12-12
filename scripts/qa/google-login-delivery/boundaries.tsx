import { useSyncExternalStore, type AnchorHTMLAttributes } from 'react';

// This fixture replaces only the session provider and Next's router component.
export function useNuniSession() {
  return useSyncExternalStore(window.googleDeliveryFixture.subscribe, window.googleDeliveryFixture.session);
}
export default function Link(props: AnchorHTMLAttributes<HTMLAnchorElement>) {
  return <a {...props} />;
}
