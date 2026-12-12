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
  it('registers the dormitory deep link in the school-session campus tab', () => {
    expect(
      schoolLinking.getStateFromPath?.('dormitory?schoolId=pu', schoolLinking.config),
    ).toMatchObject({
      routes: [
        {
          name: '校園',
          state: {
            index: 1,
            routes: [{ name: 'Explore' }, { name: 'Dormitory', params: { schoolId: 'pu' } }],
          },
        },
      ],
    });
  });

  it('rewrites retired AR navigation onto the campus map', () => {
    expect(
      schoolLinking.getStateFromPath?.('ar-nav/gate-2', schoolLinking.config),
    ).toMatchObject({
      routes: [
        {
          name: '校園',
          state: {
            routes: [
              { name: 'Explore' },
              { name: 'MapV2', params: { focusPoiId: 'gate-2', toPoiId: 'gate-2' } },
            ],
          },
        },
      ],
    });
  });

  it('opens messages paths in the 交流 tab and keeps campus://assistant on the hidden assistant tab', () => {
    expect(schoolLinking.getStateFromPath?.('inbox', schoolLinking.config)).toMatchObject({
      routes: [{ name: '訊息', state: { routes: [{ name: 'Inbox' }] } }],
    });
    expect(schoolLinking.getStateFromPath?.('assistant', schoolLinking.config)).toMatchObject({
      routes: [{ name: '助理', state: { routes: [{ name: 'AIChat' }] } }],
    });
    // 我的 no longer carries a nested messages stack.
    const me = (schoolLinking.config?.screens as Record<string, { screens?: object }>)['我的'];
    expect(Object.keys(me?.screens ?? {})).not.toContain('訊息');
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
