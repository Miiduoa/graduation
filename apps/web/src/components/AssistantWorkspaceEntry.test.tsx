import { fireEvent, render, screen, within } from '@testing-library/react';
import { useState, type ReactNode } from 'react';
import { beforeEach, expect, it, vi } from 'vitest';
import { ASSISTANT_ROLE_BRIEFING_PROMPT } from '@campus/shared/src/assistantRoleBriefing';
import { getAssistantRoleWorkflow } from '@campus/shared/src/assistantRoleWorkflows';
import { AssistantWorkspaceEntry, studentStarters } from './AssistantWorkspaceEntry';
import type { AssistantWorkspace } from './AssistantWorkspaceContext';
import {
  TodayAssistantContext,
  type TodayAssistantSignals,
} from '@/components/today/todayAssistantContext';

const state = vi.hoisted(() => ({ signedIn: true }));

vi.mock('./AuthGuard', () => ({
  useAuth: () => ({
    user: state.signedIn ? { uid: 'student' } : null,
    loading: false,
    error: null,
  }),
}));
vi.mock('@/features/nuni/Session', () => ({ useNuniSession: () => ({ session: null }) }));
vi.mock('@/lib/useCampusBrowseContext', () => ({
  useCampusBrowseContext: () => ({
    status: 'ready',
    schoolId: 'pu',
    schoolName: 'PU',
    schoolSearch: '?campus=pu',
  }),
}));
vi.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams('campus=pu') }));

beforeEach(() => {
  state.signedIn = true;
});

function Harness({
  signals = null,
  paused = false,
  openWorkspace,
  children,
}: {
  signals?: TodayAssistantSignals | null;
  paused?: boolean;
  openWorkspace: () => void;
  children?: ReactNode;
}) {
  const [draft, setDraft] = useState('');
  const workspace: AssistantWorkspace = {
    open: false,
    hasStarted: false,
    paused,
    draft,
    setDraft,
    openWorkspace,
    requestEntry: () => false,
    minimize: () => {},
    scopeKey: 'test',
    identityKey: 'test',
    guest: !state.signedIn,
  };
  return (
    <TodayAssistantContext.Provider value={signals}>
      {children}
      <AssistantWorkspaceEntry workspace={workspace} />
    </TodayAssistantContext.Provider>
  );
}

const field = () => screen.getByLabelText('想完成的事') as HTMLTextAreaElement;

it('sends with Enter, keeps Shift+Enter for a new line and never sends while an IME is composing', () => {
  const open = vi.fn();
  render(<Harness openWorkspace={open} />);
  fireEvent.change(field(), { target: { value: '下一堂課在哪' } });
  fireEvent.keyDown(field(), { key: 'Enter', shiftKey: true });
  expect(open).not.toHaveBeenCalled();
  fireEvent.compositionStart(field());
  fireEvent.keyDown(field(), { key: 'Enter', isComposing: true });
  fireEvent.keyDown(field(), { key: 'Enter', keyCode: 229 });
  expect(open).not.toHaveBeenCalled();
  fireEvent.compositionEnd(field());
  fireEvent.keyDown(field(), { key: 'Enter' });
  expect(open).toHaveBeenCalledOnce();
});

it('focuses the composer with / unless the person is already typing somewhere', () => {
  render(
    <Harness openWorkspace={vi.fn()}>
      <input aria-label="其他欄位" />
    </Harness>,
  );
  expect(field().getAttribute('aria-keyshortcuts')).toBe('/');
  fireEvent.keyDown(document.body, { key: '/' });
  expect(document.activeElement).toBe(field());

  const other = screen.getByRole('textbox', { name: '其他欄位' });
  other.focus();
  fireEvent.keyDown(other, { key: '/' });
  expect(document.activeElement).toBe(other);

  other.blur();
  fireEvent.keyDown(document.body, { key: '/', metaKey: true });
  expect(document.activeElement).not.toBe(field());
});

it('prefills a starter without sending it', () => {
  const open = vi.fn();
  render(<Harness openWorkspace={open} />);
  const starters = screen.getByRole('group', { name: '可以從這些事情開始' });
  fireEvent.click(within(starters).getByRole('button', { name: ASSISTANT_ROLE_BRIEFING_PROMPT }));
  expect(field().value).toBe(ASSISTANT_ROLE_BRIEFING_PROMPT);
  expect(document.activeElement).toBe(field());
  expect(open).not.toHaveBeenCalled();
  expect(screen.queryByRole('group', { name: '可以從這些事情開始' })).toBeNull();
  // The starters step aside but keep their space, so the page below does not move.
  expect(starters.isConnected).toBe(true);
  expect(starters.hasAttribute('inert')).toBe(true);
});

it('offers starters that fit what Today already knows', () => {
  render(
    <Harness openWorkspace={vi.fn()} signals={{ hour: 12, hasClassAhead: true, hasWork: true }} />,
  );
  const names = within(screen.getByRole('group', { name: '可以從這些事情開始' }))
    .getAllByRole('button')
    .map((button) => button.textContent);
  expect(names).toEqual([
    ASSISTANT_ROLE_BRIEFING_PROMPT,
    '下一堂課在哪，幾點',
    '這禮拜有什麼要交的',
    '中午吃什麼',
  ]);
});

it('chooses evening and empty-day starters from the student workflow only', () => {
  const suggestions = getAssistantRoleWorkflow('student').suggestions;
  expect(studentStarters(suggestions, { hour: 20, hasClassAhead: false, hasWork: true })).toEqual([
    ASSISTANT_ROLE_BRIEFING_PROMPT,
    '這禮拜有什麼要交的',
    '幫我排今晚寫作業',
  ]);
  const quiet = studentStarters(suggestions, { hour: 8, hasClassAhead: false, hasWork: false });
  expect(quiet).toHaveLength(3);
  expect(quiet[0]).toBe(ASSISTANT_ROLE_BRIEFING_PROMPT);
  for (const text of quiet) expect(suggestions).toContain(text);
  expect(studentStarters(suggestions, null)).toEqual(suggestions.slice(0, 3));
});

it('lets a guest ask without a standing line about signing in', () => {
  state.signedIn = false;
  render(<Harness openWorkspace={vi.fn()} />);
  expect(screen.queryByText('不用登入，校園的事直接問')).toBeNull();
  expect(field().placeholder).toBe('例如：100 元以內吃什麼？');
  const names = within(screen.getByRole('group', { name: '可以從這些事情開始' }))
    .getAllByRole('button')
    .map((button) => button.textContent);
  expect(names).toEqual(['現在哪裡有東西吃', '圖書館怎麼走', '下一班公車', '今天有什麼課']);
});

it('holds the composer and starters while sign-in and campus are confirmed', () => {
  const open = vi.fn();
  render(<Harness openWorkspace={open} paused />);
  expect(field().disabled).toBe(true);
  expect(screen.getByRole('status').textContent).toBe('正在確認登入與校園…');
  expect(screen.queryByRole('group', { name: '可以從這些事情開始' })).toBeNull();
  fireEvent.keyDown(document.body, { key: '/' });
  expect(document.activeElement).not.toBe(field());
});

it.each([true, false])('keeps the composer usable without a standing introduction (signedIn=%s)', (signedIn) => {
  state.signedIn = signedIn;
  const open = vi.fn();
  render(<Harness openWorkspace={open} />);

  expect(screen.queryByText(/問校園助理「圖書館怎麼走/)).toBeNull();
  expect(screen.queryByText(/用一句話問校園 AI 助理/)).toBeNull();
  expect(screen.getByRole('heading', { name: '問 nuni' })).toBeTruthy();
  expect(field().disabled).toBe(false);
  const starters = screen.getByRole('group', { name: '可以從這些事情開始' });
  expect(within(starters).getAllByRole('button').length).toBeGreaterThan(0);
  expect(screen.queryByRole('button', { name: '開啟助理' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '送出' }));
  expect(open).toHaveBeenCalledOnce();
});

it.each([
  [true, { send: true }],
  [false, { asked: true }],
])('asks a typed question on submit instead of only carrying it (signedIn=%s)', (signedIn, expected) => {
  state.signedIn = signedIn;
  const open = vi.fn();
  render(<Harness openWorkspace={open} />);
  fireEvent.change(field(), { target: { value: '今天學餐有什麼' } });
  fireEvent.click(screen.getByRole('button', { name: '送出' }));
  expect(open).toHaveBeenCalledWith(expect.objectContaining(expected));
});
