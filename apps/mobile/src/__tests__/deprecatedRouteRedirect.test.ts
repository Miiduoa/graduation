import {
  resolveDeprecatedNavigation,
  resolveDeprecatedRouteRedirect,
} from '../app/deprecatedRouteRedirect';
import { COURSE_V2_ROUTES } from '../screens/lmsV2/courseV2Routes';
import { ROUTE_TO_TAB } from '../utils/routeRegistry';

test.each(['Clubs', 'Career'] as const)(
  'live campus route %s is registered on 校園, not redirected to today',
  (route) => {
    expect(resolveDeprecatedRouteRedirect(route)).toBeUndefined();
    expect(ROUTE_TO_TAB[route]).toBe('校園');
  },
);

test.each(Object.values(COURSE_V2_ROUTES))(
  'live LearnStack course v2 route %s is registered, not redirected to today',
  (route) => {
    expect(resolveDeprecatedRouteRedirect(route)).toBeUndefined();
    expect(ROUTE_TO_TAB[route]).toBe('學習');
  },
);

test.each(['DormitoryScreen', 'Dormitory'])('%s redirects to the registered campus dormitory', (route) => {
  expect(resolveDeprecatedRouteRedirect(route)).toEqual({
    tab: '校園',
    screen: 'Dormitory',
  });
  expect(resolveDeprecatedRouteRedirect('CampusHome')).toBeUndefined();
});

test('Map aliases open MapV2 on the campus tab', () => {
  expect(resolveDeprecatedNavigation('Map', { query: '圖書館' })).toEqual({
    tab: '校園',
    nest: undefined,
    screen: 'MapV2',
    params: { query: '圖書館' },
  });
});

test('ARNavigation lands on MapV2 with the destination as a map focus', () => {
  expect(resolveDeprecatedNavigation('ARNavigation', { destinationId: 'lib-east' })).toEqual({
    tab: '校園',
    nest: undefined,
    screen: 'MapV2',
    params: {
      destinationId: 'lib-east',
      focusPoiId: 'lib-east',
      toPoiId: 'lib-east',
      poiId: 'lib-east',
    },
  });
});

test.each([
  ['CampusGame', 'Today', 'TodayHome', undefined],
  ['CampusGarden', '我的', 'Achievements', undefined],
  ['Companion', '我的', 'Achievements', undefined],
  ['CompanionCollection', '我的', 'Achievements', undefined],
  ['Constellation', '我的', 'Achievements', undefined],
] as const)('%s redirects to %s/%s', (route, tab, screen, nest) => {
  expect(resolveDeprecatedNavigation(route)).toEqual({ tab, screen, nest, params: undefined });
});

test('no redirect targets the assistant or nests campus/messages under another tab', () => {
  for (const route of ['Dormitory', 'DormitoryScreen', 'Map', 'ARNavigation']) {
    const redirect = resolveDeprecatedRouteRedirect(route);
    expect(redirect?.tab).not.toBe('助理');
    expect(redirect?.nest).toBeUndefined();
  }
});
