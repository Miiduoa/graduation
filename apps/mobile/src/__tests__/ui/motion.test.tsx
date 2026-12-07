import React from 'react';
import { readFileSync } from 'fs';
import { join } from 'path';
import { act, render, renderHook } from '@testing-library/react-native';
import { Animated, LayoutAnimation, StyleSheet, Text } from 'react-native';
import { NavigationContext } from '@react-navigation/native';
import {
  FadeIn,
  LAYOUT_TRANSITION,
  SkeletonBlock,
  SkeletonPulse,
  animateNextLayout,
  motionDuration,
  motionPressScale,
  motionPulse,
  motionSpring,
  motionStagger,
  staggerDelay,
  usePresence,
  useStagger,
  type StaggerSlot,
} from '../../ui/motion';
import { applyTheme, createDarkTheme, createLightTheme } from '../../ui/theme';

let mockReducedMotion = false;
jest.mock('../../hooks/useReducedMotion', () => ({
  useReducedMotion: () => mockReducedMotion,
}));

type Finish = (result: { finished: boolean }) => void;

function controllableAnimation() {
  const handle = {
    start: jest.fn((callback?: Finish) => {
      handle.finish = callback;
    }),
    stop: jest.fn(),
    reset: jest.fn(),
    finish: undefined as Finish | undefined,
  };
  return handle;
}

beforeEach(() => {
  mockReducedMotion = false;
});
afterEach(() => {
  jest.restoreAllMocks();
});

describe('motion tokens', () => {
  test('carry the shared duration, spring and press values', () => {
    expect(motionDuration).toEqual({
      instant: 100,
      fast: 150,
      normal: 200,
      enter: 240,
      exit: 160,
      move: 320,
      sheet: 400,
    });
    expect(motionSpring.press).toEqual({ stiffness: 1755, damping: 84, mass: 1 });
    expect(motionSpring.snappy).toEqual({ stiffness: 632, damping: 50, mass: 1 });
    expect(motionStagger).toEqual({ step: 30, max: 150 });
    // Button-like controls press to 0.97 (spec); wide cards move less.
    expect(motionPressScale).toEqual({ button: 0.97, card: 0.985 });
    expect(motionPulse).toEqual({ from: 1, to: 0.55, cycle: 1200 });
  });

  test('do not depend on the theme at import time', () => {
    const source = readFileSync(join(__dirname, '../../ui/motion/tokens.ts'), 'utf8');
    const imports = source.match(/from '[^']+'/g) ?? [];
    expect(imports).toEqual(["from 'react-native'"]);
  });
});

describe('useEntrance / FadeIn', () => {
  test('fades in once on mount and never replays on re-render', () => {
    const animation = controllableAnimation();
    const parallel = jest.spyOn(Animated, 'parallel').mockReturnValue(animation);
    const timing = jest.spyOn(Animated, 'timing');

    const view = render(
      <FadeIn testID="entrance" delay={400}>
        <Text>本週作業</Text>
      </FadeIn>,
    );
    expect(parallel).toHaveBeenCalledTimes(1);
    expect(timing).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        toValue: 1,
        duration: 240,
        // Delays are capped at the stagger maximum.
        delay: 150,
        useNativeDriver: true,
        isInteraction: false,
      }),
    );
    expect(StyleSheet.flatten(view.getByTestId('entrance').props.style).opacity).toBe(0);

    act(() => animation.finish?.({ finished: true }));
    view.rerender(
      <FadeIn testID="entrance" delay={0}>
        <Text>本週作業（已更新）</Text>
      </FadeIn>,
    );
    expect(parallel).toHaveBeenCalledTimes(1);

    view.unmount();
    expect(animation.stop).toHaveBeenCalled();
  });

  test('is visible at once with reduced motion', () => {
    mockReducedMotion = true;
    const parallel = jest.spyOn(Animated, 'parallel');
    const view = render(
      <FadeIn testID="entrance">
        <Text>本週作業</Text>
      </FadeIn>,
    );
    expect(parallel).not.toHaveBeenCalled();
    expect(StyleSheet.flatten(view.getByTestId('entrance').props.style).opacity).toBe(1);
  });

  test('turning reduced motion on mid-entrance settles the content', () => {
    const animation = controllableAnimation();
    jest.spyOn(Animated, 'parallel').mockReturnValue(animation);
    const view = render(<FadeIn testID="entrance" />);
    mockReducedMotion = true;
    view.rerender(<FadeIn testID="entrance" />);
    expect(animation.stop).toHaveBeenCalled();
    expect(StyleSheet.flatten(view.getByTestId('entrance').props.style).opacity).toBe(1);
  });
});

describe('stagger', () => {
  test('steps by 30ms and caps at 150ms', () => {
    expect([0, 1, 2, 5, 6, 40].map((index) => staggerDelay(index))).toEqual([
      0, 30, 60, 150, 150, 150,
    ]);
    expect(staggerDelay(-1)).toBe(0);
    expect(staggerDelay(Number.NaN)).toBe(0);
  });

  test('staggers only the first render that has content', () => {
    const seen: StaggerSlot[][] = [];
    function List({ ready, count }: { ready: boolean; count: number }) {
      const slot = useStagger(ready);
      seen.push(Array.from({ length: count }, (_, index) => slot(index)));
      return null;
    }

    const view = render(<List ready={false} count={1} />);
    expect(seen.at(-1)).toEqual([{ delay: 0, disabled: true }]);

    view.rerender(<List ready count={3} />);
    expect(seen.at(-1)).toEqual([
      { delay: 0, disabled: false },
      { delay: 30, disabled: false },
      { delay: 60, disabled: false },
    ]);

    // A refresh or the next page appears without replaying the cascade.
    view.rerender(<List ready count={4} />);
    expect(seen.at(-1)?.every((slot) => slot.disabled && slot.delay === 0)).toBe(true);
  });
});

describe('usePresence', () => {
  test('keeps content mounted until the exit finishes', () => {
    const animations: ReturnType<typeof controllableAnimation>[] = [];
    const timing = jest.spyOn(Animated, 'timing').mockImplementation(() => {
      const animation = controllableAnimation();
      animations.push(animation);
      return animation;
    });
    const onExited = jest.fn();
    const hook = renderHook(({ visible }) => usePresence(visible, { onExited }), {
      initialProps: { visible: true },
    });
    expect(hook.result.current.isPresent).toBe(true);
    expect(timing).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.objectContaining({ toValue: 1, duration: 240, useNativeDriver: true }),
    );

    hook.rerender({ visible: false });
    expect(timing).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.objectContaining({ toValue: 0, duration: 160, useNativeDriver: true }),
    );
    expect(hook.result.current.isPresent).toBe(true);
    expect(onExited).not.toHaveBeenCalled();

    act(() => animations.at(-1)?.finish?.({ finished: true }));
    expect(hook.result.current.isPresent).toBe(false);
    expect(onExited).toHaveBeenCalledTimes(1);
  });

  test('an interrupted exit keeps the content', () => {
    const animations: ReturnType<typeof controllableAnimation>[] = [];
    jest.spyOn(Animated, 'timing').mockImplementation(() => {
      const animation = controllableAnimation();
      animations.push(animation);
      return animation;
    });
    const hook = renderHook(({ visible }) => usePresence(visible), {
      initialProps: { visible: true },
    });
    hook.rerender({ visible: false });
    const exit = animations.at(-1);
    hook.rerender({ visible: true });
    expect(exit?.stop).toHaveBeenCalled();
    act(() => exit?.finish?.({ finished: false }));
    expect(hook.result.current.isPresent).toBe(true);
  });

  test('appears and disappears at once with reduced motion', () => {
    mockReducedMotion = true;
    const timing = jest.spyOn(Animated, 'timing');
    const onExited = jest.fn();
    const hook = renderHook(({ visible }) => usePresence(visible, { onExited }), {
      initialProps: { visible: true },
    });
    expect(hook.result.current.style.opacity).toBeInstanceOf(Animated.Value);
    hook.rerender({ visible: false });
    expect(hook.result.current.isPresent).toBe(false);
    expect(onExited).toHaveBeenCalledTimes(1);
    expect(timing).not.toHaveBeenCalled();
  });
});

describe('SkeletonPulse', () => {
  test('pulses on the native driver, is hidden from screen readers and stops on unmount', () => {
    const loop = controllableAnimation();
    const loopSpy = jest.spyOn(Animated, 'loop').mockReturnValue(loop);
    const timing = jest.spyOn(Animated, 'timing');
    const view = render(<SkeletonPulse testID="pulse" />);

    expect(loopSpy).toHaveBeenCalledTimes(1);
    expect(loop.start).toHaveBeenCalled();
    expect(timing).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        toValue: 0.55,
        duration: 600,
        useNativeDriver: true,
        isInteraction: false,
      }),
    );
    const pulse = view.getByTestId('pulse', { includeHiddenElements: true });
    expect(pulse.props.accessibilityElementsHidden).toBe(true);
    expect(pulse.props.importantForAccessibility).toBe('no-hide-descendants');

    view.unmount();
    expect(loop.stop).toHaveBeenCalled();
  });

  test('stays still with reduced motion or while paused', () => {
    const loopSpy = jest.spyOn(Animated, 'loop');
    mockReducedMotion = true;
    render(<SkeletonPulse />);
    mockReducedMotion = false;
    render(<SkeletonPulse paused />);
    expect(loopSpy).not.toHaveBeenCalled();
  });

  test('stops while its screen is not focused', () => {
    const loop = controllableAnimation();
    const loopSpy = jest.spyOn(Animated, 'loop').mockReturnValue(loop);
    const listeners: Record<string, () => void> = {};
    const navigation = {
      isFocused: () => false,
      addListener: (event: 'focus' | 'blur', listener: () => void) => {
        listeners[event] = listener;
        return () => undefined;
      },
    };
    render(
      <NavigationContext.Provider value={navigation as never}>
        <SkeletonPulse />
      </NavigationContext.Provider>,
    );
    expect(loopSpy).not.toHaveBeenCalled();
    act(() => listeners.focus?.());
    expect(loop.start).toHaveBeenCalledTimes(1);
    act(() => listeners.blur?.());
    expect(loop.stop).toHaveBeenCalled();
  });
});

describe('SkeletonBlock', () => {
  afterEach(() => act(() => applyTheme('light')));

  test('uses the shared skeleton fill and follows a theme change', () => {
    applyTheme('light');
    const view = render(<SkeletonBlock width={120} height={16} />);
    const block = () =>
      StyleSheet.flatten(
        view.toJSON() && (view.toJSON() as { props: { style: object } }).props.style,
      );
    expect(block()).toMatchObject({
      width: 120,
      height: 16,
      backgroundColor: createLightTheme().colors.skeleton,
    });
    act(() => applyTheme('dark'));
    expect(block()).toMatchObject({ backgroundColor: createDarkTheme().colors.skeleton });
  });
});

describe('animateNextLayout', () => {
  test('configures one short layout transition', () => {
    const configureNext = jest
      .spyOn(LayoutAnimation, 'configureNext')
      .mockImplementation(() => undefined);
    animateNextLayout();
    expect(configureNext).toHaveBeenCalledWith(LAYOUT_TRANSITION);
    expect(LAYOUT_TRANSITION.duration).toBe(200);
    animateNextLayout({ duration: 160 });
    expect(configureNext).toHaveBeenLastCalledWith(expect.objectContaining({ duration: 160 }));
  });

  test('does nothing with reduced motion', () => {
    const configureNext = jest
      .spyOn(LayoutAnimation, 'configureNext')
      .mockImplementation(() => undefined);
    animateNextLayout({ reducedMotion: true });
    expect(configureNext).not.toHaveBeenCalled();
  });
});
