import { cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NavigationFocus } from './NavigationFocus';

const nav = vi.hoisted(() => ({ pathname: '/a' }));

vi.mock('next/navigation', () => ({
  usePathname: () => nav.pathname,
}));

function Shell() {
  return (
    <>
      <NavigationFocus />
      <input aria-label="search" />
      <main tabIndex={-1} data-testid="main">
        <button type="button">go</button>
      </main>
    </>
  );
}

describe('NavigationFocus', () => {
  beforeEach(() => {
    nav.pathname = '/a';
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      callback(0);
      return 1;
    });
    vi.stubGlobal('cancelAnimationFrame', () => {});
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    window.location.hash = '';
    (document.activeElement as HTMLElement | null)?.blur();
  });

  it('does not move focus on first load', () => {
    render(<Shell />);
    expect(document.activeElement).toBe(document.body);
  });

  it('does not move focus when the pathname is unchanged', () => {
    const view = render(<Shell />);
    view.rerender(<Shell />);
    expect(document.activeElement).toBe(document.body);
  });

  it('moves focus to the main landmark when the pathname changes', () => {
    const view = render(<Shell />);
    nav.pathname = '/b';
    view.rerender(<Shell />);
    expect(document.activeElement).toBe(view.getByTestId('main'));
  });

  it('does not steal focus from a field', () => {
    const view = render(<Shell />);
    const input = view.getByLabelText('search');
    input.focus();
    nav.pathname = '/b';
    view.rerender(<Shell />);
    expect(document.activeElement).toBe(input);
  });

  it('leaves focus alone when it is already inside main', () => {
    const view = render(<Shell />);
    const button = view.getByText('go');
    button.focus();
    nav.pathname = '/b';
    view.rerender(<Shell />);
    expect(document.activeElement).toBe(button);
  });

  it('leaves hash navigation to the browser', () => {
    const view = render(<Shell />);
    window.location.hash = '#section';
    nav.pathname = '/b';
    view.rerender(<Shell />);
    expect(document.activeElement).toBe(document.body);
  });
});
