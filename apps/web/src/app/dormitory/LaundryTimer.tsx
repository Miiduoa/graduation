'use client';

import { useEffect, useState } from 'react';

/** Compute from the stored finish time even when a hidden tab has skipped ticks. */
export function LaundryTimer({ endAt }: { endAt: number | null }) {
  const [now, setNow] = useState(Date.now);
  const active = endAt !== null && endAt > now;
  useEffect(() => {
    if (!active) return;
    const tick = () => setNow(Date.now());
    const clock = window.setInterval(tick, 1000);
    window.addEventListener('focus', tick);
    document.addEventListener('visibilitychange', tick);
    return () => {
      window.clearInterval(clock);
      window.removeEventListener('focus', tick);
      document.removeEventListener('visibilitychange', tick);
    };
  }, [active]);
  if (!endAt) return <>尚未開始</>;
  if (!active) return <>預估已完成</>;
  const seconds = Math.ceil((endAt - now) / 1000);
  return <span role="timer" aria-live="off">
    {String(Math.floor(seconds / 60)).padStart(2, '0')}:{String(seconds % 60).padStart(2, '0')}
  </span>;
}

/** A browser notification is available only while this workspace stays mounted. */
export function LaundryReminder({ endAt, enabled, onComplete }: {
  endAt: number;
  enabled: boolean;
  onComplete: (now: number) => void;
}) {
  useEffect(() => {
    const delay = endAt - Date.now();
    if (delay <= 0 || delay > 2147483647) return;
    const timer = window.setTimeout(() => {
      onComplete(Date.now());
      if (!enabled || typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
      try {
        new Notification('洗衣計時結束', { tag: 'nuni-dorm-laundry' });
      } catch {
        // Browsers without desktop notifications still get the in-page alert.
      }
    }, delay);
    return () => window.clearTimeout(timer);
  }, [enabled, endAt, onComplete]);
  return null;
}
