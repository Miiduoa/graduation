import { rewriteDeprecatedCampusPath } from '../app/deprecatedCampusPath';
import { resolveDeprecatedRouteRedirect } from '../app/deprecatedRouteRedirect';
import { ROUTE_TO_TAB } from '../utils/routeRegistry';

test.each(['Companion', 'CampusGarden', 'CompanionCollection', 'Constellation'] as const)(
  'retired %s remaps to Achievements on 我的',
  (route) => {
    expect(resolveDeprecatedRouteRedirect(route)).toEqual({
      tab: '我的',
      screen: 'Achievements',
    });
    expect(ROUTE_TO_TAB.Achievements).toBe('我的');
  },
);

test.each([
  ['companion', 'achievements'],
  ['campus-garden', 'achievements'],
  ['companion-collection', 'achievements'],
  ['constellation', 'achievements'],
] as const)('old path %s rewrites to %s', (from, to) => {
  expect(rewriteDeprecatedCampusPath(from)).toBe(to);
});
