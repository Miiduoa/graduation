import React from 'react';
import { Text } from 'react-native';
import { fireEvent, render, waitFor } from '@testing-library/react-native';
import {
  NavigationContainer,
  createNavigationContainerRef,
  type ParamListBase,
} from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { DmsScreen } from '../screens/DmsScreen';

// The real DmsScreen (not a stub): Groups must be reachable by pressing its 群組 row.
jest.mock('@react-navigation/native', () => jest.requireActual('@react-navigation/native'));
jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
jest.mock('../state/auth', () => ({ useAuth: () => ({ user: { uid: 'alice' } }) }));
jest.mock('../state/school', () => ({ useSchool: () => ({ school: { id: 'pu' } }) }));
jest.mock('../services/demoSession', () => ({ shouldBlockForNoLogin: () => false }));
jest.mock('../services/memberDirectory', () => ({
  fetchSchoolDirectoryProfiles: jest.fn(async () => []),
}));
jest.mock('../firebase', () => ({ getDb: () => ({}), isFirebaseMockMode: () => true }));
let mockSummaries: Array<{
  id: string;
  peerUid: string;
  lastMessage: string;
  lastMessageAt: string;
  unread: boolean;
}> = [];
jest.mock('../data/demoPersona', () => ({
  getPersonaConversationSummaries: () => mockSummaries,
  isDemoPersonaUid: () => true,
  getPersona: (uid: string) => ({ fullName: uid === 'bob' ? '王小明' : uid, shortLabel: '同學' }),
}));

const Stack = createNativeStackNavigator();
function Groups() {
  return <Text>GroupsScreen</Text>;
}

async function mountDms() {
  const navigation = createNavigationContainerRef<ParamListBase>();
  const view = render(
    <NavigationContainer ref={navigation}>
      <Stack.Navigator id={undefined} initialRouteName="Dms">
        <Stack.Screen name="Dms" component={DmsScreen} />
        <Stack.Screen name="Groups" component={Groups} />
      </Stack.Navigator>
    </NavigationContainer>,
  );
  await waitFor(() => expect(navigation.isReady()).toBe(true));
  return { view, navigation };
}

beforeEach(() => {
  mockSummaries = [];
});

test('pressing the 群組 row in 訊息 opens Groups', async () => {
  mockSummaries = [{
    id: 'c1', peerUid: 'bob', lastMessage: '明天見', lastMessageAt: '2026-12-01T10:00:00Z', unread: false,
  }];
  const { view, navigation } = await mountDms();
  await view.findByText('王小明（同學）');
  expect(navigation.getCurrentRoute()?.name).toBe('Dms');
  fireEvent.press(view.getByRole('button', { name: '群組' }));
  await waitFor(() => expect(navigation.getCurrentRoute()?.name).toBe('Groups'));
  expect(view.getByText('GroupsScreen')).toBeTruthy();
});

test('the 群組 row stays reachable when there are no conversations yet', async () => {
  const { view, navigation } = await mountDms();
  await view.findByText('尚未開始對話');
  fireEvent.press(view.getByRole('button', { name: '群組' }));
  await waitFor(() => expect(navigation.getCurrentRoute()?.name).toBe('Groups'));
});
