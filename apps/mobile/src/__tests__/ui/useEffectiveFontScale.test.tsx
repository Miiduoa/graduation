import React from 'react';
import { Text } from 'react-native';
import { act, render, waitFor } from '@testing-library/react-native';
import { AccessibilityProvider, useOptionalAccessibility, type TextSize } from '../../state/accessibility';
import { useEffectiveFontScale } from '../../ui/useEffectiveFontScale';
import { getUserTextScale, setUserTextScale } from '../../ui/theme';

let setSize: ((size: TextSize) => void) | null = null;

function Probe() {
  const accessibility = useOptionalAccessibility();
  setSize = accessibility ? (size) => accessibility.updateSetting('textSize', size) : null;
  return <Text testID="scale">{String(useEffectiveFontScale())}</Text>;
}

function mockFontScale(fontScale: number) {
  return jest
    .spyOn(require('react-native'), 'useWindowDimensions')
    .mockReturnValue({ width: 390, height: 844, scale: 2, fontScale });
}

afterEach(() => {
  jest.restoreAllMocks();
  setSize = null;
  setUserTextScale(1);
});

it('uses the system font scale alone outside the accessibility provider', () => {
  mockFontScale(1.3);
  const view = render(<Probe />);
  expect(view.getByTestId('scale').props.children).toBe('1.3');
});

it('multiplies the system font scale by the in-app text size, so 特大 stacks crowded rows', async () => {
  mockFontScale(1);
  const view = render(
    <AccessibilityProvider>
      <Probe />
    </AccessibilityProvider>,
  );
  expect(view.getByTestId('scale').props.children).toBe('1');
  await act(async () => setSize?.('xlarge'));
  await waitFor(() => expect(view.getByTestId('scale').props.children).toBe('1.5'));
  const extraLarge = Number(view.getByTestId('scale').props.children);
  expect(extraLarge).toBeGreaterThan(1.4);
  expect(extraLarge).toBeGreaterThanOrEqual(1.5);
  await act(async () => setSize?.('small'));
  await waitFor(() => expect(view.getByTestId('scale').props.children).toBe('0.85'));
  view.unmount();
  expect(getUserTextScale()).toBe(1);
});

it('falls back to 1 when the system reports no usable font scale', () => {
  mockFontScale(0);
  const view = render(<Probe />);
  expect(view.getByTestId('scale').props.children).toBe('1');
});
