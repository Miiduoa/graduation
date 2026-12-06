import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { NavigationLinkFeedback } from './NavigationLinkFeedback';

const state = vi.hoisted(() => ({ pending: false }));
vi.mock('next/link', () => ({ useLinkStatus: () => state }));

beforeEach(() => { state.pending = false; });

function Fixture() {
  return <a href="/timetable" onClick={(event) => event.preventDefault()}>
    課務<NavigationLinkFeedback label="課務" />
  </a>;
}

it('does not infer navigation from a click or disturb the link focus', () => {
  const view = render(<Fixture />);
  const link = screen.getByRole('link', { name: '課務' });
  link.focus();
  fireEvent.click(link);
  expect(view.container.querySelector('[data-navigation-pending]')).toBeNull();
  expect(view.container.querySelector('[aria-live]')?.textContent).toBe('');
  expect(document.activeElement).toBe(link);
});

it('reflects the router pending state, then clears on completion or cancellation', () => {
  const view = render(<Fixture />);
  const link = screen.getByRole('link', { name: '課務' });
  link.focus();
  state.pending = true;
  view.rerender(<Fixture />);
  expect(view.container.querySelector('[data-navigation-pending="true"]')).toBeTruthy();
  expect(view.container.querySelector('[aria-live]')?.textContent).toBe('正在開啟課務…');
  expect(link.getAttribute('href')).toBe('/timetable');
  expect(link.hasAttribute('aria-disabled')).toBe(false);
  expect(document.activeElement).toBe(link);
  state.pending = false;
  view.rerender(<Fixture />);
  expect(view.container.querySelector('[data-navigation-pending]')).toBeNull();
  expect(view.container.querySelector('[aria-live]')?.textContent).toBe('');
  expect(document.activeElement).toBe(link);
});
