import React from 'react';
import { StyleSheet, Text } from 'react-native';
import { fireEvent, render } from '@testing-library/react-native';
import { AIButton, AICard, AIDetailScreen, AIRow, AISection } from '../../ui/aiFirst';

const mockHaptics = {
  enabled: true,
  selection: jest.fn(),
  commit: jest.fn(),
  success: jest.fn(),
  warning: jest.fn(),
  destructive: jest.fn(),
};
jest.mock('../../ui/haptics', () => ({
  ...jest.requireActual('../../ui/haptics'),
  useHaptics: () => mockHaptics,
}));
jest.mock('@expo/vector-icons', () => ({
  Ionicons: ({ name }: { name: string }) => {
    const { Text: MockText } = require('react-native');
    return <MockText testID={`icon-${name}`}>{name}</MockText>;
  },
}));

beforeEach(() => jest.clearAllMocks());

test('an external AIButton marks the hand-off with a ↗ screen readers skip and a default hint', () => {
  const onPress = jest.fn();
  const view = render(<AIButton label="開啟學校網站" external onPress={onPress} />);
  const button = view.getByRole('button', { name: '開啟學校網站' });
  expect(button.props.accessibilityHint).toBe('在瀏覽器開啟');
  // Hidden from assistive tech, so only found when hidden elements are included.
  expect(view.queryByText('↗')).toBeNull();
  const arrow = view.getByText('↗', { includeHiddenElements: true });
  expect(arrow.props.accessible).toBe(false);
  expect(arrow.props.importantForAccessibility).toBe('no');
  expect(arrow.props.accessibilityElementsHidden).toBe(true);
  fireEvent.press(button);
  expect(onPress).toHaveBeenCalledTimes(1);
});

test('AIButton keeps a given hint, shows no ↗ for in-app actions, and plays only the asked haptic', () => {
  const view = render(
    <AIButton
      label="送出"
      accessibilityHint="送出後會等校方回覆"
      haptic="commit"
      onPress={jest.fn()}
    />,
  );
  const button = view.getByRole('button', { name: '送出' });
  expect(button.props.accessibilityHint).toBe('送出後會等校方回覆');
  expect(view.queryByText('↗', { includeHiddenElements: true })).toBeNull();
  fireEvent.press(button);
  expect(mockHaptics.commit).toHaveBeenCalledTimes(1);
  expect(mockHaptics.success).not.toHaveBeenCalled();
});

test('a disabled AIButton never plays its haptic', () => {
  const view = render(<AIButton label="送出" haptic="commit" disabled onPress={jest.fn()} />);
  fireEvent.press(view.getByRole('button', { name: '送出' }));
  expect(mockHaptics.commit).not.toHaveBeenCalled();
});

test('AIRow announces expanded／collapsed and plays a selection haptic only when asked', () => {
  const onPress = jest.fn();
  const view = render(
    <AISection title="設定">
      <AIRow title="更多選項" expanded={false} haptic="selection" onPress={onPress} />
      <AIRow title="個人資料" onPress={jest.fn()} />
    </AISection>,
  );
  const disclosure = view.getByRole('button', { name: '更多選項' });
  expect(disclosure.props.accessibilityState).toMatchObject({ expanded: false });
  expect(view.getByTestId('icon-chevron-down', { includeHiddenElements: true })).toBeTruthy();
  fireEvent.press(disclosure);
  expect(onPress).toHaveBeenCalledTimes(1);
  expect(mockHaptics.selection).toHaveBeenCalledTimes(1);

  view.rerender(
    <AISection title="設定">
      <AIRow title="更多選項" expanded haptic="selection" onPress={onPress} />
      <AIRow title="個人資料" onPress={jest.fn()} />
    </AISection>,
  );
  expect(view.getByRole('button', { name: '更多選項' }).props.accessibilityState).toMatchObject({
    expanded: true,
  });
  expect(view.getByTestId('icon-chevron-up', { includeHiddenElements: true })).toBeTruthy();
  // A navigation row keeps its forward chevron, no state and no haptic.
  const plain = view.getByRole('button', { name: '個人資料' });
  expect(plain.props.accessibilityState?.expanded).toBeUndefined();
  fireEvent.press(plain);
  expect(mockHaptics.selection).toHaveBeenCalledTimes(1);
  expect(view.getByTestId('icon-chevron-forward', { includeHiddenElements: true })).toBeTruthy();
});

function contentPaddingTop(view: ReturnType<typeof render>) {
  return StyleSheet.flatten(view.getByTestId('detail-scroll').props.contentContainerStyle)
    .paddingTop;
}

test('a card that opens an AIDetailScreen gets a top inset instead of touching the header', () => {
  const view = render(
    <AIDetailScreen title="說明" testID="detail">
      <AICard title="尋找使用說明">
        <Text>內容</Text>
      </AICard>
    </AIDetailScreen>,
  );
  expect(contentPaddingTop(view)).toBeGreaterThan(0);

  // Also through a fragment.
  view.rerender(
    <AIDetailScreen title="說明" testID="detail">
      <>
        <AICard title="尋找使用說明">
          <Text>內容</Text>
        </AICard>
      </>
    </AIDetailScreen>,
  );
  expect(contentPaddingTop(view)).toBeGreaterThan(0);
});

test('a section that opens an AIDetailScreen keeps its own top margin (no doubled gap)', () => {
  const view = render(
    <AIDetailScreen title="說明" testID="detail">
      <AISection title="工具">
        <AIRow title="成績" onPress={jest.fn()} />
      </AISection>
    </AIDetailScreen>,
  );
  expect(contentPaddingTop(view)).toBe(0);
});
