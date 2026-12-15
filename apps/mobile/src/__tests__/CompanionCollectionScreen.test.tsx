import { ACHIEVEMENTS } from '@campus/shared';
import { rewriteDeprecatedCampusPath } from '../app/deprecatedCampusPath';
import { resolveDeprecatedRouteRedirect } from '../app/deprecatedRouteRedirect';
import { ROUTE_TO_TAB } from '../utils/routeRegistry';

it('dorm repair achievement is a personal memo, not a school ticket or work order', () => {
  const dorm = ACHIEVEMENTS.find((item) => item.id === 'dorm_repair_first');
  expect(dorm?.description).toContain('報修備忘');
  expect(dorm?.description).not.toMatch(/提交|叫工人|工單|單號/);
  expect(dorm?.unlock.description).not.toMatch(/叫工人|工單|單號|提交報修/);
});

it('retired collection screen remaps to Achievements while catalog still groups by domain', () => {
  expect(resolveDeprecatedRouteRedirect('CompanionCollection')).toEqual({
    tab: '我的',
    screen: 'Achievements',
  });
  expect(ROUTE_TO_TAB.Achievements).toBe('我的');
  expect(rewriteDeprecatedCampusPath('companion-collection')).toBe('achievements');
  expect(ACHIEVEMENTS.filter((item) => item.unlock.domain === 'study').length).toBeGreaterThan(0);
  expect(ACHIEVEMENTS.filter((item) => item.unlock.domain === 'transport').length).toBeGreaterThan(0);
});
