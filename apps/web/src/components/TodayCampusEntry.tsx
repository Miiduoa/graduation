'use client';

import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useId,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  type Dispatch,
  type Ref,
  type SetStateAction,
} from 'react';
import { usePathname, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { useNuniSession } from '@/features/nuni/Session';
import { GuideConversation } from '@/features/guide/GuideConversation';
import { useClientHydrated } from '@/lib/useClientHydrated';
import { areFunctionsConfigured } from '@/lib/functionsUrl';
import { useCampusBrowseContext } from '@/lib/useCampusBrowseContext';
import { campusServiceHref, useCampusNavigationSearch } from '@/lib/campusNavigation';
import { currentReturnPath } from '@/lib/navigation';
import { AssistantLinkNavigation } from './AssistantReplyLink';
import { useLocationHash } from '@/lib/useLocationHash';
import { useAssistantEnabled } from './AssistantEnabledProvider';
import { useAuth } from './AuthGuard';
import { CampusIcon } from './CampusIcon';
import { QuickCampusEntry } from './QuickCampusEntry';
import { SchoolQuickPicker } from './SchoolQuickPicker';
import { useOptionalAssistantWorkspace } from './AssistantWorkspaceContext';
import { AssistantWorkspaceEntry } from './AssistantWorkspaceEntry';
import styles from './TodayCampusEntry.module.css';
import gestureStyles from '@/features/nuni/assistant/AssistantGestures.module.css';
import { useSheetHandle } from '@/features/nuni/assistant/useAssistantGestures';
import {
  getAssistantRoleWorkflow,
  type AssistantWorkContext,
} from '@campus/shared/src/assistantRoleWorkflows';

const NuniConversation = lazy(async () => ({
  default: (await import('@/features/nuni/Assistant')).Conversation,
}));
const SchoolConversation = lazy(async () => ({
  default: (await import('@/app/ai-assistant/LegacyAssistant')).AssistantConversation,
}));

type Account =
  | { kind: 'nuni'; context: string; accountId: string }
  | { kind: 'school'; uid: string; localOwner: string };

type InlineDraft = { text: string; setText: Dispatch<SetStateAction<string>> };

function TodayConversation({
  account,
  schoolId,
  schoolUid,
  platformOperator,
  cloudEnabled,
  preferredWorkContext,
  onNavigate,
  inlineDraft,
  paused = false,
}: {
  account: Account;
  schoolId: string;
  /** 學校連線的帳號，只用來確認助理可提供的校方工作情境。 */
  schoolUid?: string | null;
  /** 目前平台 session 的 isPlatformOperator，只用來確認助理可提供的平台管理情境。 */
  platformOperator?: boolean;
  cloudEnabled: boolean;
  preferredWorkContext?: AssistantWorkContext;
  onNavigate?: (href: string) => void;
  inlineDraft?: InlineDraft;
  paused?: boolean;
}) {
  const [localText, setLocalText] = useState('');
  const text = inlineDraft?.text ?? localText;
  const setText = inlineDraft?.setText ?? setLocalText;
  const [nuniFreeform, setNuniFreeform] = useState(false);
  const canAsk =
    account.kind === 'school' ? areFunctionsConfigured() : !cloudEnabled || nuniFreeform;
  const [searchOpen, setSearchOpen] = useState(false);
  const conversation = useRef<HTMLDivElement>(null);
  const searchId = useId();
  const draft = { text, setText };
  useLayoutEffect(() => {
    if (!paused) return;
    // Read requests can be stopped; an already-confirmed mutation keeps its
    // journal so its outcome can be checked after the identity is verified.
    const root = conversation.current;
    stopAssistantVoice(root);
    root?.querySelectorAll<HTMLButtonElement>('[data-assistant-stop-read]')
      .forEach((button) => button.click());
  }, [paused]);

  return (
    <section className={styles.conversation} hidden={paused} inert={paused}>
      <div className={styles.tools}>
        {canAsk && account.kind === 'school' && <p className={styles.hint}>語音聽寫可能由瀏覽器的語音服務處理。</p>}
        <button
          type="button"
          className={styles.serviceToggle}
          aria-expanded={searchOpen}
          aria-controls={searchId}
          onClick={() => setSearchOpen(!searchOpen)}
        >
          <CampusIcon name="search" size={16} />
          找校園服務
        </button>
      </div>
      <div id={searchId} hidden={!searchOpen}>
        {searchOpen && (
          <QuickCampusEntry
            compact
            onNavigate={onNavigate}
            onAsk={
              canAsk
                ? (phrase) => {
                    draft.setText(phrase);
                    setSearchOpen(false);
                    conversation.current?.querySelector('textarea')?.focus();
                  }
                : null
            }
          />
        )}
      </div>
      <div ref={conversation}>
        <Suspense fallback={<p role="status">正在開啟 nuni…</p>}>
          {account.kind === 'nuni' ? (
            <NuniConversation
              preferredWorkContext={preferredWorkContext}
              context={account.context}
              accountId={account.accountId}
              schoolId={schoolId}
              schoolUid={schoolUid}
              platformOperator={platformOperator}
              cloudEnabled={cloudEnabled}
              inlineDraft={draft}
              onFreeformReady={setNuniFreeform}
            />
          ) : (
            <SchoolConversation
              userId={account.uid}
              localOwner={account.localOwner}
              groupId=""
              initialDraft=""
              schoolId={schoolId}
              inline
              inlineDraft={draft}
            />
          )}
        </Suspense>
      </div>
    </section>
  );
}

export function TodayCampusEntry({
  active = true,
  focusRequest = 0,
  quietFocus = false,
  returnAnchor = 'today-voice-entry',
  preferredWorkContext,
  onNavigate,
  inlineDraft,
  paused = false,
  sendRequest = 0,
}: {
  preferredWorkContext?: AssistantWorkContext;
  onNavigate?: (href: string) => void;
  inlineDraft?: InlineDraft;
  paused?: boolean;
  active?: boolean;
  focusRequest?: number;
  /** Grows when a question was submitted elsewhere (Today's composer); sent once here. */
  sendRequest?: number;
  /** Take focus where the field is, without scrolling its container to it. */
  quietFocus?: boolean;
  returnAnchor?: 'today-voice-entry' | 'campus-assistant-entry';
} = {}) {
  const entry = useRef<HTMLDivElement>(null);
  const completedFocusRequest = useRef(0);
  const completedSendRequest = useRef(0);
  const pathname = usePathname();
  const params = useSearchParams();
  const campusSearch = useCampusNavigationSearch(params);
  const returnSearch = new URLSearchParams(params?.toString());
  for (const key of ['school', 'schoolId', 'campus']) returnSearch.delete(key);
  new URLSearchParams(campusSearch).forEach((value, key) => returnSearch.set(key, value));
  const returnPath = currentReturnPath(pathname, returnSearch.toString(), `#${returnAnchor}`);
  useEffect(() => {
    const root = entry.current;
    if (paused) {
      // Rechecking a session must never reclaim focus when it settles. Only a
      // subsequent explicit open produces another focus request.
      completedFocusRequest.current = focusRequest;
      return;
    }
    if (!active || !focusRequest || completedFocusRequest.current === focusRequest || !root) return;
    const initialFocus = document.activeElement;
    function focusInput() {
      // A delayed capability response must not take focus after the user has
      // already moved to another control or returned to the underlying page.
      if (
        document.activeElement !== initialFocus &&
        document.activeElement !== document.body
      ) {
        completedFocusRequest.current = focusRequest;
        observer.disconnect();
        return;
      }
      const field = root?.querySelector<HTMLElement>(
        'form[aria-label="傳送問題"] textarea:not(:disabled), input[type="search"]:not(:disabled)',
      );
      if (!field) return;
      field.focus({ preventScroll: true });
      completedFocusRequest.current = focusRequest;
      if (!quietFocus) field.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
      observer.disconnect();
    }
    const observer = new MutationObserver(focusInput);
    observer.observe(root, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['disabled'],
    });
    focusInput();
    return () => observer.disconnect();
    // `quietFocus` belongs to the request it arrives with; alone it asks for nothing.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, paused, focusRequest]);
  useEffect(() => {
    const root = entry.current;
    if (paused) {
      // A paused identity check never sends on resume; the draft stays for the person.
      completedSendRequest.current = sendRequest;
      return;
    }
    if (!active || !sendRequest || completedSendRequest.current === sendRequest || !root) return;
    function trySend() {
      const form = root?.querySelector<HTMLFormElement>('form[aria-label="傳送問題"]');
      const field = form?.querySelector<HTMLTextAreaElement>('textarea');
      const button = form?.querySelector<HTMLButtonElement>('button:not([type="button"])');
      if (!form || !field?.value.trim() || !button || button.disabled) return;
      standDown();
      form.requestSubmit(button);
    }
    const observer = new MutationObserver(trySend);
    observer.observe(root, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['disabled'],
    });
    // A conversation that cannot take the question yet (consent, sign-in, offline)
    // keeps it in the field. Any new interaction, including a notification outside
    // this entry, hands control back to the person before a different draft can be sent.
    const standDown = () => {
      completedSendRequest.current = sendRequest;
      observer.disconnect();
      window.clearTimeout(giveUp);
      for (const type of HAND_OVER) document.removeEventListener(type, standDown, true);
    };
    const HAND_OVER = ['pointerdown', 'keydown', 'input', 'change', 'click'] as const;
    for (const type of HAND_OVER) document.addEventListener(type, standDown, true);
    const giveUp = window.setTimeout(standDown, 15_000);
    trySend();
    return () => {
      observer.disconnect();
      window.clearTimeout(giveUp);
      for (const type of HAND_OVER) document.removeEventListener(type, standDown, true);
    };
  }, [active, paused, sendRequest]);
  return (
    <div ref={entry}>
      <AssistantLinkNavigation.Provider value={onNavigate}>
        <CampusEntryContent
          returnPath={returnPath}
          preferredWorkContext={preferredWorkContext}
          onNavigate={onNavigate}
          inlineDraft={inlineDraft}
          paused={paused}
        />
      </AssistantLinkNavigation.Provider>
    </div>
  );
}

function CampusEntryContent({
  returnPath,
  preferredWorkContext,
  onNavigate,
  inlineDraft,
  paused = false,
}: {
  returnPath: string;
  preferredWorkContext?: AssistantWorkContext;
  onNavigate?: (href: string) => void;
  inlineDraft?: InlineDraft;
  paused?: boolean;
}) {
  const hydrated = useClientHydrated();
  const auth = useAuth();
  const nuni = useNuniSession();
  const enabled = useAssistantEnabled();
  const campus = useCampusBrowseContext();
  const session = nuni.session;
  const uid = auth.user?.uid;
  const functionsConfigured = areFunctionsConfigured();
  const platformAvailable = !!session && !nuni.error;
  const identity = JSON.stringify([
    uid, session?.context, session?.platformAccountId, enabled, functionsConfigured,
    Boolean(auth.error), Boolean(nuni.error), nuni.pendingLogout,
  ]);
  const [retained, setRetained] = useState<{
    identity: string; account: Account; schoolId: string;
  } | null>(null);
  if (retained && retained.identity !== identity) setRetained(null);
  const preferSchoolEngine = !enabled && functionsConfigured && !!uid && !auth.error;
  const account: Account | null =
    session && !nuni.error && !preferSchoolEngine
      ? { kind: 'nuni', context: session.context, accountId: session.platformAccountId }
      : uid && !auth.error
        ? { kind: 'school', uid, localOwner: session ? 'platform:' + session.platformAccountId : 'school:' + uid }
        : null;
  const checking = !hydrated || nuni.loading ||
    (auth.loading && !(platformAvailable && (enabled || !functionsConfigured))) || campus.status === 'loading';
  const confirmed = !checking && !paused && !nuni.pendingLogout && account &&
    campus.status === 'ready' && campus.schoolId
    ? { identity, account, schoolId: campus.schoolId } : null;
  if (confirmed && (retained?.identity !== identity || retained.schoolId !== confirmed.schoolId))
    setRetained(confirmed);
  const conversationScope = confirmed ?? (paused && retained?.identity === identity ? retained : null);
  if (conversationScope) return (
    <TodayConversation
      preferredWorkContext={preferredWorkContext}
      onNavigate={onNavigate}
      inlineDraft={inlineDraft}
      paused={paused}
      key={JSON.stringify([identity, conversationScope.account.kind, conversationScope.schoolId])}
      account={conversationScope.account}
      schoolId={conversationScope.schoolId}
      schoolUid={auth.loading || auth.error ? undefined : (uid ?? null)}
      platformOperator={session ? session.isPlatformOperator === true : undefined}
      cloudEnabled={enabled}
    />
  );
  if (!account) {
    // Public visitors should not lose the primary action while account or
    // browsing-campus state is still settling. The guide has no account scope
    // and will hand over to the account-aware conversation when one resolves.
    return <GuideConversation returnPath={returnPath} inlineDraft={inlineDraft} />;
  }
  if (
    !hydrated ||
    nuni.loading ||
    (auth.loading && !(platformAvailable && (enabled || !functionsConfigured)))
  )
    return <p role="status">正在確認登入狀態…</p>;
  if (nuni.pendingLogout) return <p role="status">正在確認登出狀態…</p>;
  if (campus.status === 'loading') return <p role="status">正在確認瀏覽校園…</p>;
  if (campus.status !== 'ready' || !campus.schoolId) {
    const preparedQuestion = inlineDraft?.text.trim();
    // The draft stays in this document's memory and is handed to the assistant
    // once the campus is known; it is never sent before that.
    return (
      <>
        {preparedQuestion && (
          <p className={styles.preparedQuestion}>你的問題：{preparedQuestion}</p>
        )}
        {campus.status === 'unselected' && (
          <SchoolQuickPicker
            label="先選擇你的學校"
            hint="選好之後，就能在這裡問 nuni。"
          />
        )}
        <QuickCampusEntry
          compact
          key={JSON.stringify([uid, session?.context, campus.schoolId])}
          onAsk={null}
          onNavigate={onNavigate}
          inlineDraft={inlineDraft}
        />
      </>
    );
  }
  return <p role="status">正在確認登入與校園…</p>;
}

export type TodayAssistantHandle = { openAssistant(): void };

function stopAssistantVoice(panel: HTMLElement | null) {
  panel
    ?.querySelectorAll<HTMLButtonElement>(
      '[data-voice-input][aria-pressed="true"], [data-voice-playback][aria-pressed="true"]',
    )
    .forEach((button) => button.click());
}

function clearAssistantAnchor(anchor: string) {
  if (window.location.hash !== `#${anchor}`) return;
  try {
    window.history.replaceState(
      window.history.state,
      '',
      `${window.location.pathname}${window.location.search}`,
    );
    window.dispatchEvent(new HashChangeEvent('hashchange'));
  } catch {
    // Closing the assistant remains possible when History access is unavailable.
  }
}

export function TodayAssistantDisclosure({
  ref,
  onOpenChange,
  preferredWorkContext,
}: {
  preferredWorkContext?: AssistantWorkContext;
  ref: Ref<TodayAssistantHandle>;
  onOpenChange: (open: boolean) => void;
}) {
  const workspace = useOptionalAssistantWorkspace();
  return workspace ? (
    <AssistantWorkspaceEntry
      workspace={workspace}
      ref={ref}
      onOpenChange={onOpenChange}
      preferredWorkContext={preferredWorkContext}
    />
  ) : (
    <LocalAssistantDisclosure
      ref={ref}
      onOpenChange={onOpenChange}
      preferredWorkContext={preferredWorkContext}
    />
  );
}

function LocalAssistantDisclosure({
  ref,
  onOpenChange,
  preferredWorkContext,
}: {
  preferredWorkContext?: AssistantWorkContext;
  ref: Ref<TodayAssistantHandle>;
  onOpenChange: (open: boolean) => void;
}) {
  const disclosure = useRef<HTMLDetailsElement>(null);
  const openingTrigger = useRef<HTMLElement | null>(null);
  const hash = useLocationHash();
  const [opened, setOpened] = useState(false);
  const [hasOpened, setHasOpened] = useState(false);
  const [focusRequest, setFocusRequest] = useState(0);
  const questionInput = useRef<HTMLTextAreaElement>(null);
  const questionId = useId();
  const auth = useAuth();
  const nuni = useNuniSession();
  const campus = useCampusBrowseContext();
  const params = useSearchParams();
  const campusSearch = useCampusNavigationSearch(params);
  const draftScope = JSON.stringify([
    auth.user?.uid,
    Boolean(auth.error),
    nuni.session?.context,
    nuni.session?.platformAccountId,
    nuni.pendingLogout,
    Boolean(nuni.error),
    campus.schoolId,
    preferredWorkContext,
  ]);
  const [draftState, setDraftState] = useState({ scope: draftScope, text: '' });
  const text = draftState.scope === draftScope ? draftState.text : '';
  if (draftState.scope !== draftScope) setDraftState({ scope: draftScope, text: '' });
  const setText = useCallback<Dispatch<SetStateAction<string>>>(
    (value) =>
      setDraftState((current) => ({
        scope: draftScope,
        text:
          typeof value === 'function'
            ? value(current.scope === draftScope ? current.text : '')
            : value,
      })),
    [draftScope],
  );
  const workflow = getAssistantRoleWorkflow(preferredWorkContext);
  const sheetBody = useRef<HTMLDivElement>(null);
  const lastToggle = useRef(false);
  function handleToggle(panel: HTMLDetailsElement) {
    if (lastToggle.current === panel.open) return;
    lastToggle.current = panel.open;
    setOpened(panel.open);
    onOpenChange(panel.open);
    if (panel.open) {
      setHasOpened(true);
      return;
    }
    stopAssistantVoice(panel);
    clearAssistantAnchor('today-voice-entry');
  }
  // Dragging the handle opens and closes the panel like a sheet. State is
  // reconciled once, when the sheet settles, so the layout above never jumps mid-drag.
  const sheet = useSheetHandle<HTMLElement>({
    body: sheetBody,
    onPrepare: () => setHasOpened(true),
    onSettle: (isOpen) => {
      const panel = disclosure.current;
      if (panel) handleToggle(panel);
      if (isOpen) setFocusRequest((request) => request + 1);
    },
  });

  const openAssistant = useCallback(() => {
    const panel = disclosure.current;
    if (!panel) return;
    openingTrigger.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    panel.open = true;
    setOpened(true);
    setHasOpened(true);
    setFocusRequest((request) => request + 1);
    onOpenChange(true);
  }, [onOpenChange]);

  useEffect(() => {
    if (hash !== '#today-voice-entry') return;
    openAssistant();
    // A login-return fragment opens once; conversation updates must not refocus it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hash]);

  useImperativeHandle(
    ref,
    () => ({
      openAssistant,
    }),
    [openAssistant],
  );

  return (
    <section className={styles.starter} aria-labelledby={`${questionId}-title`}>
      <div className={styles.starterHeading}>
        <h2 id={`${questionId}-title`}>問 nuni</h2>
        <Link href={campusServiceHref('/explore', campusSearch)} className={styles.exploreLink}>
          探索用法
        </Link>
      </div>
      {!opened && (
        <>
          <form
            className={styles.starterComposer}
            aria-label="開始一個任務"
            onSubmit={(event) => {
              event.preventDefault();
              if (text.trim()) openAssistant();
            }}
          >
            <label className={styles.srOnly} htmlFor={questionId}>
              今天想完成的事
            </label>
            <textarea
              id={questionId}
              ref={questionInput}
              value={text}
              onChange={(event) => setText(event.target.value)}
              placeholder={
                workflow.id === 'student'
                  ? '這週有哪些作業？'
                  : workflow.placeholder
              }
              rows={1}
              maxLength={1000}
            />
            <button className={styles.openTask} type="submit" disabled={!text.trim()}>
              繼續
            </button>
          </form>
          {workflow.id !== 'student' && <p className={styles.draftHint}>{workflow.purpose}</p>}
          <div className={styles.suggestions} aria-label="試試這些問題">
            {workflow.suggestions.slice(0, 3).map((suggestion) => (
              <button
                key={suggestion}
                type="button"
                onClick={() => {
                  setText(suggestion);
                  questionInput.current?.focus({ preventScroll: true });
                }}
              >
                {suggestion}
              </button>
            ))}
          </div>
        </>
      )}
      <details
        ref={disclosure}
        id="today-voice-entry"
        className={`${styles.disclosure} ${gestureStyles.sheetHost}`}
        onKeyDown={(event) => {
          if (event.key !== 'Escape' || event.nativeEvent.isComposing || !event.currentTarget.open)
            return;
          event.preventDefault();
          event.stopPropagation();
          event.currentTarget.open = false;
          setOpened(false);
          onOpenChange(false);
          stopAssistantVoice(event.currentTarget);
          clearAssistantAnchor('today-voice-entry');
          const trigger = openingTrigger.current;
          (trigger?.isConnected ? trigger : event.currentTarget.querySelector('summary'))?.focus();
        }}
        onToggle={({ currentTarget: panel, target }) => {
          if (target !== panel || panel.hasAttribute('data-sheet-active')) return;
          handleToggle(panel);
        }}
      >
        <summary
          {...sheet.bind}
          className={`${styles.trigger} ${gestureStyles.sheetHandle}`}
        >
          <CampusIcon name="social" size={20} />
          <strong>問 nuni</strong>
          <span className={styles.triggerHint}>打字或語音詢問</span>
        </summary>
        <div ref={sheetBody} className={`${styles.body} ${gestureStyles.sheetBody}`}>
          {hasOpened && (
            <TodayCampusEntry
              active={opened}
              focusRequest={focusRequest}
              preferredWorkContext={preferredWorkContext}
              inlineDraft={{ text, setText }}
            />
          )}
        </div>
      </details>
    </section>
  );
}
