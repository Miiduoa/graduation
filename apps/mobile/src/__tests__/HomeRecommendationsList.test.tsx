import React from 'react';
import { act, fireEvent, render } from '@testing-library/react-native';
import { AccessibilityInfo, Animated, LayoutAnimation, Text } from 'react-native';
import type { HomeRecommendation } from '@campus/shared/src/homeRecommendations';
import { HomeRecommendationsList } from '../components/HomeRecommendationsList';

// The real hook (system setting) plus a switchable account setting on top.
const mockAccountReduceMotion = { value: false };
jest.mock('../hooks/useReducedMotion', () => {
  const actual = jest.requireActual<typeof import('../hooks/useReducedMotion')>(
    '../hooks/useReducedMotion',
  );
  return {
    ...actual,
    useReducedMotion: () => {
      const system = actual.useReducedMotion();
      return mockAccountReduceMotion.value || system;
    },
  };
});

// The native accessibility module is not available under Jest; give the real
// hook a well-behaved system observer (reduce motion off, removable listener).
let isReduceMotionSpy: jest.SpyInstance;
let addListenerSpy: jest.SpyInstance;

beforeEach(() => {
  isReduceMotionSpy = jest
    .spyOn(AccessibilityInfo, 'isReduceMotionEnabled')
    .mockResolvedValue(false);
  addListenerSpy = jest
    .spyOn(AccessibilityInfo, 'addEventListener')
    .mockReturnValue({ remove: jest.fn() } as never);
});

afterEach(() => {
  mockAccountReduceMotion.value = false;
  isReduceMotionSpy.mockRestore();
  addListenerSpy.mockRestore();
});

const cards: HomeRecommendation[] = [
  {
    id: 'deadline',
    kind: 'deadline',
    title: '有 1 份作業 48 小時內要交',
    detail: '最近一份：12/17（四）10:00 截止',
    reason: '最近一份 48 小時內要交',
    href: '/course/c1/assignments/a',
    actionLabel: '前往繳交',
    priority: 90,
    tone: 'urgent',
  },
  {
    id: 'credit-total',
    kind: 'credit-total',
    title: '還差 28 學分',
    detail: '100 / 128 學分',
    reason: '依學校的成績審查',
    href: '/credit-planner',
    actionLabel: '查看學分規劃',
    priority: 45,
    tone: 'normal',
  },
];

test('renders each card with its detail and action, without a visible reason or kind label', async () => {
  const view = render(<HomeRecommendationsList recommendations={cards} onOpen={jest.fn()} />);
  expect(await view.findByText('為你推薦')).toBeTruthy();
  expect(view.getByRole('header', { name: '為你推薦' })).toBeTruthy();
  expect(view.getByText('有 1 份作業 48 小時內要交')).toBeTruthy();
  expect(view.getByText('最近一份：12/17（四）10:00 截止')).toBeTruthy();
  expect(view.queryByText(/為什麼推薦/)).toBeNull();
  expect(view.queryByText('最近一份 48 小時內要交')).toBeNull();
  expect(view.queryByText('依學校的成績審查')).toBeNull();
  expect(view.queryByText('截止')).toBeNull();
  expect(view.queryByText('學分')).toBeNull();
  expect(view.getByText('查看學分規劃')).toBeTruthy();
  expect(view.getAllByRole('button')).toHaveLength(2);
});

test('exposes the reason as the accessibility hint and the detail in the label', async () => {
  const view = render(<HomeRecommendationsList recommendations={cards} onOpen={jest.fn()} />);
  const deadline = await view.findByRole('button', {
    name: '有 1 份作業 48 小時內要交，最近一份：12/17（四）10:00 截止',
  });
  expect(deadline.props.accessibilityHint).toBe('最近一份 48 小時內要交');
  const credit = view.getByRole('button', { name: '還差 28 學分，100 / 128 學分' });
  expect(credit.props.accessibilityHint).toBe('依學校的成績審查');
});

test('does not render an empty detail', async () => {
  const view = render(
    <HomeRecommendationsList
      recommendations={[{
        id: 'teaching',
        kind: 'teaching',
        title: '批改與成績',
        detail: '',
        reason: '你在 2 門課是授課老師',
        href: '/teacher',
        actionLabel: '開始批改',
        priority: 55,
        tone: 'normal',
      }]}
      onOpen={jest.fn()}
    />,
  );
  const button = await view.findByRole('button', { name: '批改與成績' });
  expect(button.props.accessibilityHint).toBe('你在 2 門課是授課老師');
  expect(view.queryByText('授課')).toBeNull();
  const texts = view.UNSAFE_getAllByType(Text).map((node) => node.props.children);
  expect(texts).not.toContain('');
  expect(texts).toEqual(['為你推薦', '批改與成績', '開始批改']);
});

test('pressing anywhere on a card opens its href', async () => {
  const onOpen = jest.fn();
  const view = render(<HomeRecommendationsList recommendations={cards} onOpen={onOpen} />);
  fireEvent.press(
    await view.findByRole('button', {
      name: '有 1 份作業 48 小時內要交，最近一份：12/17（四）10:00 截止',
    }),
  );
  expect(onOpen).toHaveBeenCalledWith('/course/c1/assignments/a');
  fireEvent.press(view.getByText('100 / 128 學分'));
  expect(onOpen).toHaveBeenLastCalledWith('/credit-planner');
  expect(onOpen).toHaveBeenCalledTimes(2);
});

test('the ask pill hands the card prompt to onAsk without opening the card', async () => {
  const onOpen = jest.fn();
  const onAsk = jest.fn();
  const prompt = '幫我排這週要交的作業，先做最趕的';
  const view = render(
    <HomeRecommendationsList
      recommendations={[{ ...cards[0], assistantPrompt: prompt }, cards[1]]}
      onOpen={onOpen}
      onAsk={onAsk}
    />,
  );
  fireEvent.press(await view.findByRole('button', { name: '請 nuni 處理' }));
  expect(onAsk).toHaveBeenCalledWith(prompt);
  expect(onOpen).not.toHaveBeenCalled();
  expect(view.getAllByRole('button')).toHaveLength(3);
});

test('shows a busy skeleton while loading without cards', async () => {
  const view = render(<HomeRecommendationsList recommendations={[]} loading onOpen={jest.fn()} />);
  expect(view.getByLabelText('正在整理推薦…')).toHaveAccessibilityState({ busy: true });
  expect(view.getByTestId('home-recommendations-skeleton')).toBeTruthy();
  expect(view.queryByText('為你推薦')).toBeNull();
  expect(view.queryAllByRole('button')).toHaveLength(0);
  await act(async () => {});
});

test('renders nothing when not loading and empty', async () => {
  const view = render(<HomeRecommendationsList recommendations={[]} onOpen={jest.fn()} />);
  expect(view.toJSON()).toBeNull();
  await act(async () => {});
  expect(view.toJSON()).toBeNull();
});

test('a new ranking springs into place unless reduce motion is on', async () => {
  const configure = jest.spyOn(LayoutAnimation, 'configureNext');
  const onOpen = jest.fn();
  const view = render(<HomeRecommendationsList recommendations={cards} onOpen={onOpen} />);
  await act(async () => {});
  configure.mockClear();
  view.rerender(<HomeRecommendationsList recommendations={[...cards].reverse()} onOpen={onOpen} />);
  expect(configure).toHaveBeenCalledTimes(1);
  view.unmount();

  const reduce = jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(true);
  const reduced = render(<HomeRecommendationsList recommendations={cards} onOpen={onOpen} />);
  await act(async () => {});
  configure.mockClear();
  reduced.rerender(
    <HomeRecommendationsList recommendations={[...cards].reverse()} onOpen={onOpen} />,
  );
  expect(configure).not.toHaveBeenCalled();
  reduce.mockRestore();
  configure.mockRestore();
});

test('the account reduce-motion setting shows cards at rest and skips every animation', async () => {
  mockAccountReduceMotion.value = true;
  const configure = jest.spyOn(LayoutAnimation, 'configureNext');
  const spring = jest.spyOn(Animated, 'spring');
  const onOpen = jest.fn();
  const view = render(<HomeRecommendationsList recommendations={cards} onOpen={onOpen} />);
  expect(view.getByTestId('home-recommendation-deadline')).toHaveStyle({ opacity: 1 });
  // The system setting resolves to "off"; the account setting still wins.
  await act(async () => {});
  expect(view.getByTestId('home-recommendation-deadline')).toHaveStyle({ opacity: 1 });
  expect(view.getByTestId('home-recommendation-credit-total')).toHaveStyle({ opacity: 1 });
  const card = view.getByRole('button', { name: '還差 28 學分，100 / 128 學分' });
  fireEvent(card, 'pressIn');
  fireEvent(card, 'pressOut');
  view.rerender(
    <HomeRecommendationsList recommendations={[...cards].reverse()} onOpen={onOpen} />,
  );
  expect(configure).not.toHaveBeenCalled();
  expect(spring).not.toHaveBeenCalled();
  spring.mockRestore();
  configure.mockRestore();
});
