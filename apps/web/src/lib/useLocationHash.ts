'use client';

import { useSyncExternalStore } from 'react';
import { LOCATION_HASH_CHANGE_EVENT } from './locationHashEvents';

function subscribe(onChange: () => void) {
  window.addEventListener('hashchange', onChange);
  window.addEventListener('popstate', onChange);
  window.addEventListener(LOCATION_HASH_CHANGE_EVENT, onChange);
  return () => {
    window.removeEventListener('hashchange', onChange);
    window.removeEventListener('popstate', onChange);
    window.removeEventListener(LOCATION_HASH_CHANGE_EVENT, onChange);
  };
}

function currentHash() {
  return window.location.hash;
}

function serverHash() {
  return '';
}

export function useLocationHash() {
  return useSyncExternalStore(subscribe, currentHash, serverHash);
}
