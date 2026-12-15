import * as fs from 'fs';
import * as path from 'path';
import { agentActivityAreaForPath, agentActivityEvent } from '@campus/shared/src/agentActivity';
import {
  AGENT_ROUTE_TABLE,
  agentHrefOpens,
  agentPathForRoute,
  agentRouteForHref,
  type AgentTabName,
} from '../services/agentPerception/routes';

/**
 * The route names are checked against the navigator source itself: the tab names in App.tsx
 * (AppTabNavigator), each tab's stack (校園 and 訊息 are tabs again), and PreAuthStack.
 */
const MOBILE = path.resolve(__dirname, '..', '..');
const read = (file: string) => fs.readFileSync(path.join(MOBILE, file), 'utf8');
const names = (source: string, element: string) =>
  new Set([...source.matchAll(new RegExp(`<${element}[\\s\\S]*?name="([^"]+)"`, 'g'))].map((match) => match[1]));

const TAB_STACKS: Record<AgentTabName, string> = {
  Today: 'src/screens/HomeStack.tsx',
  學習: 'src/screens/LearnStack.tsx',
  校園: 'src/screens/MapStack.tsx',
  訊息: 'src/screens/MessagesStack.tsx',
  我的: 'src/screens/MeStack.tsx',
  助理: 'src/screens/AssistantStack.tsx',
};
const tabs = names(read('App.tsx'), 'Tab\\.Screen');
const stackScreens = Object.fromEntries(
  Object.entries(TAB_STACKS).map(([tab, file]) => [tab, names(read(file), 'Stack\\.Screen')]),
) as Record<AgentTabName, Set<string>>;
const publicScreens = names(read('src/screens/PreAuthStack.tsx'), 'Stack\\.Screen');
const allSchoolScreens = new Set([
  ...Object.values(stackScreens).flatMap((set) => [...set]),
]);

const school = { nav: 'school' as const, schoolId: 'pu' };
const publicNav = { nav: 'public' as const, schoolId: 'pu' };

describe('navigator source', () => {
  it('is read correctly', () => {
    expect([...tabs].sort()).toEqual(['Today', '助理', '學習', '我的', '校園', '訊息'].sort());
    expect(stackScreens.助理.has('校園')).toBe(true);
    expect(stackScreens.我的.has('訊息')).toBe(true);
    expect(stackScreens.校園.has('Dormitory')).toBe(true);
    expect(stackScreens.訊息.has('Notifications')).toBe(true);
    expect(stackScreens.Today.has('TodayHome')).toBe(true);
    expect(publicScreens.has('AIChat')).toBe(true);
    expect(publicScreens.has('AgentPerceptionSettings')).toBe(true);
    expect(read('src/screens/PreAuthStack.tsx')).toMatch(
      /const SCHOOL_INDEPENDENT_ROUTES[\s\S]*'AgentPerceptionSettings'[\s\S]*\)/,
    );
  });
});

describe('agentRouteForHref', () => {
  it.each<[string | null, { tab: string; nest?: string; screen: string }, string]>([
    ['/timetable', { tab: '學習', screen: 'PersonalTimetable' }, 'PersonalTimetable'],
    ['/calendar', { tab: '學習', screen: 'PersonalCalendar' }, 'PersonalCalendar'],
    ['/announcements', { tab: 'Today', screen: '公告總覽' }, '公告總覽'],
    ['/dormitory', { tab: '校園', screen: 'Dormitory' }, 'Dormitory'],
    ['/messages?view=unread', { tab: '訊息', screen: 'Notifications' }, 'AgentPerceptionSettings'],
    ['/dms', { tab: '訊息', screen: 'Dms' }, 'AgentPerceptionSettings'],
    ['/classroom', { tab: '學習', screen: 'CoursesHome' }, 'AgentPerceptionSettings'],
    // A reminder has no page of its own: it lands on the screen that holds the list, which every
    // role and both navigations have (the Today card is the student's only).
    [null, { tab: '我的', screen: 'AgentPerceptionSettings' }, 'AgentPerceptionSettings'],
    // 「回今日頁面」: the Today page where there is one.
    ['/', { tab: 'Today', screen: 'TodayHome' }, 'AgentPerceptionSettings'],
    ['/today', { tab: 'Today', screen: 'TodayHome' }, 'AgentPerceptionSettings'],
    ['/events', { tab: 'Today', screen: '活動總覽' }, '活動總覽'],
    ['/library', { tab: '校園', screen: 'Library' }, 'Library'],
    ['/bus', { tab: '校園', screen: 'BusV2' }, 'BusSchedule'],
    ['/food', { tab: '校園', screen: '餐廳總覽' }, 'AgentPerceptionSettings'],
    // Changed in review: 「開啟持續留意」 (agentAsk) links here; it must open the screen that has the switch.
    ['/settings?section=assistant', { tab: '我的', screen: 'AgentPerceptionSettings' }, 'AgentPerceptionSettings'],
    ['/settings', { tab: '我的', screen: 'Settings' }, 'AgentPerceptionSettings'],
    ['/nowhere', { tab: '我的', screen: 'AgentPerceptionSettings' }, 'AgentPerceptionSettings'],
  ])('%s', (href, schoolTarget, publicTarget) => {
    expect(agentRouteForHref(href, school)).toEqual({ nav: 'school', ...schoolTarget });
    expect(agentRouteForHref(href, publicNav)).toEqual({ nav: 'public', screen: publicTarget });
  });

  it('keeps orders source and grades tab, and maps map/accessibility to AccessibleRoute', () => {
    expect(agentRouteForHref('/orders?source=campus', school)).toEqual({
      nav: 'school',
      tab: '校園',
      screen: 'StudentOrders',
      params: { source: 'campus' },
    });
    expect(agentRouteForHref('/grades?tab=feedback', school)).toEqual({
      nav: 'school',
      tab: '學習',
      screen: 'Grades',
      params: { tab: 'feedback' },
    });
    expect(agentRouteForHref('/map/accessibility?destination=圖書館', school)).toEqual({
      nav: 'school',
      tab: '校園',
      screen: 'AccessibleRoute',
      params: { destination: '圖書館' },
    });
  });

  it('opens one announcement with its id and the campus, in both navigations', () => {
    expect(agentRouteForHref('/announcements/a%20b', school)).toEqual({
      nav: 'school',
      tab: 'Today',
      screen: '公告詳情',
      params: { id: 'a b', schoolId: 'pu' },
    });
    expect(agentRouteForHref('/announcements/n1', publicNav)).toEqual({ nav: 'public', screen: '公告詳情', params: { id: 'n1', schoolId: 'pu' } });
  });

  it.each(['https://evil.example/timetable', '//evil.example/timetable', 'javascript:alert(1)', '/announcements/%E0%A4%A', '/food/../dms/x', 42])(
    'never follows %s and lands on the fallback',
    (href) => {
      expect(agentRouteForHref(href as string, school)).toEqual({ nav: 'school', tab: '我的', screen: 'AgentPerceptionSettings' });
      expect(agentRouteForHref(href as string, publicNav)).toEqual({ nav: 'public', screen: 'AgentPerceptionSettings' });
      expect(agentHrefOpens(href as string, school)).toBe(false);
      expect(agentHrefOpens(href as string, publicNav)).toBe(false);
    },
  );

  it('says which links have a page of their own in a navigation', () => {
    const opens = (href: string | null) => [agentHrefOpens(href, school), agentHrefOpens(href, publicNav)];
    expect(opens('/timetable')).toEqual([true, true]);
    expect(opens('/announcements/n1')).toEqual([true, true]);
    expect(opens('/settings?section=assistant')).toEqual([true, true]);
    // Pages only the school navigation has.
    expect(opens('/classroom')).toEqual([true, false]);
    expect(opens('/')).toEqual([true, false]);
    expect(opens('/today')).toEqual([true, false]);
    expect(opens('/settings')).toEqual([true, false]);
    // No page anywhere: a reminder, an unknown page.
    expect(opens(null)).toEqual([false, false]);
    expect(opens('/nowhere')).toEqual([false, false]);
    expect(opens('')).toEqual([false, false]);
  });

  it('opens exactly the links it says it opens: the fallback is never reached through one of them', () => {
    const fallbackOf = { school: agentRouteForHref(null, school), public: agentRouteForHref(null, publicNav) };
    for (const head of Object.keys(AGENT_ROUTE_TABLE.targets)) {
      for (const [ctx, key] of [[school, 'school'], [publicNav, 'public']] as const) {
        const href = `/${head}`;
        const route = agentRouteForHref(href, ctx);
        // A page of its own is never the fallback; no page of its own is always the fallback.
        expect({ href, key, same: JSON.stringify(route) === JSON.stringify(fallbackOf[key]) }).toEqual({
          href,
          key,
          same: !agentHrefOpens(href, ctx),
        });
      }
    }
  });

  it('only names tabs and screens that exist in the navigators', () => {
    const hrefs = [
      ...Object.keys(AGENT_ROUTE_TABLE.targets).map((head) => `/${head}`),
      '/announcements/x',
      '/settings?section=assistant',
      null,
      '/unknown',
    ];
    for (const href of hrefs) {
      const schoolRoute = agentRouteForHref(href, school);
      if (schoolRoute.nav !== 'school') throw new Error('expected a school route');
      expect(tabs.has(schoolRoute.tab)).toBe(true);
      if (schoolRoute.nest) {
        expect({ href, nest: stackScreens[schoolRoute.tab].has(schoolRoute.nest) }).toEqual({ href, nest: true });
        expect({ href, ok: stackScreens[schoolRoute.nest].has(schoolRoute.screen) }).toEqual({ href, ok: true });
      } else {
        expect({ href, ok: stackScreens[schoolRoute.tab].has(schoolRoute.screen) }).toEqual({ href, ok: true });
      }
      const publicRoute = agentRouteForHref(href, publicNav);
      expect({ href, ok: publicScreens.has(publicRoute.screen) }).toEqual({ href, ok: true });
    }
  });
});

describe('agentPathForRoute', () => {
  it('gives the paths the web records', () => {
    expect(agentPathForRoute('PersonalTimetable')).toBe('/timetable');
    expect(agentPathForRoute('TodayHome')).toBe('/today');
    expect(agentPathForRoute('公告詳情', { id: 'n1' })).toBe('/announcements/n1');
    expect(agentPathForRoute('公告詳情', { id: '../x' })).toBe('/announcements');
    expect(agentPathForRoute('Dms')).toBe('/dms');
    expect(agentPathForRoute('NotAScreen')).toBeNull();
    expect(agentPathForRoute(undefined)).toBeNull();
    expect(agentPathForRoute('toString')).toBeNull();
  });

  it('lists only screens that exist, each mapped to a path the activity module files under a real area', () => {
    for (const [screen, webPath] of Object.entries(AGENT_ROUTE_TABLE.paths)) {
      expect({ screen, exists: allSchoolScreens.has(screen) || publicScreens.has(screen) }).toEqual({ screen, exists: true });
      expect({ screen, area: agentActivityAreaForPath(webPath) === 'other' }).toEqual({ screen, area: false });
      expect(agentActivityEvent({ at: 1, pathname: webPath })?.href).toBe(webPath);
    }
  });
});
