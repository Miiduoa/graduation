import React from 'react';
import * as Navigation from '@react-navigation/native';

type ScrollTarget = Parameters<typeof Navigation.useScrollToTop>[0];

// A unit test may swap the navigation module for a stub that carries no contexts.
const NoNavigator = React.createContext(undefined);

function TabPressListener({ target }: { target: ScrollTarget }) {
  Navigation.useScrollToTop(target);
  return null;
}

/**
 * Pressing the tab you are already on brings its first screen back to the top,
 * as a system tab bar does. Screens deeper in the stack are left alone: the same
 * press takes them back to the first screen instead.
 *
 * Where there is no navigator around it (a preview, a unit test) there is no tab
 * to listen to, so this renders nothing.
 */
export function ScrollToTopOnTabPress({ target }: { target: ScrollTarget }) {
  const navigation = React.useContext(Navigation.NavigationContext ?? NoNavigator);
  const route = React.useContext(Navigation.NavigationRouteContext ?? NoNavigator);
  if (!navigation || !route) return null;
  return <TabPressListener target={target} />;
}
