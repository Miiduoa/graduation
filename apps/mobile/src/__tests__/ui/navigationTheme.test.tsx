import React from 'react';
import { Text } from 'react-native';
import { render } from '@testing-library/react-native';
import { BottomTabBarHeightContext } from '@react-navigation/bottom-tabs';
import {
  SCROLL_END_SPACING,
  createTabScreenOptions,
  scrollContentBottomPadding,
  useIsInsideTabBar,
  useTabBarContentBottomPadding,
} from '../../ui/navigationTheme';
import { theme } from '../../ui/theme';

let mockBottomInset = 0;
jest.mock('react-native-safe-area-context', () => ({
  ...jest.requireActual('react-native-safe-area-context'),
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: mockBottomInset, left: 0 }),
}));

function Probe() {
  const inside = useIsInsideTabBar();
  const padding = useTabBarContentBottomPadding();
  return <Text testID="probe">{`${inside}:${padding}`}</Text>;
}

beforeEach(() => {
  mockBottomInset = 0;
});

test('scroll content ends with modest spacing inside the tabs and clears the home indicator outside', () => {
  expect(SCROLL_END_SPACING).toBe(theme.space.xl);
  expect(scrollContentBottomPadding({ insideTabBar: true, bottomInset: 34 })).toBe(
    SCROLL_END_SPACING,
  );
  expect(scrollContentBottomPadding({ insideTabBar: false, bottomInset: 34 })).toBe(
    34 + SCROLL_END_SPACING,
  );
  expect(scrollContentBottomPadding({ insideTabBar: false, bottomInset: -5 })).toBe(
    SCROLL_END_SPACING,
  );
});

test('the hook knows whether it renders inside the tab navigator', () => {
  mockBottomInset = 34;
  const outside = render(<Probe />);
  expect(outside.getByTestId('probe').props.children).toBe(`false:${34 + SCROLL_END_SPACING}`);
  outside.unmount();

  // The tab bar sits in layout below the scene, so the scene never pads for it.
  const inside = render(
    <BottomTabBarHeightContext.Provider value={87}>
      <Probe />
    </BottomTabBarHeightContext.Provider>,
  );
  expect(inside.getByTestId('probe').props.children).toBe(`true:${SCROLL_END_SPACING}`);
});

test('the tab bar is laid out in flow, never floating over the scenes', () => {
  const style = createTabScreenOptions('今天').tabBarStyle as Record<string, unknown> | undefined;
  expect(style?.position).not.toBe('absolute');
});
