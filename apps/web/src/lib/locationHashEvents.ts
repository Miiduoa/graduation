/**
 * history.pushState/replaceState never fire hashchange, and neither does Next's
 * own same-page hash navigation. Code that rewrites the hash itself announces it
 * here so hash-driven UI (the desktop rail's current item) follows along.
 */
export const LOCATION_HASH_CHANGE_EVENT = 'campus:location-hash-change';

export function announceLocationHashChange() {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new Event(LOCATION_HASH_CHANGE_EVENT));
}
