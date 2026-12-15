import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppHeader } from './AppHeader';
import {
  AgentPerceptionContext,
  type AgentPerceptionValue,
} from './agentPerception/AgentPerceptionContext';
import {
  AssistantWorkspaceContext,
  type AssistantWorkspace,
} from './AssistantWorkspaceContext';
import {
  ASSISTANT_ROLE_WORKFLOWS,
  type AssistantWorkContext,
} from '@campus/shared/src/assistantRoleWorkflows';

const state = vi.hoisted(() => ({
  pathname: '/library',
  search: 'campus=pu',
  schoolId: 'pu' as string | null,
  campusLoading: false,
  context: 'session-a' as string | null,
  loading: false,
  pendingLogout: false,
  ask: vi.fn(),
  workContext: null as AssistantWorkContext | null,
}));

vi.mock('next/navigation', () => ({
  usePathname: () => state.pathname,
  useSearchParams: () => new URLSearchParams(state.search),
}));
vi.mock('./SchoolSelector', () => ({ SchoolSelector: () => null }));
vi.mock('./CampusServiceMenu', () => ({
  CampusServiceMenu: () => (
    <details>
      <summary aria-label="搜尋服務、搜尋與所有服務">搜尋與所有服務</summary>
    </details>
  ),
}));
vi.mock('./AuthGuard', () => ({
  useAuth: () => ({ user: null, loading: false, error: null, signOutUser: vi.fn() }),
}));
vi.mock('./SelectedSchoolProvider', () => ({
  useOptionalSelectedSchool: () => ({
    selectedSchool:
      !state.campusLoading && state.schoolId ? { id: state.schoolId, name: state.schoolId } : null,
    selectedSchoolId: state.campusLoading ? null : state.schoolId,
    catalogStatus: 'ready',
    loading: state.campusLoading,
  }),
}));
vi.mock('@/features/nuni/Session', () => {
  const session = () => ({
    session: state.context ? { context: state.context, platformAccountId: state.context } : null,
    loading: state.loading,
    error: null,
    pendingLogout: state.pendingLogout,
    logout: vi.fn(),
  });
  return { useNuniSession: session, useOptionalNuniSession: session };
});
vi.mock('@/lib/functionsUrl', async (original) => ({
  ...(await original<typeof import('@/lib/functionsUrl')>()),
  areFunctionsConfigured: () => false,
}));
vi.mock('@/features/nuni/Assistant', async () => {
  const { AssistantReplyLink } = await import('./AssistantReplyLink');
  const { AssistantRoleTasks } = await import('@/features/nuni/assistant/AssistantRoleTasks');
  const { SpokenReply } = await import('./SpokenReply');
  const { VoiceDictationButton } = await import('./VoiceDictationButton');
  return {
    Conversation: ({
      inlineDraft,
    }: {
      inlineDraft: { text: string; setText: (value: string) => void };
    }) => (
      <form
        aria-label="傳送問題"
        onSubmit={(event) => {
          event.preventDefault();
          state.ask(inlineDraft.text);
        }}
      >
        <label>
          問題
          <textarea
            value={inlineDraft.text}
            onChange={(event) => inlineDraft.setText(event.target.value)}
          />
        </label>
        <VoiceDictationButton onTranscript={inlineDraft.setText} />
        <button type="submit">送出問題</button>
        <AssistantReplyLink href="/library?campus=pu" onClick={(event) => event.preventDefault()}>
          查看參考服務
        </AssistantReplyLink>
        {state.workContext && (
          <AssistantRoleTasks context={state.workContext} onContext={() => {}} schoolId="pu" />
        )}
        <SpokenReply text="請查看開館時間">
          <AssistantReplyLink href="#hours">查看開館時間</AssistantReplyLink>
        </SpokenReply>
      </form>
    ),
  };
});

// Compile the lazy entry before timing keyboard and speech interactions in jsdom.
beforeAll(async () => {
  await import('./TodayCampusEntry');
  await import('@/features/guide/GuideConversation');
}, 15000);

beforeEach(() => {
  state.pathname = '/library';
  state.search = 'campus=pu';
  state.schoolId = 'pu';
  state.campusLoading = false;
  state.context = 'session-a';
  state.loading = false;
  state.pendingLogout = false;
  state.ask.mockReset();
  state.workContext = null;
  window.history.replaceState({}, '', '/library?campus=pu');
  Element.prototype.scrollIntoView = vi.fn();
  sessionStorage.clear();
});

afterEach(() => vi.unstubAllGlobals());

it.each([null, 'session-a'])('opens the course overview from the primary study entry with platform context %s', (context) => {
  state.context = context;
  state.pathname = '/timetable';
  state.search = 'campus=pu&token=private&q=unrelated';
  render(<AppHeader />);
  const study = within(screen.getByRole('navigation', { name: '主要導覽' })).getByRole('link', { name: '課務' });
  const target = new URL(study.getAttribute('href')!, window.location.origin);
  expect(target.pathname).toBe('/classroom');
  expect(target.searchParams.get('campus')).toBe('pu');
  expect(target.searchParams.has('token')).toBe(false);
  expect(target.searchParams.has('q')).toBe(false);
  expect(study.getAttribute('aria-current')).toBe('page');
});

it.each(['legacy', 'missing matchMedia', 'missing removal'] as const)(
  'mounts and unmounts with %s media support and releases resize listeners',
  (support) => {
    const addListener = vi.fn();
    const removeListener = vi.fn();
    const query = {
      matches: true,
      addListener,
      removeListener: support === 'legacy' ? removeListener : undefined,
    };
    vi.stubGlobal('ResizeObserver', undefined);
    vi.stubGlobal('matchMedia', support === 'missing matchMedia' ? undefined : () => query);
    const add = vi.spyOn(window, 'addEventListener');
    const remove = vi.spyOn(window, 'removeEventListener');
    try {
      const view = render(<AppHeader />);
      expect(screen.getByRole('banner')).toBeTruthy();
      const resizeListeners = add.mock.calls.filter(([type]) => type === 'resize');
      expect(resizeListeners.length).toBeGreaterThanOrEqual(2);
      view.unmount();
      for (const [, listener] of resizeListeners) {
        expect(remove).toHaveBeenCalledWith('resize', listener);
      }
      if (support === 'legacy') {
        expect(addListener).toHaveBeenCalledOnce();
        expect(removeListener).toHaveBeenCalledWith(addListener.mock.calls[0][0]);
      } else {
        expect(addListener).not.toHaveBeenCalled();
      }
    } finally {
      add.mockRestore();
      remove.mockRestore();
    }
  },
);

it('refreshes disclosure clearance after the header moves and releases its layout observers', () => {
  let onResize: (() => void) | undefined;
  const observe = vi.fn();
  const disconnect = vi.fn();
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(callback: () => void) {
        onResize = callback;
      }
      observe = observe;
      disconnect = disconnect;
    },
  );
  const view = render(<AppHeader />);
  const navigation = screen.getByRole('banner');
  const account = navigation.querySelector<HTMLDetailsElement>('details')!;
  const trigger = account.querySelector('summary')!;
  let bottom = 96;
  const geometry = vi
    .spyOn(navigation, 'getBoundingClientRect')
    .mockImplementation(() => ({ bottom }) as DOMRect);
  try {
    expect(observe).toHaveBeenCalledWith(navigation);
    expect(observe).toHaveBeenCalledWith(navigation.parentElement);
    act(() => trigger.focus());
    account.open = true;
    fireEvent(account, new Event('toggle'));
    expect(navigation.style.getPropertyValue('--navigation-header-bottom')).toBe('96px');
    expect(document.activeElement).toBe(trigger);

    // A banner above the header can change its position without a header resize.
    bottom = 144;
    act(() => onResize?.());
    expect(navigation.style.getPropertyValue('--navigation-header-bottom')).toBe('144px');
    expect(document.activeElement).toBe(trigger);

    bottom = -20;
    fireEvent(window, new Event('scroll'));
    expect(navigation.style.getPropertyValue('--navigation-header-bottom')).toBe('0px');
    view.unmount();
    // Header clearance and the independently sized mobile bar both release.
    expect(disconnect).toHaveBeenCalledTimes(2);
    bottom = 220;
    fireEvent(window, new Event('resize'));
    fireEvent(window, new Event('scroll'));
    fireEvent(account, new Event('toggle'));
    expect(navigation.style.getPropertyValue('--navigation-header-bottom')).toBe('0px');
  } finally {
    view.unmount();
    geometry.mockRestore();
  }
});

it.each(['我的帳號', '設定'].flatMap((name) =>
  [{ ctrlKey: true }, { metaKey: true }, { shiftKey: true }].map((modifier) => ({ name, modifier })),
))(
  'keeps the account menu open when $name opens in a different tab or window: $modifier',
  ({ name, modifier }) => {
    render(<AppHeader />);
    const trigger = screen.getByLabelText('帳號');
    const menu = trigger.closest('details')!;
    fireEvent.click(trigger);
    const link = within(menu).getByRole('link', { name });
    fireEvent.click(link, modifier);
    expect(menu.open).toBe(true);
    fireEvent.click(link);
    expect(menu.open).toBe(false);
  },
);

it('keeps the selected campus in account destinations without forwarding private or task parameters', () => {
  state.schoolId = 'nthu';
  state.search = 'schoolId=nthu&campus=nthu&token=private&session=secret&q=old';
  render(<AppHeader />);
  const trigger = screen.getByLabelText('帳號');
  fireEvent.click(trigger);
  const account = within(trigger.closest('details')!);
  for (const [name, pathname] of [['我的帳號', '/profile'], ['設定', '/settings']]) {
    const link = account.getByRole('link', { name });
    const target = new URL(link.getAttribute('href')!, window.location.origin);
    expect(target.pathname).toBe(pathname);
    expect(Object.fromEntries(target.searchParams)).toEqual({
      schoolId: 'nthu', campus: 'nthu', school: 'NTHU',
    });
  }
});

it('gives guests a visible header settings destination and marks it current on the settings page', () => {
  state.context = null;
  state.pathname = '/settings';
  state.search = 'campus=pu';
  window.history.replaceState({}, '', '/settings?campus=pu');
  render(<AppHeader />);
  const banner = within(screen.getByRole('banner'));
  expect(banner.queryByLabelText('帳號')).toBeNull();
  expect(banner.getByRole('link', { name: '登入' })).toBeTruthy();
  const toolbar = banner
    .getAllByRole('link', { name: '設定' })
    .find((link) => link.getAttribute('aria-label') === '設定');
  expect(toolbar).toBeTruthy();
  expect(toolbar?.getAttribute('aria-current')).toBe('page');
  const target = new URL(toolbar!.getAttribute('href')!, window.location.origin);
  expect(target.pathname).toBe('/settings');
  expect(target.searchParams.get('campus')).toBe('pu');
  expect(
    within(banner.getByRole('navigation', { name: '主要導覽' })).queryByRole('link', {
      current: 'page',
    }),
  ).toBeNull();
});

it('does not duplicate a toolbar settings icon once the account menu is available', () => {
  state.pathname = '/settings';
  render(<AppHeader />);
  const banner = within(screen.getByRole('banner'));
  expect(
    banner
      .getAllByRole('link', { name: '設定' })
      .filter((link) => link.getAttribute('aria-label') === '設定'),
  ).toHaveLength(0);
  const account = within(screen.getByLabelText('帳號').closest('details')!);
  expect(account.getByRole('link', { name: '設定' }).getAttribute('aria-current')).toBe('page');
});

it('keeps the assistant draft and voice session when a link has not navigated this tab', async () => {
  const start = vi.fn();
  const abort = vi.fn();
  vi.stubGlobal(
    'SpeechRecognition',
    class {
      start = start;
      abort = abort;
    },
  );
  const view = render(<AppHeader />);
  fireEvent.click(screen.getByRole('button', { name: '問 nuni' }));
  const field = await screen.findByRole<HTMLTextAreaElement>('textbox', { name: '問題' });
  fireEvent.change(field, { target: { value: '我還在安排明天的課程' } });
  fireEvent.click(screen.getByRole('button', { name: '使用語音輸入' }));
  const reference = screen.getByRole('link', { name: '查看參考服務' });
  fireEvent.click(reference, { metaKey: true });
  // A cancelled ordinary link is not a completed navigation either.
  fireEvent.click(reference);
  expect(screen.getByRole('dialog', { name: '問 nuni' })).toBeTruthy();
  expect(field.value).toBe('我還在安排明天的課程');
  expect(abort).not.toHaveBeenCalled();
  expect(state.ask).not.toHaveBeenCalled();
  state.pathname = '/calendar';
  view.rerender(<AppHeader />);
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(abort).toHaveBeenCalledOnce();
});

it('closes and stops playback on a fragment link before the route or hash changes', async () => {
  const cancel = vi.fn();
  const speak = vi.fn();
  vi.stubGlobal('speechSynthesis', {
    cancel,
    speak,
    getVoices: () => [{ localService: true, lang: 'zh-TW' }],
  });
  vi.stubGlobal('SpeechSynthesisUtterance', class {});
  const overflow = () => [document.body.style.overflow, document.documentElement.style.overflow];
  const initialOverflow = overflow();
  render(<AppHeader />);
  const trigger = screen.getByRole('button', { name: '問 nuni' });
  fireEvent.click(trigger);
  fireEvent.click(await screen.findByRole('button', { name: '朗讀回覆' }));
  expect(speak).toHaveBeenCalledOnce();
  const link = screen.getByRole<HTMLAnchorElement>('link', { name: '查看開館時間' });
  fireEvent.click(link, { ctrlKey: true });
  expect(cancel).not.toHaveBeenCalled();
  expect(screen.getByRole('dialog')).toBeTruthy();
  expect(overflow()).toEqual(initialOverflow);

  fireEvent.click(link);
  expect(window.location.hash).toBe('');
  expect(screen.queryByRole('dialog')).toBeNull();
  window.history.pushState({}, '', link.href);
  expect(window.location.hash).toBe('#hours');
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(cancel).toHaveBeenCalledOnce();
  expect(document.activeElement).toBe(trigger);
  expect(overflow()).toEqual(initialOverflow);
});

const navigationEntries = [
  { name: /校園地圖/, query: '開啟校園地圖' },
  { name: /校園地圖/, query: '有哪些服務' },
  { name: '查看開館時間' },
  ...ASSISTANT_ROLE_WORKFLOWS.flatMap(({ id, services }) =>
    services.map(({ label }) => ({ name: label, workContext: id })),
  ),
];

it.each(
  navigationEntries.flatMap((entry) =>
    [true, false].flatMap((sameUrl) =>
      ['mouse', 'Enter'].map((gesture) => ({ ...entry, sameUrl, gesture })),
    ),
  ),
)('handles $name ($query, same URL: $sameUrl, $gesture) while speaking', async (entry) => {
  const cancel = vi.fn();
  const speak = vi.fn();
  vi.stubGlobal('speechSynthesis', {
    cancel,
    speak,
    getVoices: () => [{ localService: true, lang: 'zh-TW' }],
  });
  vi.stubGlobal('SpeechSynthesisUtterance', class {});
  if ('workContext' in entry) state.workContext = entry.workContext;
  render(<AppHeader />);
  const trigger = screen.getByRole('button', { name: '問 nuni' });
  fireEvent.click(trigger);
  fireEvent.click(await screen.findByRole('button', { name: '朗讀回覆' }));
  expect(speak).toHaveBeenCalledOnce();
  if ('query' in entry) {
    fireEvent.click(screen.getByRole('button', { name: '找校園服務' }));
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: entry.query } });
  }
  const link = screen.getByRole<HTMLAnchorElement>('link', { name: entry.name });
  if (entry.sameUrl) window.history.replaceState({}, '', link.href);
  else window.history.replaceState({}, '', '/bus');
  const currentUrl = window.location.href;
  expect(link.href === currentUrl).toBe(entry.sameUrl);

  for (const gesture of [{ ctrlKey: true }, { metaKey: true }, { shiftKey: true }, { altKey: true }]) {
    fireEvent.click(link, gesture);
    expect(screen.getByRole('dialog')).toBeTruthy();
  }
  link.target = '_blank';
  fireEvent.click(link);
  expect(screen.getByRole('dialog')).toBeTruthy();
  expect(cancel).not.toHaveBeenCalled();
  link.removeAttribute('target');
  if (entry.gesture === 'Enter') {
    link.focus();
    expect(document.activeElement).toBe(link);
    fireEvent.keyDown(link, { key: 'Enter' });
  }
  // jsdom does not dispatch the browser's activation click for Enter on a link.
  fireEvent.click(link, { detail: entry.gesture === 'Enter' ? 0 : 1 });
  expect(window.location.href).toBe(currentUrl);
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(cancel).toHaveBeenCalledOnce();
  expect(document.activeElement).toBe(trigger);
  expect(trigger.getAttribute('aria-expanded')).toBe('false');
});

it('opens the actual account conversation without a search detour, recording, or automatic submission', async () => {
  const start = vi.fn();
  const abort = vi.fn();
  vi.stubGlobal(
    'SpeechRecognition',
    class {
      start = start;
      abort = abort;
    },
  );
  render(<AppHeader />);
  expect(screen.queryByRole('form', { name: '傳送問題' })).toBeNull();
  const trigger = screen.getByRole('button', { name: '問 nuni' });
  fireEvent.click(trigger);
  const field = await screen.findByRole<HTMLTextAreaElement>('textbox', { name: '問題' });
  await waitFor(() => expect(document.activeElement).toBe(field));
  expect(window.location.pathname + window.location.search).toBe('/library?campus=pu');
  expect(screen.queryByRole('searchbox')).toBeNull();
  expect(start).not.toHaveBeenCalled();
  expect(state.ask).not.toHaveBeenCalled();

  fireEvent.change(field, { target: { value: '幫我確認借書後的讀書安排' } });
  fireEvent.click(screen.getByRole('button', { name: '使用語音輸入' }));
  expect(start).toHaveBeenCalledOnce();
  fireEvent.keyDown(field, { key: 'Escape' });
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(document.activeElement).toBe(trigger);
  expect(abort).toHaveBeenCalledOnce();

  fireEvent.click(trigger);
  const resumed = await screen.findByRole<HTMLTextAreaElement>('textbox', { name: '問題' });
  expect(resumed.value).toBe('幫我確認借書後的讀書安排');
  expect(start).toHaveBeenCalledOnce();
  expect(state.ask).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '送出問題' }));
  expect(state.ask).toHaveBeenCalledExactlyOnceWith('幫我確認借書後的讀書安排');
});

it('resumes a login-return assistant only after the account is ready, and respects closing it', async () => {
  const start = vi.fn();
  vi.stubGlobal(
    'SpeechRecognition',
    class {
      start = start;
      abort = vi.fn();
    },
  );
  state.loading = true;
  window.history.replaceState({}, '', '/library?campus=pu#campus-assistant-entry');
  const view = render(<AppHeader />);
  expect(screen.queryByRole('dialog')).toBeNull();
  state.loading = false;
  view.rerender(<AppHeader />);
  const field = await screen.findByRole('textbox', { name: '問題' });
  await waitFor(() => expect(document.activeElement).toBe(field));
  expect(screen.getByRole('dialog', { name: '問 nuni' })).toBeTruthy();
  expect(start).not.toHaveBeenCalled();
  expect(state.ask).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '關閉 nuni' }));
  expect(window.location.hash).toBe('');
  view.rerender(<AppHeader />);
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('keeps a requested assistant open while the first campus resolves without offering a temporary input', async () => {
  state.pathname = '/life';
  state.search = '';
  state.schoolId = null;
  state.campusLoading = true;
  window.history.replaceState({}, '', '/life');
  const start = vi.fn();
  vi.stubGlobal(
    'SpeechRecognition',
    class {
      start = start;
      abort = vi.fn();
    },
  );
  const view = render(<AppHeader />);
  fireEvent.click(screen.getByRole('button', { name: '問 nuni' }));
  const panel = screen.getByRole('dialog', { name: '問 nuni' });
  await screen.findByText('正在確認瀏覽校園…');
  expect(screen.queryByRole('searchbox')).toBeNull();
  expect(screen.queryByRole('textbox')).toBeNull();
  expect(screen.queryByRole('button', { name: '使用語音輸入' })).toBeNull();

  state.campusLoading = false;
  state.schoolId = 'pu';
  view.rerender(<AppHeader />);
  const field = await screen.findByRole('textbox', { name: '問題' });
  expect(screen.getByRole('dialog', { name: '問 nuni' })).toBe(panel);
  await waitFor(() => expect(document.activeElement).toBe(field));
  expect(start).not.toHaveBeenCalled();
  expect(state.ask).not.toHaveBeenCalled();

  fireEvent.change(field, { target: { value: '已確認校園的問題' } });
  state.schoolId = 'nthu';
  view.rerender(<AppHeader />);
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(screen.queryByDisplayValue('已確認校園的問題')).toBeNull();
});

it.each(['account', 'route'] as const)(
  'does not carry an unresolved campus opening across a different %s',
  async (changed) => {
    state.search = '';
    state.schoolId = null;
    state.campusLoading = true;
    const view = render(<AppHeader />);
    fireEvent.click(screen.getByRole('button', { name: '問 nuni' }));
    await screen.findByText('正在確認瀏覽校園…');
    if (changed === 'account') state.context = 'session-b';
    else state.pathname = '/calendar';
    view.rerender(<AppHeader />);
    state.campusLoading = false;
    state.schoolId = 'pu';
    view.rerender(<AppHeader />);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(state.ask).not.toHaveBeenCalled();
  },
);

it('does not reopen or move focus after the pending campus assistant was closed', async () => {
  state.search = '';
  state.schoolId = null;
  state.campusLoading = true;
  const view = render(<AppHeader />);
  const trigger = screen.getByRole('button', { name: '問 nuni' });
  fireEvent.click(trigger);
  await screen.findByText('正在確認瀏覽校園…');
  fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
  state.campusLoading = false;
  state.schoolId = 'pu';
  view.rerender(<AppHeader />);
  await act(async () => {});
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(document.activeElement).toBe(trigger);
  expect(state.ask).not.toHaveBeenCalled();
});

it('does not treat a confirmed all-campus selection as an unresolved campus', async () => {
  state.search = 'campus=all';
  state.schoolId = null;
  const view = render(<AppHeader />);
  fireEvent.click(screen.getByRole('button', { name: '問 nuni' }));
  const field = await screen.findByRole('searchbox', { name: '想做什麼？' });
  fireEvent.change(field, { target: { value: '不限校園的搜尋' } });
  state.schoolId = 'pu';
  view.rerender(<AppHeader />);
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(screen.queryByDisplayValue('不限校園的搜尋')).toBeNull();
});

it('does not revive a confirmed campus conversation after that campus reloads', async () => {
  const view = render(<AppHeader />);
  fireEvent.click(screen.getByRole('button', { name: '問 nuni' }));
  const field = await screen.findByRole('textbox', { name: '問題' });
  fireEvent.change(field, { target: { value: '重新確認校園前的問題' } });
  state.campusLoading = true;
  view.rerender(<AppHeader />);
  expect(screen.queryByRole('dialog')).toBeNull();
  state.campusLoading = false;
  view.rerender(<AppHeader />);
  expect(screen.queryByRole('dialog')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '問 nuni' }));
  expect((await screen.findByRole<HTMLTextAreaElement>('textbox', { name: '問題' })).value).toBe(
    '',
  );
  expect(state.ask).not.toHaveBeenCalled();
});

it('keeps keyboard focus on the page when the first campus resolves after the user moved away', async () => {
  state.search = '';
  state.schoolId = null;
  state.campusLoading = true;
  const content = () => (
    <>
      <button type="button">繼續編輯</button>
      <AppHeader />
    </>
  );
  const view = render(content());
  fireEvent.click(screen.getByRole('button', { name: '問 nuni' }));
  await screen.findByText('正在確認瀏覽校園…');
  const edit = screen.getByRole('button', { name: '繼續編輯' });
  edit.focus();
  state.campusLoading = false;
  state.schoolId = 'pu';
  view.rerender(content());
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(document.activeElement).toBe(edit);
  fireEvent.click(screen.getByRole('button', { name: '問 nuni' }));
  await screen.findByRole('textbox', { name: '問題' });
});

it.each(['account', 'campus', 'route'] as const)(
  'discards the old assistant surface when the %s changes',
  async (changed) => {
    const view = render(<AppHeader />);
    fireEvent.click(screen.getByRole('button', { name: '問 nuni' }));
    const field = await screen.findByRole('textbox', { name: '問題' });
    fireEvent.change(field, { target: { value: '前一個身分的未送出問題' } });
    if (changed === 'account') state.context = 'session-b';
    if (changed === 'campus') state.schoolId = 'nthu';
    if (changed === 'route') {
      state.pathname = '/calendar';
      window.history.replaceState({}, '', '/calendar?campus=pu');
    }
    view.rerender(<AppHeader />);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.queryByDisplayValue('前一個身分的未送出問題')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '問 nuni' }));
    expect((await screen.findByRole<HTMLTextAreaElement>('textbox', { name: '問題' })).value).toBe(
      '',
    );
    expect(state.ask).not.toHaveBeenCalled();
  },
);

it('does not take focus from the current page when an assistant finishes loading late', async () => {
  state.loading = true;
  const content = () => (
    <>
      <button type="button">繼續編輯</button>
      <AppHeader />
    </>
  );
  const view = render(content());
  fireEvent.click(screen.getByRole('button', { name: '問 nuni' }));
  await screen.findByText('正在確認登入狀態…');
  const edit = screen.getByRole('button', { name: '繼續編輯' });
  edit.focus();
  state.loading = false;
  view.rerender(content());
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(document.activeElement).toBe(edit);
  fireEvent.click(screen.getByRole('button', { name: '問 nuni' }));
  await screen.findByRole('textbox', { name: '問題' });
});

it('preserves the current service, filters and campus in the guest assistant login return', async () => {
  state.context = null;
  state.pathname = '/life';
  state.search = 'campus=pu&group=travel&q=公車';
  window.history.replaceState({}, '', '/life?campus=pu&group=travel&q=%E5%85%AC%E8%BB%8A');
  render(<AppHeader />);
  fireEvent.click(screen.getByRole('button', { name: '問 nuni' }));
  const login = await screen.findByRole('link', { name: '登入帳號' });
  const url = new URL(login.getAttribute('href')!, window.location.origin);
  const destination = new URL(url.searchParams.get('returnUrl')!, window.location.origin);
  expect(destination.pathname).toBe('/life');
  expect(destination.hash).toBe('#campus-assistant-entry');
  expect(destination.searchParams.get('group')).toBe('travel');
  expect(destination.searchParams.get('q')).toBe('公車');
  expect(destination.searchParams.get('schoolId')).toBe('pu');
  expect(destination.searchParams.get('campus')).toBe('pu');
  expect(url.searchParams.get('schoolId')).toBe('pu');
});

function sharedAssistantWorkspace(): AssistantWorkspace {
  return {
    open: false,
    hasStarted: false,
    paused: false,
    draft: '',
    setDraft: () => {},
    openWorkspace: () => {},
    requestEntry: () => false,
    minimize: () => {},
    scopeKey: 'workspace',
    identityKey: 'workspace',
  };
}

it('keeps five primary destinations and preserves the service and companion entrances', () => {
  const pathsIn = (element: HTMLElement) =>
    within(element)
      .getAllByRole('link')
      .map((link) => new URL(link.getAttribute('href')!, window.location.origin).pathname);
  const view = render(<AppHeader />);
  const banner = screen.getByRole('banner');
  const header = within(banner);
  const all = pathsIn(banner);

  expect(header.getAllByRole('button', { name: '問 nuni' })).toHaveLength(1);
  expect(banner.querySelectorAll('summary[aria-label="搜尋服務、搜尋與所有服務"]')).toHaveLength(1);
  expect(all.filter((path) => path === '/ai-assistant')).toHaveLength(0);
  expect(all).not.toContain('/search');

  const primary = pathsIn(header.getByRole('navigation', { name: '主要導覽' }));
  expect(new Set(primary).size).toBe(primary.length);
  expect(primary).toEqual(['/', '/classroom', '/life', '/connect', '/profile']);
  const tabs = within(header.getByRole('navigation', { name: '主要導覽' })).getAllByRole('link');
  expect(tabs.map((link) => link.textContent)).toEqual(['今天', '課務', '校園', '交流', '我的']);
  expect(tabs[2]?.getAttribute('aria-current')).toBe('page');
  expect(header.getByRole('link', { name: '通知' }).getAttribute('href')).toContain('/messages?');
  expect(header.getByRole('link', { name: '切換工作' }).getAttribute('href')).toContain('/profile/work?');

  const tools = header.getByRole('navigation', { name: '工作工具' });
  expect(pathsIn(tools)).toEqual(['/explore', '/settings', '/support']);
  expect(header.getAllByRole('link', { name: '通知' })).toHaveLength(1);
  fireEvent.click(header.getByRole('button', { name: '問 nuni' }));
  const panel = within(screen.getByRole('dialog', { name: '問 nuni' }));
  expect(panel.getAllByRole('link', { name: '展開對話' })).toHaveLength(1);
  const workspaceLink = panel.getByRole('link', { name: '展開對話' });
  expect(new URL(workspaceLink.getAttribute('href')!, window.location.origin).pathname).toBe(
    '/ai-assistant',
  );

  view.unmount();
  render(
    <AssistantWorkspaceContext.Provider value={sharedAssistantWorkspace()}>
      <AppHeader />
    </AssistantWorkspaceContext.Provider>,
  );
  expect(pathsIn(screen.getByRole('banner')).filter((path) => path === '/ai-assistant')).toHaveLength(0);
  expect(pathsIn(screen.getByRole('navigation', { name: '工作工具' }))).toEqual([
    '/explore',
    '/settings',
    '/support',
  ]);
  fireEvent.click(screen.getByRole('button', { name: '問 nuni' }));
  expect(screen.queryByRole('dialog', { name: '問 nuni' })).toBeNull();
});

describe('assistant button badge for what nuni noticed', () => {
  // The header reads only the badge count; the rest of the value is never touched here.
  const noticed = (badgeCount: number) => ({ badgeCount }) as AgentPerceptionValue;
  const withNoticed = (badgeCount: number) => (
    <AgentPerceptionContext.Provider value={noticed(badgeCount)}>
      <AppHeader />
    </AgentPerceptionContext.Provider>
  );
  const trigger = () =>
    within(screen.getByRole('banner')).getByRole('button', { name: '問 nuni' });

  it('keeps the button name exactly 「問 nuni」 and describes the count separately', () => {
    render(withNoticed(3));
    const button = trigger();
    expect(button.getAttribute('aria-label')).toBe('問 nuni');
    const describedBy = button.getAttribute('aria-describedby');
    expect(describedBy).toBeTruthy();
    const description = document.getElementById(describedBy!);
    expect(description).not.toBeNull();
    expect(button.contains(description)).toBe(true);
    expect(description!.textContent).toContain('助理注意到 3 件新的事');
    // The visible number is decoration; screen readers get the sentence once, not "3 助理注意到 3…".
    expect(
      within(screen.getByRole('banner')).getByRole('button', {
        name: '問 nuni',
        description: '助理注意到 3 件新的事',
      }),
    ).toBe(button);
    const shown = description!.querySelector('[aria-hidden="true"]');
    expect(shown?.textContent).toBe('3');
  });

  it('shows 9+ above nine but still says the real number', () => {
    render(withNoticed(12));
    const description = document.getElementById(trigger().getAttribute('aria-describedby')!)!;
    expect(description.querySelector('[aria-hidden="true"]')?.textContent).toBe('9+');
    expect(description.textContent).toContain('助理注意到 12 件新的事');
  });

  it('shows exactly nine as 9', () => {
    render(withNoticed(9));
    const description = document.getElementById(trigger().getAttribute('aria-describedby')!)!;
    expect(description.querySelector('[aria-hidden="true"]')?.textContent).toBe('9');
  });

  it('has no badge element and no aria-describedby with nothing new', () => {
    const view = render(withNoticed(0));
    expect(trigger().hasAttribute('aria-describedby')).toBe(false);
    expect(document.getElementById('campus-assistant-noticed-count')).toBeNull();
    expect(view.container.textContent).not.toContain('助理注意到');
  });

  it('drops the badge and the description when the count goes back to zero', () => {
    const view = render(withNoticed(2));
    expect(trigger().getAttribute('aria-describedby')).toBeTruthy();
    view.rerender(withNoticed(0));
    expect(trigger().hasAttribute('aria-describedby')).toBe(false);
    expect(document.getElementById('campus-assistant-noticed-count')).toBeNull();
  });

  it('works unchanged without the perception provider', () => {
    render(<AppHeader />);
    const button = trigger();
    expect(button.hasAttribute('aria-describedby')).toBe(false);
    expect(button.textContent).not.toContain('助理注意到');
    fireEvent.click(button);
    expect(screen.getByRole('dialog', { name: '問 nuni' })).toBeTruthy();
  });

  it('still opens the shared workspace with a badge showing', () => {
    const openWorkspace = vi.fn();
    render(
      <AssistantWorkspaceContext.Provider value={{ ...sharedAssistantWorkspace(), openWorkspace }}>
        {withNoticed(4)}
      </AssistantWorkspaceContext.Provider>,
    );
    fireEvent.click(trigger());
    expect(openWorkspace).toHaveBeenCalledTimes(1);
  });

  it('uses none of the forbidden phrases in the badge', () => {
    render(withNoticed(5));
    const text = document.getElementById('campus-assistant-noticed-count')!.textContent!;
    for (const phrase of ['為你推薦', '智慧', 'AI 幫你']) expect(text).not.toContain(phrase);
  });
});

describe('desktop workspace sidebar', () => {
  const paths = (element: HTMLElement) =>
    within(element)
      .getAllByRole('link')
      .map((link) => new URL(link.getAttribute('href')!, window.location.origin).pathname);

  it('names the five destinations like the tab bar and marks the current one', () => {
    state.pathname = '/life';
    render(<AppHeader />);
    const primary = screen.getByRole('navigation', { name: '主要導覽' });
    expect(
      within(primary)
        .getAllByRole('link')
        .map((link) => link.textContent),
    ).toEqual(['今天', '課務', '校園', '交流', '我的']);
    expect(within(primary).getByRole('link', { name: '校園' }).getAttribute('aria-current')).toBe(
      'page',
    );
    expect(
      screen.queryByRole('navigation', { name: /空間導覽|營運導覽|職員導覽|管理員導覽/ }),
    ).toBeNull();
    expect(screen.queryByRole('link', { name: '回到個人空間' })).toBeNull();
    const switcher = screen.getByLabelText('切換工作空間，目前為個人空間');
    expect(switcher.tagName).toBe('SUMMARY');
  });

  it('shows the role space destinations and a way back to the personal space', () => {
    state.pathname = '/teacher/course/cs101/gradebook';
    state.search = '';
    render(<AppHeader />);
    const role = screen.getByRole('navigation', { name: '教師工作台導覽' });
    expect(paths(role)).toEqual([
      '/teacher',
      '/teacher/content',
      '/teacher/grading',
      '/teacher/attendance',
      '/teacher/requests',
    ]);
    expect(
      within(role).getByRole('link', { name: '批改與成績' }).getAttribute('aria-current'),
    ).toBe('page');
    const tools = screen.getByRole('navigation', { name: '工作工具' });
    expect(paths(tools)).toEqual(['/explore', '/settings', '/support', '/']);
    fireEvent.click(screen.getByLabelText('切換工作空間，目前為教師工作台'));
    const choices = screen.getByRole('list', { name: '工作空間' });
    expect(
      within(choices).getByRole('link', { name: '教師工作台' }).getAttribute('aria-current'),
    ).toBe('true');
    expect(within(choices).getByRole('link', { name: '個人空間' })).toBeTruthy();
  });

  it('keeps exploration separate from campus and closes the switcher on outside focus', () => {
    state.pathname = '/explore';
    render(<AppHeader />);
    const summary = screen.getByLabelText('切換工作空間，目前為個人空間');
    fireEvent.click(summary);
    expect(summary.closest('details')?.open).toBe(true);
    const tools = screen.getByRole('navigation', { name: '工作工具' });
    const explore = within(tools).getByRole('link', { name: '探索' });
    expect(explore.getAttribute('aria-current')).toBe('page');
    const primary = screen.getByRole('navigation', { name: '主要導覽' });
    expect(within(primary).queryByRole('link', { current: 'page' })).toBeNull();
    act(() => explore.focus());
    expect(summary.closest('details')?.open).toBe(false);
    expect(document.activeElement).toBe(explore);
  });

  it('closes the switcher with Escape and returns focus to it', () => {
    render(<AppHeader />);
    const summary = screen.getByLabelText('切換工作空間，目前為個人空間');
    const details = summary.closest('details')!;
    fireEvent.click(summary);
    const work = screen.getByRole('link', { name: '切換工作' });
    expect(work.closest('details')).toBe(details);
    const destination = new URL(work.getAttribute('href')!, window.location.origin);
    expect(destination.pathname).toBe('/profile/work');
    expect(Object.fromEntries(destination.searchParams)).toEqual({
      schoolId: 'pu',
      campus: 'pu',
      school: 'PU',
    });
    fireEvent.keyDown(work, { key: 'Escape', isComposing: true });
    expect(details.open).toBe(true);
    fireEvent.keyDown(work, { key: 'Escape' });
    expect(details.open).toBe(false);
    expect(document.activeElement).toBe(summary);
  });
});
