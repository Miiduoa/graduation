import React from 'react';
import { act, fireEvent, render } from '@testing-library/react-native';
import { TronClassOtherActivities } from '../screens/tronclass/TronClassOtherActivities';
import type { TronClassSnapshot } from '../services/tronClassIntegrationTypes';
import type { TronClassOtherActivity } from '@campus/shared/src/tronClassOtherActivities';
import { AIRow } from '../ui/aiFirst';
import { revision, snapshot } from './fixtures/tronClassIntegration';

jest.mock('../ui/aiFirst', () => {
  const React = require('react');
  const { View, Text, Pressable } = require('react-native');
  return {
    aiTokens: { text: '#111', muted: '#555' },
    AICard: ({ title, children }: { title: string; children: React.ReactNode }) =>
      <View><Text>{title}</Text>{children}</View>,
    AIRow: ({ title, subtitle, tag, onPress }: {
      title: string; subtitle?: string; tag?: string; onPress(): void
    }) =>
      <Pressable accessibilityRole="button" accessibilityLabel={tag ? `${title}，${tag}` : title} onPress={onPress}>
        <Text>{title}</Text>
        {tag ? <Text>{tag}</Text> : null}
        {subtitle ? <Text>{subtitle}</Text> : null}
      </Pressable>,
    AIButton: ({ label, disabled, onPress }: { label: string; disabled?: boolean; onPress(): void }) =>
      <Pressable accessibilityRole="button" accessibilityLabel={label}
        accessibilityState={{ disabled }} disabled={disabled} onPress={onPress}>
        <Text>{label}</Text>
      </Pressable>,
  };
});

const activity: TronClassOtherActivity = {
  id: 31, courseId: 10, title: '第一週點名', type: 'attendance',
  href: 'https://tronclass.pu.edu.tw/course/10/content',
};
const unavailable = '目前尚未取得這門課的其他活動清單，請開啟校方課程活動確認。';
const empty = '這次同步沒有列出其他活動。完整內容請到校方課程查看。';
type Props = React.ComponentProps<typeof TronClassOtherActivities>;
function fixture(changes: Partial<Props> = {}) {
  const props: Props = {
    courseId: 10, courseName: '程式設計', revision, readKey: 1, readCourseId: 10,
    snapshot: { ...snapshot, otherActivities: [activity] }, loading: false, readFailed: false,
    isCurrent: () => true, onOpen: jest.fn(), onRetry: jest.fn(), ...changes,
  };
  return { props, view: render(<TronClassOtherActivities {...props} />) };
}

it('lists the six verified activity kinds with their course source and no invented completion', () => {
  const types = ['attendance', 'survey', 'forum', 'discussion', 'classroom', 'live'] as const;
  const test = fixture({ snapshot: { ...snapshot,
    otherActivities: types.map((type, index) => ({ ...activity, id: 31 + index, type, title: `活動 ${index}` })),
  } });
  for (const label of ['點名', '問卷', '討論區', '討論', '課堂活動', '直播']) {
    expect(test.view.getByText(label, { exact: true })).toBeTruthy();
    expect(test.view.queryByText(`${label} · 開啟校方課程活動`)).toBeNull();
  }
  expect(test.view.getByLabelText('其他活動清單')).toBeTruthy();
  expect(test.view.getByText(/活動清單讀取於/)).toBeTruthy();
  expect(test.view.queryByText(/已完成|已簽到|已填答/)).toBeNull();
  fireEvent.press(test.view.getByRole('button', { name: '活動 2，討論區' }));
  expect(test.props.onOpen).toHaveBeenCalledWith(activity.href, '程式設計 · 活動 2');
});

it.each([null, snapshot])('keeps a missing activity field distinct from a verified empty array: %s', value => {
  const test = fixture({ snapshot: value });
  expect(test.view.getByText(unavailable)).toBeTruthy();
  expect(test.view.queryByText(empty)).toBeNull();
  expect(test.view.queryByText(/活動清單讀取於/)).toBeNull();
  fireEvent.press(test.view.getByRole('button', { name: '開啟校方課程活動' }));
  expect(test.props.onOpen).toHaveBeenCalledWith(activity.href, '程式設計 · 課程活動');
});

it('reports only what the successful scoped read actually listed when it is empty', () => {
  const test = fixture({ snapshot: { ...snapshot, otherActivities: [] } });
  expect(test.view.getByText(empty)).toBeTruthy();
  expect(test.view.queryByText(unavailable)).toBeNull();
  expect(test.view.getByText(/活動清單讀取於/)).toBeTruthy();
});

it('keeps same-course source errors visible when the activity field is missing without inventing an exact failure', () => {
  const test = fixture({ snapshot: { ...snapshot, partial: true, errors: [
    { courseId: 10, area: 'materials', message: '課程內容來源暫時無法讀取。' },
    { courseId: 11, area: 'announcements', message: '另一門課的來源錯誤。' },
  ] } });
  expect(test.view.getByText('部分課程來源未完整讀取，活動清單仍無法確認。')).toBeTruthy();
  expect(test.view.getByText('課程內容來源暫時無法讀取。')).toBeTruthy();
  expect(test.view.queryByText('另一門課的來源錯誤。')).toBeNull();
  expect(test.view.getByText(unavailable)).toBeTruthy();
  expect(test.view.queryByText(empty)).toBeNull();
});

it.each([undefined, null, 11])('does not turn an empty snapshot from another read scope into a course result: %s', readCourseId => {
  const test = fixture({ readCourseId, snapshot: { ...snapshot,
    courses: [...snapshot.courses, { ...snapshot.courses[0], id: 11 }], otherActivities: [],
  } });
  expect(test.view.getByText(unavailable)).toBeTruthy();
  expect(test.view.queryByText(empty)).toBeNull();
  expect(test.view.queryByText(/活動清單讀取於/)).toBeNull();
});

it.each([
  { ...activity, courseId: 11, href: 'https://tronclass.pu.edu.tw/course/11/content' },
  { ...activity, href: 'https://tronclass.pu.edu.tw/course/10/content#/attendance/31' },
  { ...activity, completed: true },
])('fails closed for a malformed or foreign row without filtering it into known empty: %j', row => {
  const test = fixture({ snapshot: { ...snapshot,
    courses: [...snapshot.courses, { ...snapshot.courses[0], id: 11 }], otherActivities: [row],
  } as TronClassSnapshot });
  expect(test.view.getByText(unavailable)).toBeTruthy();
  expect(test.view.queryByText(empty)).toBeNull();
  expect(test.view.queryByRole('button', { name: activity.title })).toBeNull();
});

it.each([{ otherActivities: [] }, { otherActivities: [activity] }])('does not infer activity failure from an unrelated courseware error: %j', ({ otherActivities }) => {
  const test = fixture({ snapshot: { ...snapshot, partial: true, otherActivities,
    errors: [{ courseId: 10, area: 'materials', message: '教材暫時無法讀取。' }],
  } });
  expect(test.view.queryByText(unavailable)).toBeNull();
  expect(test.view.queryByText('部分課程來源未完整讀取，活動清單仍無法確認。')).toBeNull();
  expect(test.view.getByText(/活動清單讀取於/)).toBeTruthy();
  if (otherActivities.length) expect(test.view.getByRole('button', { name: `${activity.title}，點名` })).toBeTruthy();
  else expect(test.view.getByText(empty)).toBeTruthy();
});

it.each(['loading', 'readFailed'] as const)('hides previous activity rows and their read time while %s', state => {
  const test = fixture();
  const oldPress = test.view.UNSAFE_getByType(AIRow).props.onPress;
  test.view.rerender(<TronClassOtherActivities {...test.props} {...{ [state]: true }} />);
  expect(test.view.queryByRole('button', { name: activity.title })).toBeNull();
  expect(test.view.queryByText(empty)).toBeNull();
  expect(test.view.queryByText(/活動清單讀取於/)).toBeNull();
  act(() => { oldPress(); });
  expect(test.props.onOpen).not.toHaveBeenCalled();
});

it.each(['readKey', 'revision', 'course'] as const)('revokes captured row callbacks across %s changes, including A to B to A', change => {
  const test = fixture();
  const oldPress = test.view.UNSAFE_getByType(AIRow).props.onPress;
  const next = change === 'readKey' ? { readKey: 2 }
    : change === 'revision' ? { revision: 'b'.repeat(32) }
      : { courseId: 11, readCourseId: 11 };
  test.view.rerender(<TronClassOtherActivities {...test.props} {...next} />);
  test.view.rerender(<TronClassOtherActivities {...test.props} />);
  act(() => { oldPress(); });
  expect(test.props.onOpen).not.toHaveBeenCalled();
  fireEvent.press(test.view.getByRole('button', { name: `${activity.title}，點名` }));
  expect(test.props.onOpen).toHaveBeenCalledTimes(1);
});

it('does not open a school form or retry after its source becomes stale or the panel unmounts', () => {
  let live = true;
  const test = fixture({ isCurrent: () => live });
  const oldPress = test.view.UNSAFE_getByType(AIRow).props.onPress;
  live = false;
  test.view.rerender(<TronClassOtherActivities {...test.props} />);
  expect(test.view.queryByText(activity.title)).toBeNull();
  act(() => { oldPress(); });
  test.view.unmount();
  live = true;
  act(() => { oldPress(); });
  expect(test.props.onOpen).not.toHaveBeenCalled();
  expect(test.props.onRetry).not.toHaveBeenCalled();
});
