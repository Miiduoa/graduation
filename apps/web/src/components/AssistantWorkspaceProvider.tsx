'use client';

import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type ReactNode,
  type SetStateAction,
} from 'react';
import { createPortal } from 'react-dom';
import Link from 'next/link';
import { NuniDesignIcon } from './NuniDesignIcon';
import { usePathname, useSearchParams } from 'next/navigation';
import type { AssistantWorkContext } from '@campus/shared/src/assistantRoleWorkflows';
import { resetGuideSession } from '@/features/guide/session';
import { useNuniSession } from '@/features/nuni/Session';
import { useCampusBrowseContext } from '@/lib/useCampusBrowseContext';
import { useLocationHash } from '@/lib/useLocationHash';
import { useAssistantFollowthrough } from '@/lib/useAssistantFollowthrough';
import { useAgentAwareness } from '@/lib/useAgentAwareness';
import { currentAgentAttention } from '@/lib/agentAwarenessView';
import { assistantFollowthroughNeedsAttention } from '@/lib/assistantFollowthrough';
import { AssistantFollowthrough } from '@/features/nuni/assistant/AssistantFollowthrough';
import { AssistantFollowthroughContext } from './AssistantFollowthroughContext';
import { AgentAwarenessContext } from './AgentAwarenessContext';
import { AwarenessBriefing } from './AwarenessBriefing';
import { useOptionalAgentPerception } from './agentPerception/AgentPerceptionContext';
import { AgentNoticed } from './agentPerception/AgentNoticed';
import { AssistantLinkNavigation } from './AssistantReplyLink';
import { isCurrentTabNavigationClick } from '@/lib/currentTabNavigation';
import { useAuth } from './AuthGuard';
import { useAssistantEnabled } from './AssistantEnabledProvider';
import {
  ASSISTANT_WORKSPACE_ID,
  ASSISTANT_CONVERSATION_UNAVAILABLE,
  AssistantConversationHandoffContext,
  AssistantWorkspaceContext,
  AssistantWorkspaceHandoffContext,
  AssistantWorkspacePageHostContext,
  acceptsAssistantWorkspaceRoute,
  type AssistantWorkspace,
  type AssistantWorkspaceEntryRequest,
  type AssistantWorkspaceEntryHandler,
  type AssistantConversationOpenHandler,
  type AssistantConversationOpenResult,
} from './AssistantWorkspaceContext';
import styles from './AssistantWorkspace.module.css';

const TodayCampusEntry = lazy(async () => ({
  default: (await import('./TodayCampusEntry')).TodayCampusEntry,
}));

type WorkspaceState = {
  ownerKey: string;
  identityKey: string;
  schoolId: string | null;
  schoolName: string;
  generation: number;
  open: boolean;
  hasStarted: boolean;
  draft: string;
  focusRequest: number;
  /**
   * How the latest open treats the typing field. Opened to read what the device noticed, the panel
   * starts at its top: `quiet` gives the field focus without scrolling down to it; `hold` (a touch
   * screen) leaves it unfocused, because focus would raise the keyboard over the list.
   */
  reading: 'off' | 'quiet' | 'hold';
  workContext?: AssistantWorkContext;
};

function emptyWorkspace(
  ownerKey: string,
  identityKey: string,
  schoolId: string | null,
  schoolName: string,
  generation = 0,
): WorkspaceState {
  return {
    ownerKey,
    identityKey,
    schoolId,
    schoolName,
    generation,
    open: false,
    hasStarted: false,
    draft: '',
    focusRequest: 0,
    reading: 'off',
  };
}

/** A finger is the first pointer here, so focusing a text field brings up the on-screen keyboard. */
function touchFirst(): boolean {
  try {
    return typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches;
  } catch {
    return false;
  }
}

function isAssistantAnchor(hash: string): boolean {
  return hash === '#campus-assistant-entry' || hash === '#today-voice-entry';
}

function taskRouteWithoutCampus(route: string): string {
  const url = new URL(route, 'https://campus.local');
  for (const key of ['campus', 'schoolId', 'school']) url.searchParams.delete(key);
  url.searchParams.sort();
  return url.pathname + url.search;
}

function clearAssistantAnchor() {
  if (!isAssistantAnchor(window.location.hash)) return;
  try {
    window.history.replaceState(
      window.history.state,
      '',
      window.location.pathname + window.location.search,
    );
    window.dispatchEvent(new HashChangeEvent('hashchange'));
  } catch {
    // Restricted History access must not prevent closing the workspace.
  }
}

function stopAssistantVoice(panel: HTMLElement | null) {
  panel
    ?.querySelectorAll<HTMLButtonElement>(
      '[data-voice-input][aria-pressed="true"], [data-voice-playback][aria-pressed="true"]',
    )
    .forEach((button) => button.click());
}

/** One in-memory conversation follows navigation within the same verified identity.
 * Only the assistant is replaced on a scope change; page editors stay mounted. */
export function AssistantWorkspaceProvider({ children }: { children: ReactNode }) {
  const auth = useAuth();
  const nuni = useNuniSession();
  const campus = useCampusBrowseContext();
  const enabled = useAssistantEnabled();
  const pathname = usePathname();
  const params = useSearchParams();
  const hash = useLocationHash();
  // Routes and filters never own a conversation. A refresh that retains the
  // exact identity pauses it; a different or failed identity discards it.
  const identityKey = JSON.stringify([
    auth.user?.uid ?? null,
    nuni.session?.context ?? null,
    nuni.session?.platformAccountId ?? null,
    enabled,
  ]);
  const failureKey = JSON.stringify([
    Boolean(auth.error),
    Boolean(nuni.error),
    nuni.pendingLogout,
    campus.status === 'error',
  ]);
  const failed = Boolean(
    auth.error || nuni.error || nuni.pendingLogout || campus.status === 'error',
  );
  const paused = auth.loading || nuni.loading || campus.status === 'loading';
  const observableIdentity =
    auth.user || nuni.session || (!auth.loading && !nuni.loading) ? identityKey : null;
  const guest = !auth.user && !nuni.session && !auth.loading && !nuni.loading;
  const signedIn = Boolean(auth.user || nuni.session);
  useEffect(() => {
    // A visitor's public-data conversation never follows them into an account.
    if (signedIn) resetGuideSession();
  }, [signedIn]);
  const initialOwnerKey = JSON.stringify([identityKey, campus.schoolId, failureKey]);
  const [saved, setSaved] = useState(() =>
    emptyWorkspace(initialOwnerKey, identityKey, campus.schoolId, campus.schoolName),
  );
  // CampusProviders temporarily hides the selected school during a same-user
  // pageshow/visibility refresh. Reuse only this exact identity's known school.
  const schoolId =
    campus.status === 'loading' && !failed && saved.identityKey === identityKey
      ? saved.schoolId
      : campus.schoolId;
  const schoolName =
    campus.status === 'loading' && !failed && saved.identityKey === identityKey
      ? saved.schoolName
      : campus.schoolName;
  const ownerKey = JSON.stringify([identityKey, schoolId, failureKey]);
  const unselectedOwnerKey = JSON.stringify([identityKey, null, failureKey]);
  // Reset before committing children. An effect-only reset could briefly show
  // another account's draft or allow an old async callback to restore it.
  let state = saved;
  if (saved.ownerKey !== ownerKey) {
    state = emptyWorkspace(ownerKey, identityKey, schoolId, schoolName, saved.generation + 1);
    if (
      !failed &&
      schoolId !== null &&
      saved.schoolId === null &&
      saved.ownerKey === unselectedOwnerKey
    ) {
      // A question typed before choosing any campus has no prior school owner.
      // Bind only that same identity's unsent text and presentation state. The
      // new generation still replaces the engine and invalidates old callbacks.
      state = {
        ...state,
        draft: saved.draft,
        open: saved.open,
        hasStarted: saved.hasStarted,
        workContext: saved.workContext,
      };
    }
    setSaved(state);
  }
  const generation = state.generation;
  // The epoch prevents Alice → Bob → Alice from reviving a callback belonging
  // to the first Alice session, even if all supplied identity strings repeat.
  const scopeKey = JSON.stringify([ownerKey, generation]);
  // One verified reader serves the whole site, including the home page and
  // later conversations. A hidden chat is not a stopped task lifecycle.
  const followthrough = useAssistantFollowthrough(
    enabled &&
      !failed &&
      !paused &&
      schoolId &&
      nuni.session?.context &&
      nuni.session.platformAccountId
      ? { context: nuni.session.context, accountId: nuni.session.platformAccountId, schoolId }
      : null,
  );
  const awareness = useAgentAwareness(
    enabled &&
      !failed &&
      !paused &&
      schoolId &&
      nuni.session?.context &&
      nuni.session.platformAccountId
      ? { context: nuni.session.context, accountId: nuni.session.platformAccountId, schoolId }
      : null,
  );
  const awarenessAttention =
    awareness.stale || !awareness.snapshot ? 0 : currentAgentAttention(awareness.snapshot).length;
  // What this device noticed by itself; absent where the attention layer is not mounted.
  const perception = useOptionalAgentPerception();
  const noticedCount = perception?.badgeCount ?? 0;
  // Read at the moment of opening: the callers that open the workspace keep one stable callback.
  const noticedNow = useRef(noticedCount);
  useLayoutEffect(() => {
    noticedNow.current = noticedCount;
  }, [noticedCount]);
  const attentionCount =
    followthrough.paused || !followthrough.checkedAt
      ? 0
      : followthrough.items.filter(assistantFollowthroughNeedsAttention).length;
  const [incoming, setIncoming] = useState<{
    scopeKey: string;
    entry: AssistantWorkspaceEntryRequest;
    replace: string | null;
    attempted: boolean;
    error?: string;
  } | null>(null);
  if (incoming && incoming.scopeKey !== scopeKey) setIncoming(null);
  const pendingEntry = incoming?.scopeKey === scopeKey ? incoming : null;
  const receiver = useRef<AssistantWorkspaceEntryHandler | null>(null);
  const conversationReceiver = useRef<{
    scopeKey: string;
    open: AssistantConversationOpenHandler;
  } | null>(null);
  const [receiverVersion, setReceiverVersion] = useState(0);
  const panel = useRef<HTMLElement>(null);
  const companionHost = useRef<HTMLDivElement>(null);
  const [pageHost, setPageHost] = useState<HTMLDivElement | null>(null);
  const [inlineHost, setInlineHost] = useState<HTMLDivElement | null>(null);
  const [portalHost, setPortalHost] = useState<HTMLDivElement | null>(null);
  const pagePresentation =
    pathname === '/ai-assistant' && acceptsAssistantWorkspaceRoute(params) && pageHost !== null;
  // Today's own composer answers below itself; the panel over the page is for every other page.
  const inlinePresentation = !pagePresentation && inlineHost !== null;
  const presentation = pagePresentation ? 'workspace' : inlinePresentation ? 'inline' : 'companion';
  const [previousPage, setPreviousPage] = useState<{ scopeKey: string; href: string } | null>(null);
  const query = params?.toString();
  const currentPage =
    pathname && pathname !== '/ai-assistant'
      ? pathname + (query ? '?' + query : '') + (isAssistantAnchor(hash) ? '' : hash)
      : null;
  if (currentPage && (previousPage?.scopeKey !== scopeKey || previousPage.href !== currentPage))
    setPreviousPage({ scopeKey, href: currentPage });
  const assistantHref =
    '/ai-assistant' + (schoolId ? '?campus=' + encodeURIComponent(schoolId) : '');
  const returnHref =
    previousPage?.scopeKey === scopeKey
      ? previousPage.href
      : '/' + (schoolId ? '?campus=' + encodeURIComponent(schoolId) : '');
  // The target passed to createPortal never changes. Moving this host changes
  // layout without resetting the conversation, consent, requests or journals.
  const attachCompanionHost = useCallback((element: HTMLDivElement | null) => {
    companionHost.current = element;
    if (element)
      setPortalHost((previous) => {
        if (previous) return previous;
        const host = element.ownerDocument.createElement('div');
        host.className = styles.wsPortal;
        return host;
      });
  }, []);
  useLayoutEffect(() => () => portalHost?.remove(), [portalHost]);
  useLayoutEffect(() => {
    if (!portalHost) return;
    const destination =
      pagePresentation && pageHost?.isConnected
        ? pageHost
        : inlinePresentation && inlineHost?.isConnected
          ? inlineHost
          : companionHost.current;
    if (!destination || portalHost.parentNode === destination) return;
    const active = document.activeElement;
    const focused = active instanceof HTMLElement && portalHost.contains(active) ? active : null;
    const selection =
      focused instanceof HTMLInputElement || focused instanceof HTMLTextAreaElement
        ? {
            start: focused.selectionStart,
            end: focused.selectionEnd,
            direction: focused.selectionDirection,
          }
        : null;
    destination.appendChild(portalHost);
    // Reparenting can blur a focused editor. Restore only that lost focus;
    // an intentional focus in the destination page always takes precedence.
    if (
      focused &&
      state.open &&
      !paused &&
      focused.isConnected &&
      !focused.closest('[hidden], [inert]') &&
      document.activeElement === document.body
    ) {
      focused.focus({ preventScroll: true });
      if (
        selection?.start != null &&
        selection.end != null &&
        (focused instanceof HTMLInputElement || focused instanceof HTMLTextAreaElement)
      )
        focused.setSelectionRange(selection.start, selection.end, selection.direction ?? undefined);
    }
  }, [portalHost, pageHost, pagePresentation, inlineHost, inlinePresentation, state.open, paused]);
  const openingTrigger = useRef<HTMLElement | null>(null);
  const activeScope = useRef({ ownerKey, generation, paused, entryPending: !!pendingEntry });
  useLayoutEffect(() => {
    activeScope.current = { ownerKey, generation, paused, entryPending: !!pendingEntry };
    if (paused) stopAssistantVoice(panel.current);
  }, [ownerKey, generation, paused, pendingEntry]);
  useLayoutEffect(() => {
    openingTrigger.current = null;
  }, [scopeKey]);

  const setDraft: Dispatch<SetStateAction<string>> = useCallback(
    (update) => {
      if (
        activeScope.current.ownerKey !== ownerKey ||
        activeScope.current.generation !== generation ||
        activeScope.current.paused
      )
        return;
      setSaved((previous) =>
        previous.ownerKey === ownerKey && previous.generation === generation
          ? {
              ...previous,
              draft: typeof update === 'function' ? update(previous.draft) : update,
            }
          : previous,
      );
    },
    [ownerKey, generation, setSaved],
  );

  /**
   * `toRead`: the open is to see what was noticed, not to type. Decided by the caller, because only
   * the caller knows why it opens: a count on the trigger is a reason to read, a question handed in
   * or a return to the typing field is not.
   */
  const reveal = useCallback(
    (options: { workContext?: AssistantWorkContext } | undefined, toRead: boolean) => {
      if (
        activeScope.current.ownerKey !== ownerKey ||
        activeScope.current.generation !== generation ||
        activeScope.current.paused
      )
        return;
      const reading: WorkspaceState['reading'] = !toRead ? 'off' : touchFirst() ? 'hold' : 'quiet';
      const focused = document.activeElement;
      if (
        focused instanceof HTMLElement &&
        focused !== document.body &&
        !panel.current?.contains(focused)
      ) {
        openingTrigger.current = focused;
      }
      setSaved((previous) =>
        previous.ownerKey === ownerKey && previous.generation === generation
          ? {
              ...previous,
              open: true,
              hasStarted: true,
              focusRequest: previous.focusRequest + 1,
              reading,
              ...(options?.workContext ? { workContext: options.workContext } : {}),
            }
          : previous,
      );
    },
    [ownerKey, generation, setSaved],
  );
  // A question submitted on Today is sent once the conversation can take it, never
  // a second time: the count only grows with a new submit, and is not saved.
  const [sendRequest, setSendRequest] = useState({ scopeKey, count: 0, asked: false });
  if (sendRequest.scopeKey !== scopeKey) setSendRequest({ scopeKey, count: 0, asked: false });
  const openWorkspace = useCallback(
    (options?: {
      workContext?: AssistantWorkContext;
      toType?: boolean;
      send?: boolean;
      asked?: boolean;
    }) => {
      const asked = Boolean(options?.send || options?.asked);
      reveal(options, noticedNow.current > 0 && !options?.workContext && !options?.toType && !asked);
      if (activeScope.current.paused) return;
      setSendRequest((current) =>
        current.scopeKey !== scopeKey
          ? current
          : { ...current, count: current.count + (options?.send ? 1 : 0), asked },
      );
    },
    [reveal, scopeKey],
  );

  const handoff = useMemo(
    () => ({
      register(handler: NonNullable<typeof receiver.current>) {
        receiver.current = handler;
        setReceiverVersion((version) => version + 1);
        return () => {
          if (receiver.current === handler) {
            receiver.current = null;
            setReceiverVersion((version) => version + 1);
          }
        };
      },
    }),
    [],
  );

  const conversationHandoff = useMemo(
    () => ({
      register(open: AssistantConversationOpenHandler) {
        const registered = { scopeKey, open };
        conversationReceiver.current = registered;
        return () => {
          if (conversationReceiver.current === registered) conversationReceiver.current = null;
        };
      },
    }),
    [scopeKey],
  );
  const openConversation = useCallback(
    (conversationKey: string): AssistantConversationOpenResult => {
      if (
        !enabled || failed || campus.status !== 'ready' || !schoolId ||
        activeScope.current.ownerKey !== ownerKey ||
        activeScope.current.generation !== generation ||
        activeScope.current.paused
      ) return { ok: false, message: '目前無法開啟對話，請確認登入與校園後重試。' };
      if (activeScope.current.entryPending)
        return { ok: false, message: '請先處理待帶入的問題，再開啟其他對話。' };
      const registered = conversationReceiver.current;
      if (registered?.scopeKey !== scopeKey)
        return { ok: false, message: ASSISTANT_CONVERSATION_UNAVAILABLE };
      const result = registered.open(conversationKey);
      if (result.ok) openWorkspace();
      return result;
    },
    [enabled, failed, campus.status, schoolId, ownerKey, generation, scopeKey, openWorkspace],
  );

  const requestEntry = useCallback(
    (entry: AssistantWorkspaceEntryRequest) => {
      if (
        activeScope.current.ownerKey !== ownerKey ||
        activeScope.current.generation !== generation ||
        activeScope.current.paused ||
        failed ||
        campus.status !== 'ready' ||
        !schoolId ||
        (entry.schoolId != null && entry.schoolId !== schoolId)
      )
        return false;
      const prompt = entry.prompt.trim().slice(0, 1000);
      if (!prompt) {
        openWorkspace();
        return true;
      }
      setIncoming({ scopeKey, entry: { ...entry, prompt }, replace: null, attempted: false });
      openWorkspace({ toType: true });
      return true;
    },
    [ownerKey, generation, failed, campus.status, schoolId, scopeKey, openWorkspace],
  );

  const replacesDraft = Boolean(
    pendingEntry && state.draft.trim() && state.draft !== pendingEntry.entry.prompt,
  );
  const reviewEntry = pendingEntry && replacesDraft ? pendingEntry.entry : null;
  useLayoutEffect(() => {
    if (!paused && state.open && reviewEntry)
      panel.current
        ?.querySelector<HTMLButtonElement>('[data-workspace-entry-review] button')
        ?.focus({ preventScroll: true });
    // A same-identity pause/resume must not reclaim focus.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.open, reviewEntry]);
  useEffect(() => {
    if (
      !pendingEntry ||
      pendingEntry.attempted ||
      paused ||
      !state.open ||
      (replacesDraft && pendingEntry.replace !== state.draft)
    )
      return;
    // Guests use the existing public service finder. Signed-in entries wait for
    // their real engine so its operation/profile lock remains authoritative.
    if (!receiver.current && (auth.user || nuni.session)) return;
    const result = receiver.current?.(pendingEntry.entry) ?? { ok: true as const };
    if (!result.ok) {
      setIncoming((current) =>
        current === pendingEntry ? { ...current, attempted: true, error: result.message } : current,
      );
      return;
    }
    setDraft(pendingEntry.entry.prompt);
    setSaved((current) =>
      current.ownerKey === ownerKey && current.generation === generation
        ? {
            ...current,
            focusRequest: current.focusRequest + 1,
            reading: 'off',
            ...(pendingEntry.entry.workContext
              ? { workContext: pendingEntry.entry.workContext }
              : {}),
          }
        : current,
    );
    setIncoming((current) => (current === pendingEntry ? null : current));
  }, [
    pendingEntry,
    paused,
    state.open,
    state.draft,
    replacesDraft,
    receiverVersion,
    auth.user,
    nuni.session,
    setDraft,
    ownerKey,
    generation,
  ]);

  const minimize = useCallback(
    (restoreFocus = true) => {
      if (
        activeScope.current.ownerKey !== ownerKey ||
        activeScope.current.generation !== generation
      )
        return;
      stopAssistantVoice(panel.current);
      setSaved((previous) =>
        previous.ownerKey === ownerKey && previous.generation === generation
          ? { ...previous, open: false }
          : previous,
      );
      clearAssistantAnchor();
      if (restoreFocus) {
        const trigger = openingTrigger.current;
        const fallback = document.querySelector<HTMLElement>('[data-assistant-workspace-trigger]');
        (trigger?.isConnected ? trigger : fallback)?.focus({ preventScroll: true });
      }
    },
    [ownerKey, generation, setSaved],
  );

  // The companion panel enters when it opens (not when its portal host moves);
  // closing keeps `hidden` immediate and lets CSS fade the panel out.
  const [entering, setEntering] = useState(false);
  const [seenOpen, setSeenOpen] = useState(state.open);
  if (seenOpen !== state.open) {
    setSeenOpen(state.open);
    setEntering(state.open);
  }

  const focusedRequest = useRef('');
  useLayoutEffect(() => {
    const request = `${scopeKey}:${state.focusRequest}`;
    if (!state.open || !state.focusRequest || paused || focusedRequest.current === request) return;
    focusedRequest.current = request;
    panel.current?.focus({ preventScroll: true });
    if (inlinePresentation) panel.current?.scrollIntoView?.({ block: 'nearest' });
    if (state.reading !== 'off') {
      // What was noticed is the first thing in the panel; a place kept from last time would hide it.
      const body = panel.current?.querySelector<HTMLElement>('[data-assistant-scroll-root]');
      if (body) body.scrollTop = 0;
    }
    // `reading` is set by the same update that makes the request.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scopeKey, state.open, state.focusRequest, paused]);

  const routeKey = `${pathname ?? ''}?${params?.toString() ?? ''}`;
  const workspaceRoute =
    pathname === '/ai-assistant' &&
    campus.status === 'ready' &&
    acceptsAssistantWorkspaceRoute(params);
  const routeReady = pathname !== '/ai-assistant' || campus.status === 'ready';
  const scopedAssistantRoute =
    pathname === '/ai-assistant' && !acceptsAssistantWorkspaceRoute(params);
  const lastLocation = useRef<{
    routeKey: string;
    hash: string;
    scopeKey: string;
    ownerKey: string;
  } | null>(null);
  useEffect(() => {
    // App Router may commit pushState after this render's hash snapshot. Read
    // the committed destination before deciding to collapse, or a login-return
    // anchor can be mistaken for a normal route change and cleared by minimize.
    const committedHash = window.location.hash;
    const previous = lastLocation.current;
    lastLocation.current = { routeKey, hash: committedHash, scopeKey, ownerKey };
    // Preference hydration and the router's campus aliases can commit on
    // separate renders. Neither changes the task within this exact owner.
    const campusAliasRewrite =
      previous &&
      !failed &&
      schoolId !== null &&
      (previous.ownerKey === unselectedOwnerKey || previous.ownerKey === ownerKey) &&
      taskRouteWithoutCampus(previous.routeKey) === taskRouteWithoutCampus(routeKey);
    const changed =
      !previous ||
      previous.routeKey !== routeKey ||
      previous.hash !== committedHash ||
      previous.scopeKey !== scopeKey;
    if (
      routeReady &&
      !scopedAssistantRoute &&
      (isAssistantAnchor(committedHash) || workspaceRoute)
    ) {
      // Returning from login only opens the composer. It never submits a draft.
      // The anchor names the typing field, so that open is to type; the assistant page may open to read.
      if (!paused && (changed || !state.hasStarted))
        reveal(undefined, !isAssistantAnchor(committedHash) && noticedNow.current > 0);
    } else if (changed && previous && previous.routeKey !== routeKey && !campusAliasRewrite) {
      minimize(false);
    }
  }, [
    routeKey,
    workspaceRoute,
    routeReady,
    scopedAssistantRoute,
    hash,
    scopeKey,
    ownerKey,
    unselectedOwnerKey,
    failed,
    schoolId,
    paused,
    state.hasStarted,
    reveal,
    minimize,
  ]);

  const asked = sendRequest.scopeKey === scopeKey && sendRequest.asked;
  // One conversation, one way in: the header trigger (and Today's composer,
  // which is the same conversation inline). Nothing floats over the page to
  // resume a task or announce what was noticed; counts ride on the header
  // trigger, and the noticed list waits inside the opened panel.

  const value = useMemo<AssistantWorkspace>(
    () => ({
      open: state.open,
      hasStarted: state.hasStarted,
      attentionCount: attentionCount + awarenessAttention,
      paused,
      draft: paused ? '' : state.draft,
      setDraft,
      openWorkspace,
      openConversation,
      requestEntry,
      minimize,
      scopeKey,
      identityKey: observableIdentity,
      presentation,
      guest,
      registerInlineHost: setInlineHost,
    }),
    [
      state.open,
      state.hasStarted,
      attentionCount,
      awarenessAttention,
      state.draft,
      paused,
      setDraft,
      openWorkspace,
      openConversation,
      requestEntry,
      minimize,
      scopeKey,
      observableIdentity,
      presentation,
      guest,
    ],
  );

  return (
    <AssistantWorkspaceContext.Provider value={value}>
      <AgentAwarenessContext.Provider value={awareness}>
        <AssistantFollowthroughContext.Provider value={followthrough}>
          <AssistantWorkspacePageHostContext.Provider value={setPageHost}>
            {children}
            <div ref={attachCompanionHost} className={styles.wsPortal} />
            {state.hasStarted &&
              portalHost &&
              createPortal(
                <section
                  ref={panel}
                  id={ASSISTANT_WORKSPACE_ID}
                  className={[
                    styles.wsPanel,
                    pagePresentation
                      ? styles.wsPagePanel
                      : inlinePresentation
                        ? styles.wsInlinePanel
                        : entering
                          ? styles.wsEntering
                          : '',
                  ]
                    .filter(Boolean)
                    .join(' ')}
                  data-assistant-presentation={presentation}
                  hidden={!state.open}
                  inert={!state.open || undefined}
                  onAnimationEnd={(event) => {
                    if (event.target === event.currentTarget) setEntering(false);
                  }}
                  role="region"
                  aria-label="nuni 對話"
                  tabIndex={-1}
                  onKeyDown={(event) => {
                    if (
                      event.key !== 'Escape' ||
                      event.defaultPrevented ||
                      event.nativeEvent.isComposing ||
                      event.nativeEvent.keyCode === 229
                    )
                      return;
                    event.preventDefault();
                    event.stopPropagation();
                    minimize();
                  }}
                >
                  <header className={styles.wsHeader}>
                    <div className={styles.wsHeading}>
                      <NuniDesignIcon name="markHeader" />
                      {/* On Today the section's own 「問 nuni」 heading already names this conversation. */}
                      {pagePresentation ? (
                        <h1 id="campus-assistant-workspace-title">問 nuni</h1>
                      ) : inlinePresentation ? null : (
                        <h2 id="campus-assistant-workspace-title">問 nuni</h2>
                      )}
                      {schoolName && <span className={styles.wsEyebrow}>{schoolName}</span>}
                    </div>
                    <div className={styles.wsHeaderActions}>
                      {pagePresentation ? (
                        <Link
                          className={styles.wsExpand}
                          href={returnHref}
                          aria-label="回到剛才頁面"
                          title="回到剛才頁面"
                          onClick={(event) => {
                            if (isCurrentTabNavigationClick(event, event.currentTarget))
                              minimize(false);
                          }}
                        >
                          <span aria-hidden="true">←</span>
                          <span>返回</span>
                        </Link>
                      ) : (
                        <Link
                          className={styles.wsExpand}
                          href={assistantHref}
                          aria-label="展開對話"
                        >
                          <svg
                            viewBox="0 0 24 24"
                            width="18"
                            height="18"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth="1.7"
                            aria-hidden="true"
                          >
                            <path
                              d="M14 4h6v6M20 4l-7 7M10 20H4v-6M4 20l7-7"
                              strokeLinecap="round"
                              strokeLinejoin="round"
                            />
                          </svg>
                          <span>展開</span>
                        </Link>
                      )}
                      <button
                        type="button"
                        className={styles.wsClose}
                        aria-label="收合"
                        title="收合"
                        onClick={() => minimize()}
                      >
                        <svg
                          viewBox="0 0 24 24"
                          width="20"
                          height="20"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="1.7"
                          aria-hidden="true"
                        >
                          <path d="M6 12h12" strokeLinecap="round" />
                        </svg>
                        <span>收合</span>
                      </button>
                    </div>
                  </header>
                  <div
                    className={styles.wsBody}
                    data-assistant-scroll-root
                    tabIndex={pagePresentation ? 0 : undefined}
                    role={pagePresentation ? 'group' : undefined}
                    aria-label={pagePresentation ? '助理工作內容' : undefined}
                  >
                    {!paused && pendingEntry && (replacesDraft || pendingEntry.error) && (
                      <section
                        className={styles.wsHandoff}
                        aria-label="帶入新的問題"
                        data-workspace-entry-review
                      >
                        <h3>{replacesDraft ? '目前還有未送出的草稿' : '目前任務尚未完成'}</h3>
                        <p>
                          {replacesDraft
                            ? '確認後才會用這個問題取代草稿；目前對話與已確認的安排會保留。'
                            : '先處理目前的安排，再選擇帶入新問題。'}
                        </p>
                        <blockquote>{pendingEntry.entry.prompt}</blockquote>
                        {pendingEntry.error && <p role="alert">{pendingEntry.error}</p>}
                        <div className={styles.wsHandoffActions}>
                          <button
                            type="button"
                            onClick={() => {
                              setIncoming(null);
                              openWorkspace();
                            }}
                          >
                            保留目前任務
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setIncoming((current) =>
                                current?.scopeKey === scopeKey
                                  ? {
                                      ...current,
                                      replace: state.draft,
                                      attempted: false,
                                      error: undefined,
                                    }
                                  : null,
                              )
                            }
                          >
                            {replacesDraft ? '取代草稿並帶入' : '帶入問題'}
                          </button>
                        </div>
                      </section>
                    )}
                    {paused && (
                      <p className={styles.wsLoading} role="status">
                        正在確認登入與校園狀態，完成後會接續原本的任務。
                      </p>
                    )}
                    <div hidden={paused} inert={paused}>
                      <AssistantLinkNavigation.Provider value={() => minimize(false)}>
                        {/* A question just asked is what the panel is for; what was noticed
                            waits for the next open instead of pushing the answer down.
                            The conversation below has the only typing field. */}
                        {!asked && (
                          <AgentNoticed
                            visible={state.open && !paused}
                            onAsk={(prompt) => requestEntry({ prompt })}
                          />
                        )}
                        <AwarenessBriefing awareness={awareness} />
                      </AssistantLinkNavigation.Provider>
                      {followthrough.scopeKey && (
                        <AssistantLinkNavigation.Provider value={() => minimize(false)}>
                          <AssistantFollowthrough
                            items={followthrough.items}
                            loading={followthrough.loading}
                            checkedAt={followthrough.checkedAt}
                            error={followthrough.error}
                            paused={followthrough.paused}
                            blocked={false}
                            onRefresh={() => {
                              void followthrough.refresh({ force: true });
                            }}
                            onPause={followthrough.setPaused}
                          />
                        </AssistantLinkNavigation.Provider>
                      )}
                      <Suspense
                        fallback={
                          <p className={styles.wsLoading} role="status">
                            正在開啟 nuni…
                          </p>
                        }
                      >
                        <AssistantWorkspaceHandoffContext.Provider value={handoff}>
                          <AssistantConversationHandoffContext.Provider value={conversationHandoff}>
                            <TodayCampusEntry
                              key={scopeKey}
                              active={state.open}
                              paused={paused}
                              focusRequest={
                                state.reading === 'hold' ||
                                (pendingEntry && (replacesDraft || pendingEntry.error))
                                  ? 0
                                  : state.focusRequest
                              }
                              quietFocus={state.reading === 'quiet'}
                              returnAnchor="campus-assistant-entry"
                              preferredWorkContext={state.workContext}
                              inlineDraft={{ text: state.draft, setText: setDraft }}
                              sendRequest={sendRequest.scopeKey === scopeKey ? sendRequest.count : 0}
                              onNavigate={() => minimize(false)}
                            />
                          </AssistantConversationHandoffContext.Provider>
                        </AssistantWorkspaceHandoffContext.Provider>
                      </Suspense>
                    </div>
                  </div>
                </section>,
                portalHost,
              )}
          </AssistantWorkspacePageHostContext.Provider>
        </AssistantFollowthroughContext.Provider>
      </AgentAwarenessContext.Provider>
    </AssistantWorkspaceContext.Provider>
  );
}
