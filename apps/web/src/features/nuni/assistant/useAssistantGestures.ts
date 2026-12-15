import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
} from 'react';
import { prefersReducedMotion } from '@/components/motion/reducedMotion';

/* Gesture engine for the assistant.
   - The element follows the pointer 1:1; positions are written straight to the
     DOM as CSS custom properties, never through React state per frame.
   - Release springs from the current position and velocity, and a new pointer
     down cancels the spring (everything is interruptible).
   - Reduced motion keeps the 1:1 tracking but jumps to the resting point. */

/** Tuned to the ~2% overshoot / ~300ms settle of the shared --assistant-spring token. */
export const ASSISTANT_SPRING = { stiffness: 380, damping: 30, mass: 1 } as const;

export const SWIPE_TRAY_WIDTH = 148;
export const COMPOSER_EXPANDED_EXTRA = 168;
export const PULL_OPEN_HEIGHT = 68;

const INTERACTIVE =
  'button, a, input, textarea, select, summary, label, table, pre, [data-gesture-ignore], [contenteditable="true"]';

export function haptic(ms = 8) {
  try {
    if (!prefersReducedMotion()) navigator.vibrate?.(ms);
  } catch {
    // Haptics are optional.
  }
}

/** Resistance past an edge: grows with the overshoot but never passes `limit`. */
export function rubberBand(over: number, limit = 72): number {
  if (over <= 0) return 0;
  return limit * (1 - 1 / ((over * 0.55) / limit + 1));
}

export function clampWithRubber(value: number, min: number, max: number, limit = 72): number {
  if (value > max) return max + rubberBand(value - max, limit);
  if (value < min) return min - rubberBand(min - value, limit);
  return value;
}

export type GestureSample = { t: number; p: number };

/** px/s over the last 100ms; 0 when the finger rested before release. */
export function releaseVelocity(samples: GestureSample[], releasedAt: number, windowMs = 100): number {
  const last = samples.at(-1);
  if (!last || releasedAt - last.t > 80) return 0;
  const recent = samples.filter((sample) => last.t - sample.t <= windowMs);
  const first = recent[0];
  const span = last.t - first.t;
  if (recent.length < 2 || span < 8) return 0;
  return ((last.p - first.p) / span) * 1000;
}

/** Pick the resting point: travel past `threshold` of the gap (or a flick) moves on, else it returns. */
export function resolveSnap(
  points: number[],
  origin: number,
  position: number,
  velocity = 0,
  threshold = 0.4,
  projection = 0.12,
): number {
  const sorted = [...points].sort((a, b) => a - b);
  const projected = position + velocity * projection;
  const direction = Math.sign(projected - origin);
  if (!direction) return origin;
  const neighbour =
    direction > 0
      ? sorted.find((point) => point > origin + 0.5)
      : [...sorted].reverse().find((point) => point < origin - 0.5);
  if (neighbour === undefined) return origin;
  return Math.abs(projected - origin) >= threshold * Math.abs(neighbour - origin)
    ? neighbour
    : origin;
}

export interface SpringOptions {
  from: number;
  to: number;
  velocity?: number;
  stiffness?: number;
  damping?: number;
  mass?: number;
  onFrame: (value: number) => void;
  onDone?: () => void;
}

/** Runs a damped spring from the given position and velocity. Returns a cancel function. */
export function springTo({
  from,
  to,
  velocity = 0,
  stiffness = ASSISTANT_SPRING.stiffness,
  damping = ASSISTANT_SPRING.damping,
  mass = ASSISTANT_SPRING.mass,
  onFrame,
  onDone,
}: SpringOptions): () => void {
  if (
    prefersReducedMotion() ||
    typeof requestAnimationFrame !== 'function' ||
    (from === to && velocity === 0)
  ) {
    onFrame(to);
    onDone?.();
    return () => {};
  }
  let x = from;
  let v = velocity;
  let last: number | null = null;
  let handle = 0;
  let live = true;
  const step = (now: number) => {
    if (!live) return;
    const dt = last === null ? 1 / 60 : Math.min((now - last) / 1000, 0.05);
    last = now;
    const substeps = Math.max(1, Math.ceil(dt * 240));
    const h = dt / substeps;
    for (let i = 0; i < substeps; i++) {
      v += ((-stiffness * (x - to) - damping * v) / mass) * h;
      x += v * h;
    }
    if (Math.abs(x - to) < 0.4 && Math.abs(v) < 8) {
      live = false;
      onFrame(to);
      onDone?.();
      return;
    }
    onFrame(x);
    handle = requestAnimationFrame(step);
  };
  handle = requestAnimationFrame(step);
  return () => {
    live = false;
    cancelAnimationFrame(handle);
  };
}

export interface DragControls<T extends HTMLElement = HTMLElement> {
  /** Re-syncs the engine when the resting geometry changed outside of it. */
  setPosition(position: number, index: number): void;
  /** The element the surface is attached to, while it is mounted. */
  element: T | null;
}

export interface DragSurfaceOptions<T extends HTMLElement> {
  axis: 'x' | 'y';
  /** Resting positions in px. A function is read at use time (measured geometry). */
  points: number[] | (() => number[]);
  initialIndex?: number;
  /** Use an existing ref instead of the hook's callback ref (then spread `handlers`, not `bind`). */
  elementRef?: RefObject<T | null>;
  apply: (position: number, element: T | null) => void;
  onDragStart?: (controls: DragControls<T>) => void;
  onDragMove?: (position: number) => void;
  onSettle?: (index: number, element: T | null) => void;
  /** Decide, once the slop is passed, whether this movement belongs to the gesture. */
  accept?: (delta: number, index: number) => boolean;
  canStart?: (target: EventTarget | null) => boolean;
  enabled?: boolean;
  /** Mouse drags are off by default (they would fight text selection). */
  mouse?: boolean;
  touchOnly?: boolean;
  /** Horizontal trackpad scrolling drives an x-axis surface. */
  wheel?: boolean;
  /** Stop the browser from panning/pull-to-refresh while the gesture owns the touch. */
  blockNativePan?: boolean;
  ignoreInteractive?: boolean;
  slop?: number;
  rubberLimit?: number;
  threshold?: number;
}

interface DragState {
  pos: number;
  index: number;
  active: boolean;
  started: boolean;
  resume: boolean;
  wheeling: boolean;
  wheelTimer: number;
  draggedAt: number;
  id: number;
  start: number;
  startCross: number;
  startPos: number;
  samples: GestureSample[];
  cancel: (() => void) | null;
}

const pointsOf = (options: { points: number[] | (() => number[]) }) =>
  typeof options.points === 'function' ? options.points() : options.points;

function isInteractive(target: EventTarget | null, root: Element): boolean {
  if (!(target instanceof Element)) return false;
  const hit = target.closest(INTERACTIVE);
  return !!hit && root.contains(hit);
}

export function useDragSurface<T extends HTMLElement = HTMLElement>(
  options: DragSurfaceOptions<T>,
) {
  const { elementRef, axis, wheel = false, blockNativePan = false } = options;
  // The element is held here and attached through a callback ref, so callers
  // only ever receive plain values and handlers.
  const node = useRef<T | null>(null);
  const latest = useRef(options);
  useLayoutEffect(() => {
    latest.current = options;
  });
  const initialIndex = options.initialIndex ?? 0;
  const state = useRef<DragState>({
    pos: Array.isArray(options.points) ? (options.points[initialIndex] ?? 0) : 0,
    index: initialIndex,
    active: false,
    started: false,
    resume: false,
    wheeling: false,
    wheelTimer: 0,
    draggedAt: -Infinity,
    id: -1,
    start: 0,
    startCross: 0,
    startPos: 0,
    samples: [],
    cancel: null,
  });
  const [dragging, setDragging] = useState(false);

  const currentElement = useCallback((): T | null => {
    const external = latest.current.elementRef;
    return external ? external.current : node.current;
  }, []);

  const write = useCallback(
    (position: number) => {
      state.current.pos = position;
      latest.current.apply(position, currentElement());
    },
    [currentElement],
  );

  const controls = useCallback(
    (): DragControls<T> => ({
      setPosition: (position, index) => {
        state.current.index = index;
        write(position);
      },
      element: currentElement(),
    }),
    [currentElement, write],
  );

  const settle = useCallback(
    (index: number) => {
      const s = state.current;
      s.index = index;
      s.cancel = null;
      const to = pointsOf(latest.current)[index];
      if (to !== undefined) write(to);
      setDragging(false);
      latest.current.onSettle?.(index, currentElement());
    },
    [currentElement, write],
  );

  const animateTo = useCallback(
    (index: number, velocity = 0) => {
      const s = state.current;
      const to = pointsOf(latest.current)[index];
      if (to === undefined) return;
      s.cancel?.();
      s.index = index;
      let finished = false;
      const cancel = springTo({
        from: s.pos,
        to,
        velocity,
        onFrame: write,
        onDone: () => {
          finished = true;
          settle(index);
        },
      });
      s.cancel = finished ? null : cancel;
    },
    [write, settle],
  );

  const finish = useCallback(
    (velocity: number, cancelled: boolean) => {
      const s = state.current;
      const o = latest.current;
      const points = pointsOf(o);
      const origin = points[s.index] ?? s.pos;
      const target = cancelled ? origin : resolveSnap(points, origin, s.pos, velocity, o.threshold);
      const index = points.indexOf(target);
      animateTo(index < 0 ? s.index : index, velocity);
    },
    [animateTo],
  );

  const handlers = useMemo(() => {
    const resumeIfInterrupted = () => {
      const s = state.current;
      if (!s.resume) return;
      s.resume = false;
      animateTo(s.index, 0);
    };
    return {
      onPointerDown(e: ReactPointerEvent<T>) {
        const o = latest.current;
        const s = state.current;
        if (o.enabled === false || !e.isPrimary || s.active) return;
        if (e.pointerType === 'mouse' && (!o.mouse || e.button !== 0)) return;
        if (o.touchOnly && e.pointerType !== 'touch') return;
        if (o.canStart && !o.canStart(e.target)) return;
        if (o.ignoreInteractive !== false && isInteractive(e.target, e.currentTarget)) return;
        s.draggedAt = -Infinity;
        // Catching a moving element: stop its spring where it is.
        s.resume = s.cancel !== null;
        s.cancel?.();
        s.cancel = null;
        s.active = true;
        s.started = false;
        s.id = e.pointerId;
        s.start = o.axis === 'x' ? e.clientX : e.clientY;
        s.startCross = o.axis === 'x' ? e.clientY : e.clientX;
        s.startPos = s.pos;
        s.samples = [{ t: e.timeStamp, p: s.pos }];
      },
      onPointerMove(e: ReactPointerEvent<T>) {
        const s = state.current;
        const o = latest.current;
        if (!s.active || e.pointerId !== s.id) return;
        const main = o.axis === 'x' ? e.clientX : e.clientY;
        const cross = o.axis === 'x' ? e.clientY : e.clientX;
        if (!s.started) {
          const dm = main - s.start;
          const dc = cross - s.startCross;
          const slop = o.slop ?? 8;
          if (Math.abs(dm) < slop && Math.abs(dc) < slop) return;
          if (Math.abs(dc) > Math.abs(dm) || (o.accept && !o.accept(dm, s.index))) {
            // Scrolling or another gesture owns this movement.
            s.active = false;
            resumeIfInterrupted();
            return;
          }
          s.started = true;
          s.start = main; // anchor here so the element never jumps by the slop
          setDragging(true);
          o.onDragStart?.(controls());
          s.startPos = s.pos;
          s.samples = [{ t: e.timeStamp, p: s.pos }];
          try {
            e.currentTarget.setPointerCapture?.(e.pointerId);
          } catch {
            // Capture is a nicety; tracking still works without it.
          }
          return;
        }
        const points = pointsOf(o);
        const next = clampWithRubber(
          s.startPos + (main - s.start),
          Math.min(...points),
          Math.max(...points),
          o.rubberLimit,
        );
        write(next);
        o.onDragMove?.(next);
        s.samples.push({ t: e.timeStamp, p: next });
        if (s.samples.length > 12) s.samples.shift();
      },
      onPointerUp(e: ReactPointerEvent<T>) {
        const s = state.current;
        if (!s.active || e.pointerId !== s.id) return;
        s.active = false;
        try {
          e.currentTarget.releasePointerCapture?.(e.pointerId);
        } catch {
          // Already released.
        }
        if (!s.started) {
          resumeIfInterrupted();
          return;
        }
        s.draggedAt = performance.now();
        finish(releaseVelocity(s.samples, e.timeStamp), false);
      },
      onPointerCancel(e: ReactPointerEvent<T>) {
        const s = state.current;
        if (!s.active || e.pointerId !== s.id) return;
        s.active = false;
        if (!s.started) {
          resumeIfInterrupted();
          return;
        }
        finish(0, true);
      },
      /** A drag that ends on a button must not also click it. */
      onClickCapture(e: ReactMouseEvent<T>) {
        if (performance.now() - state.current.draggedAt < 350) {
          e.preventDefault();
          e.stopPropagation();
        }
      },
    };
  }, [animateTo, controls, finish, write]);

  // Trackpad: horizontal two-finger scrolling drives an x-axis surface.
  // Touch: once a drag owns the finger, the browser must not also pan or refresh.
  const listen = useCallback(
    (el: T) => {
      const wheelDrives = wheel && axis === 'x';
      const onWheel = (e: WheelEvent) => {
        const o = latest.current;
        const s = state.current;
        if (o.enabled === false || e.ctrlKey || e.deltaX === 0) return;
        if (!s.wheeling) {
          if (Math.abs(e.deltaX) <= Math.abs(e.deltaY) * 1.2) return;
          if (o.ignoreInteractive !== false && isInteractive(e.target, el)) return;
          s.wheeling = true;
          s.resume = false;
          s.cancel?.();
          s.cancel = null;
          s.samples = [{ t: e.timeStamp, p: s.pos }];
          setDragging(true);
          o.onDragStart?.(controls());
        }
        e.preventDefault();
        const points = pointsOf(o);
        const next = clampWithRubber(
          s.pos - e.deltaX,
          Math.min(...points),
          Math.max(...points),
          o.rubberLimit,
        );
        write(next);
        o.onDragMove?.(next);
        s.samples.push({ t: e.timeStamp, p: next });
        if (s.samples.length > 12) s.samples.shift();
        window.clearTimeout(s.wheelTimer);
        s.wheelTimer = window.setTimeout(() => {
          s.wheeling = false;
          finish(releaseVelocity(s.samples, s.samples.at(-1)?.t ?? 0), false);
        }, 90);
      };
      const onTouchMove = (e: TouchEvent) => {
        const s = state.current;
        if (s.active && s.started && e.cancelable) e.preventDefault();
      };
      if (wheelDrives) el.addEventListener('wheel', onWheel, { passive: false });
      if (blockNativePan) el.addEventListener('touchmove', onTouchMove, { passive: false });
      return () => {
        if (wheelDrives) {
          el.removeEventListener('wheel', onWheel);
          window.clearTimeout(state.current.wheelTimer);
        }
        if (blockNativePan) el.removeEventListener('touchmove', onTouchMove);
      };
    },
    [axis, wheel, blockNativePan, controls, finish, write],
  );

  /** Stable callback ref: holds the element and owns its native listeners. */
  const attach = useCallback(
    (el: T | null) => {
      node.current = el;
      if (!el) return undefined;
      const stop = listen(el);
      return () => {
        stop();
        if (node.current === el) node.current = null;
      };
    },
    [listen],
  );

  // A caller-owned element (elementRef) gets the same listeners once mounted.
  useEffect(() => {
    const el = elementRef?.current;
    if (!el) return;
    return listen(el);
  }, [elementRef, listen]);

  useEffect(() => {
    const s = state.current;
    return () => {
      s.cancel?.();
      window.clearTimeout(s.wheelTimer);
    };
  }, []);

  // Measured geometry changed while at rest: follow it without animating.
  const pointsKey = typeof options.points === 'function' ? '' : options.points.join(',');
  useLayoutEffect(() => {
    const s = state.current;
    if (s.active || s.wheeling || s.cancel) return;
    const to = pointsOf(latest.current)[s.index];
    if (to !== undefined && to !== s.pos) write(to);
  }, [pointsKey, write]);

  // Spread onto the element: the callback ref travels with the handlers.
  const bind = useMemo(() => ({ ref: attach, ...handlers }), [attach, handlers]);

  return {
    attach,
    handlers,
    bind,
    dragging,
    snapTo: animateTo,
  };
}

/* ── 1. Swipe a reply to reveal quick actions ── */

export function useSwipeReveal<T extends HTMLElement = HTMLDivElement>({
  enabled = true,
}: { enabled?: boolean } = {}) {
  const [open, setOpen] = useState(false);
  const crossed = useRef(false);
  const surface = useDragSurface<T>({
    axis: 'x',
    points: [-SWIPE_TRAY_WIDTH, 0],
    initialIndex: 1,
    wheel: true,
    enabled,
    apply: (position, el) => {
      if (!el) return;
      el.style.setProperty('--gesture-x', `${position}px`);
      el.style.setProperty(
        '--gesture-p',
        String(Math.min(1, Math.max(0, -position / SWIPE_TRAY_WIDTH))),
      );
    },
    onDragStart: () => setOpen(true),
    onDragMove: (position) => {
      const past = -position >= SWIPE_TRAY_WIDTH * 0.4;
      if (past !== crossed.current) {
        crossed.current = past;
        haptic(8);
      }
    },
    onSettle: (index) => {
      crossed.current = index === 0;
      setOpen(index === 0);
    },
  });
  const { snapTo } = surface;
  const set = useCallback(
    (next: boolean) => {
      setOpen(next);
      snapTo(next ? 0 : 1);
    },
    [snapTo],
  );
  const toggle = useCallback(() => set(!open), [open, set]);
  const close = useCallback(() => set(false), [set]);
  return { bind: surface.bind, open, toggle, close };
}

/* ── 3. Composer grabber: compact / expanded ── */

export function useComposerExpand<T extends HTMLElement = HTMLButtonElement>() {
  const [expanded, setExpanded] = useState(false);
  const surface = useDragSurface<T>({
    axis: 'y',
    points: [-COMPOSER_EXPANDED_EXTRA, 0],
    initialIndex: 1,
    mouse: true,
    ignoreInteractive: false,
    slop: 6,
    // The grabber sits inside the composer form, which owns the extra height.
    apply: (position, el) => {
      el?.parentElement?.style.setProperty('--composer-extra', `${Math.max(0, -position)}px`);
    },
    onSettle: (index) => setExpanded(index === 0),
  });
  const { snapTo } = surface;
  const set = useCallback(
    (next: boolean) => {
      setExpanded(next);
      snapTo(next ? 0 : 1);
    },
    [snapTo],
  );
  const toggle = useCallback(() => set(!expanded), [expanded, set]);
  const expand = useCallback(() => set(true), [set]);
  const collapse = useCallback(() => set(false), [set]);
  const onKeyDown = useCallback(
    (event: ReactKeyboardEvent<T>) => {
      if (event.key === 'ArrowUp') {
        event.preventDefault();
        set(true);
      } else if (event.key === 'ArrowDown') {
        event.preventDefault();
        set(false);
      }
    },
    [set],
  );
  return { bind: surface.bind, expanded, toggle, expand, collapse, onKeyDown };
}

/* ── 4. Pull down at the top of the thread (touch only) ── */

export function usePullReveal<T extends HTMLElement = HTMLElement>({
  elementRef,
  getScroller,
  getAnchor,
  enabled = true,
}: {
  elementRef: RefObject<T | null>;
  /** The element that actually scrolls the thread; null means the window. */
  getScroller: () => HTMLElement | null;
  /** The thread log; the revealed sheet is laid out over its top edge. */
  getAnchor: () => HTMLElement | null;
  enabled?: boolean;
}) {
  const [revealed, setRevealed] = useState(false);
  const [open, setOpen] = useState(false);
  const getters = useRef({ getScroller, getAnchor });
  useLayoutEffect(() => {
    getters.current = { getScroller, getAnchor };
  });
  const place = useCallback(() => {
    const host = elementRef.current;
    const anchor = getters.current.getAnchor();
    if (!host || !anchor) return;
    host.style.setProperty('--pull-top', `${anchor.offsetTop}px`);
    host.style.setProperty('--pull-left', `${anchor.offsetLeft}px`);
    host.style.setProperty('--pull-width', `${anchor.offsetWidth}px`);
  }, [elementRef]);
  const surface = useDragSurface<T>({
    elementRef,
    axis: 'y',
    points: [0, PULL_OPEN_HEIGHT],
    initialIndex: 0,
    enabled,
    touchOnly: true,
    blockNativePan: true,
    ignoreInteractive: false,
    slop: 4,
    canStart: (target) => !(target instanceof Element && target.closest('form')),
    accept: (delta, index) => {
      const scroller = getters.current.getScroller();
      const atTop = scroller ? scroller.scrollTop <= 0 : window.scrollY <= 0;
      return atTop && (index === 0 ? delta > 0 : delta < 0);
    },
    apply: (position, el) => {
      if (!el) return;
      el.style.setProperty('--pull', `${Math.max(0, position)}px`);
      el.style.setProperty('--pull-p', String(Math.min(1, Math.max(0, position / PULL_OPEN_HEIGHT))));
    },
    onDragStart: () => {
      place();
      setRevealed(true);
    },
    onSettle: (index) => {
      setOpen(index === 1);
      if (index === 0) setRevealed(false);
    },
  });
  const { snapTo } = surface;
  const toggle = useCallback(() => {
    place();
    setRevealed(true);
    setOpen(!open);
    snapTo(open ? 0 : 1);
  }, [open, place, snapTo]);
  const close = useCallback(() => {
    setOpen(false);
    snapTo(0);
  }, [snapTo]);
  // The thread owns this element's ref, so only the handlers are spread.
  return { bind: surface.handlers, revealed, open, toggle, close };
}

/* ── 5. Home panel: drag the handle to open / close like a sheet ── */

function sheetHeight(body: HTMLElement): number {
  const css = parseFloat(getComputedStyle(body).maxHeight);
  const cap = Number.isFinite(css) && css > 0 ? css : Math.round(window.innerHeight * 0.7);
  const natural = body.scrollHeight + 1;
  // A body that has not rendered its conversation yet still needs a usable stop.
  return natural < 120 ? Math.min(cap, 320) : Math.min(cap, natural);
}

export function useSheetHandle<T extends HTMLElement = HTMLElement>({
  body,
  onPrepare,
  onSettle,
}: {
  /** The sheet content, read to measure the open height. */
  body: RefObject<HTMLElement | null>;
  /** Called before a closed panel is opened by a drag (mount its content). */
  onPrepare?: () => void;
  onSettle?: (open: boolean) => void;
}) {
  const height = useRef(0);
  const surface = useDragSurface<T>({
    axis: 'y',
    points: () => [0, height.current],
    initialIndex: 0,
    mouse: true,
    ignoreInteractive: false,
    slop: 6,
    apply: (position, el) => {
      el?.closest('details')?.style.setProperty('--sheet-h', `${Math.max(0, position)}px`);
    },
    onDragStart: ({ setPosition, element }) => {
      // The handle sits inside the <details> it opens; reach it from the handle.
      const details = element?.closest('details');
      const content = body.current;
      if (!details || !content) return;
      const wasOpen = details.open;
      if (!wasOpen) {
        onPrepare?.();
        details.open = true;
      }
      height.current = sheetHeight(content);
      // From here the sheet, not the stylesheet, decides the body height.
      details.setAttribute('data-sheet-active', '');
      setPosition(wasOpen ? height.current : 0, wasOpen ? 1 : 0);
    },
    onSettle: (index, element) => {
      const details = element?.closest('details');
      if (!details?.hasAttribute('data-sheet-active')) return;
      const open = index === 1;
      details.open = open;
      details.removeAttribute('data-sheet-active');
      details.style.removeProperty('--sheet-h');
      onSettle?.(open);
    },
  });
  return { bind: surface.bind, dragging: surface.dragging };
}
