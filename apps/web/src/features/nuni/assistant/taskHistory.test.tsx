import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { AssistantConversationLayout } from './AssistantConversationLayout';
import { taskRecords } from './taskHistory';
import type { V2Card, V2Turn } from './types';

const scope = { schoolId: 'pu', accountId: 'aa' };
const card: V2Card = {
  tool: 'propose_personal_event',
  schoolId: 'pu',
  token: 'private',
  args: { title: '讀書時間' },
  destination: '行事曆',
  mutationId: 'study-first',
};
const proposed: V2Turn = {
  question: 'private question',
  reply: { answer: '', cards: [card], steps: [] },
};
const completed: V2Turn = {
  question: 'private question',
  reply: {
    answer: '',
    cards: [],
    steps: [],
    taskPlan: {
      version: 1,
      steps: [
        {
          id: 'announcement-read',
          label: '查校園公告',
          serviceId: 'announcements',
          dependsOn: [],
          status: 'completed',
          href: '/announcements?schoolId=pu',
          summary: '公告讀取結果。',
        },
      ],
    },
  },
};

it('同一工作階段可篩選已完成任務，回到原對話時不再執行操作', () => {
  const onSelect = vi.fn();
  const navigation = {
    activeId: 'now',
    items: [],
    blockedReason: '',
    onSelect,
    onCreate: vi.fn(),
    taskScope: {
      ...scope,
      previous: [{ id: 'earlier', turns: [proposed, completed], states: {} }],
    },
  };
  const page = render(
    <AssistantConversationLayout navigation={navigation} turns={[]} states={{}}>
      <p>工作區</p>
    </AssistantConversationLayout>,
  );
  fireEvent.click(screen.getByRole('button', { name: '處理中' }));
  expect(screen.getByText('讀書時間')).toBeTruthy();
  expect(screen.queryByText('查校園公告')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '已完成' }));
  expect(screen.queryByText('讀書時間')).toBeNull();
  expect(screen.queryByText(/private/)).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: /查校園公告/ }));
  expect(onSelect).toHaveBeenCalledWith('earlier', 1);
  page.rerender(
    <AssistantConversationLayout
      navigation={{ ...navigation, blockedReason: '先核對目前操作' }}
      turns={[]}
      states={{}}
    >
      <p>工作區</p>
    </AssistantConversationLayout>,
  );
  expect(screen.getByRole<HTMLButtonElement>('button', { name: /查校園公告/ }).disabled).toBe(true);
});

it('不列示範、錯校或無法核對的成功結果，不複製私人輸入', () => {
  const records = taskRecords(
    'one',
    [
      { ...completed, reply: { ...completed.reply, simulation: true } },
      { ...proposed, reply: { ...proposed.reply, cards: [{ ...card, schoolId: 'other' }] } },
      proposed,
    ],
    { [card.mutationId]: { status: 'verified', local: 'ready', receipt: {} as never } },
    scope,
  );
  expect(records).toEqual([
    { title: '讀書時間', label: '待核對', completed: false, turnIndex: 2, conversationId: 'one' },
  ]);
  expect(JSON.stringify(records)).not.toContain('private');
});

it('原本的交接與取消都不會列為已完成', () => {
  const food = {
    ...card,
    tool: 'propose_food_order',
    mutationId: 'food-card',
    destination: '點餐',
    args: {},
  };
  const turn = { ...proposed, reply: { ...proposed.reply, cards: [food, card] } };
  expect(
    taskRecords(
      'one',
      [turn],
      {
        [food.mutationId]: { status: 'handoff', href: '/food', message: '' },
        [card.mutationId]: { status: 'cancelled' },
      },
      scope,
    ).map((x) => [x.label, x.completed]),
  ).toEqual([
    ['待接續', false],
    ['已取消', false],
  ]);
});
