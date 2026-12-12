import { schoolLinking } from '../../app/schoolLinking';

jest.unmock('@react-navigation/native');
jest.mock('expo-linking', () => ({ createURL: () => 'campus://' }));

type ScreenPaths = {
  [screen: string]: string | { path?: string; screens?: ScreenPaths } | undefined;
};

function registeredPaths(
  screens: ScreenPaths,
  prefix = '',
): Array<{ screen: string; path: string }> {
  return Object.entries(screens).flatMap(([screen, entry]) => {
    if (entry === undefined) return [];
    if (typeof entry === 'string') return [{ screen, path: `${prefix}${entry}` }];
    const path = `${prefix}${entry.path ?? ''}`;
    if (entry.screens) return registeredPaths(entry.screens, path ? `${path}/` : '');
    return entry.path === undefined ? [] : [{ screen, path }];
  });
}

describe('navigation linking config', () => {
  it.each([
    ['dormitory?schoolId=pu', 'Dormitory', { schoolId: 'pu' }],
    ['ar-nav/gate-2', 'MapV2', { focusPoiId: 'gate-2', toPoiId: 'gate-2' }],
  ] as const)('opens %s under the campus tab with a path back to the directory', (path, name, params) => {
    expect(schoolLinking.getStateFromPath?.(path, schoolLinking.config)).toMatchObject({
      routes: [
        {
          name: '校園',
          state: {
            index: 1,
            routes: [{ name: 'CampusDirectory' }, { name, params }],
          },
        },
      ],
    });
  });

  it('does not reuse the same path for multiple screens', () => {
    const paths = registeredPaths(schoolLinking.config?.screens ?? {});
    expect(paths.length).toBeGreaterThan(0);
    const duplicatePaths = [...new Set(paths.map((entry) => entry.path))]
      .map((pathValue) => ({
        path: pathValue,
        screens: paths.filter((entry) => entry.path === pathValue).map((entry) => entry.screen),
      }))
      .filter((entry) => entry.screens.length > 1);

    expect(duplicatePaths).toEqual([]);
  });
});
