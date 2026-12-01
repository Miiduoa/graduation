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
import { usePathname, useSearchParams } from 'next/navigation';
import type { AssistantWorkContext } from '@campus/shared/src/assistantRoleWorkflows';
import { useNuniSession } from '@/features/nuni/Session';
import { useCampusBrowseContext } from '@/lib/useCampusBrowseContext';
import { useLocationHash } from '@/lib/useLocationHash';
import { useAuth } from './AuthGuard';
import { useAssistantEnabled } from './AssistantEnabledProvider';
import {
  ASSISTANT_WORKSPACE_ID,
  AssistantWorkspaceContext,
  AssistantWorkspaceHandoffContext,
  acceptsAssistantWorkspaceRoute,
  type AssistantWorkspace,
  type AssistantWorkspaceEntryRequest,
  type AssistantWorkspaceEntryHandler,
} from './AssistantWorkspaceContext';
import { CampusIcon } from './CampusIcon';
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
  };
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
  const observableIdentity = auth.user || nuni.session || (!auth.loading && !nuni.loading)
    ? identityKey : null;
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
    if (!failed && schoolId !== null && saved.schoolId === null && saved.ownerKey === unselectedOwnerKey) {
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
  const [receiverVersion, setReceiverVersion] = useState(0);
  const panel = useRef<HTMLElement>(null);
  const openingTrigger = useRef<HTMLElement | null>(null);
  const activeScope = useRef({ ownerKey, generation, paused });
  useLayoutEffect(() => {
    activeScope.current = { ownerKey, generation, paused };
    if (paused) stopAssistantVoice(panel.current);
  }, [ownerKey, generation, paused]);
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

  const openWorkspace = useCallback(
    (options?: { workContext?: AssistantWorkContext }) => {
      if (
        activeScope.current.ownerKey !== ownerKey ||
        activeScope.current.generation !== generation ||
        activeScope.current.paused
      )
        return;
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
              ...(options?.workContext ? { workContext: options.workContext } : {}),
            }
          : previous,
      );
    },
    [ownerKey, generation, setSaved],
  );

  const handoff = useMemo(() => ({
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
  }), []);

  const requestEntry = useCallback((entry: AssistantWorkspaceEntryRequest) => {
    if (activeScope.current.ownerKey !== ownerKey ||
        activeScope.current.generation !== generation || activeScope.current.paused || failed ||
        campus.status !== 'ready' || !schoolId ||
        (entry.schoolId != null && entry.schoolId !== schoolId)) return false;
    const prompt = entry.prompt.trim().slice(0, 1000);
    if (!prompt) { openWorkspace(); return true; }
    setIncoming({ scopeKey, entry: { ...entry, prompt }, replace: null, attempted: false });
    openWorkspace();
    return true;
  }, [ownerKey, generation, failed, campus.status, schoolId, scopeKey, openWorkspace]);

  const replacesDraft = Boolean(pendingEntry && state.draft.trim() && state.draft !== pendingEntry.entry.prompt);
  const reviewEntry = pendingEntry && replacesDraft ? pendingEntry.entry : null;
  useLayoutEffect(() => {
    if (!paused && state.open && reviewEntry)
      panel.current?.querySelector<HTMLButtonElement>('[data-workspace-entry-review] button')?.focus({ preventScroll: true });
    // A same-identity pause/resume must not reclaim focus.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.open, reviewEntry]);
  useEffect(() => {
    if (!pendingEntry || pendingEntry.attempted || paused || !state.open ||
        (replacesDraft && pendingEntry.replace !== state.draft)) return;
    // Guests use the existing public service finder. Signed-in entries wait for
    // their real engine so its operation/profile lock remains authoritative.
    if (!receiver.current && (auth.user || nuni.session)) return;
    const result = receiver.current?.(pendingEntry.entry) ?? { ok: true as const };
    if (!result.ok) {
      setIncoming((current) => current === pendingEntry ? { ...current, attempted: true, error: result.message } : current);
      return;
    }
    setDraft(pendingEntry.entry.prompt);
    setSaved((current) => current.ownerKey === ownerKey && current.generation === generation
      ? { ...current, focusRequest: current.focusRequest + 1,
          ...(pendingEntry.entry.workContext ? { workContext: pendingEntry.entry.workContext } : {}) }
      : current);
    setIncoming((current) => current === pendingEntry ? null : current);
  }, [pendingEntry, paused, state.open, state.draft, replacesDraft, receiverVersion, auth.user, nuni.session, setDraft, ownerKey, generation]);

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

  const focusedRequest = useRef('');
  useLayoutEffect(() => {
    const request = `${scopeKey}:${state.focusRequest}`;
    if (!state.open || !state.focusRequest || paused || focusedRequest.current === request) return;
    focusedRequest.current = request;
    panel.current?.focus({ preventScroll: true });
  }, [scopeKey, state.open, state.focusRequest, paused]);

  const routeKey = `${pathname ?? ''}?${params?.toString() ?? ''}`;
  const workspaceRoute = pathname === '/ai-assistant' && campus.status === 'ready' && acceptsAssistantWorkspaceRoute(params);
  const routeReady = pathname !== '/ai-assistant' || campus.status === 'ready';
  const scopedAssistantRoute = pathname === '/ai-assistant' && !acceptsAssistantWorkspaceRoute(params);
  const lastLocation = useRef<{ routeKey: string; hash: string; scopeKey: string; ownerKey: string } | null>(null);
  useEffect(() => {
    // App Router may commit pushState after this render's hash snapshot. Read
    // the committed destination before deciding to collapse, or a login-return
    // anchor can be mistaken for a normal route change and cleared by minimize.
    const committedHash = window.location.hash;
    const previous = lastLocation.current;
    lastLocation.current = { routeKey, hash: committedHash, scopeKey, ownerKey };
    // Preference hydration and the router's campus aliases can commit on
    // separate renders. Neither changes the task within this exact owner.
    const campusAliasRewrite = previous && !failed && schoolId !== null &&
      (previous.ownerKey === unselectedOwnerKey || previous.ownerKey === ownerKey) &&
      taskRouteWithoutCampus(previous.routeKey) === taskRouteWithoutCampus(routeKey);
    const changed =
      !previous ||
      previous.routeKey !== routeKey ||
      previous.hash !== committedHash ||
      previous.scopeKey !== scopeKey;
    if (routeReady && !scopedAssistantRoute && (isAssistantAnchor(committedHash) || workspaceRoute)) {
      // Returning from login only opens the composer. It never submits a draft.
      if (!paused && (changed || !state.hasStarted)) openWorkspace();
    } else if (changed && previous && previous.routeKey !== routeKey && !campusAliasRewrite) {
      minimize(false);
    }
  }, [routeKey, workspaceRoute, routeReady, scopedAssistantRoute, hash, scopeKey, ownerKey, unselectedOwnerKey, failed, schoolId, paused, state.hasStarted, openWorkspace, minimize]);

  const value = useMemo<AssistantWorkspace>(
    () => ({
      open: state.open,
      hasStarted: state.hasStarted,
      paused,
      draft: paused ? '' : state.draft,
      setDraft,
      openWorkspace,
      requestEntry,
      minimize,
      scopeKey,
      identityKey: observableIdentity,
    }),
    [
      state.open,
      state.hasStarted,
      state.draft,
      paused,
      setDraft,
      openWorkspace,
      requestEntry,
      minimize,
      scopeKey,
      observableIdentity,
    ],
  );

  return (
    <AssistantWorkspaceContext.Provider value={value}>
      {children}
      {state.hasStarted && (
        <section
          ref={panel}
          id={ASSISTANT_WORKSPACE_ID}
          className={styles.wsPanel}
          hidden={!state.open}
          role="region"
          aria-labelledby="campus-assistant-workspace-title"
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
              <span className={styles.wsEyebrow}>{schoolName || 'nuni'}</span>
              <h2 id="campus-assistant-workspace-title">校園助理</h2>
            </div>
            <button type="button" className={styles.wsClose} onClick={() => minimize()}>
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
          </header>
          <div className={styles.wsBody}>
            {!paused && pendingEntry && (replacesDraft || pendingEntry.error) && (
              <section className={styles.wsHandoff} aria-label="帶入新的問題" data-workspace-entry-review>
                <h3>{replacesDraft ? '目前還有未送出的草稿' : '目前任務尚未完成'}</h3>
                <p>{replacesDraft ? '確認後才會用這個問題取代草稿；目前對話與已確認的安排會保留。' : '先處理目前的安排，再選擇帶入新問題。'}</p>
                <blockquote>{pendingEntry.entry.prompt}</blockquote>
                {pendingEntry.error && <p role="alert">{pendingEntry.error}</p>}
                <div className={styles.wsHandoffActions}>
                  <button type="button" onClick={() => { setIncoming(null); openWorkspace(); }}>保留目前任務</button>
                  <button type="button" onClick={() => setIncoming((current) => current?.scopeKey === scopeKey
                    ? { ...current, replace: state.draft, attempted: false, error: undefined } : null)}>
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
              <Suspense
                fallback={
                  <p className={styles.wsLoading} role="status">
                    正在開啟校園助理…
                  </p>
                }
              >
                <AssistantWorkspaceHandoffContext.Provider value={handoff}>
                <TodayCampusEntry
                  key={scopeKey}
                  active={state.open}
                  paused={paused}
                  focusRequest={pendingEntry && (replacesDraft || pendingEntry.error) ? 0 : state.focusRequest}
                  returnAnchor="campus-assistant-entry"
                  preferredWorkContext={state.workContext}
                  inlineDraft={{ text: state.draft, setText: setDraft }}
                  onNavigate={() => minimize(false)}
                />
                </AssistantWorkspaceHandoffContext.Provider>
              </Suspense>
            </div>
          </div>
        </section>
      )}
      {state.hasStarted && !state.open && (
        <button
          type="button"
          className={styles.wsResume}
          data-assistant-workspace-trigger
          aria-controls={ASSISTANT_WORKSPACE_ID}
          aria-expanded={false}
          disabled={paused}
          onClick={() => openWorkspace()}
        >
          <CampusIcon name="social" size={20} />
          <span>接續任務</span>
        </button>
      )}
    </AssistantWorkspaceContext.Provider>
  );
}
