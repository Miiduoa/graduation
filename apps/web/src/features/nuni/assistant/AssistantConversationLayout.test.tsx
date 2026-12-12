import { fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AssistantConversationLayout } from './AssistantConversationLayout';
import { AssistantTaskPlan } from './AssistantTaskPlan';
import { AssistantCardStack } from './AssistantCards';
import type { V2ActionStates, V2Card, V2Turn } from './types';

const first: V2Card = {
  mutationId: 'first', schoolId: 'pu', token: 'signed-first', tool: 'propose_personal_event',
  destination: '個人行事曆', args: { title: '資料庫練習', date: '2026-12-12', startTime: '19:00', endTime: '19:30', allDay: false },
};
const second: V2Card = { ...first, mutationId: 'second', token: 'signed-second', args: { ...first.args, title: '專題進度', startTime: '20:00', endTime: '20:30' } };
const turns: V2Turn[] = [{ question: '核對資料並安排作業', reply: {
  answer: '請查看這次任務', steps: [], cards: [first, second], taskPlan: { version: 1, steps: [
    { id: 'announcements', label: '查校園公告', serviceId: 'announcements', dependsOn: [], status: 'completed', summary: '已讀取公告', href: '/announcements?schoolId=pu' },
    { id: 'calendar', label: '安排準備時段', serviceId: 'calendar', dependsOn: [], status: 'ready', summary: '兩筆待確認的行程', cardIds: ['first', 'second'] },
  ] },
} }];
const confirm = vi.fn(), cancel = vi.fn(), reconcile = vi.fn(), retry = vi.fn();

function Fixture({ states = {}, bounded = true, entries = turns, scopeId = 'conversation-one' }: {
  states?: V2ActionStates; bounded?: boolean; entries?: V2Turn[]; scopeId?: string;
}) {
  return <div data-testid="outer"><div data-testid="workspace" data-assistant-scroll-root={bounded ? '' : undefined}>
    <AssistantConversationLayout turns={entries} states={states} navigation={{
      activeId: scopeId, items: [], blockedReason: '', onSelect: () => {}, onCreate: () => {},
    }}>
      {entries.map((turn, index) => <article key={index} data-assistant-turn-index={index} tabIndex={-1}>
        <h2>{turn.question}</h2>
        <AssistantTaskPlan plan={turn.reply.taskPlan} cards={turn.reply.cards} states={states} onRetry={retry} />
        <AssistantCardStack cards={turn.reply.cards} states={states} pending={false}
          onConfirm={confirm} onCancel={cancel} onReconcile={reconcile} />
      </article>)}
    </AssistantConversationLayout>
  </div></div>;
}
const tasks = () => within(screen.getByRole('navigation', { name: '本次任務' }));
beforeEach(() => {
  vi.clearAllMocks();
  Element.prototype.scrollIntoView = vi.fn();
});
afterEach(() => vi.restoreAllMocks());

it('shows read steps and individual action cards, then focuses only the requested second card', () => {
  render(<Fixture />);
  expect(tasks().getByRole('button', { name: '查校園公告，已完成' })).toBeTruthy();
  const target = screen.getAllByRole('article', { name: '行程確認卡' })[1];
  const button = tasks().getByRole('button', { name: '專題進度，待確認' });
  fireEvent.click(button);
  expect(document.activeElement).toBe(target);
  expect(button.getAttribute('aria-current')).toBe('true');
  expect(confirm).not.toHaveBeenCalled();
  expect(cancel).not.toHaveBeenCalled();
  expect(reconcile).not.toHaveBeenCalled();
  expect(retry).not.toHaveBeenCalled();
});

it('moves only the actual workspace scroller and leaves its surrounding page in place', () => {
  render(<Fixture />);
  const scroller = screen.getByTestId('workspace');
  const outer = screen.getByTestId('outer');
  const target = screen.getAllByRole('article', { name: '行程確認卡' })[1];
  Object.defineProperties(scroller, {
    clientHeight: { configurable: true, value: 400 }, scrollHeight: { configurable: true, value: 2000 },
    clientTop: { configurable: true, value: 2 },
  });
  scroller.scrollTop = 200;
  outer.scrollTop = 75;
  vi.spyOn(scroller, 'getBoundingClientRect').mockReturnValue({ top: 100 } as DOMRect);
  vi.spyOn(target, 'getBoundingClientRect').mockReturnValue({ top: 900 } as DOMRect);
  fireEvent.click(tasks().getByRole('button', { name: '專題進度，待確認' }));
  expect(scroller.scrollTop).toBe(982);
  expect(outer.scrollTop).toBe(75);
  expect(Element.prototype.scrollIntoView).not.toHaveBeenCalled();
});

it('focuses the read-only step without opening its source or executing a retry', () => {
  render(<Fixture />);
  fireEvent.click(tasks().getByRole('button', { name: '查校園公告，已完成' }));
  expect(document.activeElement?.getAttribute('data-assistant-task-step-index')).toBe('0');
  expect(document.activeElement?.textContent).toContain('查校園公告');
  expect(document.activeElement?.textContent).not.toContain('安排準備時段');
  expect(retry).not.toHaveBeenCalled();
});

it('uses the document fallback only outside a bounded workspace', () => {
  render(<Fixture bounded={false} />);
  const target = screen.getAllByRole('article', { name: '行程確認卡' })[1];
  fireEvent.click(tasks().getByRole('button', { name: '專題進度，待確認' }));
  expect(Element.prototype.scrollIntoView).toHaveBeenCalledExactlyOnceWith({ block: 'nearest', behavior: 'auto' });
  expect(vi.mocked(Element.prototype.scrollIntoView).mock.instances[0]).toBe(target);
  expect(document.activeElement).toBe(target);
});

it('keeps unknown and stopped card statuses consistent with their task rather than showing success', () => {
  render(<Fixture states={{ first: { status: 'unknown', message: '原操作尚未回覆' }, second: { status: 'cancelled' } }} />);
  expect(tasks().getByRole('button', { name: '安排準備時段，待核對' })).toBeTruthy();
  expect(tasks().getByRole('button', { name: '資料庫練習，待核對' })).toBeTruthy();
  expect(tasks().getByRole('button', { name: '專題進度，已停止' })).toBeTruthy();
  expect(tasks().queryByRole('button', { name: /安排準備時段，已完成/ })).toBeNull();
});

it('includes a read-only conversation and removes the panel when the current conversation has no tasks', () => {
  const readOnly = [{ ...turns[0], reply: { ...turns[0].reply, cards: [], taskPlan: {
    version: 1 as const, steps: [turns[0].reply.taskPlan!.steps[0]],
  } } }];
  const view = render(<Fixture entries={readOnly} />);
  expect(tasks().getAllByRole('button')).toHaveLength(1);
  view.rerender(<Fixture entries={[{ question: '新的對話', reply: { answer: '你好', steps: [], cards: [] } }]} />);
  expect(screen.queryByRole('navigation', { name: '本次任務' })).toBeNull();
  expect(screen.queryByText('查校園公告')).toBeNull();
});

it('does not turn an unsupported tool into an enabled confirmation when navigating to it', () => {
  const entries = [{ question: '任務', reply: { answer: '目前無法處理', steps: [], cards: [{ ...first, tool: 'unreviewed_tool' }] } }];
  render(<Fixture entries={entries} />);
  fireEvent.click(tasks().getByRole('button', { name: '無法確認的任務，尚未完成' }));
  expect(document.activeElement).toBe(screen.getByRole('article', { name: '無法確認的任務' }));
  expect(confirm).not.toHaveBeenCalled();
  expect(screen.queryByRole('button', { name: '確認' })).toBeNull();
});

it('invalidates a selected position when the mounted conversation or turn identity changes', () => {
  const view = render(<Fixture />);
  fireEvent.click(tasks().getByRole('button', { name: '專題進度，待確認' }));
  expect(tasks().getByRole('button', { name: '專題進度，待確認' }).getAttribute('aria-current')).toBe('true');
  view.rerender(<Fixture scopeId="conversation-two" />);
  expect(tasks().getByRole('button', { name: '專題進度，待確認' }).hasAttribute('aria-current')).toBe(false);
  fireEvent.click(tasks().getByRole('button', { name: '專題進度，待確認' }));
  view.rerender(<Fixture scopeId="conversation-two" entries={[{ ...turns[0] }]} />);
  expect(tasks().getByRole('button', { name: '專題進度，待確認' }).hasAttribute('aria-current')).toBe(false);
});
