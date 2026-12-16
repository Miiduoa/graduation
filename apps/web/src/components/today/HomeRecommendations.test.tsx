import { render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import type { HomeRecommendation } from '@campus/shared/src/homeRecommendations';
import { HomeRecommendations } from './HomeRecommendations';

/** The accessible description: the text of every element `aria-describedby` points to. */
function accessibleDescription(element: Element) {
  return (element.getAttribute('aria-describedby') ?? '')
    .split(/\s+/)
    .filter(Boolean)
    .map((id) => document.getElementById(id)?.textContent ?? '')
    .join(' ');
}

const cards: HomeRecommendation[] = [
  {
    id: 'deadline:a',
    kind: 'deadline',
    title: '作業三',
    detail: '資料結構 · 截止 12/17 10:00',
    reason: '48 小時內要交',
    href: '/course/c1/assignments/a',
    actionLabel: '前往繳交',
    priority: 90,
    tone: 'urgent',
  },
  {
    id: 'credit-total',
    kind: 'credit-total',
    title: '還差 28 學分',
    detail: '100 / 128 學分',
    reason: '依學校的成績審查',
    href: '/credit-planner',
    actionLabel: '查看學分規劃',
    priority: 45,
    tone: 'normal',
  },
];

it('renders ranked cards with one link each and no visible reason or kind label', () => {
  render(<HomeRecommendations recommendations={cards} />);
  expect(screen.getByRole('heading', { name: '為你推薦' })).toBeTruthy();
  expect(screen.getAllByRole('listitem')).toHaveLength(2);
  const link = screen.getByRole('link', { name: /作業三/ });
  expect(link.getAttribute('href')).toBe('/course/c1/assignments/a');
  expect(accessibleDescription(link)).toBe('48 小時內要交');
  expect(screen.queryByText(/為什麼推薦/)).toBeNull();
  expect(screen.queryByText('截止')).toBeNull();
  expect(screen.queryByText('學分')).toBeNull();
  const creditLink = screen.getByRole('link', { name: /還差 28 學分/ });
  expect(creditLink.getAttribute('href')).toBe('/credit-planner');
  expect(accessibleDescription(creditLink)).toBe('依學校的成績審查');
  expect(link.closest('li')?.getAttribute('data-tone')).toBe('urgent');
});

it('offers a separate assistant link after the main card link when a prompt exists', () => {
  const prompt = '幫我排這週要交的作業，先做最趕的';
  render(
    <HomeRecommendations recommendations={[{ ...cards[0], assistantPrompt: prompt }, cards[1]]} />,
  );
  const main = screen.getByRole('link', { name: /作業三/ });
  const ask = screen.getByRole('link', { name: '請 nuni 處理' });
  expect(ask.getAttribute('href')).toBe('/ai-assistant?q=' + encodeURIComponent(prompt));
  expect(main.contains(ask)).toBe(false);
  expect(ask.closest('li')).toBe(main.closest('li'));
  expect(main.compareDocumentPosition(ask) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(screen.getAllByRole('link')).toHaveLength(3);
});

it('renders nothing without recommendations', () => {
  const { container } = render(<HomeRecommendations recommendations={[]} />);
  expect(container.textContent).toBe('');
});

it('makes each whole card one link named by its content, with the reason as its description only', () => {
  render(<HomeRecommendations recommendations={cards} />);
  const link = screen.getByRole('link', { name: /作業三/ });
  expect(link.getAttribute('href')).toBe('/course/c1/assignments/a');
  expect(link.contains(screen.getByText('作業三'))).toBe(true);
  // The name comes from the visible content: title and detail, not the action pill or reason.
  expect(screen.getByRole('link', { name: /作業三/ })).toBe(link);
  expect(screen.getByRole('link', { name: /資料結構 · 截止 12\/17 10:00/ })).toBe(link);
  expect(screen.queryByRole('link', { name: /前往繳交/ })).toBeNull();
  expect(screen.queryByRole('link', { name: /48 小時內要交/ })).toBeNull();
  expect(link.hasAttribute('aria-label')).toBe(false);
  // The reason sits beside the links, outside the link, and describes the main link.
  const reason = screen.getByText('48 小時內要交');
  expect(link.contains(reason)).toBe(false);
  expect(reason.parentElement).toBe(link.closest('li'));
  expect(link.compareDocumentPosition(reason) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(reason.className).toMatch(/srOnly/);
  expect(link.getAttribute('aria-describedby')).toBe(reason.id);
  expect(accessibleDescription(link)).toBe('48 小時內要交');
  expect(screen.getAllByRole('link')).toHaveLength(2);
});

it('does not render an empty detail', () => {
  render(
    <HomeRecommendations
      recommendations={[{
        id: 'teaching',
        kind: 'teaching',
        title: '批改與成績',
        detail: '',
        reason: '你在 2 門課是授課老師',
        href: '/teacher',
        actionLabel: '開始批改',
        priority: 55,
        tone: 'normal',
      }]}
    />,
  );
  const link = screen.getByRole('link', { name: '批改與成績' });
  expect(accessibleDescription(link)).toBe('你在 2 門課是授課老師');
  const described = (link.getAttribute('aria-describedby') ?? '')
    .split(' ')
    .map((id) => document.getElementById(id)?.textContent);
  expect(described).toEqual(['你在 2 門課是授課老師']);
  for (const span of Array.from(link.querySelectorAll('span'))) {
    expect(span.textContent).not.toBe('');
  }
  expect(screen.queryByText('授課')).toBeNull();
});

function stubReorderLayout() {
  const animate = vi.fn();
  Object.defineProperty(HTMLElement.prototype, 'animate', {
    configurable: true,
    writable: true,
    value: animate,
  });
  const originalMatchMedia = window.matchMedia;
  window.matchMedia = vi.fn(() => ({ matches: false })) as unknown as typeof window.matchMedia;
  // Each element sits 80px below its previous sibling, so a reorder moves cards.
  const rect = vi
    .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
    .mockImplementation(function (this: HTMLElement) {
      const siblings = this.parentElement ? Array.from(this.parentElement.children) : [];
      const top = siblings.indexOf(this) * 80;
      return {
        x: 0, y: top, top, left: 0, right: 0, bottom: top, width: 0, height: 0,
        toJSON: () => ({}),
      } as DOMRect;
    });
  return {
    animate,
    restore() {
      rect.mockRestore();
      window.matchMedia = originalMatchMedia;
      delete (HTMLElement.prototype as { animate?: unknown }).animate;
    },
  };
}

it('slides reordered cards into place when motion is allowed', () => {
  const layout = stubReorderLayout();
  try {
    const view = render(<HomeRecommendations recommendations={cards} />);
    view.rerender(<HomeRecommendations recommendations={[...cards].reverse()} />);
    expect(layout.animate).toHaveBeenCalled();
    view.unmount();
  } finally {
    layout.restore();
  }
});

it('does not animate a reorder when the account setting reduces motion', () => {
  const layout = stubReorderLayout();
  document.documentElement.dataset.reducedMotion = 'true';
  try {
    const view = render(<HomeRecommendations recommendations={cards} />);
    view.rerender(<HomeRecommendations recommendations={[...cards].reverse()} />);
    expect(layout.animate).not.toHaveBeenCalled();
    expect(screen.getAllByRole('listitem')).toHaveLength(2);
    view.unmount();
  } finally {
    delete document.documentElement.dataset.reducedMotion;
    layout.restore();
  }
});

it('shows a skeleton with a status while loading without cards', () => {
  const { container } = render(<HomeRecommendations recommendations={[]} loading />);
  expect(screen.getByRole('status').textContent).toBe('正在整理推薦…');
  expect(screen.queryByRole('heading', { name: '為你推薦' })).toBeNull();
  expect(screen.queryAllByRole('link')).toHaveLength(0);
  expect(container.querySelector('[aria-hidden="true"]')?.children.length).toBe(2);
});

it('shows the cards, not the skeleton, while a refresh is still loading', () => {
  render(<HomeRecommendations recommendations={cards} loading />);
  expect(screen.queryByRole('status')).toBeNull();
  expect(screen.getAllByRole('listitem')).toHaveLength(2);
});

it('renders no status, list or text when not loading and empty', () => {
  const { container } = render(<HomeRecommendations recommendations={[]} loading={false} />);
  expect(container.textContent).toBe('');
  expect(screen.queryByRole('status')).toBeNull();
  expect(screen.queryByRole('list')).toBeNull();
});
