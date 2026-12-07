import React from 'react';
import { StyleSheet } from 'react-native';
import { fireEvent, render } from '@testing-library/react-native';
import {
  CourseChipEmpty,
  CourseChipErrorBanner,
  courseChipScrollContentStyle,
} from '../../ui/courseChipShell';
import { theme } from '../../ui/theme';

jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));

function pressedStyle(node: { props: { style?: unknown } }) {
  return StyleSheet.flatten(node.props.style as never) as Record<string, unknown>;
}

test('course-chip pages end with modest spacing, not the old floating-tab-bar padding', () => {
  expect(courseChipScrollContentStyle()).toEqual({
    paddingHorizontal: theme.layout.screenHorizontalPadding,
    paddingTop: theme.space.md,
    paddingBottom: theme.space.xl,
  });
  // A page opened outside the tabs passes the safe-area-aware padding.
  expect(courseChipScrollContentStyle(66).paddingBottom).toBe(66);
});

test('the empty state action and the retry use the shared press feedback, never dimmed labels', () => {
  const onPrimary = jest.fn();
  const onRetry = jest.fn();
  const view = render(
    <>
      <CourseChipEmpty
        title="沒有作業"
        body="老師還沒有發布作業。"
        primaryLabel="回課程"
        onPrimary={onPrimary}
      />
      <CourseChipErrorBanner message="這次沒有讀到作業。" onRetry={onRetry} />
    </>,
  );
  const primary = view.getByRole('button', { name: '回課程' });
  const retry = view.getByRole('button', { name: '重新整理' });
  for (const control of [primary, retry]) {
    fireEvent(control, 'pressIn');
    expect(pressedStyle(control).opacity ?? 1).toBe(1);
    fireEvent(control, 'pressOut');
  }
  fireEvent.press(primary);
  fireEvent.press(retry);
  expect(onPrimary).toHaveBeenCalledTimes(1);
  expect(onRetry).toHaveBeenCalledTimes(1);
  // Typography comes from the shared roles.
  expect(StyleSheet.flatten(view.getByText('沒有作業').props.style).fontSize).toBe(
    theme.typography.headline.fontSize,
  );
  expect(StyleSheet.flatten(view.getByText('這次沒有讀到作業。').props.style).fontSize).toBe(
    theme.typography.bodySmall.fontSize,
  );
});

test('an empty state without a handler shows no action', () => {
  const view = render(
    <CourseChipEmpty title="沒有作業" body="老師還沒有發布作業。" primaryLabel="回課程" />,
  );
  expect(view.queryByRole('button', { name: '回課程' })).toBeNull();
});
