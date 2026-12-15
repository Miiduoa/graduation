import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  type ButtonHTMLAttributes,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { haptic } from './useAssistantGestures';
import styles from './AssistantGestures.module.css';

export const HOLD_TO_CONFIRM_MS = 800;

/** Read out with the button (aria-describedby); never shown as helper text. */
const HOLD_INSTRUCTION =
  '這個動作無法復原：按住確認鈕約 1 秒才會送出；用鍵盤按 Enter 或空白鍵可直接確認。';

type HoldToConfirmProps = Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'type' | 'onClick'> & {
  onConfirm: () => void;
  holdMs?: number;
};

/**
 * Confirm by pressing and holding: a ring fills over 800ms, and letting go,
 * leaving the button or a pointer cancel stops it. For irreversible actions.
 *
 * A keyboard or assistive-technology activation (a click with no preceding
 * pointer press) confirms directly: holding Enter is not a fair requirement.
 * A physical tap that follows a pointer press never confirms by itself.
 */
export function HoldToConfirm({
  onConfirm,
  holdMs = HOLD_TO_CONFIRM_MS,
  className,
  disabled,
  children,
  'aria-describedby': describedBy,
  ...rest
}: HoldToConfirmProps) {
  const hintId = useId();
  const button = useRef<HTMLButtonElement>(null);
  const timer = useRef(0);
  const frame = useRef(0);
  const holding = useRef(false);
  const sawPointer = useRef(false);
  const confirm = useRef(onConfirm);
  useLayoutEffect(() => {
    confirm.current = onConfirm;
  });

  // Progress is written straight to the button, which this component owns,
  // so a hold never re-renders React on every frame or on start and stop.
  const stop = useCallback(() => {
    window.clearTimeout(timer.current);
    if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(frame.current);
    holding.current = false;
    const node = button.current;
    node?.removeAttribute('data-holding');
    node?.style.setProperty('--hold', '0');
  }, []);

  useEffect(
    () => () => {
      window.clearTimeout(timer.current);
      if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(frame.current);
    },
    [],
  );
  useEffect(() => {
    if (disabled && holding.current) stop();
  }, [disabled, stop]);

  const start = (event: ReactPointerEvent<HTMLButtonElement>) => {
    if (disabled || holding.current || !event.isPrimary) return;
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    sawPointer.current = true;
    holding.current = true;
    event.currentTarget.setAttribute('data-holding', 'true');
    if (typeof requestAnimationFrame === 'function') {
      let from = -1;
      const tick = (now: number) => {
        if (!holding.current) return;
        if (from < 0) from = now;
        button.current?.style.setProperty('--hold', String(Math.min(1, (now - from) / holdMs)));
        frame.current = requestAnimationFrame(tick);
      };
      frame.current = requestAnimationFrame(tick);
    }
    timer.current = window.setTimeout(() => {
      stop();
      haptic(14);
      confirm.current();
    }, holdMs);
  };

  const move = (event: ReactPointerEvent<HTMLButtonElement>) => {
    if (!holding.current) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const slack = 8;
    if (
      event.clientX < rect.left - slack ||
      event.clientX > rect.right + slack ||
      event.clientY < rect.top - slack ||
      event.clientY > rect.bottom + slack
    )
      stop();
  };

  const click = (event: ReactMouseEvent<HTMLButtonElement>) => {
    const physical = sawPointer.current && event.isTrusted && event.detail > 0;
    sawPointer.current = false;
    if (physical) {
      // The hold decides; the click that ends a press is not a confirmation.
      event.preventDefault();
      return;
    }
    if (!disabled) confirm.current();
  };

  return (
    <>
    <button
      {...rest}
      ref={button}
      type="button"
      disabled={disabled}
      className={[styles.hold, className].filter(Boolean).join(' ')}
      aria-describedby={[describedBy, hintId].filter(Boolean).join(' ')}
      onPointerDown={start}
      onPointerMove={move}
      onPointerUp={stop}
      onPointerLeave={stop}
      onPointerCancel={stop}
      onContextMenu={(event) => {
        if (holding.current) event.preventDefault();
      }}
      onClick={click}
    >
      <svg
        className={styles.holdRing}
        viewBox="0 0 20 20"
        aria-hidden="true"
        focusable="false"
      >
        <circle className={styles.holdTrack} cx="10" cy="10" r="8" />
        <circle className={styles.holdFill} cx="10" cy="10" r="8" pathLength={1} />
      </svg>
      {children}
    </button>
    <span id={hintId} className={styles.srOnly}>
      {HOLD_INSTRUCTION}
    </span>
    </>
  );
}
