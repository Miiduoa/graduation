import { readFileSync } from 'node:fs';
import path from 'node:path';
import { render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const globals = readFileSync(path.join(__dirname, '../../app/globals.css'), 'utf8').replace(
  /\/\*[\s\S]*?\*\//g,
  '',
);

function ruleBody(selector: RegExp) {
  const match = globals.match(new RegExp(selector.source + String.raw`\s*\{([^}]*)\}`));
  return match?.[1] ?? null;
}

afterEach(() => {
  vi.doUnmock('react');
  vi.resetModules();
});

describe('ViewTransition', () => {
  it('renders its children unchanged when React has no <ViewTransition>', async () => {
    const motion = await import('./ViewTransition');
    expect(motion.hasViewTransitionComponent).toBe(false);
    const { container } = render(
      <motion.ViewTransition name="nuni-page-content" share="nuni-page" default="none">
        <main id="content">內容</main>
      </motion.ViewTransition>,
    );
    expect(container.innerHTML).toBe('<main id="content">內容</main>');
    expect(() => motion.addViewTransitionType('nav-forward')).not.toThrow();
  });

  it('passes the transition classes through to React when it is available', async () => {
    const addTransitionType = vi.fn();
    vi.doMock('react', async () => {
      const actual = await vi.importActual<typeof import('react')>('react');
      return {
        ...actual,
        addTransitionType,
        ViewTransition: ({ children, ...props }: { children?: ReactNode }) => (
          <div data-testid="native" data-props={JSON.stringify(props)}>
            {children}
          </div>
        ),
      };
    });
    const motion = await import('./ViewTransition');
    expect(motion.hasViewTransitionComponent).toBe(true);
    render(
      <motion.ViewTransition
        name="nuni-page-content"
        default="none"
        share={{ 'nav-forward': 'nuni-nav-forward', default: 'nuni-page' }}
      >
        <main>內容</main>
      </motion.ViewTransition>,
    );
    expect(JSON.parse(screen.getByTestId('native').dataset.props ?? '{}')).toEqual({
      name: 'nuni-page-content',
      default: 'none',
      share: { 'nav-forward': 'nuni-nav-forward', default: 'nuni-page' },
    });
    motion.addViewTransitionType(motion.pageTransitionTypes.forward);
    expect(addTransitionType).toHaveBeenCalledWith('nav-forward');
  });
});

describe('skipped view transitions', () => {
  const skipped = (message: string) => new DOMException(message, 'InvalidStateError');

  it('recognises only the browser reports of a skipped transition', async () => {
    const { isSkippedViewTransitionError } = await import('./ViewTransition');
    for (const message of [
      'Transition was aborted because of invalid state',
      'Transition was aborted because of invalid state. Viewport size changed',
      'Skipping view transition because viewport size changed.',
      'Skipping view transition because document visibility state has become hidden.',
      'View transition was skipped because document visibility state is hidden.',
    ]) {
      expect(isSkippedViewTransitionError(skipped(message))).toBe(true);
    }
    expect(isSkippedViewTransitionError(skipped('The object is in an invalid state.'))).toBe(false);
    expect(
      isSkippedViewTransitionError(new Error('Transition was aborted because of invalid state')),
    ).toBe(false);
    expect(isSkippedViewTransitionError(null)).toBe(false);
    expect(isSkippedViewTransitionError('Transition was aborted')).toBe(false);
  });

  it('marks only skipped-transition reports handled', async () => {
    const { ignoreSkippedViewTransition } = await import('./ViewTransition');
    const report = (error: unknown) => {
      const event = new ErrorEvent('error', { error, cancelable: true });
      ignoreSkippedViewTransition(event);
      return event.defaultPrevented;
    };
    expect(
      report(skipped('Transition was aborted because of invalid state. Viewport size changed')),
    ).toBe(true);
    expect(report(new TypeError('Cannot read properties of undefined'))).toBe(false);
    expect(report(skipped('The object is in an invalid state.'))).toBe(false);
  });

  it('listens once, and only when React can start view transitions', async () => {
    const key = Symbol.for('nuni.ignoreSkippedViewTransition');
    // An earlier test imported the module with a mocked <ViewTransition>.
    delete (window as unknown as Record<symbol, boolean>)[key];
    const added = vi.spyOn(window, 'addEventListener');
    await import('./ViewTransition');
    expect(added.mock.calls.filter(([type]) => type === 'error')).toHaveLength(0);
    vi.resetModules();
    vi.doMock('react', async () => ({
      ...(await vi.importActual<typeof import('react')>('react')),
      ViewTransition: ({ children }: { children?: ReactNode }) => <>{children}</>,
    }));
    const motion = await import('./ViewTransition');
    vi.resetModules();
    await import('./ViewTransition');
    const listeners = added.mock.calls.filter(([type]) => type === 'error');
    expect(listeners).toEqual([['error', motion.ignoreSkippedViewTransition]]);
    window.removeEventListener('error', motion.ignoreSkippedViewTransition);
    delete (window as unknown as Record<symbol, boolean>)[key];
    added.mockRestore();
    vi.doUnmock('react');
    vi.resetModules();
  });
});

describe('page transition styles', () => {
  it('keeps the outgoing page where the reader left it, then moves to the new page', () => {
    const group = ruleBody(/::view-transition-group\(\.nuni-nav-back\)/);
    expect(group).not.toBeNull();
    // No `animation: none`: the browser's old-box → new-box keyframes stay,
    // stepped at the end of the 150ms fade-out instead of morphing.
    expect(group).not.toMatch(/animation\s*:\s*none/);
    expect(group).toMatch(/animation-duration\s*:\s*150ms/);
    expect(group).toMatch(/animation-timing-function\s*:\s*steps\(1,\s*end\)/);
  });

  it('names only the primary tab bar so one name never belongs to two elements', () => {
    const named = [
      ...globals.matchAll(/([^{}]+)\{[^{}]*view-transition-name\s*:\s*nuni-tab-bar/g),
    ].map((match) => match[1].trim());
    expect(named).toEqual(['[data-campus-navigation-rail] > nav:first-of-type']);
  });

  it('finishes page transitions at once for the system and the account reduced-motion setting', () => {
    const system =
      globals.match(/@media \(prefers-reduced-motion: reduce\) \{([\s\S]*?)\n\}/g) ?? [];
    expect(
      system.some((block) =>
        /::view-transition-group\(\*\)[\s\S]*animation-duration: 0s !important/.test(block),
      ),
    ).toBe(true);
    for (const part of ['group', 'old', 'new']) {
      expect(globals).toContain(`:root[data-reduced-motion='true']::view-transition-${part}(*)`);
    }
    expect(ruleBody(/:root\[data-reduced-motion='true'\]::view-transition-new\(\*\)/)).toMatch(
      /animation-duration: 0s !important/,
    );
  });
});
