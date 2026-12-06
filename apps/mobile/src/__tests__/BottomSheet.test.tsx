import React from 'react';
import { Animated, Dimensions, StyleSheet, Text } from 'react-native';
import { act, fireEvent, render } from '@testing-library/react-native';
import { ActionSheet, BottomPicker, BottomSheet, settleAfterDrag } from '../ui/BottomSheet';
import { theme } from '../ui/theme';

let mockReducedMotion = true;
jest.mock('../hooks/useReducedMotion', () => ({ useReducedMotion: () => mockReducedMotion }));

const SCREEN = Dimensions.get('window').height;

type Rendered = ReturnType<typeof render>;
const sheetStyle = (view: Rendered) =>
  StyleSheet.flatten(view.getByTestId('bottom-sheet').props.style);
const restingAt = (view: Rendered) => sheetStyle(view).transform[0].translateY;
// 背景不對讀屏公開，查詢時要明說連隱藏的元素一起找。
const backdrop = (view: Rendered) =>
  view.getByTestId('bottom-sheet-backdrop', { includeHiddenElements: true });

beforeEach(() => {
  mockReducedMotion = true;
});

afterEach(() => {
  jest.restoreAllMocks();
});

/** 假計時器要在測試本體內還原，測試函式庫的清理才等得到真正的計時器。 */
function withFakeTimers(run: () => void) {
  jest.useFakeTimers();
  try {
    run();
  } finally {
    jest.useRealTimers();
  }
}

test('單一停靠點的面板停在底邊，最高到該停靠點', () => {
  const view = render(
    <BottomSheet visible onClose={jest.fn()} snapPoints={[0.5]}>
      <Text>內容</Text>
    </BottomSheet>,
  );
  // 面板貼著底邊排版；位移 0 就是完全打開。舊算法會把它再往下推半個螢幕。
  expect(restingAt(view)).toBe(0);
  expect(sheetStyle(view).bottom).toBe(0);
  expect(sheetStyle(view).maxHeight).toBe(SCREEN * 0.5);
  expect(sheetStyle(view).height).toBeUndefined();
});

test('多個停靠點時先開最小的，位移是它與最大停靠點的差', () => {
  const view = render(
    <BottomSheet visible onClose={jest.fn()} snapPoints={[0.3, 0.8]}>
      <Text>內容</Text>
    </BottomSheet>,
  );
  expect(sheetStyle(view).height).toBe(SCREEN * 0.8);
  expect(restingAt(view)).toBeCloseTo(SCREEN * 0.5);
});

test('減少動態時不啟動彈簧，關閉也立刻通知呼叫端', () => {
  const spring = jest.spyOn(Animated, 'spring');
  const onClose = jest.fn();
  const view = render(
    <BottomSheet visible onClose={onClose}>
      <Text>內容</Text>
    </BottomSheet>,
  );
  expect(spring).not.toHaveBeenCalled();
  fireEvent.press(backdrop(view));
  expect(onClose).toHaveBeenCalledTimes(1);
  expect(spring).not.toHaveBeenCalled();
  expect(restingAt(view)).toBe(SCREEN);
});

test('未減少動態時以主題彈簧到位，離場結束後才通知呼叫端，連按只算一次', () => {
  mockReducedMotion = false;
  const start = jest.fn();
  const spring = jest.spyOn(Animated, 'spring').mockReturnValue({ start } as never);
  jest.spyOn(Animated, 'timing').mockReturnValue({ start } as never);
  jest.spyOn(Animated, 'parallel').mockReturnValue({ start } as never);
  const onClose = jest.fn();
  withFakeTimers(() => {
    const view = render(
      <BottomSheet visible onClose={onClose}>
        <Text>內容</Text>
      </BottomSheet>,
    );
    expect(spring).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.objectContaining({ toValue: 0, ...theme.animation.spring, useNativeDriver: true }),
    );

    fireEvent.press(backdrop(view));
    fireEvent.press(backdrop(view));
    expect(spring).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.objectContaining({ toValue: SCREEN }),
    );
    expect(spring).toHaveBeenCalledTimes(2);
    expect(onClose).not.toHaveBeenCalled();
    act(() => {
      jest.advanceTimersByTime(300);
    });
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

test('離場途中被呼叫端關掉，不會再補一次通知', () => {
  mockReducedMotion = false;
  const start = jest.fn();
  jest.spyOn(Animated, 'spring').mockReturnValue({ start } as never);
  jest.spyOn(Animated, 'timing').mockReturnValue({ start } as never);
  jest.spyOn(Animated, 'parallel').mockReturnValue({ start } as never);
  const onClose = jest.fn();
  const sheet = (visible: boolean) => (
    <BottomSheet visible={visible} onClose={onClose}>
      <Text>內容</Text>
    </BottomSheet>
  );
  withFakeTimers(() => {
    const view = render(sheet(true));
    fireEvent.press(backdrop(view));
    view.rerender(sheet(false));
    act(() => {
      jest.advanceTimersByTime(300);
    });
    expect(onClose).not.toHaveBeenCalled();
  });
});

test('背景不可關閉時，點背景不會關', () => {
  const onClose = jest.fn();
  const view = render(
    <BottomSheet visible onClose={onClose} closeOnBackdrop={false}>
      <Text>內容</Text>
    </BottomSheet>,
  );
  fireEvent.press(backdrop(view));
  expect(onClose).not.toHaveBeenCalled();
});

test('讀屏只會遇到一個「關閉」：沒有關閉鈕時是握把，有關閉鈕時是關閉鈕', () => {
  const onClose = jest.fn();
  const withGrabber = render(
    <BottomSheet visible onClose={onClose} title="選擇學期">
      <Text>內容</Text>
    </BottomSheet>,
  );
  expect(withGrabber.getByRole('header', { name: '選擇學期' })).toBeTruthy();
  expect(withGrabber.getAllByRole('button', { name: '關閉' })).toHaveLength(1);
  fireEvent.press(withGrabber.getByRole('button', { name: '關閉' }));
  expect(onClose).toHaveBeenCalledTimes(1);
  withGrabber.unmount();

  const withButton = render(
    <BottomSheet visible onClose={onClose} title="選擇學期" showCloseButton>
      <Text>內容</Text>
    </BottomSheet>,
  );
  expect(withButton.getAllByRole('button', { name: '關閉' })).toHaveLength(1);
});

test('選單列說明自己是按鈕與是否停用；選擇器說明目前選了哪一項', () => {
  const actions = render(
    <ActionSheet
      visible
      onClose={jest.fn()}
      actions={[{ text: '分享' }, { text: '刪除', destructive: true, disabled: true }]}
    />,
  );
  expect(actions.getByRole('button', { name: '分享' })).toBeTruthy();
  expect(actions.getByRole('button', { name: '刪除', disabled: true })).toBeTruthy();
  expect(actions.getByRole('button', { name: '取消' })).toBeTruthy();
  actions.unmount();

  const onSelect = jest.fn();
  const picker = render(
    <BottomPicker
      visible
      onClose={jest.fn()}
      title="學期"
      value="115-1"
      onSelect={onSelect}
      options={[
        { value: '115-1', label: '115 學年度上學期' },
        { value: '114-2', label: '114 學年度下學期' },
      ]}
    />,
  );
  expect(picker.getByRole('radio', { name: '115 學年度上學期', checked: true })).toBeTruthy();
  fireEvent.press(picker.getByRole('radio', { name: '114 學年度下學期', checked: false }));
  expect(onSelect).toHaveBeenCalledWith('114-2');
});

describe('放開手指後停在哪裡', () => {
  const single = [0];
  const two = [400, 0]; // 0.3 與 0.8 個螢幕高，螢幕高 800

  test('往下甩，或拖走超過露出部分的一半，就關閉', () => {
    expect(settleAfterDrag(single, 0, 20, 0.6, 400)).toBe('close');
    expect(settleAfterDrag(single, 0, 201, 0, 400)).toBe('close');
    expect(settleAfterDrag(single, 0, 199, 0, 400)).toBe(0);
    // 低停靠點露出 240；拖走超過 120 才關。
    expect(settleAfterDrag(two, 0, 121, 0, 640)).toBe('close');
    expect(settleAfterDrag(two, 0, 119, 0, 640)).toBe(0);
  });

  test('往上甩到下一個停靠點；否則回到最近的停靠點', () => {
    expect(settleAfterDrag(two, 0, -30, -0.6, 640)).toBe(1);
    expect(settleAfterDrag(two, 0, -250, 0, 640)).toBe(1);
    expect(settleAfterDrag(two, 0, -150, 0, 640)).toBe(0);
    expect(settleAfterDrag(two, 1, 150, 0, 640)).toBe(1);
    expect(settleAfterDrag(two, 1, 250, 0, 640)).toBe(0);
  });

  test('不會被拖到比最大停靠點更高', () => {
    expect(settleAfterDrag(two, 1, -500, 0, 640)).toBe(1);
    expect(settleAfterDrag(single, 0, -500, -0.9, 400)).toBe(0);
  });
});
