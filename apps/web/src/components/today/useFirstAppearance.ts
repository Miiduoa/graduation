'use client';

import { useEffect, useState } from 'react';

// Keys that have already entered during this page session. Today remounts when
// the reader comes back to it, and its data refreshes in place; neither should
// replay an entrance for something the reader has already seen.
const appeared = new Set<string>();

/**
 * True only the first time `key` appears in this page session, so entrance
 * motion plays once per item instead of on every return to Today.
 */
export function useFirstAppearance(key: string): boolean {
  const [first] = useState(() => !appeared.has(key));
  useEffect(() => {
    appeared.add(key);
  }, [key]);
  return first;
}

/** Test helper: forget what has appeared. */
export function resetFirstAppearances() {
  appeared.clear();
}
