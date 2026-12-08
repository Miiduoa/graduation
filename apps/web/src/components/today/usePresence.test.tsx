import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { usePresence } from './usePresence';

type Item = { id: string };
const a = { id: 'a' };
const b = { id: 'b' };
const c = { id: 'c' };

function List({ items }: { items: Item[] }) {
  const { entries, onExited } = usePresence(items, (item) => item.id);
  return (
    <ul>
      {entries.map((entry) => (
        <li
          key={entry.key}
          data-exiting={entry.exiting || undefined}
          onAnimationEnd={() => onExited(entry.key)}
        >
          {entry.key}
        </li>
      ))}
    </ul>
  );
}

const keys = () => screen.getAllByRole('listitem').map((node) => node.textContent);

afterEach(() => {
  Reflect.deleteProperty(Element.prototype, 'getAnimations');
  vi.unstubAllGlobals();
});

it('removes items at once when the browser cannot animate them', () => {
  const view = render(<List items={[a, b, c]} />);
  view.rerender(<List items={[a, c]} />);
  expect(keys()).toEqual(['a', 'c']);
});

it('keeps a removed item in place until its own exit animation ends', () => {
  Object.defineProperty(Element.prototype, 'getAnimations', {
    configurable: true,
    value: () => [],
  });
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
  const view = render(<List items={[a, b, c]} />);
  view.rerender(<List items={[a, c]} />);
  expect(keys()).toEqual(['a', 'b', 'c']);
  const leaving = screen.getByText('b');
  expect(leaving.dataset.exiting).toBe('true');
  // Same items again (a new array of the same values) does not restart anything.
  view.rerender(<List items={[a, c]} />);
  expect(keys()).toEqual(['a', 'b', 'c']);
  act(() => {
    // jsdom has no AnimationEvent, so React listens for the prefixed name there.
    fireEvent.animationEnd(leaving);
    leaving.dispatchEvent(new Event('webkitAnimationEnd', { bubbles: true }));
  });
  expect(keys()).toEqual(['a', 'c']);
});

it('skips the exit animation when reduced motion is requested', () => {
  Object.defineProperty(Element.prototype, 'getAnimations', {
    configurable: true,
    value: () => [],
  });
  vi.stubGlobal('matchMedia', () => ({ matches: true }));
  const view = render(<List items={[a, b, c]} />);
  view.rerender(<List items={[b]} />);
  expect(keys()).toEqual(['b']);
});

it('lets an item that only moved elsewhere leave at once', () => {
  Object.defineProperty(Element.prototype, 'getAnimations', {
    configurable: true,
    value: () => [],
  });
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
  const elsewhere = new Set(['a']);
  function Moving({ items }: { items: Item[] }) {
    const { entries } = usePresence(
      items,
      (item) => item.id,
      (key) => !elsewhere.has(key),
    );
    return (
      <ul>
        {entries.map((entry) => (
          <li key={entry.key} data-exiting={entry.exiting || undefined}>
            {entry.key}
          </li>
        ))}
      </ul>
    );
  }
  const view = render(<Moving items={[a, b, c]} />);
  view.rerender(<Moving items={[c]} />);
  // `a` moved elsewhere and leaves now; `b` is gone and plays its exit.
  expect(keys()).toEqual(['b', 'c']);
  expect(screen.getByText('b').dataset.exiting).toBe('true');
});
