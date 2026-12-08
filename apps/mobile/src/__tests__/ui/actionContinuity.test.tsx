import React, { useState } from 'react';
import { act, fireEvent, render, userEvent } from '@testing-library/react-native';
import {
  Animated,
  StyleSheet,
  Text,
  TextInput,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { AIButton, AIChip, AIRow, AISection } from '../../ui/aiFirst';
import { Button, Card } from '../../ui/components';
import { ActionPressable } from '../../ui/interactive/ActionPressable';
import { applyTheme, theme } from '../../ui/theme';

function motionTransform(control: { parent?: unknown; props?: { style?: StyleProp<ViewStyle> } }) {
  let node: { parent?: unknown; props?: { style?: StyleProp<ViewStyle> } } | undefined = control;
  while (node) {
    const transform = StyleSheet.flatten(node.props?.style)?.transform;
    if (transform) return transform;
    node = node.parent as typeof node;
  }
  return undefined;
}

let mockReducedMotion = false;
jest.mock('../../hooks/useReducedMotion', () => ({
  useReducedMotion: () => mockReducedMotion,
}));
jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));

beforeEach(() => {
  mockReducedMotion = false;
  applyTheme('light');
});
afterEach(() => {
  jest.restoreAllMocks();
  act(() => applyTheme('light'));
});

test('press feedback never delays an action or changes its readable label', () => {
  const onPress = jest.fn();
  const stop = jest.fn();
  const timing = jest.spyOn(Animated, 'timing').mockReturnValue({
    start: jest.fn(),
    stop,
    reset: jest.fn(),
  });
  const view = render(<AIButton label="開啟課程教材" onPress={onPress} />);
  const control = view.getByRole('button', { name: '開啟課程教材' });
  const label = view.getByText('開啟課程教材');
  const labelColor = StyleSheet.flatten(label.props.style).color;

  fireEvent(control, 'pressIn', {});
  expect(timing).toHaveBeenLastCalledWith(
    expect.anything(),
    expect.objectContaining({
      toValue: 0.97,
      useNativeDriver: true,
      isInteraction: false,
    }),
  );
  expect(label).toHaveStyle({ color: labelColor });
  expect(control).toHaveStyle({ backgroundColor: theme.colors.accentHover, opacity: 1 });
  fireEvent.press(control);
  expect(onPress).toHaveBeenCalledTimes(1);
  fireEvent(control, 'pressOut', {});
  expect(timing).toHaveBeenLastCalledWith(
    expect.anything(),
    expect.objectContaining({ toValue: 1 }),
  );
  expect(control).toHaveStyle({ backgroundColor: theme.colors.accent });
  view.unmount();
  expect(stop).toHaveBeenCalled();
});

test('reducing motion during a press cancels movement without disabling the control', () => {
  const onPress = jest.fn();
  const stop = jest.fn();
  const timing = jest.spyOn(Animated, 'timing').mockReturnValue({
    start: jest.fn(),
    stop,
    reset: jest.fn(),
  });
  const view = render(<AIChip label="本週" active onPress={onPress} />);
  const control = view.getByRole('button', { name: '本週' });
  fireEvent(control, 'pressIn', {});
  expect(timing).toHaveBeenCalledTimes(1);
  mockReducedMotion = true;
  view.rerender(<AIChip label="本週" active onPress={onPress} />);
  expect(stop).toHaveBeenCalled();
  expect(motionTransform(control)).toEqual([{ scale: 1 }]);
  fireEvent(control, 'pressOut', {});
  fireEvent(control, 'pressIn', {});
  fireEvent.press(control);
  expect(timing).toHaveBeenCalledTimes(1);
  expect(onPress).toHaveBeenCalledTimes(1);
  expect(control).toHaveAccessibilityState({ selected: true, disabled: false });
});

test('a pending button settles an interrupted press and preserves its action label', () => {
  const onPress = jest.fn();
  const stop = jest.fn();
  const timing = jest.spyOn(Animated, 'timing').mockReturnValue({
    start: jest.fn(),
    stop,
    reset: jest.fn(),
  });
  const view = render(<Button text="儲存提醒" onPress={onPress} />);
  const control = view.getByRole('button', { name: '儲存提醒' });
  fireEvent(control, 'pressIn', {});
  view.rerender(<Button text="儲存提醒" onPress={onPress} loading />);
  expect(stop).toHaveBeenCalled();
  expect(motionTransform(control)).toEqual([{ scale: 1 }]);
  expect(control).toHaveAccessibilityState({ disabled: true, busy: true });
  expect(view.getByText('儲存提醒')).toBeVisible();
  fireEvent.press(control);
  expect(onPress).not.toHaveBeenCalled();
  const calls = timing.mock.calls.length;
  fireEvent(control, 'pressIn', {});
  expect(timing).toHaveBeenCalledTimes(calls);
});

test('screen transforms and press callbacks survive the shared feedback layer', () => {
  mockReducedMotion = true;
  const onPressIn = jest.fn();
  const onPressOut = jest.fn();
  const view = render(
    <ActionPressable
      accessibilityRole="button"
      accessibilityLabel="自訂操作"
      style={{ transform: [{ translateX: 12 }], minHeight: 48 }}
      onPressIn={onPressIn}
      onPressOut={onPressOut}
    >
      <Text>自訂操作</Text>
    </ActionPressable>,
  );
  const control = view.getByRole('button');
  fireEvent(control, 'pressIn', {});
  fireEvent(control, 'pressOut', {});
  expect(onPressIn).toHaveBeenCalledTimes(1);
  expect(onPressOut).toHaveBeenCalledTimes(1);
  expect(control).toHaveStyle({ minHeight: 48 });
  expect(motionTransform(control)).toEqual([{ translateX: 12 }, { scale: 1 }]);
});

test.each(['light', 'dark'] as const)(
  'service rows keep their label and status readable while pressed in %s mode',
  (mode) => {
    applyTheme(mode);
    const open = jest.fn();
    const view = render(
      <AISection title="我的課程">
        <AIRow title="資料庫系統" tag="明天上課" onPress={open} />
        <AIRow title="校方課務" disabled onPress={open} />
      </AISection>,
    );
    const row = view.getByRole('button', { name: '資料庫系統，明天上課' });
    const touch = {
      persist: jest.fn(),
      currentTarget: 1,
      nativeEvent: { pageX: 10, pageY: 10, locationX: 10, locationY: 10, timestamp: Date.now() },
    };
    fireEvent(row, 'responderGrant', touch);
    expect(row).toHaveStyle({ backgroundColor: theme.colors.surfaceInteractiveStrong });
    expect(view.getByText('資料庫系統', { includeHiddenElements: true })).toHaveStyle({
      color: theme.colors.text,
    });
    fireEvent(row, 'responderRelease', touch);
    expect(open).toHaveBeenCalledTimes(1);
    const disabled = view.getByRole('button', { name: '校方課務' });
    expect(disabled).toHaveAccessibilityState({ disabled: true });
    fireEvent.press(disabled);
    expect(open).toHaveBeenCalledTimes(1);
  },
);

test('long action and filter labels remain complete and can wrap inside their parent', () => {
  const label = '將下週資料庫系統課程加入我的行事曆';
  const view = render(
    <View style={{ width: 288 }}>
      <AIButton label={label} icon="＋" onPress={jest.fn()} />
      <AIChip label="僅顯示這學期尚未繳交的期末作業" onPress={jest.fn()} />
    </View>,
  );
  for (const control of view.getAllByRole('button')) {
    expect(control).toHaveStyle({ maxWidth: '100%', flexShrink: 1, minWidth: 44, minHeight: 44 });
  }
  for (const text of [label, '僅顯示這學期尚未繳交的期末作業']) {
    const node = view.getByText(text);
    expect(node.props.numberOfLines).toBeUndefined();
    expect(node).toHaveStyle({ flexShrink: 1, textAlign: 'center' });
  }
  expect(view.getByRole('button', { name: label })).toBeTruthy();
});

function DraftRow({ id }: { id: string }) {
  const [draft, setDraft] = useState('');
  return <TextInput accessibilityLabel={id} value={draft} onChangeText={setDraft} />;
}

test('filtering and reordering a section preserves the draft belonging to each keyed row', () => {
  const section = (ids: string[]) => (
    <AISection title="課程筆記">
      {ids.map((id) => (
        <DraftRow key={id} id={id} />
      ))}
    </AISection>
  );
  const view = render(section(['資料庫', '網路']));
  fireEvent.changeText(view.getByLabelText('網路'), '下次討論路由');
  const input = view.getByLabelText('網路').instance;
  view.rerender(section(['網路', '資料庫']));
  expect(view.getByLabelText('網路').props.value).toBe('下次討論路由');
  expect(view.getByLabelText('資料庫').props.value).toBe('');
  view.rerender(section(['網路']));
  expect(view.getByLabelText('網路').props.value).toBe('下次討論路由');
  expect(view.getByLabelText('網路').instance).toBe(input);
});

test('pressable cards expose the destination as a button', () => {
  const onPress = jest.fn();
  const view = render(<Card title="開啟課程" subtitle="資料庫系統" onPress={onPress} />);
  fireEvent.press(view.getByRole('button', { name: '開啟課程, 資料庫系統' }));
  expect(onPress).toHaveBeenCalledTimes(1);
});

test('native long press invokes the long action without also submitting the short action', async () => {
  const onPress = jest.fn();
  const onLongPress = jest.fn();
  const user = userEvent.setup();
  const view = render(
    <ActionPressable onPress={onPress} onLongPress={onLongPress} accessibilityLabel="課務操作">
      <Text>課務操作</Text>
    </ActionPressable>,
  );
  const control = view.getByRole('button', { name: '課務操作' });
  await user.longPress(control);
  expect(onLongPress).toHaveBeenCalledTimes(1);
  expect(onPress).not.toHaveBeenCalled();
  await user.press(control);
  expect(onPress).toHaveBeenCalledTimes(1);
  expect(onLongPress).toHaveBeenCalledTimes(1);
});

test('a terminated native gesture never submits the action', () => {
  const onPress = jest.fn();
  const view = render(
    <ActionPressable onPress={onPress} accessibilityLabel="儲存">
      <Text>儲存</Text>
    </ActionPressable>,
  );
  const control = view.getByRole('button', { name: '儲存' });
  const touch = {
    persist: jest.fn(),
    currentTarget: 1,
    nativeEvent: { pageX: 10, pageY: 10, locationX: 10, locationY: 10, timestamp: Date.now() },
  };
  fireEvent(control, 'responderGrant', touch);
  fireEvent(control, 'responderTerminate', touch);
  expect(onPress).not.toHaveBeenCalled();
});
