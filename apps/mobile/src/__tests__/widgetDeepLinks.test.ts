import { schoolLinking } from '../app/schoolLinking';
import { getQuickActionsData } from '../widgets/dataProvider';

jest.unmock('@react-navigation/native');
jest.mock('expo-linking', () => ({ createURL: () => 'campus://' }));

function leafName(state: { index?: number; routes: readonly { name: string; state?: { index?: number; routes: readonly { name: string; state?: never }[] } }[] } | undefined): string | undefined {
  const routes = state?.routes;
  if (!routes?.length) return undefined;
  const current = routes[state.index ?? routes.length - 1];
  return current?.state ? leafName(current.state) : current?.name;
}

test('widget quick actions point at screens that campus:// linking actually opens', async () => {
  const data = await getQuickActionsData();
  const byId = Object.fromEntries(data.data.actions.map((action) => [action.id, action]));
  expect(byId.ai.deepLink).toBe('campus://assistant');
  expect(byId.schedule.deepLink).toBe('campus://personal-timetable');
  expect(leafName(schoolLinking.getStateFromPath?.('assistant', schoolLinking.config))).toBe(
    'AIChat',
  );
  expect(
    leafName(schoolLinking.getStateFromPath?.('personal-timetable', schoolLinking.config)),
  ).toBe('PersonalTimetable');
});
