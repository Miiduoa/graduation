'use client';

import {
  createContext,
  useContext,
  useState,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useSyncExternalStore,
  ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { motion, prefersReducedMotion } from '../motion/reducedMotion';
import styles from './Toast.module.css';

type ToastType = 'success' | 'error' | 'warning' | 'info';

interface Toast {
  id: string;
  type: ToastType;
  title: string;
  message?: string;
  duration?: number;
}

interface ToastContextType {
  showToast: (toast: Omit<Toast, 'id'>) => void;
  success: (title: string, message?: string) => void;
  error: (title: string, message?: string) => void;
  warning: (title: string, message?: string) => void;
  info: (title: string, message?: string) => void;
  dismiss: (id: string) => void;
  dismissAll: () => void;
}

const subscribeToHydration = () => () => {};
const clientSnapshot = () => true;
const serverSnapshot = () => false;

// Subscribe once per provider, so a stack of notifications shares the same
// reading window. Hidden tabs and unfocused windows should not consume it.
const subscribeToPageActivity = (onChange: () => void) => {
  document.addEventListener('visibilitychange', onChange);
  window.addEventListener('blur', onChange);
  window.addEventListener('focus', onChange);
  return () => {
    document.removeEventListener('visibilitychange', onChange);
    window.removeEventListener('blur', onChange);
    window.removeEventListener('focus', onChange);
  };
};
const pageIsInactive = () => document.visibilityState !== 'visible' || !document.hasFocus();
const serverPageIsInactive = () => true;

// Exit and reposition timings come from the same CSS tokens as the stylesheet,
// so the OS and account reduced-motion settings (which zero them) apply here too.
const EXIT_FALLBACK_MS = 50;

function readToken(name: string) {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

function tokenDuration(name: string, fallback: number) {
  const raw = readToken(name);
  const value = Number.parseFloat(raw);
  if (Number.isNaN(value)) return fallback;
  if (raw.endsWith('ms')) return value;
  if (raw.endsWith('s')) return value * 1000;
  return fallback;
}

function currentTranslateY(node: HTMLElement) {
  const { transform } = getComputedStyle(node);
  if (!transform || transform === 'none' || typeof DOMMatrixReadOnly !== 'function') return 0;
  return new DOMMatrixReadOnly(transform).m42;
}

const ToastContext = createContext<ToastContextType | null>(null);

export function useToast() {
  const context = useContext(ToastContext);
  if (!context) {
    throw new Error('useToast must be used within a ToastProvider');
  }
  return context;
}

interface ToastProviderProps {
  children: ReactNode;
  position?:
    | 'top-right'
    | 'top-left'
    | 'bottom-right'
    | 'bottom-left'
    | 'top-center'
    | 'bottom-center';
  maxToasts?: number;
}

export function ToastProvider({
  children,
  position = 'top-right',
  maxToasts = 5,
}: ToastProviderProps) {
  const mounted = useSyncExternalStore(subscribeToHydration, clientSnapshot, serverSnapshot);
  const pageInactive = useSyncExternalStore(
    subscribeToPageActivity,
    pageIsInactive,
    serverPageIsInactive,
  );
  const [toasts, setToasts] = useState<Toast[]>([]);
  const regionRef = useRef<HTMLDivElement>(null);
  const layoutTops = useRef(new Map<string, number>());
  const moves = useRef(new Map<string, Animation>());

  // When a notification is added or removed, the others are measured before and
  // after, then slide from their old place with a transform (no height or top).
  useLayoutEffect(() => {
    const region = regionRef.current;
    if (!region) return;
    const duration = tokenDuration('--duration-move', 320);
    const easing = readToken('--ease-enter') || 'ease-out';
    const canMove = duration > 0 && !prefersReducedMotion();
    const regionTop = region.getBoundingClientRect().top - region.scrollTop;
    const tops = new Map<string, number>();

    region.querySelectorAll<HTMLElement>('[data-toast-id]').forEach((node) => {
      const id = node.dataset.toastId;
      if (!id) return;
      const top = regionTop + node.offsetTop;
      tops.set(id, top);
      const previous = layoutTops.current.get(id);
      const running = moves.current.get(id);
      // Interrupted slide: continue from where the notification is drawn now.
      const carried = running ? currentTranslateY(node) : 0;
      if (running) {
        running.cancel();
        moves.current.delete(id);
      }
      if (
        !canMove ||
        previous === undefined ||
        node.hasAttribute('data-leaving') ||
        typeof node.animate !== 'function'
      ) {
        return;
      }
      const delta = previous - top + carried;
      if (Math.abs(delta) < 1) return;
      const animation = node.animate(
        [{ transform: `translateY(${delta}px)` }, { transform: 'translateY(0px)' }],
        { duration, easing },
      );
      const clear = () => {
        if (moves.current.get(id) === animation) moves.current.delete(id);
      };
      animation.onfinish = clear;
      animation.oncancel = clear;
      moves.current.set(id, animation);
    });

    layoutTops.current = tops;
    for (const id of moves.current.keys()) {
      if (!tops.has(id)) moves.current.delete(id);
    }
  }, [toasts]);

  const dismiss = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const dismissAll = useCallback(() => {
    setToasts([]);
  }, []);

  const showToast = useCallback(
    (toast: Omit<Toast, 'id'>) => {
      const id = `toast-${Date.now()}-${Math.random().toString(36).slice(2)}`;
      const newToast = { ...toast, id };

      setToasts((prev) => {
        const updated = [newToast, ...prev];
        return updated.slice(0, maxToasts);
      });
    },
    [maxToasts],
  );

  const success = useCallback(
    (title: string, message?: string) => showToast({ type: 'success', title, message }),
    [showToast],
  );

  const error = useCallback(
    (title: string, message?: string) =>
      showToast({ type: 'error', title, message, duration: 6000 }),
    [showToast],
  );

  const warning = useCallback(
    (title: string, message?: string) => showToast({ type: 'warning', title, message }),
    [showToast],
  );

  const info = useCallback(
    (title: string, message?: string) => showToast({ type: 'info', title, message }),
    [showToast],
  );

  return (
    <ToastContext.Provider
      value={{ showToast, success, error, warning, info, dismiss, dismissAll }}
    >
      {children}
      {mounted &&
        createPortal(
          <div
            ref={regionRef}
            className={styles.region}
            data-position={position}
            // Named in the document (not the CSS module) so globals.css keeps
            // notifications above the page content during route transitions.
            style={{ viewTransitionName: 'nuni-toasts' }}
          >
            {toasts.map((toast) => (
              <ToastItem
                key={toast.id}
                toast={toast}
                onDismiss={dismiss}
                pageInactive={pageInactive}
              />
            ))}
          </div>,
          document.body,
        )}
    </ToastContext.Provider>
  );
}

interface ToastItemProps {
  toast: Toast;
  onDismiss: (id: string) => void;
  pageInactive: boolean;
}

function ToastItem({ toast, onDismiss, pageInactive }: ToastItemProps) {
  const icons: Record<ToastType, string> = {
    success: '✓',
    error: '✕',
    warning: '!',
    info: 'i',
  };
  const duration = toast.duration ?? 4000;
  const remaining = useRef(duration);
  const leavingRef = useRef(false);
  const [leaving, setLeaving] = useState(false);
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const paused = pageInactive || hovered || focused || leaving;

  // Fade out before removal: `data-leaving` drives a CSS transition (opacity and
  // transform, exit tokens). When motion is reduced the toast is removed at once.
  const leave = useCallback(() => {
    if (leavingRef.current) return;
    leavingRef.current = true;
    if (prefersReducedMotion() || tokenDuration('--duration-exit', motion.duration.exit) <= 0) {
      onDismiss(toast.id);
      return;
    }
    setLeaving(true);
  }, [onDismiss, toast.id]);

  // The transition end removes the toast; this timer covers browsers or states
  // where no transition event arrives.
  useEffect(() => {
    if (!leaving) return;
    const timer = window.setTimeout(
      () => onDismiss(toast.id),
      tokenDuration('--duration-exit', motion.duration.exit) + EXIT_FALLBACK_MS,
    );
    return () => window.clearTimeout(timer);
  }, [leaving, onDismiss, toast.id]);

  useEffect(() => {
    if (duration <= 0 || paused) return;

    const startedAt = Date.now();
    const timer = window.setTimeout(leave, remaining.current);
    return () => {
      window.clearTimeout(timer);
      remaining.current = Math.max(0, remaining.current - (Date.now() - startedAt));
    };
  }, [duration, leave, paused]);

  return (
    <div
      className={`${styles.toast} ${styles[toast.type]}`}
      data-toast-id={toast.id}
      data-leaving={leaving || undefined}
      inert={leaving || undefined}
      onTransitionEnd={(event) => {
        if (leavingRef.current && event.target === event.currentTarget) onDismiss(toast.id);
      }}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onFocus={() => setFocused(true)}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setFocused(false);
      }}
    >
      <div className={styles.icon} aria-hidden="true">
        {icons[toast.type]}
      </div>
      <div
        className={styles.content}
        role={toast.type === 'error' ? 'alert' : 'status'}
        aria-atomic="true"
      >
        <div className={styles.title}>{toast.title}</div>
        {toast.message && <div className={styles.message}>{toast.message}</div>}
      </div>
      <button
        type="button"
        className={styles.dismiss}
        onClick={leave}
        aria-label={`關閉通知：${toast.title}`}
      >
        <span aria-hidden="true">✕</span>
      </button>
    </div>
  );
}

export type { Toast, ToastType, ToastContextType };
