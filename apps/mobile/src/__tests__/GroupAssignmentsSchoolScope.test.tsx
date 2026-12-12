import React from 'react';
import { act, fireEvent, render } from '@testing-library/react-native';
import { GroupAssignmentsScreen } from '../screens/GroupAssignmentsScreen';
import { webBrowserOpenWithPuTronClassGate } from '../services/tronClassWebUiGate';

let mockSchool = { id: 'pu', name: '靜宜大學' };
let mockSelected: string | null = 'pu';
jest.mock('../state/school', () => ({
  useSchool: () => ({
    school: mockSchool,
    selection: { schoolId: mockSelected },
    selectionReady: true,
  }),
}));
jest.mock('../screens/TronClassWorkspaceScreen', () => ({
  TronClassWorkspaceScreen: ({ initialCourse }: { initialCourse?: number | null }) => (
    require('react').createElement(require('react-native').Text, null, initialCourse === null ? '跨課程作業總覽' : '課程清單')
  ),
}));
jest.mock('../services/tronClassWebUiGate', () => ({
  webBrowserOpenWithPuTronClassGate: jest.fn(),
}));
jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
jest.mock('../ui/navigationTheme', () => ({
  TAB_BAR_CONTENT_BOTTOM_PADDING: 80,
  useTabBarContentBottomPadding: () => 80,
}));

beforeEach(() => {
  // Reset this suite's service responses without erasing native API contracts
  // such as AccessibilityInfo's Promise and subscription return values.
  jest.clearAllMocks();
  jest.mocked(webBrowserOpenWithPuTronClassGate).mockReset().mockResolvedValue(true);
  mockSchool = { id: 'pu', name: '靜宜大學' };
  mockSelected = 'pu';
});

test('other campuses open their own LMS and never mount the Providence workspace', async () => {
  mockSelected = 'nthu';
  mockSchool = { id: 'nthu', name: '國立清華大學' };
  const view = render(<GroupAssignmentsScreen />);
  for (const name of ['清大 eLearn', '清大 eeclass']) {
    await act(async () => fireEvent.press(view.getByRole('link', { name })));
  }
  expect(jest.mocked(webBrowserOpenWithPuTronClassGate).mock.calls).toEqual([
    ['https://elearn.nthu.edu.tw/'],
    ['https://eeclass.nthu.edu.tw/'],
  ]);
  expect(view.queryByText('跨課程作業總覽')).toBeNull();
});

test('the selected Providence student goes straight to bound homework and changing campus removes it', () => {
  const view = render(<GroupAssignmentsScreen />);
  expect(view.getByText('跨課程作業總覽')).toBeTruthy();
  expect(webBrowserOpenWithPuTronClassGate).not.toHaveBeenCalled();
  mockSchool = { id: 'ntu', name: '國立臺灣大學' };
  mockSelected = mockSchool.id;
  view.rerender(<GroupAssignmentsScreen />);
  expect(view.queryByText('跨課程作業總覽')).toBeNull();
  expect(view.getByRole('link', { name: 'NTU COOL' })).toBeTruthy();
});

test('an unresolved campus never mounts private homework', () => {
  mockSelected = null;
  const view = render(<GroupAssignmentsScreen />);
  expect(view.queryByText('跨課程作業總覽')).toBeNull();
  expect(view.queryByRole('link')).toBeNull();
});
