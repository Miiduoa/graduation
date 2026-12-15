import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createElement, useRef } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  clampWithRubber,
  releaseVelocity,
  resolveSnap,
  rubberBand,
  springTo,
  useComposerExpand,
  usePullReveal,
  useSheetHandle,
  useSwipeReveal,
} from './useAssistantGestures';

const motion = vi.hoisted(() => ({ reduced: true }));
vi.mock('@/components/motion/reducedMotion', () => ({
  prefersReducedMotion: () => motion.reduced,
}));

let clock = 0;
function fire(
  el: Element,
  type: 'pointerdown' | 'pointermove' | 'pointerup' | 'pointercancel',
  x: number,
  y = 0,
  opts: { pointerType?: string; dt?: number } = {},
) {
  clock += opts.dt ?? 16;
  const event = new MouseEvent(type, {
    bubbles: true,
    cancelable: true,
    clientX: x,
    clientY: y,
    button: 0,
  });
  Object.defineProperties(event, {
    pointerId: { value: 1 },
    pointerType: { value: opts.pointerType ?? 'touch' },
    isPrimary: { value: true },
    timeStamp: { value: clock },
  });
  act(() => {
    el.dispatchEvent(event);
  });
}

function stubFrames() {
  const queue = new Map<number, FrameRequestCallback>();
  let id = 0;
  let now = 0;
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
    queue.set(++id, cb);
    return id;
  });
  vi.stubGlobal('cancelAnimationFrame', (handle: number) => {
    queue.delete(handle);
  });
  return {
    step(ms = 16) {
      now += ms;
      const due = [...queue.values()];
      queue.clear();
      act(() => {
        due.forEach((cb) => cb(now));
      });
    },
  };
}

const cssNumber = (el: HTMLElement, name: string) => parseFloat(el.style.getPropertyValue(name));

beforeEach(() => {
  motion.reduced = true;
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('gesture maths', () => {
  it('rubber band resists and never passes its limit', () => {
    expect(rubberBand(0)).toBe(0);
    expect(rubberBand(-10)).toBe(0);
    expect(rubberBand(20)).toBeLessThan(20);
    expect(rubberBand(40)).toBeGreaterThan(rubberBand(20));
    expect(rubberBand(10_000)).toBeLessThan(72);
  });

  it('only stretches outside the bounds', () => {
    expect(clampWithRubber(-50, -100, 0)).toBe(-50);
    expect(clampWithRubber(30, -100, 0)).toBeGreaterThan(0);
    expect(clampWithRubber(30, -100, 0)).toBeLessThan(30);
    expect(clampWithRubber(-300, -100, 0)).toBeLessThan(-100);
  });

  it('measures release velocity and ignores a finger that rested', () => {
    const samples = [
      { t: 0, p: 0 },
      { t: 50, p: -50 },
    ];
    expect(releaseVelocity(samples, 55)).toBeCloseTo(-1000);
    expect(releaseVelocity(samples, 300)).toBe(0);
    expect(releaseVelocity([{ t: 0, p: 0 }], 5)).toBe(0);
    expect(
      releaseVelocity(
        [
          { t: 0, p: 0 },
          { t: 4, p: 30 },
        ],
        5,
      ),
    ).toBe(0);
  });

  it('snaps on 40% travel or a flick, otherwise returns', () => {
    const points = [-148, 0];
    expect(resolveSnap(points, 0, -50, 0)).toBe(0);
    expect(resolveSnap(points, 0, -70, 0)).toBe(-148);
    expect(resolveSnap(points, 0, -20, -1500)).toBe(-148);
    expect(resolveSnap(points, -148, -140, 0)).toBe(-148);
    expect(resolveSnap(points, -148, -60, 0)).toBe(0);
    expect(resolveSnap(points, 0, 30, 0)).toBe(0);
  });
});

describe('springTo', () => {
  it('jumps straight to the target under reduced motion', () => {
    const onFrame = vi.fn();
    const onDone = vi.fn();
    springTo({ from: 0, to: 80, onFrame, onDone });
    expect(onFrame).toHaveBeenCalledExactlyOnceWith(80);
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it('settles with only a slight overshoot', () => {
    motion.reduced = false;
    const frames = stubFrames();
    const seen: number[] = [];
    const onDone = vi.fn();
    springTo({ from: 0, to: 100, onFrame: (x) => seen.push(x), onDone });
    for (let i = 0; i < 200 && !onDone.mock.calls.length; i++) frames.step();
    expect(onDone).toHaveBeenCalledTimes(1);
    expect(seen.at(-1)).toBe(100);
    expect(Math.max(...seen)).toBeGreaterThan(100);
    expect(Math.max(...seen)).toBeLessThan(104);
  });

  it('starts from the release velocity', () => {
    motion.reduced = false;
    const frames = stubFrames();
    const seen: number[] = [];
    springTo({ from: 0, to: 0, velocity: 1500, onFrame: (x) => seen.push(x) });
    frames.step();
    expect(seen[0]).toBeGreaterThan(5);
  });

  it('stops when cancelled', () => {
    motion.reduced = false;
    const frames = stubFrames();
    const seen: number[] = [];
    const cancel = springTo({ from: 0, to: 100, onFrame: (x) => seen.push(x) });
    frames.step();
    cancel();
    const count = seen.length;
    frames.step();
    expect(seen.length).toBe(count);
  });
});

function SwipeHarness() {
  const swipe = useSwipeReveal<HTMLDivElement>();
  const props = {
    ...swipe.bind,
    'data-testid': 'row',
    'data-open': String(swipe.open),
  };
  return createElement('div', props, createElement('button', { type: 'button' }, '按鈕'));
}

describe('useSwipeReveal', () => {
  it('follows the finger 1:1 after the slop', () => {
    render(createElement(SwipeHarness));
    const row = screen.getByTestId('row');
    fire(row, 'pointerdown', 300);
    fire(row, 'pointermove', 290);
    fire(row, 'pointermove', 240);
    expect(cssNumber(row, '--gesture-x')).toBe(-50);
    expect(Number(row.style.getPropertyValue('--gesture-p'))).toBeCloseTo(50 / 148);
  });

  it('opens when released past 40%', () => {
    render(createElement(SwipeHarness));
    const row = screen.getByTestId('row');
    fire(row, 'pointerdown', 300);
    fire(row, 'pointermove', 290);
    fire(row, 'pointermove', 200);
    fire(row, 'pointerup', 200, 0, { dt: 200 });
    expect(cssNumber(row, '--gesture-x')).toBe(-148);
    expect(row.getAttribute('data-open')).toBe('true');
  });

  it('springs back when released under 40%', () => {
    render(createElement(SwipeHarness));
    const row = screen.getByTestId('row');
    fire(row, 'pointerdown', 300);
    fire(row, 'pointermove', 290);
    fire(row, 'pointermove', 270);
    fire(row, 'pointerup', 270, 0, { dt: 200 });
    expect(cssNumber(row, '--gesture-x')).toBe(0);
    expect(row.getAttribute('data-open')).toBe('false');
  });

  it('opens on a quick flick even below the distance threshold', () => {
    render(createElement(SwipeHarness));
    const row = screen.getByTestId('row');
    fire(row, 'pointerdown', 300);
    fire(row, 'pointermove', 290, 0, { dt: 10 });
    fire(row, 'pointermove', 270, 0, { dt: 10 });
    fire(row, 'pointermove', 250, 0, { dt: 10 });
    fire(row, 'pointerup', 250, 0, { dt: 10 });
    expect(row.getAttribute('data-open')).toBe('true');
  });

  it('resists past the tray with a rubber band', () => {
    render(createElement(SwipeHarness));
    const row = screen.getByTestId('row');
    fire(row, 'pointerdown', 300);
    fire(row, 'pointermove', 290);
    fire(row, 'pointermove', 0);
    const x = cssNumber(row, '--gesture-x');
    expect(x).toBeLessThan(-148);
    expect(x).toBeGreaterThan(-148 - 72);
    expect(x).toBeGreaterThan(-290);
  });

  it('leaves vertical scrolling and controls alone', () => {
    render(createElement(SwipeHarness));
    const row = screen.getByTestId('row');
    fire(row, 'pointerdown', 100, 100);
    fire(row, 'pointermove', 105, 180);
    fire(row, 'pointermove', 40, 220);
    expect(row.style.getPropertyValue('--gesture-x')).toBe('');
    fire(row, 'pointerup', 40, 220);

    const control = screen.getByRole('button', { name: '按鈕' });
    fire(control, 'pointerdown', 300);
    fire(control, 'pointermove', 290);
    fire(control, 'pointermove', 200);
    expect(row.style.getPropertyValue('--gesture-x')).toBe('');
  });

  it('ignores a mouse drag so text can still be selected', () => {
    render(createElement(SwipeHarness));
    const row = screen.getByTestId('row');
    fire(row, 'pointerdown', 300, 0, { pointerType: 'mouse' });
    fire(row, 'pointermove', 290, 0, { pointerType: 'mouse' });
    fire(row, 'pointermove', 200, 0, { pointerType: 'mouse' });
    expect(row.style.getPropertyValue('--gesture-x')).toBe('');
  });

  it('is driven by horizontal trackpad scrolling', () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    render(createElement(SwipeHarness));
    const row = screen.getByTestId('row');
    act(() => {
      row.dispatchEvent(new WheelEvent('wheel', { deltaX: 100, deltaY: 0, bubbles: true, cancelable: true }));
    });
    expect(cssNumber(row, '--gesture-x')).toBe(-100);
    act(() => {
      vi.advanceTimersByTime(120);
    });
    expect(cssNumber(row, '--gesture-x')).toBe(-148);
    expect(row.getAttribute('data-open')).toBe('true');
  });

  it('can be caught mid-flight and resumes after a tap', () => {
    motion.reduced = false;
    const frames = stubFrames();
    render(createElement(SwipeHarness));
    const row = screen.getByTestId('row');
    fire(row, 'pointerdown', 300);
    fire(row, 'pointermove', 290);
    fire(row, 'pointermove', 200);
    fire(row, 'pointerup', 200, 0, { dt: 200 });
    frames.step();
    frames.step();
    const midway = cssNumber(row, '--gesture-x');
    expect(midway).toBeLessThan(-90);
    fire(row, 'pointerdown', 100);
    frames.step();
    frames.step();
    expect(cssNumber(row, '--gesture-x')).toBe(midway);
    fire(row, 'pointerup', 100);
    for (let i = 0; i < 120; i++) frames.step();
    expect(cssNumber(row, '--gesture-x')).toBe(-148);
    expect(row.getAttribute('data-open')).toBe('true');
  });
});

function ComposerHarness() {
  const composer = useComposerExpand<HTMLButtonElement>();
  const props = {
    ...composer.bind,
    type: 'button',
    onClick: composer.toggle,
    onKeyDown: composer.onKeyDown,
    'data-testid': 'grab',
    'data-expanded': String(composer.expanded),
  };
  return createElement('form', { 'data-testid': 'form' }, createElement('button', props));
}

describe('useComposerExpand', () => {
  it('expands on a drag up and collapses on a drag down', () => {
    render(createElement(ComposerHarness));
    const grab = screen.getByTestId('grab');
    const form = screen.getByTestId('form');
    fire(grab, 'pointerdown', 0, 300, { pointerType: 'mouse' });
    fire(grab, 'pointermove', 0, 290, { pointerType: 'mouse' });
    fire(grab, 'pointermove', 0, 150, { pointerType: 'mouse' });
    expect(cssNumber(form, '--composer-extra')).toBe(140);
    fire(grab, 'pointerup', 0, 150, { pointerType: 'mouse', dt: 200 });
    expect(cssNumber(form, '--composer-extra')).toBe(168);
    expect(grab.getAttribute('data-expanded')).toBe('true');

    fire(grab, 'pointerdown', 0, 100, { pointerType: 'touch' });
    fire(grab, 'pointermove', 0, 112, { pointerType: 'touch' });
    fire(grab, 'pointermove', 0, 230, { pointerType: 'touch' });
    fire(grab, 'pointerup', 0, 230, { pointerType: 'touch', dt: 200 });
    expect(cssNumber(form, '--composer-extra')).toBe(0);
    expect(grab.getAttribute('data-expanded')).toBe('false');
  });

  it('does not click the grabber after a drag, but a plain tap toggles', () => {
    render(createElement(ComposerHarness));
    const grab = screen.getByTestId('grab');
    fire(grab, 'pointerdown', 0, 300, { pointerType: 'mouse' });
    fire(grab, 'pointermove', 0, 290, { pointerType: 'mouse' });
    fire(grab, 'pointermove', 0, 150, { pointerType: 'mouse' });
    fire(grab, 'pointerup', 0, 150, { pointerType: 'mouse', dt: 200 });
    fireEvent.click(grab);
    expect(grab.getAttribute('data-expanded')).toBe('true');

    fire(grab, 'pointerdown', 0, 100, { pointerType: 'mouse' });
    fire(grab, 'pointerup', 0, 100, { pointerType: 'mouse' });
    fireEvent.click(grab);
    expect(grab.getAttribute('data-expanded')).toBe('false');
  });

  it('has a keyboard equivalent', () => {
    render(createElement(ComposerHarness));
    const grab = screen.getByTestId('grab');
    fireEvent.keyDown(grab, { key: 'ArrowUp' });
    expect(grab.getAttribute('data-expanded')).toBe('true');
    expect(cssNumber(screen.getByTestId('form'), '--composer-extra')).toBe(168);
    fireEvent.keyDown(grab, { key: 'ArrowDown' });
    expect(grab.getAttribute('data-expanded')).toBe('false');
  });
});

function PullHarness({ atTop }: { atTop: boolean }) {
  const host = useRef<HTMLElement>(null);
  const anchor = useRef<HTMLDivElement>(null);
  const pull = usePullReveal<HTMLElement>({
    elementRef: host,
    getScroller: () => ({ scrollTop: atTop ? 0 : 80 }) as HTMLElement,
    getAnchor: () => anchor.current,
  });
  const props = {
    ref: host,
    ...pull.bind,
    'data-testid': 'host',
    'data-revealed': String(pull.revealed),
    'data-open': String(pull.open),
  };
  return createElement('section', props, createElement('div', { ref: anchor }));
}

describe('usePullReveal', () => {
  it('reveals on a touch pull at the top and stays open past 40%', () => {
    render(createElement(PullHarness, { atTop: true }));
    const host = screen.getByTestId('host');
    fire(host, 'pointerdown', 0, 100);
    fire(host, 'pointermove', 0, 110);
    fire(host, 'pointermove', 0, 150);
    expect(host.getAttribute('data-revealed')).toBe('true');
    expect(cssNumber(host, '--pull')).toBe(40);
    fire(host, 'pointerup', 0, 150, { dt: 200 });
    expect(host.getAttribute('data-open')).toBe('true');
    expect(cssNumber(host, '--pull')).toBe(68);
  });

  it('collapses when the pull is short', () => {
    render(createElement(PullHarness, { atTop: true }));
    const host = screen.getByTestId('host');
    fire(host, 'pointerdown', 0, 100);
    fire(host, 'pointermove', 0, 110);
    fire(host, 'pointermove', 0, 120);
    fire(host, 'pointerup', 0, 120, { dt: 200 });
    expect(host.getAttribute('data-open')).toBe('false');
    expect(host.getAttribute('data-revealed')).toBe('false');
  });

  it('does nothing when the thread is not at the top, or for a mouse', () => {
    const { unmount } = render(createElement(PullHarness, { atTop: false }));
    let host = screen.getByTestId('host');
    fire(host, 'pointerdown', 0, 100);
    fire(host, 'pointermove', 0, 110);
    fire(host, 'pointermove', 0, 180);
    expect(host.getAttribute('data-revealed')).toBe('false');
    unmount();

    render(createElement(PullHarness, { atTop: true }));
    host = screen.getByTestId('host');
    fire(host, 'pointerdown', 0, 100, { pointerType: 'mouse' });
    fire(host, 'pointermove', 0, 110, { pointerType: 'mouse' });
    fire(host, 'pointermove', 0, 180, { pointerType: 'mouse' });
    expect(host.getAttribute('data-revealed')).toBe('false');
  });
});

function SheetHarness({ onSettle, startOpen }: { onSettle: (open: boolean) => void; startOpen?: boolean }) {
  const body = useRef<HTMLDivElement>(null);
  const sheet = useSheetHandle<HTMLElement>({ body, onSettle });
  const handle = { ...sheet.bind, 'data-testid': 'handle' };
  return createElement(
    'details',
    { 'data-testid': 'panel', open: startOpen },
    createElement('summary', handle, '問 nuni'),
    createElement('div', { ref: body }, '內容'),
  );
}

describe('useSheetHandle', () => {
  it('drags a closed panel open past the snap threshold', () => {
    const onSettle = vi.fn();
    render(createElement(SheetHarness, { onSettle }));
    const handle = screen.getByTestId('handle');
    const panel = screen.getByTestId('panel') as HTMLDetailsElement;
    fire(handle, 'pointerdown', 0, 100);
    fire(handle, 'pointermove', 0, 110);
    expect(panel.open).toBe(true);
    expect(panel.hasAttribute('data-sheet-active')).toBe(true);
    fire(handle, 'pointermove', 0, 260);
    expect(cssNumber(panel, '--sheet-h')).toBe(150);
    fire(handle, 'pointerup', 0, 260, { dt: 200 });
    expect(panel.open).toBe(true);
    expect(panel.hasAttribute('data-sheet-active')).toBe(false);
    expect(onSettle).toHaveBeenCalledWith(true);
  });

  it('closes again when the drag is short', () => {
    const onSettle = vi.fn();
    render(createElement(SheetHarness, { onSettle }));
    const handle = screen.getByTestId('handle');
    const panel = screen.getByTestId('panel') as HTMLDetailsElement;
    fire(handle, 'pointerdown', 0, 100);
    fire(handle, 'pointermove', 0, 110);
    fire(handle, 'pointermove', 0, 150);
    fire(handle, 'pointerup', 0, 150, { dt: 200 });
    expect(panel.open).toBe(false);
    expect(onSettle).toHaveBeenCalledWith(false);
  });

  it('closes an open panel dragged up', () => {
    const onSettle = vi.fn();
    render(createElement(SheetHarness, { onSettle, startOpen: true }));
    const handle = screen.getByTestId('handle');
    const panel = screen.getByTestId('panel') as HTMLDetailsElement;
    fire(handle, 'pointerdown', 0, 300);
    fire(handle, 'pointermove', 0, 290);
    fire(handle, 'pointermove', 0, 90);
    fire(handle, 'pointerup', 0, 90, { dt: 200 });
    expect(panel.open).toBe(false);
    expect(onSettle).toHaveBeenCalledWith(false);
  });
});
