import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import {
  useContext,
  useEffect,
  useLayoutEffect,
  useState,
  type Dispatch,
  type SetStateAction,
} from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AssistantWorkContext } from '@campus/shared/src/assistantRoleWorkflows';
import type { AgentInsightRecord } from '@campus/shared/src/agentInsights';
import { createAgentMind } from '@campus/shared/src/agentMind';
import { todayAgentFollowupStorageKey } from '@/lib/todayAgentFollowups';
import {
  AgentPerceptionContext,
  type AgentPerceptionValue,
} from './agentPerception/AgentPerceptionContext';
import { AssistantWorkspaceProvider } from './AssistantWorkspaceProvider';
import { AssistantWorkspaceEntry } from './AssistantWorkspaceEntry';
import {
  ASSISTANT_WORKSPACE_ID,
  AssistantWorkspacePageHostContext,
  useOptionalAssistantWorkspace,
  type AssistantWorkspace,
  type AssistantConversationOpenResult,
} from './AssistantWorkspaceContext';

const state = vi.hoisted(() => ({
  uid: 'school-user' as string | null,
  accountId: 'platform-user',
  context: 'context-a' as string | null,
  authLoading: false,
  authError: false,
  nuniLoading: false,
  nuniError: false,
  pendingLogout: false,
  schoolId: 'pu' as string | null,
  campusStatus: 'ready',
  enabled: true,
  pathname: '/',
  search: 'campus=pu',
  mounts: 0,
  unmounts: 0,
  pageMounts: 0,
  pageUnmounts: 0,
  voiceStops: 0,
  playbackStops: 0,
  resolveReplies: [] as ((reply: string) => void)[],
  draftSetters: [] as Dispatch<SetStateAction<string>>[],
  workspace: null as AssistantWorkspace | null,
  conversationRequests: [] as string[],
  conversationResult: { ok: true } as AssistantConversationOpenResult,
}));

vi.mock('./AuthGuard', () => ({
  useAuth: () => ({
    user: state.uid ? { uid: state.uid } : null,
    loading: state.authLoading,
    error: state.authError ? new Error('identity unavailable') : null,
  }),
}));
vi.mock('@/features/nuni/Session', () => ({
  useNuniSession: () => ({
    session: state.context ? { context: state.context, platformAccountId: state.accountId } : null,
    loading: state.nuniLoading,
    error: state.nuniError ? 'SESSION_UNAVAILABLE' : '',
    pendingLogout: state.pendingLogout,
  }),
}));
vi.mock('@/lib/useCampusBrowseContext', () => ({
  useCampusBrowseContext: () => ({
    status: state.campusStatus,
    schoolId: state.schoolId,
    schoolName: state.schoolId === 'pu' ? '靜宜大學' : '其他校園',
    schoolSearch: '?campus=' + state.schoolId,
  }),
}));
vi.mock('./AssistantEnabledProvider', () => ({ useAssistantEnabled: () => state.enabled }));
vi.mock('next/navigation', () => ({
  usePathname: () => state.pathname,
  useSearchParams: () => new URLSearchParams(state.search),
}));
vi.mock('./TodayCampusEntry', async () => {
  const React = await import('react');
  const { useAssistantConversationHandoff } = await import('./AssistantWorkspaceContext');
  return {
    TodayCampusEntry: ({
      active,
      paused,
      focusRequest,
      quietFocus,
      inlineDraft,
      preferredWorkContext,
      onNavigate,
      sendRequest,
    }: {
      active: boolean;
      paused: boolean;
      focusRequest: number;
      sendRequest?: number;
      quietFocus?: boolean;
      inlineDraft: { text: string; setText: Dispatch<SetStateAction<string>> };
      preferredWorkContext?: AssistantWorkContext;
      onNavigate: (href: string) => void;
    }) => {
      useAssistantConversationHandoff((id) => {
        state.conversationRequests.push(id);
        return state.conversationResult;
      });
      const [reply, setReply] = React.useState('');
      const [listening, setListening] = React.useState(false);
      const [speaking, setSpeaking] = React.useState(false);
      const field = React.useRef<HTMLInputElement>(null);
      React.useEffect(() => {
        state.mounts++;
        return () => {
          state.unmounts++;
        };
      }, []);
      React.useEffect(() => {
        state.draftSetters.push(inlineDraft.setText);
      }, [inlineDraft.setText]);
      React.useEffect(() => {
        if (active && focusRequest) field.current?.focus();
      }, [active, focusRequest]);
      return (
        <div>
          <input
            ref={field}
            aria-label="助理輸入"
            data-quiet-focus={quietFocus ? 'true' : 'false'}
            disabled={paused}
            value={inlineDraft.text}
            onChange={(event) => inlineDraft.setText(event.target.value)}
          />
          <p>{preferredWorkContext || 'student'}</p>
          <p data-testid="send-request">{sendRequest ?? 0}</p>
          <p>{reply}</p>
          <button
            type="button"
            onClick={() => {
              setReply('查詢中');
              void new Promise<string>((resolve) => state.resolveReplies.push(resolve)).then(
                setReply,
              );
            }}
          >
            開始模擬查詢
          </button>
          <button type="button" onClick={() => onNavigate('/map?campus=pu')}>
            前往地圖
          </button>
          <button
            type="button"
            data-voice-input
            aria-pressed={listening}
            onClick={() => {
              if (listening) state.voiceStops++;
              setListening(!listening);
            }}
          >
            語音聽寫
          </button>
          <button
            type="button"
            data-voice-playback
            aria-pressed={speaking}
            onClick={() => {
              if (speaking) state.playbackStops++;
              setSpeaking(!speaking);
            }}
          >
            朗讀回覆
          </button>
        </div>
      );
    },
  };
});

function Page({ showOriginal = true }: { showOriginal?: boolean }) {
  const workspace = useOptionalAssistantWorkspace();
  useLayoutEffect(() => {
    state.workspace = workspace;
  }, [workspace]);
  const [edited, setEdited] = useState('');
  useEffect(() => {
    state.pageMounts++;
    return () => {
      state.pageUnmounts++;
    };
  }, []);
  if (!workspace) return <p>沒有工作區</p>;
  return (
    <>
      {showOriginal && (
        <button type="button" onClick={() => workspace.openWorkspace()}>
          開啟助理
        </button>
      )}
      <button
        type="button"
        data-assistant-workspace-trigger
        onClick={() => workspace.openWorkspace()}
      >
        頁首助理
      </button>
      <button type="button" onClick={() => workspace.openWorkspace({ workContext: 'teacher' })}>
        授課助理
      </button>
      <input
        aria-label="入口草稿"
        disabled={workspace.paused}
        value={workspace.draft}
        onChange={(event) => workspace.setDraft(event.target.value)}
      />
      <input
        aria-label="頁面編輯"
        value={edited}
        onChange={(event) => setEdited(event.target.value)}
      />
    </>
  );
}

function tree(showOriginal = true) {
  return (
    <AssistantWorkspaceProvider>
      <Page showOriginal={showOriginal} />
    </AssistantWorkspaceProvider>
  );
}

function WorkspaceStage() {
  const registerHost = useContext(AssistantWorkspacePageHostContext);
  return <div ref={registerHost} data-testid="workspace-stage" />;
}

function workspaceTree() {
  return (
    <AssistantWorkspaceProvider>
      <Page />
      {state.pathname === '/ai-assistant' && <WorkspaceStage />}
    </AssistantWorkspaceProvider>
  );
}

// Next commits navigation with History during the layout phase. It does not
// emit hashchange before parent passive effects inspect the new pathname.
function NextLocationCommit({ href }: { href: string }) {
  useLayoutEffect(() => {
    window.history.replaceState({}, '', href);
  }, [href]);
  return <Page />;
}

function nextTree(href: string) {
  return (
    <AssistantWorkspaceProvider>
      <NextLocationCommit href={href} />
    </AssistantWorkspaceProvider>
  );
}

async function openWorkspace(label = '開啟助理') {
  const trigger = screen.getByRole('button', { name: label });
  trigger.focus();
  fireEvent.click(trigger);
  return screen.findByRole('textbox', { name: '助理輸入' });
}

beforeEach(() => {
  Object.assign(state, {
    uid: 'school-user',
    accountId: 'platform-user',
    context: 'context-a',
    authLoading: false,
    authError: false,
    nuniLoading: false,
    nuniError: false,
    pendingLogout: false,
    schoolId: 'pu',
    campusStatus: 'ready',
    enabled: true,
    pathname: '/',
    search: 'campus=pu',
    mounts: 0,
    unmounts: 0,
    pageMounts: 0,
    pageUnmounts: 0,
    voiceStops: 0,
    playbackStops: 0,
    resolveReplies: [],
    draftSetters: [],
    workspace: null,
    conversationRequests: [],
    conversationResult: { ok: true },
  });
  window.history.replaceState({}, '', '/?campus=pu');
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it('can be read outside the app provider without creating a second conversation', () => {
  render(<Page />);
  expect(screen.getByText('沒有工作區')).toBeTruthy();
  expect(state.mounts).toBe(0);
});

it('resumes the exact registered conversation and leaves the workspace closed when its operation blocks switching', async () => {
  render(tree());
  await openWorkspace();
  fireEvent.click(screen.getByRole('button', { name: '收合' }));
  let result: AssistantConversationOpenResult | undefined;
  act(() => { result = state.workspace!.openConversation!('notified-conversation'); });
  expect(result).toEqual({ ok: true });
  expect(state.conversationRequests).toEqual(['notified-conversation']);
  expect(state.workspace!.open).toBe(true);

  fireEvent.click(screen.getByRole('button', { name: '收合' }));
  state.conversationResult = { ok: false, message: '請先核對目前操作的結果，再切換對話。' };
  act(() => { result = state.workspace!.openConversation!('another-conversation'); });
  expect(result).toEqual(state.conversationResult);
  expect(state.workspace!.open).toBe(false);
});

it('rejects a notification resume while identity is paused and rejects callbacks from a previous account or campus', async () => {
  const view = render(tree());
  await openWorkspace();
  const previous = state.workspace!.openConversation!;
  state.nuniLoading = true;
  view.rerender(tree());
  expect(previous('old-conversation').ok).toBe(false);
  expect(state.workspace!.openConversation!('old-conversation').ok).toBe(false);
  expect(state.conversationRequests).toEqual([]);

  state.nuniLoading = false;
  state.accountId = 'another-account';
  state.context = 'another-context';
  view.rerender(tree());
  expect(previous('old-conversation').ok).toBe(false);
  expect(state.workspace!.openConversation!('old-conversation').ok).toBe(false);
  expect(state.conversationRequests).toEqual([]);
  expect(state.workspace!.open).toBe(false);
});

it('reports a missing conversation after a new page mount without starting an unrelated engine', () => {
  render(tree());
  const result = state.workspace!.openConversation!('previous-page-conversation');
  expect(result.ok).toBe(false);
  if (!result.ok) expect(result.message).toContain('原對話已不在這個分頁');
  expect(state.workspace!.open).toBe(false);
  expect(state.mounts).toBe(0);
});

it('keeps a pending question handoff on its original conversation until the person resolves it', async () => {
  render(tree());
  const field = await openWorkspace();
  fireEvent.change(field, { target: { value: '原本尚未送出的草稿' } });
  const previous = state.workspace!.openConversation!;
  act(() => { state.workspace!.requestEntry({ prompt: '其他服務帶進來的問題', schoolId: 'pu' }); });
  expect(screen.getByRole('region', { name: '帶入新的問題' })).toBeTruthy();
  const result = previous('notified-conversation');
  expect(result).toEqual({ ok: false, message: '請先處理待帶入的問題，再開啟其他對話。' });
  expect(state.conversationRequests).toEqual([]);
  expect(field).toHaveProperty('value', '原本尚未送出的草稿');
  expect(screen.getByText('其他服務帶進來的問題')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '保留目前任務' }));
  act(() => { state.workspace!.openConversation!('notified-conversation'); });
  expect(state.conversationRequests).toEqual(['notified-conversation']);
});

it('loads one nonmodal workspace on demand and shares the entry draft without submitting it', async () => {
  render(tree());
  expect(document.getElementById(ASSISTANT_WORKSPACE_ID)).toBeNull();
  fireEvent.change(screen.getByRole('textbox', { name: '入口草稿' }), {
    target: { value: '明天的課在哪？' },
  });
  const field = await openWorkspace();
  expect((field as HTMLInputElement).value).toBe('明天的課在哪？');
  await waitFor(() => expect(document.activeElement).toBe(field));
  expect(screen.getByRole('region', { name: 'nuni 對話' }).getAttribute('aria-modal')).toBeNull();
  expect(state.resolveReplies).toHaveLength(0);
  expect(state.mounts).toBe(1);
  fireEvent.change(field, { target: { value: '幫我找圖書館' } });
  expect((screen.getByRole('textbox', { name: '入口草稿' }) as HTMLInputElement).value).toBe(
    '幫我找圖書館',
  );
});

it.each([
  { audience: 'signed-in', opened: true },
  { audience: 'signed-in', opened: false },
  { audience: 'guest', opened: true },
  { audience: 'guest', opened: false },
])(
  'keeps an unsent $audience draft through the first campus selection, opened=$opened',
  async ({ audience, opened }) => {
    if (audience === 'guest') {
      state.uid = null;
      state.context = null;
    }
    state.schoolId = null;
    state.campusStatus = 'unselected';
    state.search = 'campus=all';
    window.history.replaceState({}, '', '/?campus=all');
    const view = render(tree());
    fireEvent.change(screen.getByRole('textbox', { name: '入口草稿' }), {
      target: { value: '請幫我找今天開放的圖書館' },
    });
    if (opened) await openWorkspace();
    const oldDraftSetter = state.workspace!.setDraft;
    const oldScope = state.workspace!.scopeKey;
    const selectionControl = screen.getByRole('textbox', { name: '頁面編輯' });
    selectionControl.focus();
    state.campusStatus = 'loading';
    view.rerender(tree());
    expect(state.workspace!.paused).toBe(true);
    state.campusStatus = 'ready';
    state.schoolId = 'pu';
    state.search = 'schoolId=pu&campus=pu';
    window.history.replaceState({}, '', '/?' + state.search);
    view.rerender(tree());
    expect(state.workspace!.draft).toBe('請幫我找今天開放的圖書館');
    expect(state.workspace!.scopeKey).not.toBe(oldScope);
    expect(state.workspace!.open).toBe(opened);
    expect(state.workspace!.hasStarted).toBe(opened);
    expect(document.activeElement).toBe(selectionControl);
    act(() => oldDraftSetter('前一個未選校工作區的遲來修改'));
    expect(state.workspace!.draft).toBe('請幫我找今天開放的圖書館');
    expect(state.resolveReplies).toHaveLength(0);
    expect(state.mounts).toBe(opened ? 2 : 0);
    expect(state.unmounts).toBe(opened ? 1 : 0);
    if (opened) {
      expect((screen.getByRole('textbox', { name: '助理輸入' }) as HTMLInputElement).value).toBe(
        '請幫我找今天開放的圖書館',
      );
    }
  },
);

it('replaces the unselected engine and rejects its late reply when the first campus is chosen', async () => {
  state.schoolId = null;
  state.campusStatus = 'unselected';
  state.search = 'campus=all';
  const view = render(tree());
  const field = await openWorkspace();
  fireEvent.change(field, { target: { value: '選校後再查詢的問題' } });
  fireEvent.click(screen.getByRole('button', { name: '開始模擬查詢' }));
  state.schoolId = 'pu';
  state.campusStatus = 'ready';
  state.search = 'campus=pu';
  view.rerender(tree());
  await act(async () => state.resolveReplies[0]('尚未選校時的遲來結果'));
  expect(state.workspace!.draft).toBe('選校後再查詢的問題');
  expect(screen.queryByText('尚未選校時的遲來結果')).toBeNull();
  expect(state.mounts).toBe(2);
  expect(state.unmounts).toBe(1);
  expect(state.resolveReplies).toHaveLength(1);
});

it('keeps the selected draft open when the router commits the campus aliases after the preference', async () => {
  state.schoolId = null;
  state.campusStatus = 'unselected';
  state.search = '';
  window.history.replaceState({}, '', '/');
  const view = render(tree());
  const field = await openWorkspace();
  fireEvent.change(field, { target: { value: '選校後繼續的問題' } });
  state.schoolId = 'pu';
  state.campusStatus = 'ready';
  view.rerender(tree());
  expect(state.workspace!.open).toBe(true);
  state.search = 'schoolId=pu&campus=pu&school=PU';
  window.history.replaceState({}, '', '/?' + state.search);
  view.rerender(tree());
  expect(state.workspace!.open).toBe(true);
  expect(state.workspace!.draft).toBe('選校後繼續的問題');
  expect(state.resolveReplies).toHaveLength(0);
});

it('still collapses the retained first-campus draft when selection also navigates to another task', async () => {
  state.schoolId = null;
  state.campusStatus = 'unselected';
  state.search = 'campus=all';
  const view = render(tree());
  const field = await openWorkspace();
  fireEvent.change(field, { target: { value: '稍後繼續的問題' } });
  state.schoolId = 'pu';
  state.campusStatus = 'ready';
  state.pathname = '/map';
  state.search = 'campus=pu';
  view.rerender(tree());
  expect(state.workspace!.draft).toBe('稍後繼續的問題');
  expect(state.workspace!.open).toBe(false);
  expect(state.workspace!.hasStarted).toBe(true);
});

it.each(['account', 'error', 'logout'])(
  'does not carry a first-campus draft across an intervening %s boundary',
  async (boundary) => {
    state.schoolId = null;
    state.campusStatus = 'unselected';
    state.search = 'campus=all';
    const view = render(tree());
    const field = await openWorkspace();
    fireEvent.change(field, { target: { value: '上一個身分尚未送出的問題' } });
    const oldDraftSetter = state.workspace!.setDraft;
    if (boundary === 'account') state.accountId = 'another-account';
    if (boundary === 'error') state.nuniError = true;
    if (boundary === 'logout') state.pendingLogout = true;
    view.rerender(tree());
    state.nuniError = false;
    state.pendingLogout = false;
    state.schoolId = 'pu';
    state.campusStatus = 'ready';
    state.search = 'campus=pu';
    view.rerender(tree());
    act(() => oldDraftSetter('失效身分的遲來修改'));
    expect(state.workspace!.draft).toBe('');
    expect(state.workspace!.open).toBe(false);
    expect(state.workspace!.hasStarted).toBe(false);
  },
);

it('does not revive a scoped draft when switching campuses through the unselected state', async () => {
  const view = render(tree());
  const field = await openWorkspace();
  fireEvent.change(field, { target: { value: '原校園的私人課務草稿' } });
  const oldDraftSetter = state.workspace!.setDraft;
  state.schoolId = null;
  state.campusStatus = 'unselected';
  state.search = 'campus=all';
  view.rerender(tree());
  expect(state.workspace!.draft).toBe('');
  act(() => oldDraftSetter('原校園的遲來內容'));
  state.schoolId = 'another-campus';
  state.campusStatus = 'ready';
  state.search = 'campus=another-campus';
  view.rerender(tree());
  act(() => oldDraftSetter('再次回寫原校園內容'));
  expect(state.workspace!.draft).toBe('');
  expect(state.workspace!.open).toBe(false);
  expect(state.workspace!.hasStarted).toBe(false);
  expect(state.resolveReplies).toHaveLength(0);
});

it('moves one mounted conversation into the main page and back while its read is running', async () => {
  state.pathname = '/classroom';
  state.search = 'campus=pu&tab=assignments';
  const view = render(workspaceTree());
  const field = await openWorkspace();
  const panel = screen.getByRole('region', { name: 'nuni 對話' });
  fireEvent.change(field, { target: { value: '保留這一份草稿' } });
  fireEvent.click(screen.getByRole('button', { name: '開始模擬查詢' }));
  const expand = screen.getByRole('link', { name: '展開對話' });
  expect(expand.getAttribute('href')).toBe('/ai-assistant?campus=pu');

  state.pathname = '/ai-assistant';
  state.search = 'campus=pu';
  view.rerender(workspaceTree());
  await waitFor(() => expect(screen.getByTestId('workspace-stage').contains(panel)).toBe(true));
  expect(panel.getAttribute('data-assistant-presentation')).toBe('workspace');
  expect(state.workspace?.presentation).toBe('workspace');
  expect(screen.getByRole('textbox', { name: '助理輸入' })).toBe(field);
  expect(screen.getByRole('link', { name: '回到剛才頁面' }).getAttribute('href')).toBe(
    '/classroom?campus=pu&tab=assignments',
  );
  expect(state.mounts).toBe(1);
  expect(state.unmounts).toBe(0);

  await act(async () => {
    state.resolveReplies[0]('展開前啟動的查詢已完成');
  });
  expect(screen.getByText('展開前啟動的查詢已完成')).toBeTruthy();
  state.pathname = '/classroom';
  state.search = 'campus=pu&tab=assignments';
  view.rerender(workspaceTree());
  expect(screen.queryByTestId('workspace-stage')).toBeNull();
  expect(panel.isConnected).toBe(true);
  expect(panel.hidden).toBe(true);
  await openWorkspace();
  expect(screen.getByRole('textbox', { name: '助理輸入' })).toBe(field);
  expect(field).toHaveProperty('value', '保留這一份草稿');
  expect(panel.getAttribute('data-assistant-presentation')).toBe('companion');
  expect(screen.getByText('展開前啟動的查詢已完成')).toBeTruthy();
  expect(state.mounts).toBe(1);
  expect(state.unmounts).toBe(0);
});

it('keeps the page presentation during a same-owner pause and clears the old engine on account change', async () => {
  state.pathname = '/ai-assistant';
  const view = render(workspaceTree());
  const field = await screen.findByRole('textbox', { name: '助理輸入' });
  fireEvent.change(field, { target: { value: '原帳號的私人草稿' } });
  const panel = screen.getByRole('region', { name: 'nuni 對話' });
  state.nuniLoading = true;
  view.rerender(workspaceTree());
  expect(state.workspace?.presentation).toBe('workspace');
  expect(screen.getByTestId('workspace-stage').contains(panel)).toBe(true);
  expect(screen.queryByRole('textbox', { name: '助理輸入' })).toBeNull();
  state.nuniLoading = false;
  state.accountId = 'another-platform-user';
  state.context = 'context-b';
  view.rerender(workspaceTree());
  const next = await screen.findByRole('textbox', { name: '助理輸入' });
  expect(next).not.toBe(field);
  expect(next).toHaveProperty('value', '');
  expect(screen.getByRole('link', { name: '回到剛才頁面' }).getAttribute('href')).toBe(
    '/?campus=pu',
  );
  expect(state.unmounts).toBe(1);
});

it('removes the retained portal and engine when the page provider unmounts', async () => {
  state.pathname = '/ai-assistant';
  const view = render(workspaceTree());
  await screen.findByRole('textbox', { name: '助理輸入' });
  const panel = screen.getByRole('region', { name: 'nuni 對話' });
  expect(screen.getByTestId('workspace-stage').contains(panel)).toBe(true);
  view.unmount();
  expect(panel.isConnected).toBe(false);
  expect(document.getElementById(ASSISTANT_WORKSPACE_ID)).toBeNull();
  expect(state.unmounts).toBe(1);
});

it('keeps the running conversation and draft across route and filter changes', async () => {
  const view = render(tree());
  const field = await openWorkspace();
  fireEvent.change(field, { target: { value: '查詢後接著安排時間' } });
  fireEvent.click(screen.getByRole('button', { name: '開始模擬查詢' }));
  state.pathname = '/map';
  view.rerender(tree());
  expect(document.getElementById(ASSISTANT_WORKSPACE_ID)?.hidden).toBe(true);
  expect(state.unmounts).toBe(0);
  await act(async () => state.resolveReplies[0]('已核對課程位置'));
  await openWorkspace('頁首助理');
  expect(screen.getByText('已核對課程位置')).toBeTruthy();
  expect((screen.getByRole('textbox', { name: '助理輸入' }) as HTMLInputElement).value).toBe(
    '查詢後接著安排時間',
  );
  state.search = 'campus=pu&query=圖書館';
  view.rerender(tree());
  expect(document.getElementById(ASSISTANT_WORKSPACE_ID)?.hidden).toBe(true);
  await openWorkspace('頁首助理');
  expect(screen.getByText('已核對課程位置')).toBeTruthy();
  expect(state.mounts).toBe(1);
  expect(state.unmounts).toBe(0);
});

it('collapses and resumes without losing the selected work context or in-flight result', async () => {
  render(tree());
  await openWorkspace('授課助理');
  expect(screen.getByText('teacher')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '開始模擬查詢' }));
  fireEvent.click(screen.getByRole('button', { name: '收合' }));
  expect(document.activeElement).toBe(screen.getByRole('button', { name: '授課助理' }));
  await act(async () => state.resolveReplies[0]('授課概況已讀取'));
  await openWorkspace('頁首助理');
  expect(screen.getByText('授課概況已讀取')).toBeTruthy();
  expect(screen.getByText('teacher')).toBeTruthy();
  expect(state.mounts).toBe(1);
});

describe('identity and authorization boundaries', () => {
  it.each([
    [
      'Firebase account',
      () => {
        state.uid = 'different-user';
      },
    ],
    [
      'platform account',
      () => {
        state.accountId = 'different-platform-user';
      },
    ],
    [
      'session context',
      () => {
        state.context = 'context-b';
      },
    ],
    [
      'campus',
      () => {
        state.schoolId = 'another-campus';
      },
    ],
    [
      'auth error',
      () => {
        state.authError = true;
      },
    ],
    [
      'platform error',
      () => {
        state.nuniError = true;
      },
    ],
    [
      'pending logout',
      () => {
        state.pendingLogout = true;
      },
    ],
    [
      'campus error',
      () => {
        state.campusStatus = 'error';
      },
    ],
    [
      'assistant capability',
      () => {
        state.enabled = false;
      },
    ],
    [
      'logout',
      () => {
        state.uid = null;
        state.context = null;
      },
    ],
  ])(
    'discards old drafts and replies on %s without remounting page editors',
    async (_, changeScope) => {
      const view = render(tree());
      fireEvent.change(screen.getByRole('textbox', { name: '頁面編輯' }), {
        target: { value: '頁面尚未儲存的內容' },
      });
      const field = await openWorkspace();
      fireEvent.change(field, { target: { value: '私人任務草稿' } });
      fireEvent.click(screen.getByRole('button', { name: '開始模擬查詢' }));
      const oldDraftSetter = state.draftSetters.at(-1)!;
      changeScope();
      view.rerender(tree());
      expect(document.getElementById(ASSISTANT_WORKSPACE_ID)).toBeNull();
      expect((screen.getByRole('textbox', { name: '入口草稿' }) as HTMLInputElement).value).toBe(
        '',
      );
      await openWorkspace();
      await act(async () => {
        oldDraftSetter('遲來的私人草稿');
        state.resolveReplies[0]('遲來的私人回覆');
      });
      expect((screen.getByRole('textbox', { name: '助理輸入' }) as HTMLInputElement).value).toBe(
        '',
      );
      expect(screen.queryByText('遲來的私人回覆')).toBeNull();
      expect((screen.getByRole('textbox', { name: '頁面編輯' }) as HTMLInputElement).value).toBe(
        '頁面尚未儲存的內容',
      );
      expect(state.mounts).toBe(2);
      expect(state.unmounts).toBe(1);
      expect(state.pageMounts).toBe(1);
      expect(state.pageUnmounts).toBe(0);
    },
  );
});

it.each(['auth', 'platform', 'campus'])(
  'pauses a same-identity %s refresh without discarding the draft or conversation',
  async (source) => {
    const view = render(tree());
    const field = await openWorkspace();
    fireEvent.change(field, { target: { value: '查核前尚未送出的草稿' } });
    fireEvent.click(screen.getByRole('button', { name: '開始模擬查詢' }));
    await act(async () => state.resolveReplies[0]('已經完成的任務結果'));
    const oldSetter = state.draftSetters.at(-1)!;
    const scope = state.workspace!.scopeKey;
    state.authLoading = source === 'auth';
    state.nuniLoading = source === 'platform';
    state.campusStatus = 'loading';
    state.schoolId = null;
    view.rerender(tree());
    expect(state.workspace!.scopeKey).toBe(scope);
    expect(state.workspace!.paused).toBe(true);
    expect(state.workspace!.draft).toBe('');
    expect(screen.queryByRole('textbox', { name: '助理輸入' })).toBeNull();
    expect(screen.getByRole('status').textContent).toContain('正在確認登入與校園狀態');
    expect((screen.getByRole('textbox', { name: '入口草稿' }) as HTMLInputElement).disabled).toBe(
      true,
    );
    act(() => oldSetter('查核中的遲來修改'));
    expect(state.unmounts).toBe(0);
    const otherField = screen.getByRole('textbox', { name: '頁面編輯' });
    otherField.focus();
    state.authLoading = false;
    state.nuniLoading = false;
    state.campusStatus = 'ready';
    state.schoolId = 'pu';
    view.rerender(tree());
    expect(state.workspace!.scopeKey).toBe(scope);
    expect(state.workspace!.paused).toBe(false);
    expect((screen.getByRole('textbox', { name: '助理輸入' }) as HTMLInputElement).value).toBe(
      '查核前尚未送出的草稿',
    );
    expect(screen.getByText('已經完成的任務結果')).toBeTruthy();
    expect(document.activeElement).toBe(otherField);
    expect(state.mounts).toBe(1);
    expect(state.unmounts).toBe(0);
  },
);

it('discards a paused workspace when refresh confirms a different campus', async () => {
  const view = render(tree());
  const field = await openWorkspace();
  fireEvent.change(field, { target: { value: '原校園的任務草稿' } });
  const scope = state.workspace!.scopeKey;
  state.campusStatus = 'loading';
  state.schoolId = null;
  view.rerender(tree());
  expect(state.workspace!.scopeKey).toBe(scope);
  state.campusStatus = 'ready';
  state.schoolId = 'another-campus';
  view.rerender(tree());
  expect(state.workspace!.scopeKey).not.toBe(scope);
  expect(state.workspace!.draft).toBe('');
  expect(state.unmounts).toBe(1);
});

it('does not open or edit a workspace while identity checking is paused', () => {
  state.nuniLoading = true;
  const view = render(tree());
  fireEvent.click(screen.getByRole('button', { name: '開啟助理' }));
  act(() => state.workspace!.setDraft('尚未確認的內容'));
  expect(state.workspace!.hasStarted).toBe(false);
  expect(state.workspace!.draft).toBe('');
  expect(state.mounts).toBe(0);
  state.nuniLoading = false;
  view.rerender(tree());
  expect(state.workspace!.draft).toBe('');
  expect(state.workspace!.hasStarted).toBe(false);
});

it('preserves a conversation when session objects refresh with the same identity values', async () => {
  const view = render(tree());
  const field = await openWorkspace();
  fireEvent.change(field, { target: { value: '同一個帳號的草稿' } });
  view.rerender(tree());
  expect((screen.getByRole('textbox', { name: '助理輸入' }) as HTMLInputElement).value).toBe(
    '同一個帳號的草稿',
  );
  expect(state.mounts).toBe(1);
  expect(state.unmounts).toBe(0);
});

it('does not revive an old request after switching away and back to the same account', async () => {
  const view = render(tree());
  await openWorkspace();
  fireEvent.click(screen.getByRole('button', { name: '開始模擬查詢' }));
  const oldDraftSetter = state.draftSetters.at(-1)!;
  const oldOpen = state.workspace!.openWorkspace;
  const oldScope = state.workspace!.scopeKey;
  state.accountId = 'another-account';
  view.rerender(tree());
  expect(state.workspace!.scopeKey).not.toBe(oldScope);
  act(() => oldOpen());
  expect(state.workspace!.open).toBe(false);
  state.accountId = 'platform-user';
  view.rerender(tree());
  expect(state.workspace!.scopeKey).not.toBe(oldScope);
  act(() => oldOpen());
  expect(state.workspace!.open).toBe(false);
  const field = await openWorkspace();
  fireEvent.change(field, { target: { value: '回來後新建的草稿' } });
  await act(async () => {
    oldDraftSetter('第一次登入留下的回覆');
    state.resolveReplies[0]('第一次登入留下的回覆');
  });
  expect((screen.getByRole('textbox', { name: '助理輸入' }) as HTMLInputElement).value).toBe(
    '回來後新建的草稿',
  );
  expect(screen.queryByText('第一次登入留下的回覆')).toBeNull();
});

it('uses Escape to collapse, but does not interrupt IME composition', async () => {
  render(tree());
  const field = await openWorkspace();
  fireEvent.keyDown(field, { key: 'Escape', isComposing: true });
  expect(document.getElementById(ASSISTANT_WORKSPACE_ID)?.hidden).toBe(false);
  fireEvent.keyDown(field, { key: 'Escape', keyCode: 229 });
  expect(document.getElementById(ASSISTANT_WORKSPACE_ID)?.hidden).toBe(false);
  fireEvent.keyDown(field, { key: 'Escape' });
  expect(document.getElementById(ASSISTANT_WORKSPACE_ID)?.hidden).toBe(true);
  expect(document.activeElement).toBe(screen.getByRole('button', { name: '開啟助理' }));
});

it('animates only the opening, and is hidden and inert as soon as it collapses', async () => {
  render(tree());
  await openWorkspace();
  const panel = document.getElementById(ASSISTANT_WORKSPACE_ID)!;
  expect(panel.className).toMatch(/wsEntering/);
  expect(panel.hasAttribute('inert')).toBe(false);
  fireEvent.click(screen.getByRole('button', { name: '收合' }));
  expect(panel.hidden).toBe(true);
  expect(panel.hasAttribute('inert')).toBe(true);
  await openWorkspace('頁首助理');
  expect(panel.hidden).toBe(false);
  expect(panel.hasAttribute('inert')).toBe(false);
  expect(panel.className).toMatch(/wsEntering/);
});

it('restores focus to a current page trigger when the original one has unmounted', async () => {
  const view = render(tree());
  await openWorkspace();
  view.rerender(tree(false));
  fireEvent.click(screen.getByRole('button', { name: '收合' }));
  expect(document.activeElement).toBe(screen.getByRole('button', { name: '頁首助理' }));
});

it('stops active dictation and playback on collapse while retaining the conversation', async () => {
  render(tree());
  await openWorkspace();
  fireEvent.click(screen.getByRole('button', { name: '語音聽寫' }));
  fireEvent.click(screen.getByRole('button', { name: '朗讀回覆' }));
  fireEvent.click(screen.getByRole('button', { name: '收合' }));
  expect(state.voiceStops).toBe(1);
  expect(state.playbackStops).toBe(1);
  expect(state.unmounts).toBe(0);
});

it('stops voice controls when a retained conversation becomes paused', async () => {
  const view = render(tree());
  await openWorkspace();
  fireEvent.click(screen.getByRole('button', { name: '語音聽寫' }));
  fireEvent.click(screen.getByRole('button', { name: '朗讀回覆' }));
  state.nuniLoading = true;
  view.rerender(tree());
  expect(state.voiceStops).toBe(1);
  expect(state.playbackStops).toBe(1);
  expect(state.unmounts).toBe(0);
});

it('minimizes result navigation without restoring focus to a previous page control', async () => {
  render(tree());
  await openWorkspace();
  const destination = screen.getByRole('button', { name: '前往地圖' });
  destination.focus();
  fireEvent.click(destination);
  expect(document.getElementById(ASSISTANT_WORKSPACE_ID)?.hidden).toBe(true);
  expect(document.activeElement).not.toBe(screen.getByRole('button', { name: '開啟助理' }));
  expect(state.unmounts).toBe(0);
});

it.each(['#campus-assistant-entry', '#today-voice-entry'])(
  'opens a login return at %s without submitting',
  async (hash) => {
    window.history.replaceState({}, '', '/?campus=pu' + hash);
    render(tree());
    await screen.findByRole('textbox', { name: '助理輸入' });
    expect(state.resolveReplies).toHaveLength(0);
    fireEvent.click(screen.getByRole('button', { name: '收合' }));
    expect(window.location.hash).toBe('');
    expect(document.getElementById(ASSISTANT_WORKSPACE_ID)?.hidden).toBe(true);
  },
);

it('waits for identity checking before opening a login-return fragment', async () => {
  state.nuniLoading = true;
  window.history.replaceState({}, '', '/?campus=pu#campus-assistant-entry');
  const view = render(tree());
  expect(state.mounts).toBe(0);
  expect(state.workspace!.open).toBe(false);
  state.nuniLoading = false;
  view.rerender(tree());
  await screen.findByRole('textbox', { name: '助理輸入' });
  expect(state.resolveReplies).toHaveLength(0);
});

it.each([
  ['#campus-assistant-entry', false],
  ['#today-voice-entry', false],
  ['#campus-assistant-entry', true],
  ['#today-voice-entry', true],
] as const)(
  'preserves the committed Next login-return anchor %s while checking=%s',
  async (anchor, checking) => {
    state.pathname = '/login';
    state.search = '';
    state.context = null;
    state.uid = null;
    window.history.replaceState({}, '', '/login');
    const view = render(nextTree('/login'));
    expect(state.mounts).toBe(0);

    state.pathname = '/life';
    state.search = 'campus=pu';
    state.context = 'returned-session';
    state.nuniLoading = checking;
    state.campusStatus = checking ? 'loading' : 'ready';
    state.schoolId = checking ? null : 'pu';
    const destination = '/life?campus=pu' + anchor;
    view.rerender(nextTree(destination));
    // No hashchange event is dispatched: this reproduces the committed URL
    // arriving after Provider rendered with the previous empty hash snapshot.
    expect(window.location.hash).toBe(anchor);
    if (checking) {
      expect(state.workspace!.open).toBe(false);
      expect(state.mounts).toBe(0);
      state.nuniLoading = false;
      state.campusStatus = 'ready';
      state.schoolId = 'pu';
      view.rerender(nextTree(destination));
    }
    await screen.findByRole('textbox', { name: '助理輸入' });
    expect(state.workspace!.open).toBe(true);
    expect(state.mounts).toBe(1);
    expect(state.resolveReplies).toHaveLength(0);
  },
);

it('does not refocus a retained login-return workspace after a same-user refresh', async () => {
  window.history.replaceState({}, '', '/?campus=pu#campus-assistant-entry');
  const view = render(tree());
  await screen.findByRole('textbox', { name: '助理輸入' });
  state.nuniLoading = true;
  view.rerender(tree());
  const otherField = screen.getByRole('textbox', { name: '頁面編輯' });
  otherField.focus();
  state.nuniLoading = false;
  view.rerender(tree());
  expect(document.activeElement).toBe(otherField);
  expect(state.mounts).toBe(1);
});

it('does not treat an unrelated hash change as an identity change or a new task', async () => {
  render(tree());
  const field = await openWorkspace();
  fireEvent.change(field, { target: { value: '持續編輯中' } });
  act(() => {
    window.history.replaceState({}, '', '/?campus=pu#details');
    window.dispatchEvent(new HashChangeEvent('hashchange'));
  });
  expect((screen.getByRole('textbox', { name: '助理輸入' }) as HTMLInputElement).value).toBe(
    '持續編輯中',
  );
  expect(state.mounts).toBe(1);
});

it('keeps drafts in memory without writing localStorage or sessionStorage', async () => {
  const storageWrite = vi.spyOn(Storage.prototype, 'setItem');
  render(tree());
  const field = await openWorkspace();
  fireEvent.change(field, { target: { value: '不儲存到瀏覽器資料庫' } });
  fireEvent.click(screen.getByRole('button', { name: '收合' }));
  await openWorkspace('頁首助理');
  expect(storageWrite).not.toHaveBeenCalled();
});

it('surfaces a verified followthrough before the first chat and closes only current-tab source navigation', async () => {
  state.context = 'a'.repeat(43);
  const event = {
    title: '準備資料庫報告',
    date: '2099-12-05',
    allDay: false,
    startTime: '18:00',
    endTime: '18:30',
  };
  const scope = { owner: 'platform:' + state.accountId, schoolId: 'pu' };
  const key = todayAgentFollowupStorageKey(scope);
  const checkedAt = new Date().toISOString();
  localStorage.setItem(
    key,
    JSON.stringify({
      version: 1,
      ...scope,
      entries: [
        {
          issuedContext: state.context,
          conversationId: 'original-conversation',
          verifiedAt: checkedAt,
          card: {
            tool: 'propose_personal_event',
            args: event,
            schoolId: 'pu',
            mutationId: 'tracked-calendar-001',
            token: 'signed-tracking-token',
            destination: '個人行事曆',
          },
        },
      ],
    }),
  );
  const workspaceId = 'cw_12345678-1234-1234-1234-123456789abc';
  const fetcher = vi.fn(
    async () =>
      new Response(
        JSON.stringify({
          version: 1,
          operation: 'coursework.followup',
          schoolId: 'pu',
          mutationId: 'tracked-calendar-001',
          checkedAt,
          status: 'source_changed',
          calendar: 'matching',
          event,
          task: { workspaceId, taskId: 'assignment-one', kind: 'assignment' },
          source: {
            title: '資料庫報告',
            courseName: '資料庫',
            dueAt: '2099-12-06T15:59:00Z',
            state: 'open',
            submitted: false,
          },
        }),
        { headers: { 'Content-Type': 'application/json' } },
      ),
  );
  vi.stubGlobal('fetch', fetcher);
  try {
    render(tree());
    await waitFor(() => expect(state.workspace?.attentionCount).toBe(1));
    const attention = screen.getByRole('button', { name: '頁首助理' });
    expect(state.mounts).toBe(0);
    fireEvent.click(attention);
    await screen.findByRole('textbox', { name: '助理輸入' });
    fireEvent.click(screen.getByText('持續留意'));
    const source = screen.getByRole('link', { name: '查看作業：資料庫報告' });
    expect(source.getAttribute('href')).toBe(
      `/classroom/course/${workspaceId}?schoolId=pu#assignment-assignment-one`,
    );
    fireEvent.click(source, { ctrlKey: true });
    expect(state.workspace?.open).toBe(true);
    fireEvent.click(source);
    expect(state.workspace?.open).toBe(false);
    expect(fetcher).toHaveBeenCalledTimes(1);
  } finally {
    cleanup();
    localStorage.removeItem(key);
    vi.unstubAllGlobals();
  }
});

describe('what nuni noticed on this device', () => {
  /** Monday morning in Taipei, between two classes. */
  const NOW = new Date('2026-12-07T09:55:00+08:00').getTime();
  const HOUR = 3_600_000;

  const nudge = (patch: Partial<AgentInsightRecord> = {}): AgentInsightRecord => ({
    id: 'deadline:linear-5',
    kind: 'deadline',
    stage: 1,
    level: 'soon',
    score: 70,
    title: '「線代作業 5」今天 23:59 截止',
    body: '還沒交。',
    reason: '作業今天截止',
    signalIds: [],
    href: null,
    ask: null,
    when: null,
    validUntil: NOW + 6 * HOUR,
    standing: false,
    state: 'new',
    firstAt: NOW,
    raisedAt: NOW,
    snoozedUntil: null,
    closedAt: null,
    ...patch,
  } as AgentInsightRecord);

  function perception(patch: Partial<AgentPerceptionValue> = {}): AgentPerceptionValue {
    return {
      ready: true,
      state: createAgentMind('pu', NOW - 24 * HOUR),
      now: NOW,
      enabled: true,
      brief: { greeting: '早安', headline: '下一件事是 10:10 的「微積分」。', lines: [], away: null, suggestions: [] },
      active: [],
      newCount: 0,
      badgeCount: 0,
      nudge: null,
      coverage: [],
      canAnswer: vi.fn(() => false),
      grounded: vi.fn(() => false),
      ask: vi.fn(async () => null),
      heard: vi.fn(),
      learn: vi.fn(() => []),
      act: vi.fn(),
      open: vi.fn(),
      markSeen: vi.fn(),
      forget: vi.fn(),
      unwatch: vi.fn(),
      cancelReminders: vi.fn(),
      updateSettings: vi.fn(),
      pause: vi.fn(),
      situation: vi.fn(() => ''),
      refresh: vi.fn(),
      erase: vi.fn(),
      dismissNudge: vi.fn(),
      notificationPermission: 'default',
      requestSystemNotifications: vi.fn(async () => 'default' as const),
      ...patch,
    } as AgentPerceptionValue;
  }

  const noticedTree = (value: AgentPerceptionValue | null) => (
    <AgentPerceptionContext.Provider value={value}>{tree()}</AgentPerceptionContext.Provider>
  );

  beforeEach(() => {
    // Only the clock is fixed: the lazy entry and findBy still need real timeouts.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW);
    localStorage.clear();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('floats no resume pill over the page when things were noticed', () => {
    render(noticedTree(perception({ badgeCount: 2 })));
    expect(screen.queryByRole('button', { name: /nuni 注意到|接續任務|件事需留意/ })).toBeNull();
    expect(state.mounts).toBe(0);
  });

  it('shows no resume pill when nothing was noticed and nothing was started', () => {
    render(noticedTree(perception({ badgeCount: 0 })));
    expect(screen.queryByRole('button', { name: /nuni 注意到|接續任務|件事需留意/ })).toBeNull();
  });

  it('opens the same workspace from the single entry and floats nothing while open', async () => {
    render(noticedTree(perception({ badgeCount: 1 })));
    await openWorkspace();
    expect(state.workspace?.open).toBe(true);
    expect(screen.queryByRole('button', { name: /nuni 注意到|接續任務/ })).toBeNull();
  });

  it('lets a verified followthrough label win over the noticed count', async () => {
    state.context = 'a'.repeat(43);
    const event = { title: '準備資料庫報告', date: '2099-12-05', allDay: false, startTime: '18:00', endTime: '18:30' };
    const scope = { owner: 'platform:' + state.accountId, schoolId: 'pu' };
    const key = todayAgentFollowupStorageKey(scope);
    const checkedAt = new Date(NOW).toISOString();
    localStorage.setItem(key, JSON.stringify({ version: 1, ...scope, entries: [{
      issuedContext: state.context, conversationId: 'original-conversation', verifiedAt: checkedAt,
      card: { tool: 'propose_personal_event', args: event, schoolId: 'pu', mutationId: 'tracked-calendar-001',
        token: 'signed-tracking-token', destination: '個人行事曆' },
    }] }));
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({
      version: 1, operation: 'coursework.followup', schoolId: 'pu', mutationId: 'tracked-calendar-001',
      checkedAt, status: 'source_changed', calendar: 'matching', event,
      task: { workspaceId: 'cw_12345678-1234-1234-1234-123456789abc', taskId: 'assignment-one', kind: 'assignment' },
      source: { title: '資料庫報告', courseName: '資料庫', dueAt: '2099-12-06T15:59:00Z', state: 'open', submitted: false },
    }), { headers: { 'Content-Type': 'application/json' } })));
    render(noticedTree(perception({ badgeCount: 3 })));
    await waitFor(() => expect(state.workspace?.attentionCount).toBe(1));
    expect(screen.queryByRole('button', { name: /nuni 注意到|接續任務|件事需留意/ })).toBeNull();
  });

  it('shows 「nuni 注意到」 inside the open panel, first, before the briefing and the conversation', async () => {
    render(noticedTree(perception()));
    const field = await openWorkspace();
    const panel = screen.getByRole('region', { name: 'nuni 對話' });
    const noticed = screen.getByRole('region', { name: 'nuni 注意到' });
    expect(panel.contains(noticed)).toBe(true);
    // It is the first thing in the panel body, so the awareness briefing and followthrough come after it.
    expect(noticed.parentElement!.firstElementChild).toBe(noticed);
    expect(noticed.compareDocumentPosition(field) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('keeps the noticed section out of the panel without the provider', async () => {
    render(tree());
    await openWorkspace();
    expect(screen.queryByRole('region', { name: 'nuni 注意到' })).toBeNull();
  });

  it('floats no nudge over the page, open or closed', async () => {
    const value = perception({ badgeCount: 1, nudge: nudge() });
    render(noticedTree(value));
    expect(screen.queryByRole('button', { name: '看看' })).toBeNull();
    expect(screen.queryByText('「線代作業 5」今天 23:59 截止')).toBeNull();
    await openWorkspace();
    fireEvent.click(screen.getByRole('button', { name: '收合' }));
    expect(state.workspace?.open).toBe(false);
    expect(screen.queryByRole('button', { name: '看看' })).toBeNull();
    expect(value.act).not.toHaveBeenCalled();
  });

  it('adds no status role of its own, so the page keeps one', () => {
    render(noticedTree(perception({ badgeCount: 1, nudge: nudge() })));
    expect(screen.queryAllByRole('status')).toHaveLength(0);
  });

  it('writes nothing to browser storage when a nudge and a badge are showing', async () => {
    const storageWrite = vi.spyOn(Storage.prototype, 'setItem');
    render(noticedTree(perception({ badgeCount: 2, nudge: nudge() })));
    const field = await openWorkspace();
    fireEvent.change(field, { target: { value: '不儲存到瀏覽器資料庫' } });
    fireEvent.click(screen.getByRole('button', { name: '收合' }));
    await openWorkspace();
    expect(storageWrite).not.toHaveBeenCalled();
  });

  describe('one entry, nothing floating', () => {
    it('shows no pill and no nudge beside the page', () => {
      render(noticedTree(perception({ badgeCount: 2, nudge: nudge() })));
      expect(screen.queryByRole('button', { name: '看看' })).toBeNull();
      expect(screen.queryByRole('button', { name: /nuni 注意到|接續任務|件事需留意/ })).toBeNull();
    });

    it('keeps the way back in the single entry after closing a started task', async () => {
      render(noticedTree(perception({ badgeCount: 2, nudge: nudge() })));
      const field = await openWorkspace();
      fireEvent.change(field, { target: { value: '還沒問完的問題' } });
      fireEvent.click(screen.getByRole('button', { name: '收合' }));
      expect(screen.queryByRole('button', { name: /看看|接續任務/ })).toBeNull();
      expect((await openWorkspace() as HTMLTextAreaElement).value).toBe('還沒問完的問題');
      expect(state.workspace?.open).toBe(true);
    });
  });

  describe('opening the panel to read what was noticed', () => {
    /** A phone or tablet: the first pointer is a finger, and focusing a field raises the keyboard. */
    function touchScreen() {
      vi.stubGlobal('matchMedia', (query: string) => ({
        matches: query === '(pointer: coarse)',
        media: query,
        addEventListener() {},
        removeEventListener() {},
        addListener() {},
        removeListener() {},
      }));
    }
    const panel = () => screen.getByRole('region', { name: 'nuni 對話' });
    const scrollRoot = () => panel().querySelector<HTMLElement>('[data-assistant-scroll-root]')!;

    it('focuses the typing field without scrolling to it, so the list stays in view', async () => {
      render(noticedTree(perception({ badgeCount: 2 })));
      const field = await openWorkspace();
      await waitFor(() => expect(document.activeElement).toBe(field));
      expect(field.getAttribute('data-quiet-focus')).toBe('true');
    });

    it('leaves the typing field alone on a touch screen, where focus would raise the keyboard over the list', async () => {
      touchScreen();
      render(noticedTree(perception({ badgeCount: 2 })));
      const field = await openWorkspace();
      await act(async () => {});
      expect(document.activeElement).toBe(panel());
      expect(document.activeElement).not.toBe(field);
    });

    it('still works where the browser cannot say what kind of pointer it has', async () => {
      vi.stubGlobal('matchMedia', undefined);
      render(noticedTree(perception({ badgeCount: 2 })));
      const field = await openWorkspace();
      await waitFor(() => expect(document.activeElement).toBe(field));
      expect(field.getAttribute('data-quiet-focus')).toBe('true');
    });

    it('focuses the typing field as before when there is nothing new to read, touch screen or not', async () => {
      touchScreen();
      render(noticedTree(perception({ badgeCount: 0 })));
      const field = await openWorkspace();
      await waitFor(() => expect(document.activeElement).toBe(field));
      expect(field.getAttribute('data-quiet-focus')).toBe('false');
    });

    it('focuses the typing field as before without the attention layer', async () => {
      touchScreen();
      render(tree());
      const field = await openWorkspace();
      await waitFor(() => expect(document.activeElement).toBe(field));
      expect(field.getAttribute('data-quiet-focus')).toBe('false');
    });

    it('focuses the typing field as before when the open names the work to do', async () => {
      touchScreen();
      render(noticedTree(perception({ badgeCount: 2 })));
      const field = await openWorkspace('授課助理');
      await waitFor(() => expect(document.activeElement).toBe(field));
      expect(field.getAttribute('data-quiet-focus')).toBe('false');
    });

    /** The home page composer, 「想完成的事」, inside the real provider. */
    function HomeComposer() {
      const workspace = useOptionalAssistantWorkspace();
      return workspace ? <AssistantWorkspaceEntry workspace={workspace} /> : null;
    }
    const homeTree = (value: AgentPerceptionValue) => (
      <AgentPerceptionContext.Provider value={value}>
        <AssistantWorkspaceProvider><HomeComposer /></AssistantWorkspaceProvider>
      </AgentPerceptionContext.Provider>
    );

    it('a draft typed on the home page keeps the typing field when it is opened, even with things to read', async () => {
      touchScreen();
      render(homeTree(perception({ badgeCount: 2 })));
      const composer = screen.getByRole('textbox', { name: '想完成的事' });
      fireEvent.change(composer, { target: { value: '這週有哪些作業？' } });
      composer.focus();
      fireEvent.keyDown(composer, { key: 'Enter' });
      const field = await screen.findByRole('textbox', { name: '助理輸入' });
      await waitFor(() => expect(document.activeElement).toBe(field));
      expect((field as HTMLInputElement).value).toBe('這週有哪些作業？');
      expect(field.getAttribute('data-quiet-focus')).toBe('false');
    });

    it('an empty home composer still opens to read what was noticed', async () => {
      touchScreen();
      render(homeTree(perception({ badgeCount: 2 })));
      fireEvent.click(screen.getByRole('button', { name: '送出' }));
      const field = await screen.findByRole('textbox', { name: '助理輸入' });
      await act(async () => {});
      expect(document.activeElement).toBe(panel());
      expect(document.activeElement).not.toBe(field);
    });

    it('answers a question asked on Today under its own heading, sent once, not in a panel over the page', async () => {
      render(homeTree(perception({ badgeCount: 2 })));
      const composer = screen.getByRole('textbox', { name: '想完成的事' });
      fireEvent.change(composer, { target: { value: '這週有哪些作業？' } });
      fireEvent.click(screen.getByRole('button', { name: '送出' }));
      const field = await screen.findByRole('textbox', { name: '助理輸入' });
      const headings = screen.getAllByRole('heading', { name: '問 nuni' });
      // One heading names the conversation: the panel on Today adds none of its own.
      expect(headings).toHaveLength(1);
      const today = headings[0].closest('section')!;
      expect(today.contains(panel())).toBe(true);
      expect(panel().getAttribute('data-assistant-presentation')).toBe('inline');
      expect((field as HTMLInputElement).value).toBe('這週有哪些作業？');
      expect(screen.getByTestId('send-request').textContent).toBe('1');
      // The answer is what the panel is for: what was noticed waits for the next open.
      expect(screen.queryByRole('region', { name: 'nuni 注意到' })).toBeNull();
      // Today's own composer steps aside while its conversation is shown.
      expect(composer.closest('[hidden]')).not.toBeNull();
      expect(screen.queryByRole('button', { name: /接續任務/ })).toBeNull();
    });

    it('starts the panel at its top when it is opened to read, and keeps the place otherwise', async () => {
      const view = render(noticedTree(perception({ badgeCount: 2 })));
      await openWorkspace();
      scrollRoot().scrollTop = 240;
      expect(scrollRoot().scrollTop).toBe(240);
      fireEvent.click(screen.getByRole('button', { name: '收合' }));
      await openWorkspace();
      expect(scrollRoot().scrollTop).toBe(0);

      scrollRoot().scrollTop = 240;
      fireEvent.click(screen.getByRole('button', { name: '收合' }));
      view.rerender(noticedTree(perception({ badgeCount: 0 })));
      await openWorkspace();
      expect(scrollRoot().scrollTop).toBe(240);
    });

    it('reads the count as it is at the moment of opening, not as it was when the page loaded', async () => {
      touchScreen();
      const view = render(noticedTree(perception({ badgeCount: 0 })));
      view.rerender(noticedTree(perception({ badgeCount: 1 })));
      const field = await openWorkspace();
      await act(async () => {});
      expect(document.activeElement).not.toBe(field);
    });

    it('a question handed on from the list still lands in the typing field', async () => {
      touchScreen();
      // A guest: the public service finder takes the question without a conversation engine.
      state.uid = null;
      state.context = null;
      const value = perception({
        badgeCount: 2,
        brief: { greeting: '早安', headline: '下一件事是 10:10 的「微積分」。', lines: [], away: null, suggestions: ['圖書館幾點開'] },
      });
      render(noticedTree(value));
      const field = await openWorkspace();
      await act(async () => {});
      expect(document.activeElement).not.toBe(field);
      fireEvent.click(screen.getByRole('button', { name: '圖書館幾點開' }));
      await waitFor(() => expect(document.activeElement).toBe(field));
      expect((field as HTMLInputElement).value).toBe('圖書館幾點開');
      expect(field.getAttribute('data-quiet-focus')).toBe('false');
    });

    it('a question another page hands in takes the typing field even with things to read', async () => {
      touchScreen();
      state.uid = null;
      state.context = null;
      render(noticedTree(perception({ badgeCount: 2 })));
      act(() => { state.workspace!.requestEntry({ prompt: '宿舍報修怎麼申請' }); });
      const field = await screen.findByRole('textbox', { name: '助理輸入' });
      await waitFor(() => expect(document.activeElement).toBe(field));
      expect((field as HTMLInputElement).value).toBe('宿舍報修怎麼申請');
    });

    it('returning from sign-in to the typing field is not an open to read', async () => {
      touchScreen();
      window.history.replaceState({}, '', '/?campus=pu#campus-assistant-entry');
      render(noticedTree(perception({ badgeCount: 2 })));
      const field = await screen.findByRole('textbox', { name: '助理輸入' });
      await waitFor(() => expect(document.activeElement).toBe(field));
      expect(field.getAttribute('data-quiet-focus')).toBe('false');
    });
  });

  describe('one typing field: the conversation', () => {
    it('adds no second field for a guest, whose public conversation takes the question', async () => {
      state.uid = null;
      state.context = null;
      render(noticedTree(perception()));
      await openWorkspace();
      expect(screen.queryByRole('textbox', { name: '交代或詢問 nuni' })).toBeNull();
    });

    it('adds no second field for someone signed in, who types into the conversation', async () => {
      render(noticedTree(perception()));
      await openWorkspace();
      expect(screen.queryByRole('textbox', { name: '交代或詢問 nuni' })).toBeNull();
    });

    it('adds no second field for a school login without a platform account either', async () => {
      state.context = null;
      render(noticedTree(perception()));
      await openWorkspace();
      expect(screen.queryByRole('textbox', { name: '交代或詢問 nuni' })).toBeNull();
    });
  });
});
