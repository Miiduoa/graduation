import {
  resolveDeprecatedNavigation,
  resolveDeprecatedRouteRedirect,
} from '../app/deprecatedRouteRedirect';

test.each(['Clubs', 'Career'])(
  'retired campus route %s remaps to today',
  (route) => {
    expect(resolveDeprecatedRouteRedirect(route)).toEqual({
      tab: 'Today',
      screen: 'TodayHome',
    });
  },
);

test.each(['DormitoryScreen', 'Dormitory'])('%s redirects to the registered campus dormitory', (route) => {
  expect(resolveDeprecatedRouteRedirect(route)).toEqual({
    tab: '助理',
    nest: '校園',
    screen: 'Dormitory',
  });
  expect(resolveDeprecatedRouteRedirect('CampusHome')).toBeUndefined();
});

test('Map aliases nest into MapV2 on the assistant campus stack', () => {
  expect(resolveDeprecatedNavigation('Map', { query: '圖書館' })).toEqual({
    tab: '助理',
    nest: '校園',
    screen: 'MapV2',
    params: { query: '圖書館' },
  });
});

test('ARNavigation lands on MapV2 with the destination as a map focus', () => {
  expect(resolveDeprecatedNavigation('ARNavigation', { destinationId: 'lib-east' })).toEqual({
    tab: '助理',
    nest: '校園',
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
