import { useEffect, useMemo, useRef, useState } from 'react';
import { Animated } from 'react-native';
import { useAnimatedValue } from '../../hooks/useAnimatedValue';
import { useReducedMotion } from '../../hooks/useReducedMotion';
import { motionDuration, motionEasing, motionEntranceDistance } from './tokens';

export type PresenceOptions = {
  /** Animate the first mount when `visible` starts true. Default true. */
  initial?: boolean;
  /** Offset in dp while hidden; 0 gives a pure fade. */
  distance?: number;
  /** Called once the exit has finished and the content is removed. */
  onExited?: () => void;
};

export type Presence = {
  /** Keep rendering while true; it stays true until the exit animation finishes. */
  isPresent: boolean;
  /** 0 = hidden, 1 = shown. */
  progress: Animated.Value;
  style: {
    opacity: Animated.Value;
    transform: { translateY: Animated.AnimatedInterpolation<number> }[];
  };
};

/**
 * Keeps content mounted until its exit has finished.
 *
 * Enter: 240ms `enter` curve. Exit: 160ms `exit` curve. With reduced motion the
 * content appears and disappears at once. Unmounting mid-exit is safe.
 */
export function usePresence(visible: boolean, options: PresenceOptions = {}): Presence {
  const reducedMotion = useReducedMotion();
  const animateFirst = options.initial !== false && !reducedMotion;
  const progress = useAnimatedValue(visible && !animateFirst ? 1 : 0);
  const [isPresent, setIsPresent] = useState(visible);
  const present = useRef(visible);
  const animation = useRef<Animated.CompositeAnimation | null>(null);
  const onExited = useRef(options.onExited);
  onExited.current = options.onExited;
  const distance = options.distance ?? motionEntranceDistance;

  useEffect(() => {
    let active = true;
    animation.current?.stop();
    if (visible) {
      present.current = true;
      setIsPresent(true);
      if (reducedMotion) {
        progress.setValue(1);
        return;
      }
      animation.current = Animated.timing(progress, {
        toValue: 1,
        duration: motionDuration.enter,
        easing: motionEasing.enter,
        useNativeDriver: true,
        isInteraction: false,
      });
      animation.current.start();
    } else {
      if (!present.current) {
        progress.setValue(0);
        return;
      }
      const finish = () => {
        if (!active || !present.current) return;
        present.current = false;
        setIsPresent(false);
        onExited.current?.();
      };
      if (reducedMotion) {
        progress.setValue(0);
        finish();
        return;
      }
      animation.current = Animated.timing(progress, {
        toValue: 0,
        duration: motionDuration.exit,
        easing: motionEasing.exit,
        useNativeDriver: true,
        isInteraction: false,
      });
      animation.current.start(({ finished }) => {
        if (finished) finish();
      });
    }
    return () => {
      active = false;
      animation.current?.stop();
    };
  }, [progress, reducedMotion, visible]);

  const style = useMemo(
    () => ({
      opacity: progress,
      transform: [
        { translateY: progress.interpolate({ inputRange: [0, 1], outputRange: [distance, 0] }) },
      ],
    }),
    [distance, progress],
  );

  return { isPresent: isPresent || visible, progress, style };
}
