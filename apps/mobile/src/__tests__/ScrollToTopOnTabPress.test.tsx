import React from 'react';
import { Pressable, Text, View } from 'react-native';
import { fireEvent, render, waitFor } from '@testing-library/react-native';
import { NavigationContainer } from '@react-navigation/native';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { ScrollToTopOnTabPress } from '../ui/ScrollToTopOnTabPress';

jest.unmock('@react-navigation/native');

const Tab = createBottomTabNavigator();
const Stack = createNativeStackNavigator();

const scrolled: Record<string, jest.Mock> = {
  todayFirst: jest.fn(),
  todayDetail: jest.fn(),
  inboxFirst: jest.fn(),
};

function scrollable(name: keyof typeof scrolled) {
  return { current: { scrollTo: scrolled[name] } };
}

function TodayFirst({ navigation }: any) {
  return (
    <View>
      <ScrollToTopOnTabPress target={scrollable('todayFirst')} />
      <Pressable testID="open-detail" onPress={() => navigation.navigate('Detail')}>
        <Text>公告</Text>
      </Pressable>
    </View>
  );
}

function TodayDetail() {
  return (
    <View testID="detail">
      <ScrollToTopOnTabPress target={scrollable('todayDetail')} />
    </View>
  );
}

function TodayStack() {
  return (
    <Stack.Navigator>
      <Stack.Screen name="First" component={TodayFirst} />
      <Stack.Screen name="Detail" component={TodayDetail} />
    </Stack.Navigator>
  );
}

function Inbox() {
  return <ScrollToTopOnTabPress target={scrollable('inboxFirst')} />;
}

// The app draws its own tab bar; a press reaches the navigator the same way here.
function TabBar({ state, navigation }: any) {
  return (
    <View>
      {state.routes.map((route: { key: string; name: string }, index: number) => (
        <Pressable
          key={route.key}
          testID={`tab-${route.name}`}
          onPress={() => {
            const event = navigation.emit({ type: 'tabPress', target: route.key, canPreventDefault: true });
            if (state.index !== index && !event.defaultPrevented) navigation.navigate(route.name);
          }}
        >
          <Text>{route.name}</Text>
        </Pressable>
      ))}
    </View>
  );
}

function App() {
  return (
    <NavigationContainer>
      <Tab.Navigator tabBar={(props) => <TabBar {...props} />} screenOptions={{ headerShown: false }}>
        <Tab.Screen name="Today" component={TodayStack} />
        <Tab.Screen name="Inbox" component={Inbox} />
      </Tab.Navigator>
    </NavigationContainer>
  );
}

const frame = () => new Promise((resolve) => setTimeout(resolve, 50));

describe('ScrollToTopOnTabPress', () => {
  beforeEach(() => Object.values(scrolled).forEach((mock) => mock.mockClear()));

  it('renders nothing where there is no navigator', () => {
    const { toJSON } = render(<ScrollToTopOnTabPress target={scrollable('todayFirst')} />);
    expect(toJSON()).toBeNull();
  });

  it('brings the first screen back to the top when its own tab is pressed again', async () => {
    const { getByTestId } = render(<App />);
    fireEvent.press(getByTestId('tab-Today'));
    await waitFor(() => expect(scrolled.todayFirst).toHaveBeenCalledWith({ y: 0, animated: true }));
    expect(scrolled.inboxFirst).not.toHaveBeenCalled();
  });

  it('leaves the tab you are arriving at where you left it', async () => {
    const { getByTestId } = render(<App />);
    fireEvent.press(getByTestId('tab-Inbox'));
    await frame();
    expect(scrolled.inboxFirst).not.toHaveBeenCalled();
    expect(scrolled.todayFirst).not.toHaveBeenCalled();

    fireEvent.press(getByTestId('tab-Inbox'));
    await waitFor(() => expect(scrolled.inboxFirst).toHaveBeenCalledTimes(1));
    expect(scrolled.todayFirst).not.toHaveBeenCalled();
  });

  it('does not scroll a screen deeper in the stack; the press goes back to the first one', async () => {
    const { getByTestId, queryByTestId } = render(<App />);
    fireEvent.press(getByTestId('open-detail'));
    await waitFor(() => expect(getByTestId('detail')).toBeTruthy());

    fireEvent.press(getByTestId('tab-Today'));
    await waitFor(() => expect(queryByTestId('detail')).toBeNull());
    expect(scrolled.todayDetail).not.toHaveBeenCalled();
    expect(scrolled.todayFirst).not.toHaveBeenCalled();
  });
});
