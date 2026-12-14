import {
  availableCalendarScopes,
  calendarScopeForRoute,
  calendarScopeRoute,
  calendarScopeStep,
  calendarScopes,
  type CalendarScope,
} from '../features/calendarScope';

const ALL = ['TodayHome', 'SmartCalendarScreen', 'PersonalCalendar', 'PersonalTimetable'];
const stack = (names: string[], routeNames: string[] = ALL) => ({
  index: names.length - 1,
  routes: names.map((name) => ({ name })),
  routeNames,
});

test.each(calendarScopes)('留在 $label 不重建頁面或重設日期', ({ id }) => {
  expect(calendarScopeStep(stack(['TodayHome', calendarScopeRoute(id)]), id, id)).toEqual({
    kind: 'stay',
  });
});

test.each([
  ['campus', 'SmartCalendarScreen'],
  ['personal', 'PersonalCalendar'],
  ['timetable', 'PersonalTimetable'],
] as const)('%s 範圍開啟 %s', (scope, route) => {
  expect(calendarScopeRoute(scope)).toBe(route);
  expect(calendarScopeForRoute(route)).toBe(scope);
});

test('舊名稱的同一個畫面也算同一個範圍', () => {
  expect(calendarScopeForRoute('Calendar')).toBe('personal');
  expect(calendarScopeForRoute('CourseSchedule')).toBe('timetable');
  expect(calendarScopeForRoute('CampusEventCalendarDraft')).toBeNull();
  expect(calendarScopeForRoute(undefined)).toBeNull();
});

test('第一次切換在同一個堆疊推入新範圍，不跨分頁', () => {
  expect(
    calendarScopeStep(stack(['TodayHome', 'SmartCalendarScreen']), 'campus', 'personal'),
  ).toEqual({ kind: 'push', route: 'PersonalCalendar' });
});

test('切回上一個範圍時返回，不再推入一層', () => {
  expect(
    calendarScopeStep(
      stack(['TodayHome', 'SmartCalendarScreen', 'PersonalCalendar']),
      'personal',
      'campus',
    ),
  ).toEqual({ kind: 'back' });
  expect(
    calendarScopeStep(stack(['LearnHome', 'Calendar', 'SmartCalendarScreen']), 'campus', 'personal'),
  ).toEqual({ kind: 'back' });
});

test('已經切換過一次再換第三個範圍時取代目前範圍，堆疊最多兩層行事曆', () => {
  expect(
    calendarScopeStep(
      stack(['TodayHome', 'SmartCalendarScreen', 'PersonalCalendar']),
      'personal',
      'timetable',
    ),
  ).toEqual({ kind: 'replace', route: 'PersonalTimetable' });
});

test('堆疊沒有註冊目標範圍時不跳到其他分頁', () => {
  expect(
    calendarScopeStep(
      stack(['MeHome', 'PersonalTimetable'], ['MeHome', 'PersonalTimetable']),
      'timetable',
      'campus',
    ),
  ).toEqual({ kind: 'unavailable' });
  expect(calendarScopeStep(undefined, 'campus', 'personal')).toEqual({ kind: 'unavailable' });
});

test('只列出這個堆疊能就地開啟的範圍', () => {
  expect(availableCalendarScopes({ routeNames: ALL }, 'campus')).toEqual([
    'campus',
    'personal',
    'timetable',
  ]);
  // 訪客堆疊沒有校園行事曆：只在個人與課表之間切換。
  expect(
    availableCalendarScopes({ routeNames: ['PersonalCalendar', 'PersonalTimetable'] }, 'personal'),
  ).toEqual(['personal', 'timetable']);
  expect(availableCalendarScopes(undefined, 'timetable' as CalendarScope)).toEqual(['timetable']);
});

test('範圍名稱完整，畫面上只顯示短名', () => {
  expect(calendarScopes.map((scope) => [scope.label, scope.short])).toEqual([
    ['校園行事曆', '校園'],
    ['個人行事曆', '個人'],
    ['我的課表', '課表'],
  ]);
});
