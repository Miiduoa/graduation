import { act, fireEvent, render, screen } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  AssistantWorkspaceContext,
  type AssistantWorkspace,
} from '@/components/AssistantWorkspaceContext';
import { AssistantThread } from './AssistantThread';

vi.mock('@/components/VoiceDictationButton', () => ({ VoiceDictationButton: () => null }));
vi.mock('@/components/SpokenReply', () => ({ SpokenReply: () => null }));
const noop = () => {};
const ask = vi.fn();
const first = { question: '原本的問題', reply: { answer: '原本的回答', steps: [], cards: [] } };
const second = { question: '下一個問題', reply: { answer: '下一個回答', steps: [], cards: [] } };
const props: ComponentProps<typeof AssistantThread> = {
  inline: true,
  schoolId: 'pu',
  ready: true,
  fallback: false,
  consent: true,
  onConsent: noop,
  question: '尚未送出的草稿',
  onQuestion: noop,
  turns: [first],
  states: {},
  pending: false,
  asking: false,
  onStopAsk: noop,
  error: '',
  recoverableQuestion: '',
  onRecoverQuestion: noop,
  onAsk: ask,
  onConfirm: noop,
  onCancel: noop,
};
const context: AssistantWorkspace = {
  open: true,
  hasStarted: true,
  paused: false,
  draft: '',
  setDraft: noop,
  openWorkspace: noop,
  requestEntry: () => true,
  minimize: noop,
  scopeKey: 'same-account-and-school',
  identityKey: 'same-identity',
};
function Fixture({
  presentation = 'workspace',
  turns = [first],
  pending = false,
}: {
  presentation?: 'workspace' | 'companion';
  turns?: typeof props.turns;
  pending?: boolean;
}) {
  return (
    <AssistantWorkspaceContext.Provider value={{ ...context, presentation }}>
      <div data-assistant-scroll-root tabIndex={0} aria-label="助理工作內容">
        <AssistantThread {...props} turns={turns} pending={pending} />
      </div>
    </AssistantWorkspaceContext.Provider>
  );
}
function area(node: HTMLElement) {
  let height = 1600;
  let top = 0;
  Object.defineProperties(node, {
    clientHeight: { configurable: true, get: () => 400 },
    scrollHeight: { configurable: true, get: () => height },
    scrollTop: {
      configurable: true,
      get: () => top,
      set: (next: number) => {
        top = Math.max(0, Math.min(height - 400, next));
      },
    },
  });
  return {
    node,
    bottom: () => height - 400,
    move(value: number) {
      node.scrollTop = value;
      fireEvent.scroll(node);
    },
    grow() {
      height += 400;
    },
  };
}
beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn();
  ask.mockClear();
});
afterEach(() => vi.restoreAllMocks());

it('keeps the primary reading position while new replies arrive and jumps within the real workspace', () => {
  const view = render(<Fixture />);
  const root = area(screen.getByLabelText('助理工作內容'));
  const log = screen.getByRole('log', { name: '對話紀錄' });
  root.move(150);
  root.grow();
  view.rerender(<Fixture turns={[first, second]} />);
  expect(root.node.scrollTop).toBe(150);
  expect(log.scrollTop).toBe(0);
  expect(log.hasAttribute('tabindex')).toBe(false);
  fireEvent.click(screen.getByRole('button', { name: '回到最新回覆' }));
  expect(root.node.scrollTop).toBe(root.bottom());
  expect(document.activeElement).toBe(root.node);
  expect(Element.prototype.scrollIntoView).not.toHaveBeenCalled();
  expect(ask).not.toHaveBeenCalled();
});

it('follows the latest response in the workspace and ignores surrounding page scroll', () => {
  const view = render(<Fixture />);
  const root = area(screen.getByLabelText('助理工作內容'));
  root.move(root.bottom());
  fireEvent.scroll(window);
  root.grow();
  view.rerender(<Fixture turns={[first, second]} />);
  expect(root.node.scrollTop).toBe(root.bottom());
  expect(screen.queryByRole('button', { name: '回到最新回覆' })).toBeNull();
  expect(Element.prototype.scrollIntoView).not.toHaveBeenCalled();
});

it('changes only the scroll owner when the same conversation switches presentation', () => {
  const view = render(<Fixture presentation="companion" />);
  const root = area(screen.getByLabelText('助理工作內容'));
  const log = area(screen.getByRole('log', { name: '對話紀錄' }));
  const composer = screen.getByRole('textbox', { name: '問題' });
  log.move(log.bottom());
  view.rerender(<Fixture />);
  expect(screen.getByRole('textbox', { name: '問題' })).toBe(composer);
  expect((composer as HTMLTextAreaElement).value).toBe('尚未送出的草稿');
  expect(root.node.scrollTop).toBe(root.bottom());
  // The old scroller no longer controls whether new replies are followed.
  log.move(80);
  root.grow();
  view.rerender(<Fixture turns={[first, second]} />);
  expect(root.node.scrollTop).toBe(root.bottom());
  root.move(80);
  view.rerender(<Fixture presentation="companion" turns={[first, second]} />);
  act(() => log.node.focus());
  expect(log.node.tabIndex).toBe(0);
  expect(screen.getByRole('textbox', { name: '問題' })).toBe(composer);
  expect(ask).not.toHaveBeenCalled();
});

it('offers editable examples in the primary empty state without sending on entry', () => {
  render(<Fixture turns={[]} />);
  expect(screen.getByRole('heading', { name: '今天想處理什麼？' })).toBeTruthy();
  expect(screen.getByRole('checkbox').getAttribute('aria-describedby')).toBeTruthy();
  expect(screen.getByRole('log', { name: '對話紀錄' }).hasAttribute('tabindex')).toBe(false);
  expect(ask).not.toHaveBeenCalled();
});

it('offers a consent-free daily briefing once in the primary workspace without auto-sending', () => {
  const onQuestion = vi.fn();
  render(
    <AssistantWorkspaceContext.Provider value={{ ...context, presentation: 'workspace' }}>
      <div data-assistant-scroll-root>
        <AssistantThread
          {...props}
          ready={false}
          consent={false}
          question=""
          onQuestion={onQuestion}
          turns={[]}
        />
      </div>
    </AssistantWorkspaceContext.Provider>,
  );
  fireEvent.click(screen.getByRole('button', { name: '整理今天的工作' }));
  expect(onQuestion).toHaveBeenCalledExactlyOnceWith('整理今天的工作');
  expect((screen.getByRole('checkbox') as HTMLInputElement).checked).toBe(false);
  expect(ask).not.toHaveBeenCalled();
});
