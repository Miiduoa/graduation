'use client';

import { useEffect, useRef, useState } from 'react';
import { showAgentNotification } from '@/lib/agentPerception/notify';
import { mealsDue, type MenuReminders } from './menuReminders';

export function MenuReminderDelivery({
  state,
  schoolId,
  restaurantIds,
}: {
  state: MenuReminders;
  schoolId: string;
  restaurantIds: Set<string>;
}) {
  const [messages, setMessages] = useState<string[]>([]);
  const sent = useRef({ minute: -1, ids: new Set<string>() });
  useEffect(() => {
    if (!state.prefs.enabled || !state.items.length) return;
    const tick = () => {
      const now = new Date();
      const minute = Math.floor(now.getTime() / 60000);
      if (sent.current.minute !== minute) sent.current = { minute, ids: new Set() };
      const next: string[] = [];
      for (const item of state.items) {
        if (!restaurantIds.has(item.restaurant)) continue;
        for (const meal of mealsDue(item, state.prefs.lead, now)) {
          const id = item.id + '-' + meal.id;
          const title = item.name + ' · ' + meal.label + '菜單';
          const body = '距離 ' + meal.time + ' 用餐還有 ' + state.prefs.lead + ' 分鐘。';
          next.push(title + '。' + body);
          if (state.prefs.system && !sent.current.ids.has(id)) {
            sent.current.ids.add(id);
            void showAgentNotification({
              id: 'menu-' + id + '-' + minute,
              title,
              body,
              href:
                '/cafeteria/' +
                encodeURIComponent(item.restaurant) +
                '?schoolId=' +
                encodeURIComponent(schoolId),
            });
          }
        }
      }
      setMessages((previous) =>
        previous.length === next.length && previous.every((message, i) => message === next[i])
          ? previous
          : next,
      );
    };
    const first = window.setTimeout(tick, 0);
    const timer = window.setInterval(tick, 15000);
    window.addEventListener('focus', tick);
    document.addEventListener('visibilitychange', tick);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(timer);
      window.removeEventListener('focus', tick);
      document.removeEventListener('visibilitychange', tick);
    };
  }, [state, schoolId, restaurantIds]);
  return state.prefs.enabled && state.items.length > 0 && messages.length > 0 ? (
    <div role="status">
      {messages.map((msg, index) => (
        <p key={index}>{msg}</p>
      ))}
    </div>
  ) : null;
}
