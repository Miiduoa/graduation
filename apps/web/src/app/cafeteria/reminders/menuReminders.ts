import {
  escapeIcsText,
  foldIcsLine,
  utcIcsStamp,
} from '@campus/shared/src/imports/icalendarSerialization';

export const days = [
  { id: 1, label: '週一', code: 'MO' },
  { id: 2, label: '週二', code: 'TU' },
  { id: 3, label: '週三', code: 'WE' },
  { id: 4, label: '週四', code: 'TH' },
  { id: 5, label: '週五', code: 'FR' },
  { id: 6, label: '週六', code: 'SA' },
  { id: 0, label: '週日', code: 'SU' },
];
export const meals = [
  { id: 'breakfast', label: '早餐', time: '07:00', minutes: 420 },
  { id: 'lunch', label: '午餐', time: '11:30', minutes: 690 },
  { id: 'dinner', label: '晚餐', time: '17:00', minutes: 1020 },
] as const;
export const leads = [15, 30, 60];
export type Meal = (typeof meals)[number]['id'];
export type Reminder = {
  id: string;
  restaurant: string;
  name: string;
  days: number[];
  meals: Meal[];
  enabled: boolean;
};
export type Preferences = { enabled: boolean; system: boolean; lead: number };
export type MenuReminders = { items: Reminder[]; prefs: Preferences };
export const initial: MenuReminders = {
  items: [],
  prefs: { enabled: true, system: false, lead: 30 },
};

export function reminderKey(school: string, uid?: string, account?: string) {
  return 'campus:menu-reminders:v1:' + JSON.stringify([school, uid ?? null, account ?? null]);
}

export function parseReminders(raw: string): MenuReminders | null {
  if (raw === '') return initial;
  try {
    const value = JSON.parse(raw);
    const prefs = value?.prefs;
    if (
      !prefs ||
      typeof prefs.enabled !== 'boolean' ||
      typeof prefs.system !== 'boolean' ||
      !leads.includes(prefs.lead) ||
      !Array.isArray(value.items)
    )
      return null;
    const ids = new Set<string>();
    for (const item of value.items) {
      if (
        !item ||
        typeof item.id !== 'string' ||
        !/^[a-z\d-]{1,80}$/i.test(item.id) ||
        ids.has(item.id) ||
        typeof item.name !== 'string' ||
        !item.name ||
        typeof item.restaurant !== 'string' ||
        !item.restaurant ||
        typeof item.enabled !== 'boolean' ||
        !Array.isArray(item.days) ||
        !item.days.length ||
        !item.days.every((entry: unknown) => days.some((day) => day.id === entry)) ||
        !Array.isArray(item.meals) ||
        !item.meals.length ||
        !item.meals.every((entry: unknown) => meals.some((meal) => meal.id === entry))
      )
        return null;
      ids.add(item.id);
    }
    return value;
  } catch {
    return null;
  }
}

export function scheduleSummary(item: Reminder) {
  const selected = days.filter((day) => item.days.includes(day.id));
  const list = selected.map((day) => day.id).join(',');
  const weekdays =
    list === '1,2,3,4,5,6,0'
      ? '每天'
      : list === '1,2,3,4,5'
        ? '平日'
        : list === '6,0'
          ? '週末'
          : selected.map((day) => day.label).join('、');
  return [
    weekdays,
    ...meals
      .filter((meal) => item.meals.includes(meal.id))
      .map((meal) => meal.label + ' ' + meal.time),
  ].join(' · ');
}

// Taiwanese campuses use UTC+08:00. Calendar files carry an explicit zone so
// a reader in a different time zone sees the same campus meal.
const taipeiOffset = 8 * 60 * 60 * 1000;
export function mealsDue(item: Reminder, lead: number, now: Date) {
  const local = new Date(now.getTime() + taipeiOffset);
  const minutes = local.getUTCHours() * 60 + local.getUTCMinutes();
  if (!item.enabled || !item.days.includes(local.getUTCDay())) return [];
  return meals.filter((meal) => item.meals.includes(meal.id) && meal.minutes - lead === minutes);
}

export function reminderCalendar(item: Reminder, lead: number, now = new Date()) {
  const selected = days.filter((day) => item.days.includes(day.id));
  if (
    !Number.isFinite(now.getTime()) ||
    !selected.length ||
    !leads.includes(lead) ||
    !item.meals.length
  )
    throw new Error('無法建立行事曆檔');
  const local = new Date(now.getTime() + taipeiOffset);
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//nuni//Menu Reminders//ZH-TW',
    'CALSCALE:GREGORIAN',
    'BEGIN:VTIMEZONE',
    'TZID:Asia/Taipei',
    'BEGIN:STANDARD',
    'DTSTART:19700101T000000',
    'TZOFFSETFROM:+0800',
    'TZOFFSETTO:+0800',
    'TZNAME:CST',
    'END:STANDARD',
    'END:VTIMEZONE',
  ];
  for (const meal of meals.filter((entry) => item.meals.includes(entry.id))) {
    const first = new Date(local);
    first.setUTCHours(0, meal.minutes, 0, 0);
    while (
      !item.days.includes(first.getUTCDay()) ||
      first.getTime() - lead * 60000 < local.getTime()
    ) {
      first.setUTCDate(first.getUTCDate() + 1);
    }
    const title = escapeIcsText(item.name + ' · ' + meal.label + '菜單');
    lines.push(
      'BEGIN:VEVENT',
      'UID:' + item.id + '-' + meal.id + '@menu.nuni',
      'DTSTAMP:' + utcIcsStamp(now),
      'DTSTART;TZID=Asia/Taipei:' + utcIcsStamp(first).slice(0, -1),
      'RRULE:FREQ=WEEKLY;BYDAY=' + selected.map((day) => day.code).join(','),
      'SUMMARY:' + title,
      'BEGIN:VALARM',
      'ACTION:DISPLAY',
      'TRIGGER:-PT' + lead + 'M',
      'DESCRIPTION:' + title,
      'END:VALARM',
      'END:VEVENT',
    );
  }
  return [...lines, 'END:VCALENDAR'].map(foldIcsLine).join('\r\n') + '\r\n';
}
