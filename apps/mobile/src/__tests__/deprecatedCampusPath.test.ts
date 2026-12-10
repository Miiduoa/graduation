import { rewriteDeprecatedCampusPath } from '../app/deprecatedCampusPath';

test.each([
  ['home/campus-game', 'home'],
  ['/home/campus-game', '/home'],
  ['home/campus-game?schoolId=pu', 'home?schoolId=pu'],
])('rewrites campus-game %s to today', (path, expected) => {
  expect(rewriteDeprecatedCampusPath(path)).toBe(expected);
});

test('rewrites AR navigation to MapV2 with the destination id', () => {
  expect(rewriteDeprecatedCampusPath('ar-nav/lib-east')).toBe(
    'map?focusPoiId=lib-east&toPoiId=lib-east',
  );
  expect(rewriteDeprecatedCampusPath('/ar-nav/hall-1?schoolId=pu')).toBe(
    '/map?focusPoiId=hall-1&toPoiId=hall-1&schoolId=pu',
  );
});

test.each([
  ['campus-garden', 'achievements'],
  ['/companion', '/achievements'],
  ['companion-collection?from=old', 'achievements?from=old'],
  ['constellation', 'achievements'],
])('rewrites retired companion path %s to achievements', (path, expected) => {
  expect(rewriteDeprecatedCampusPath(path)).toBe(expected);
});

test.each(['map', 'explore', 'dormitory?id=1', 'inbox', 'home'])(
  'leaves current path %s unchanged',
  (path) => {
    expect(rewriteDeprecatedCampusPath(path)).toBe(path);
  },
);
