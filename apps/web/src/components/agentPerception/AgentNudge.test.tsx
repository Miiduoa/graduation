import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AgentInsightRecord } from '@campus/shared/src/agentInsights';
import { AgentPerceptionContext, type AgentPerceptionValue } from './AgentPerceptionContext';
import { AgentNudge } from './AgentNudge';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
/** Monday morning in Taipei, between two classes. */
const NOW = new Date('2026-12-07T09:55:00+08:00').getTime();
const SHOW_MS = 20_000;
const FORBIDDEN = ['為你推薦', '智慧', 'AI 幫你'];

function insight(id: string, patch: Partial<AgentInsightRecord> = {}): AgentInsightRecord {
  return {
    id,
    kind: 'deadline',
    stage: 1,
    level: 'soon',
    score: 70,
    title: `「線代作業 ${id}」今天 23:59 截止`,
    body: `還沒交，距離截止還有 14 小時（${id}）。`,
    reason: '作業今天截止',
    signalIds: [],
    href: null,
    ask: null,
    when: null,
    validUntil: NOW + 6 * HOUR,
    standing: false,
    state: 'new',
    firstAt: NOW,
    raisedAt: NOW,
    snoozedUntil: null,
    closedAt: null,
    ...patch,
  } as AgentInsightRecord;
}

function perception(patch: Partial<AgentPerceptionValue> = {}): AgentPerceptionValue {
  return {
    ready: true,
    state: null,
    now: NOW,
    enabled: true,
    brief: null,
    active: [],
    newCount: 0,
    badgeCount: 0,
    nudge: null,
    coverage: [],
    canAnswer: vi.fn(() => false),
    grounded: vi.fn(() => false),
    ask: vi.fn(async () => null),
    heard: vi.fn(),
    learn: vi.fn(() => []),
    act: vi.fn(),
    open: vi.fn(),
    markSeen: vi.fn(),
    forget: vi.fn(),
    unwatch: vi.fn(),
    cancelReminders: vi.fn(),
    updateSettings: vi.fn(),
    pause: vi.fn(),
    situation: vi.fn(() => ''),
    refresh: vi.fn(),
    erase: vi.fn(),
    dismissNudge: vi.fn(),
    notificationPermission: 'default',
    requestSystemNotifications: vi.fn(async () => 'default' as const),
    ...patch,
  };
}

function wrap(value: AgentPerceptionValue | null, node: ReactNode) {
  // Links inside the note must not make jsdom try to navigate.
  return (
    <div onClick={(event) => event.preventDefault()}>
      <AgentPerceptionContext.Provider value={value}>{node}</AgentPerceptionContext.Provider>
    </div>
  );
}

function show(value: AgentPerceptionValue | null, props: { suppressed?: boolean; onOpen?: () => void } = {}) {
  const onOpen = props.onOpen ?? vi.fn();
  const result = render(wrap(value, <AgentNudge suppressed={props.suppressed ?? false} onOpen={onOpen} />));
  return {
    ...result,
    onOpen,
    update(next: AgentPerceptionValue | null, nextProps: { suppressed?: boolean } = {}) {
      result.rerender(
        wrap(next, <AgentNudge suppressed={nextProps.suppressed ?? props.suppressed ?? false} onOpen={onOpen} />),
      );
    },
  };
}

const region = (container: HTMLElement) => container.querySelector<HTMLElement>('[aria-live]');

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('AgentNudge live region', () => {
  it('stays mounted as a polite live region without a status role, so a page keeps its own single status', () => {
    const value = perception();
    const view = show(value);
    const live = region(view.container);
    expect(live).not.toBeNull();
    expect(live!.getAttribute('aria-live')).toBe('polite');
    expect(live!.getAttribute('role')).toBeNull();
    expect(screen.queryByRole('status')).toBeNull();

    view.update(perception({ nudge: insight('a') }));
    // Same node: an announcement only reaches screen readers through a region that already existed.
    expect(region(view.container)).toBe(live);
    expect(live!.getAttribute('role')).toBeNull();
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('is empty when nothing was raised', () => {
    const view = show(perception());
    expect(region(view.container)!.childElementCount).toBe(0);
    expect(region(view.container)!.textContent).toBe('');
  });

  it('is empty while suppressed, even with a fresh nudge', () => {
    const value = perception({ nudge: insight('a') });
    const view = show(value, { suppressed: true });
    expect(region(view.container)!.textContent).toBe('');
    expect(screen.queryByRole('button')).toBeNull();
    // A suppressed note is not counting down to hide itself either.
    act(() => vi.advanceTimersByTime(SHOW_MS * 2));
    expect(value.dismissNudge).not.toHaveBeenCalled();
  });

  it('renders nothing and breaks nothing without the provider', () => {
    const view = show(null);
    expect(region(view.container)).toBeNull();
    expect(view.container.textContent).toBe('');
    act(() => vi.advanceTimersByTime(SHOW_MS * 2));
  });
});

describe('AgentNudge content and actions', () => {
  it('shows 「nuni 注意到」, the title, the body and the three plain actions plus a close button', () => {
    const nudge = insight('a');
    const view = show(perception({ nudge }));
    const live = within(region(view.container)!);
    expect(live.getByText('nuni 注意到')).toBeTruthy();
    expect(live.getByText(nudge.title)).toBeTruthy();
    expect(live.getByText(nudge.body)).toBeTruthy();
    expect(live.getByRole('button', { name: '看看' })).toBeTruthy();
    expect(live.getByRole('button', { name: '知道了' })).toBeTruthy();
    expect(live.getByRole('button', { name: '關閉這則提醒' })).toBeTruthy();
    // No link without somewhere to go.
    expect(live.queryByRole('link', { name: '開啟' })).toBeNull();
  });

  it('leaves the body out when there is none', () => {
    const nudge = insight('a', { body: '' });
    const view = show(perception({ nudge }));
    const paragraphs = region(view.container)!.querySelectorAll('p');
    expect([...paragraphs].map((p) => p.textContent)).toEqual(['nuni 注意到', nudge.title]);
  });

  it('「看看」 closes the note and opens the assistant without handling the item', () => {
    const value = perception({ nudge: insight('a') });
    const view = show(value);
    fireEvent.click(screen.getByRole('button', { name: '看看' }));
    expect(value.dismissNudge).toHaveBeenCalledTimes(1);
    expect(view.onOpen).toHaveBeenCalledTimes(1);
    expect(value.act).not.toHaveBeenCalled();
  });

  it('「開啟」 follows the item link, records that it was opened and closes the note', () => {
    const value = perception({ nudge: insight('a', { href: '/classroom?campus=pu' }) });
    const view = show(value);
    const link = screen.getByRole('link', { name: '開啟' });
    expect(new URL(link.getAttribute('href')!, window.location.origin).pathname).toBe('/classroom');
    fireEvent.click(link);
    expect(value.open).toHaveBeenCalledWith('a');
    expect(value.dismissNudge).toHaveBeenCalledTimes(1);
    expect(view.onOpen).not.toHaveBeenCalled();
    expect(value.act).not.toHaveBeenCalled();
  });

  it('「知道了」 dismisses the item itself', () => {
    const value = perception({ nudge: insight('a') });
    show(value);
    fireEvent.click(screen.getByRole('button', { name: '知道了' }));
    expect(value.act).toHaveBeenCalledWith({ type: 'dismiss', id: 'a' });
  });

  it('the close button only closes the note and leaves the item as it was', () => {
    const value = perception({ nudge: insight('a') });
    const view = show(value);
    fireEvent.click(screen.getByRole('button', { name: '關閉這則提醒' }));
    expect(value.dismissNudge).toHaveBeenCalledTimes(1);
    expect(value.act).not.toHaveBeenCalled();
    expect(value.markSeen).not.toHaveBeenCalled();
    expect(view.onOpen).not.toHaveBeenCalled();
  });

  it('uses none of the forbidden phrases', () => {
    const view = show(perception({ nudge: insight('a', { href: '/timetable' }) }));
    for (const phrase of FORBIDDEN) expect(view.container.textContent).not.toContain(phrase);
  });
});

describe('AgentNudge timing and focus', () => {
  it('hides itself after 20 s by closing the note, never by handling the item', () => {
    const value = perception({ nudge: insight('a') });
    show(value);
    act(() => vi.advanceTimersByTime(SHOW_MS - 1));
    expect(value.dismissNudge).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(1));
    expect(value.dismissNudge).toHaveBeenCalledTimes(1);
    expect(value.act).not.toHaveBeenCalled();
    expect(value.markSeen).not.toHaveBeenCalled();
    expect(value.forget).not.toHaveBeenCalled();
  });

  it('stays while the pointer is inside and restarts the 20 s once it leaves', () => {
    const value = perception({ nudge: insight('a') });
    show(value);
    const note = screen.getByText('nuni 注意到').parentElement!;
    act(() => vi.advanceTimersByTime(SHOW_MS - 1000));
    fireEvent.pointerEnter(note);
    act(() => vi.advanceTimersByTime(SHOW_MS * 3));
    expect(value.dismissNudge).not.toHaveBeenCalled();
    fireEvent.pointerLeave(note);
    act(() => vi.advanceTimersByTime(SHOW_MS - 1));
    expect(value.dismissNudge).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(1));
    expect(value.dismissNudge).toHaveBeenCalledTimes(1);
  });

  it('stays while keyboard focus is inside', () => {
    const value = perception({ nudge: insight('a') });
    show(value);
    act(() => screen.getByRole('button', { name: '知道了' }).focus());
    act(() => vi.advanceTimersByTime(SHOW_MS * 3));
    expect(value.dismissNudge).not.toHaveBeenCalled();
    act(() => (document.activeElement as HTMLElement).blur());
    act(() => vi.advanceTimersByTime(SHOW_MS));
    expect(value.dismissNudge).toHaveBeenCalledTimes(1);
  });

  it('does not keep the next note forever after one was closed while focus was inside it', () => {
    // The removed note never fires blur, so the hold has to end with it.
    const first = perception({ nudge: insight('a') });
    const view = show(first);
    const button = screen.getByRole('button', { name: '知道了' });
    act(() => button.focus());
    fireEvent.click(button);
    view.update(perception({ nudge: null }));
    const second = perception({ nudge: insight('b') });
    view.update(second);
    act(() => vi.advanceTimersByTime(SHOW_MS));
    expect(second.dismissNudge).toHaveBeenCalledTimes(1);
  });

  it('never moves focus, on arrival or on replacement', () => {
    render(<button type="button">正在填的表單</button>);
    const own = screen.getByRole('button', { name: '正在填的表單' });
    own.focus();
    const view = show(perception());
    view.update(perception({ nudge: insight('a', { href: '/timetable' }) }));
    expect(document.activeElement).toBe(own);
    view.update(perception({ nudge: insight('b') }));
    expect(document.activeElement).toBe(own);
    act(() => vi.advanceTimersByTime(SHOW_MS));
    expect(document.activeElement).toBe(own);
  });

  it('replaces the first note with a second one instead of stacking, and gives the second its full 20 s', () => {
    const first = insight('a');
    const second = insight('b', { title: '「微積分」10:10 在理學院 201', body: '', level: 'now' });
    const view = show(perception({ nudge: first }));
    act(() => vi.advanceTimersByTime(SHOW_MS - 1000));
    const next = perception({ nudge: second });
    view.update(next);
    const live = region(view.container)!;
    expect(live.childElementCount).toBe(1);
    expect(within(live).getAllByText('nuni 注意到')).toHaveLength(1);
    expect(within(live).queryByText(first.title)).toBeNull();
    expect(within(live).getByText(second.title)).toBeTruthy();
    expect(live.firstElementChild!.getAttribute('data-level')).toBe('now');
    act(() => vi.advanceTimersByTime(SHOW_MS - 1));
    expect(next.dismissNudge).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(1));
    expect(next.dismissNudge).toHaveBeenCalledTimes(1);
  });

  it('treats a raised stage of the same item as a new note with its own 20 s', () => {
    const view = show(perception({ nudge: insight('a') }));
    act(() => vi.advanceTimersByTime(SHOW_MS - 1000));
    const later = perception({ nudge: insight('a', { stage: 2, level: 'now' }) });
    view.update(later);
    act(() => vi.advanceTimersByTime(SHOW_MS - 1));
    expect(later.dismissNudge).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(1));
    expect(later.dismissNudge).toHaveBeenCalledTimes(1);
  });

  it('stops the countdown when it becomes suppressed, e.g. because the assistant panel opened', () => {
    const value = perception({ nudge: insight('a') });
    const view = show(value);
    view.update(value, { suppressed: true });
    act(() => vi.advanceTimersByTime(SHOW_MS * 2));
    expect(value.dismissNudge).not.toHaveBeenCalled();
  });

  it('clears its timer on unmount', () => {
    const value = perception({ nudge: insight('a') });
    const view = show(value);
    view.unmount();
    act(() => vi.advanceTimersByTime(SHOW_MS * 2));
    expect(value.dismissNudge).not.toHaveBeenCalled();
  });
});

describe('AgentNudge.module.css follows the design rules', () => {
  const css = readFileSync(resolve(__dirname, 'AgentNudge.module.css'), 'utf8');
  const globals = readFileSync(resolve(__dirname, '../../app/globals.css'), 'utf8');
  const resume = readFileSync(resolve(__dirname, '../AssistantWorkspace.module.css'), 'utf8');
  const block = (source: string, selector: string, from = 0) => {
    const start = source.indexOf(`${selector} {`, from);
    expect(start, selector).toBeGreaterThanOrEqual(0);
    return source.slice(start, source.indexOf('}', start));
  };
  const px = (rule: string, property: string) => Number(new RegExp(`${property}:\\s*(\\d+)px`).exec(rule)?.[1]);

  it('has no gradients, no repeating or attention animation and no "transition: all"', () => {
    expect(css).not.toMatch(/gradient\(/);
    expect(css).not.toMatch(/transition\s*:\s*all/);
    expect(css).not.toMatch(/infinite|alternate|pulse|blink|bounce/i);
  });

  it('turns its entry animation off for prefers-reduced-motion', () => {
    expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\)\s*\{\s*\.nudge\s*\{\s*animation:\s*none/);
  });

  it('uses only colour tokens that exist, or carry a fallback, and no raw colours', () => {
    const used = [...css.matchAll(/var\((--[\w-]+)\s*(,)?/g)];
    expect(used.length).toBeGreaterThan(0);
    for (const [, token, fallback] of used) {
      if (fallback) continue;
      expect(globals, token).toMatch(new RegExp(`${token}\\s*:`));
    }
    expect(css.replace(/var\([^)]*\)/g, '')).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(/i);
  });

  it('keeps tap targets at 44px and draws focus with the focus-ring token', () => {
    expect(block(css, '.actions a')).toMatch(/min-height:\s*44px/);
    const close = block(css, '.close');
    expect(px(close, 'width')).toBeGreaterThanOrEqual(44);
    expect(px(close, 'height')).toBeGreaterThanOrEqual(44);
    expect(css).toMatch(/:focus-visible[\s\S]*?outline:[^;]*var\(--focus-ring/);
  });

  it('sits above the resume pill on wide screens', () => {
    const note = block(css, '.region');
    const pill = block(resume, '.wsResume');
    const pillTop = px(pill, 'inset-block-end') + px(pill, 'min-height');
    expect(px(note, 'inset-block-end')).toBeGreaterThan(pillTop);
    expect(Number(/z-index:\s*(\d+)/.exec(note)?.[1])).toBeGreaterThan(Number(/z-index:\s*(\d+)/.exec(pill)?.[1]));
  });

  it('sits above the mobile navigation and the resume pill on narrow screens', () => {
    const narrow = css.slice(css.indexOf('@media (max-width: 700px)'));
    const note = block(narrow, '.region');
    const offset = /inset-block-end:\s*calc\(var\(--mobile-nav-offset[^)]*\)\s*\+\s*(\d+)px\)/.exec(note);
    expect(offset).not.toBeNull();
    const pillRule = block(resume.slice(resume.indexOf('@media (max-width: 700px)')), '.wsResume');
    const pillOffset = /inset-block-end:\s*calc\(var\(--mobile-nav-offset[^)]*\)\s*\+\s*(\d+)px\)/.exec(pillRule);
    expect(pillOffset).not.toBeNull();
    const pillHeight = px(block(resume, '.wsResume'), 'min-height');
    expect(Number(offset![1])).toBeGreaterThan(Number(pillOffset![1]) + pillHeight);
  });
});

describe('attack: focus when the note goes away under it', () => {
  function pageWithNote(value: AgentPerceptionValue) {
    const onOpen = vi.fn();
    const page = (next: AgentPerceptionValue) =>
      wrap(
        next,
        <>
          <button type="button">作業列表</button>
          <AgentNudge suppressed={false} onOpen={onOpen} />
        </>,
      );
    const view = render(page(value));
    return { ...view, update: (next: AgentPerceptionValue) => view.rerender(page(next)) };
  }

  it('「知道了」 pressed from the keyboard returns focus to where the user came from, not to the page body', () => {
    const value = perception({ nudge: insight('a') });
    const view = pageWithNote(value);
    const origin = screen.getByRole('button', { name: '作業列表' });
    act(() => origin.focus());
    const done = screen.getByRole('button', { name: '知道了' });
    act(() => done.focus());
    fireEvent.click(done);
    expect(value.act).toHaveBeenCalledWith({ type: 'dismiss', id: 'a' });
    view.update(perception({ nudge: null }));
    expect(document.activeElement).toBe(origin);
  });

  it('the close button returns focus the same way', () => {
    const value = perception({ nudge: insight('a') });
    const view = pageWithNote(value);
    const origin = screen.getByRole('button', { name: '作業列表' });
    act(() => origin.focus());
    const close = screen.getByRole('button', { name: '關閉這則提醒' });
    act(() => close.focus());
    fireEvent.click(close);
    view.update(perception({ nudge: null }));
    expect(document.activeElement).toBe(origin);
  });

  it('does not take focus back after the user already left the note', () => {
    const value = perception({ nudge: insight('a') });
    const view = pageWithNote(value);
    const origin = screen.getByRole('button', { name: '作業列表' });
    act(() => origin.focus());
    act(() => screen.getByRole('button', { name: '知道了' }).focus());
    act(() => (document.activeElement as HTMLElement).blur());
    view.update(perception({ nudge: null }));
    expect(document.activeElement).toBe(document.body);
  });

  it('a note replaced by the next one keeps focus on the same control instead of moving it', () => {
    const view = pageWithNote(perception({ nudge: insight('a') }));
    const done = screen.getByRole('button', { name: '知道了' });
    act(() => done.focus());
    view.update(perception({ nudge: insight('b') }));
    expect(document.activeElement).toBe(screen.getByRole('button', { name: '知道了' }));
  });
});
