/**
 * 校園行事曆／個人行事曆／我的課表 is one in-place switch, not three separate places.
 *
 * Each scope is a stack screen. Switching stays inside the stack the user is in
 * (every tab that opens one of the three registers all three), so Back after a switch
 * returns to the previous scope and Back from there leaves the calendar. Switching never
 * grows the stack past two scope screens.
 */
export const calendarScopes = [
  {
    id: 'campus',
    label: '校園行事曆',
    short: '校園',
    hint: '查看校園活動、作業截止與在這裡匯入的 iCal',
  },
  {
    id: 'personal',
    label: '個人行事曆',
    short: '個人',
    hint: '查看自己新增或匯入的活動與考試',
  },
  {
    id: 'timetable',
    label: '我的課表',
    short: '課表',
    hint: '查看每週上課時間',
  },
] as const;

export type CalendarScope = (typeof calendarScopes)[number]['id'];

/** The first name is the route a switch opens; the others are older names of the same screen. */
const scopeRoutes: Record<CalendarScope, readonly string[]> = {
  campus: ['SmartCalendarScreen'],
  personal: ['PersonalCalendar', 'Calendar'],
  timetable: ['PersonalTimetable', 'CourseSchedule'],
};

export function calendarScopeRoute(scope: CalendarScope): string {
  return scopeRoutes[scope][0];
}

export function calendarScopeForRoute(name: string | undefined): CalendarScope | null {
  if (!name) return null;
  for (const scope of calendarScopes) {
    if (scopeRoutes[scope.id].includes(name)) return scope.id;
  }
  return null;
}

export type CalendarScopeStack = {
  index: number;
  routes: readonly { name: string }[];
  routeNames?: readonly string[];
};

export type CalendarScopeStep =
  | { kind: 'stay' }
  /** The previous screen is the requested scope: go back to it. */
  | { kind: 'back' }
  /** Already two scopes deep: swap the current scope so the stack does not grow. */
  | { kind: 'replace'; route: string }
  | { kind: 'push'; route: string }
  /** This stack does not host the requested scope. */
  | { kind: 'unavailable' };

export function calendarScopeStep(
  stack: CalendarScopeStack | null | undefined,
  current: CalendarScope,
  next: CalendarScope,
): CalendarScopeStep {
  if (current === next) return { kind: 'stay' };
  if (!stack || !Array.isArray(stack.routes)) return { kind: 'unavailable' };
  const previous = stack.index > 0 ? stack.routes[stack.index - 1] : undefined;
  const previousScope = calendarScopeForRoute(previous?.name);
  if (previousScope === next) return { kind: 'back' };
  const route = calendarScopeRoute(next);
  if (!stack.routeNames?.includes(route)) return { kind: 'unavailable' };
  if (previousScope) return { kind: 'replace', route };
  return { kind: 'push', route };
}

/** Scopes this stack can show in place; the current one is always listed. */
export function availableCalendarScopes(
  stack: Pick<CalendarScopeStack, 'routeNames'> | null | undefined,
  current: CalendarScope,
): CalendarScope[] {
  return calendarScopes
    .map((scope) => scope.id)
    .filter(
      (scope) => scope === current || !!stack?.routeNames?.includes(calendarScopeRoute(scope)),
    );
}
