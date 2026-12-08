'use client';

import { useSyncExternalStore } from 'react';

/**
 * One shared, minute-level clock for deadlines and countdowns.
 *
 * Every subscriber reads the same value, and a single timer wakes on the next
 * minute boundary (deadlines are set to the minute), so a long list of
 * assignments re-renders at most once a minute instead of running one
 * interval per row. Returning to a background tab refreshes it immediately.
 */
const MINUTE = 60_000;
const listeners = new Set<() => void>();
let current: number | null = null;
let timer: ReturnType<typeof setTimeout> | undefined;

function minuteOf(time: number) {
  return Math.floor(time / MINUTE);
}

function publish() {
  current = Date.now();
  listeners.forEach((listener) => listener());
}

function schedule() {
  clearTimeout(timer);
  // Wake just after the boundary so a deadline at hh:mm reads as passed.
  timer = setTimeout(
    () => {
      publish();
      schedule();
    },
    MINUTE - (Date.now() % MINUTE) + 20,
  );
}

function refreshWhenVisible() {
  if (document.visibilityState !== 'visible') return;
  if (current === null || minuteOf(Date.now()) !== minuteOf(current)) publish();
  schedule();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  if (listeners.size === 1) {
    schedule();
    document.addEventListener('visibilitychange', refreshWhenVisible);
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size > 0) return;
    clearTimeout(timer);
    timer = undefined;
    document.removeEventListener('visibilitychange', refreshWhenVisible);
  };
}

function getSnapshot() {
  // Without subscribers nothing advances the shared value; start fresh in a new minute.
  if (current === null || (listeners.size === 0 && minuteOf(Date.now()) !== minuteOf(current))) {
    current = Date.now();
  }
  return current;
}

function getServerSnapshot() {
  return null;
}

/** The current time, updated once a minute; `null` during server render and hydration. */
export function useMinuteClock(): number | null {
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}
