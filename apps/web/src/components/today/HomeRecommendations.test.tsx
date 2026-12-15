import { render, screen } from '@testing-library/react';
import { expect, it } from 'vitest';
import type { HomeRecommendation } from '@campus/shared/src/homeRecommendations';
import { HomeRecommendations } from './HomeRecommendations';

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

it('renders ranked cards with their reason and one link each', () => {
  render(<HomeRecommendations recommendations={cards} />);
  expect(screen.getByRole('heading', { name: '為你推薦' })).toBeTruthy();
  expect(screen.getAllByRole('listitem')).toHaveLength(2);
  const link = screen.getByRole('link', { name: '前往繳交' });
  expect(link.getAttribute('href')).toBe('/course/c1/assignments/a');
  expect(screen.getByText('為什麼推薦：48 小時內要交')).toBeTruthy();
  expect(screen.getByRole('link', { name: '查看學分規劃' }).getAttribute('href')).toBe('/credit-planner');
  expect(link.closest('li')?.getAttribute('data-tone')).toBe('urgent');
});

it('offers a separate assistant link after the main card link when a prompt exists', () => {
  const prompt = '幫我排這週要交的作業，先做最趕的';
  render(
    <HomeRecommendations recommendations={[{ ...cards[0], assistantPrompt: prompt }, cards[1]]} />,
  );
  const main = screen.getByRole('link', { name: '前往繳交' });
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

it('makes each whole card one link that shows the reason and is described by its content', () => {
  render(<HomeRecommendations recommendations={cards} />);
  const link = screen.getByRole('link', { name: '前往繳交' });
  expect(link.getAttribute('href')).toBe('/course/c1/assignments/a');
  expect(link.contains(screen.getByText('作業三'))).toBe(true);
  expect(link.contains(screen.getByText('為什麼推薦：48 小時內要交'))).toBe(true);
  const described = (link.getAttribute('aria-describedby') ?? '')
    .split(' ')
    .map((id) => document.getElementById(id)?.textContent);
  expect(described).toEqual(['作業三', '資料結構 · 截止 12/17 10:00', '為什麼推薦：48 小時內要交']);
  expect(screen.getAllByRole('link')).toHaveLength(2);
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
