import { AssistantReplyLink } from '@/components/AssistantReplyLink';
import {
  AssistantWorkspaceSendContext,
  useAssistantWorkspaceHandoff,
  useOptionalAssistantWorkspace,
} from '@/components/AssistantWorkspaceContext';
import type { CSSProperties, ReactNode } from 'react';
import { resolvePublicCourseAssistantIntent } from '@campus/shared/src/publicCourseAssistant';
import { publicCourseCompoundRequest } from '@campus/shared/src/publicCourseCompound';
import { parseAssistantPublicCourseResults } from '@campus/shared/src/assistantPublicCourseResults';
import { parseAssistantFoodPickupIntent } from '@campus/shared/src/assistantFoodPickupIntent';
import {
  getAssistantRoleProfile,
  type AssistantRoleProfileId,
} from '@campus/shared/src/assistantRoleProfiles';
import { assistantRoleTaskGuide } from '@campus/shared/src/assistantRoleTasks';
import {
  ASSISTANT_ROLE_BRIEFING_PROMPT,
  resolveAssistantRoleBriefing,
} from '@campus/shared/src/assistantRoleBriefing';
import { parseImportedAcademicIntent } from '@campus/shared/src/importedAcademicSummary';
import { resolveAssistantServiceIntent } from '@campus/shared/src/assistantServices';
import { AssistantRoleContext } from './AssistantRoleContext';
import { PublicCourseAssistantResult } from '@/components/PublicCourseAssistantResult';
import {
  useCallback,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from 'react';
import { VoiceDictationButton } from '@/components/VoiceDictationButton';
import { SpokenReply } from '@/components/SpokenReply';
import { AssistantCardStack } from './AssistantCards';
import { AssistantTaskPlan } from './AssistantTaskPlan';
import { AssistantCampusEvents } from './AssistantCampusEvents';
import {
  parseCampusEventCommand,
  type AssistantCampusEventTarget,
} from '@/lib/assistantCampusEvent';
import { parseCampusMapCommand } from '@/lib/nuni/assistantV2/campusMapRequest';
import { parseAssistantTaskPlan } from '@campus/shared/src/assistantTaskPlan';
import {
  isAssistantTaskRetryQuestion,
  type AssistantTaskRetry,
} from '@campus/shared/src/assistantTaskRetry';
import { AssistantMarkdown } from './AssistantMarkdown';
import {
  accountDemoAssistantIntent,
  type AccountDemoAssistantScope,
} from '@/lib/accountDemoAssistant';
import { AccountDemoAssistantCard } from './AccountDemoAssistantCard';
import { AssistantServiceLinks, LocalAssistantLinks } from '@/components/AssistantServiceLinks';
import { localScheduleFollowup } from '@/lib/assistantLocalActions';
import {
  TODAY_CONFLICT_QUESTION,
  UPCOMING_CONFLICT_QUESTION,
} from '@campus/shared/src/classCalendarOverlapQuestion';
import { parseLocalScheduleIntent } from '@/lib/assistantLocalSchedule';
import { personalAssistantReadIntent } from '@/lib/assistantPersonalReads';
import { isAssistantFollowthroughQuestion } from '@/lib/assistantFollowthrough';
import { parseAgentAwarenessIntent } from '@campus/shared/src/agentAwarenessIntent';
import {
  canAnswerTronClassQuestion,
  tronClassExplicitNavigationQuestion,
} from '@/lib/tronClassAgentIntent';
import {
  courseworkLocationQuestion,
  courseworkStudyFollowup,
  parseAssistantCourseworkTargets,
  type AssistantCourseworkTarget,
} from '@/lib/assistantCoursework';
import { formatTaipeiDateTime } from '@campus/shared/src/taipeiTime';
import { assistantPermissionSettingsHref, stepFamily, stepStatus } from './copy';
import type { AssistantLiveStep } from './stepStreamClient';
import { isImeComposing, shouldSubmitOnEnter, useComposerEnterKey } from '@/lib/imeSafeEnter';
import { prefersReducedMotion } from '@/components/motion/reducedMotion';
import {
  assistantTaskProfileForWorkContext,
  assistantWorkContextForTaskProfile,
  assistantWorkContextFromQuestion,
  getAssistantRoleWorkflow,
  type AssistantWorkContext,
} from '@campus/shared/src/assistantRoleWorkflows';
import { AssistantRoleTasks } from './AssistantRoleTasks';
import {
  STUDENT_ONLY_ASSISTANT_WORK_CONTEXTS,
  assistantWorkContextWithin,
  type AssistantWorkContextOptions,
} from '@campus/shared/src/accountWork';
import styles from './AssistantReply.module.css';
import draftStyles from './AssistantDraft.module.css';
import {
  EMPTY_COMPOSER_DRAFT,
  chooseComposerSuggestion,
  editComposerDraft,
  restoreComposerDraft,
  sendComposerDraft,
} from './composerDraft';
import type { V2ActionStates, V2Card, V2Turn } from './types';

const PRIORITY_SUGGESTION = '今天先做什麼？';
const PICKUP_SUGGESTION = '把最近訂單的取餐時間加入行事曆';
/** The empty state offers a few starters; the rest wait behind 「更多用法」. */
const STARTER_LIMIT = 4;
/** After this long, the pending reply says it is still working and can be stopped. */
const SLOW_PENDING_MS = 10_000;
/** The consent step waits for a pause in typing, so it does not flicker while a question is classified. */
const CONSENT_SETTLE_MS = 600;
const GREETING = '今天想處理什麼？';

function SendIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      width="20"
      height="20"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <path d="M12 19V5M6 11l6-6 6 6" />
    </svg>
  );
}

function StopIcon() {
  return (
    <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" focusable="false">
      <rect x="6" y="6" width="12" height="12" rx="2.5" fill="currentColor" />
    </svg>
  );
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return (
    target.isContentEditable ||
    target.closest('input, textarea, select, [contenteditable=""], [contenteditable="true"]') !==
      null
  );
}

const fieldSizingSupported = () =>
  typeof CSS !== 'undefined' &&
  typeof CSS.supports === 'function' &&
  CSS.supports('field-sizing', 'content');

/** Classify before any reader runs; the composer and execution must use the same source boundary. */
export function assistantQuestionReadRoute(taskProfile: AssistantRoleProfileId, question: string) {
  const query = question.trim();
  const roleBriefing = resolveAssistantRoleBriefing(taskProfile, question);
  if (roleBriefing)
    return {
      roleBriefing,
      roleGuide: null,
      local: false,
      personal: false,
      preferCampusReads: false,
    };
  const personal = personalAssistantReadIntent(query);
  const schedule = parseLocalScheduleIntent(query);
  const academic = parseImportedAcademicIntent(query);
  const restricted =
    taskProfile !== 'student' &&
    (personal?.kind === 'coursework' ||
      personal?.kind === 'today-priority' ||
      academic !== null ||
      canAnswerTronClassQuestion(query));
  const personalTime =
    schedule !== null || personal?.kind === 'schedule' || personal?.kind === 'calendar';
  // A complete read intent is more precise than work-related keywords. Restricted
  // sources receive fixed guidance even when their parser accepts unusual spacing.
  const roleGuide = restricted
    ? assistantRoleTaskGuide(taskProfile, '我的工作')
    : personalTime
      ? null
      : assistantRoleTaskGuide(taskProfile, query);
  return {
    roleBriefing: null,
    roleGuide,
    local:
      !restricted &&
      !roleGuide &&
      Boolean(resolveAssistantServiceIntent(query) || schedule || academic),
    personal: !restricted && !roleGuide && personal !== null,
    preferCampusReads: personal?.kind === 'calendar',
  };
}

/** Elapsed time is decoration for sighted users; the status text announces once. */
function ThinkingElapsed() {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    const started = Date.now();
    const timer = window.setInterval(
      () => setSeconds(Math.floor((Date.now() - started) / 1000)),
      1000,
    );
    return () => window.clearInterval(timer);
  }, []);
  return seconds >= 2 ? (
    <span className={styles.thinkingElapsed} aria-hidden="true">
      {seconds} 秒
    </span>
  ) : null;
}

/** Real progress from the server, grouped by the same source families the
 * finished reply lists. Nothing here is simulated or guessed. */
function LiveSteps({ steps }: { steps: AssistantLiveStep[] }) {
  const families: { label: string; error: boolean }[] = [];
  for (const step of steps) {
    const label = stepFamily(step.name);
    const last = families.at(-1);
    if (last?.label === label) last.error = last.error || step.status === 'error';
    else families.push({ label, error: step.status === 'error' });
  }
  return (
    <ol className={styles.liveSteps} aria-label="已完成的查詢">
      {families.slice(-4).map((family, index) => (
        <li key={index + family.label} data-status={family.error ? 'error' : 'ok'}>
          {family.label}
          {family.error ? '：未取得' : ''}
        </li>
      ))}
    </ol>
  );
}

/** Copying is local and explicit; it never sends the reply anywhere. */
function CopyReply({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 1800);
    return () => window.clearTimeout(timer);
  }, [copied]);
  if (!text.trim()) return null;
  return (
    <div className={styles.replyActions}>
      <button
        type="button"
        className={styles.replyAction}
        aria-label={copied ? '已複製回覆' : '複製回覆'}
        title={copied ? '已複製' : '複製'}
        onClick={() => {
          void navigator.clipboard?.writeText(text).then(
            () => setCopied(true),
            () => setCopied(false),
          );
        }}
      >
        <svg
          viewBox="0 0 24 24"
          width="16"
          height="16"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
          focusable="false"
        >
          {copied ? (
            <path d="m5 12.5 4.5 4.5L19 7.5" />
          ) : (
            <>
              <rect x="8.5" y="8.5" width="11" height="11" rx="2.5" />
              <path d="M15.5 8.5V6.5A2 2 0 0 0 13.5 4.5h-7a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h2" />
            </>
          )}
        </svg>
      </button>
      <span className={styles.replyActionStatus} aria-live="polite">
        {copied ? '已複製' : ''}
      </span>
    </div>
  );
}

/** A fresh reply unfolds top to bottom; its full text is in the DOM from the start. */
function revealStyle(answer: string) {
  const duration = Math.min(1600, Math.max(450, 300 + answer.length * 8));
  return { '--reveal-duration': `${duration}ms` } as CSSProperties;
}

function ReplyBody({ reply }: { reply: V2Turn['reply'] }) {
  const briefing =
    reply.roleBriefing &&
    resolveAssistantRoleBriefing(reply.roleBriefing.profileId, ASSISTANT_ROLE_BRIEFING_PROMPT);
  if (briefing && parseAssistantTaskPlan(reply.taskPlan))
    return (
      <div className={styles.prose}>
        <p>
          {briefing.title.replace(/^今天的/, '')} · {reply.roleBriefing!.date}
        </p>
        <p>{briefing.scopeNote}</p>
      </div>
    );
  if (parseAssistantTaskPlan(reply.taskPlan))
    return <p>已逐項整理這次任務，結果與尚待處理的項目如下。</p>;
  if (
    reply.local ||
    reply.dataRead ||
    reply.publicCourseResults !== undefined ||
    reply.eventTargets !== undefined ||
    reply.campusEventPreview
  )
    return (
      <div className={styles.prose}>
        <p style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{reply.answer}</p>
      </div>
    );
  return <AssistantMarkdown text={reply.answer} />;
}

function PublicCourseResults({ results }: { results: unknown }) {
  if (results === undefined) return null;
  const reads = parseAssistantPublicCourseResults(results);
  if (!reads) return <p className={styles.muted}>公開課程結果尚未通過核對，請重新查詢。</p>;
  return reads.map((read, index) => (
    <PublicCourseAssistantResult key={read.schoolId + ':' + index} read={read} />
  ));
}

export function AssistantThread({
  inline = false,
  schoolId,
  taskProfile = 'student',
  onTaskProfile,
  taskProfileLocked = false,
  ready,
  foodPickupEnabled = false,
  fallback,
  consent,
  onConsent,
  consentRemembered,
  onRememberConsent,
  question,
  onQuestion,
  turns,
  states,
  pending,
  pendingLabel,
  asking,
  liveSteps = [],
  onStopAsk,
  error,
  recoverableQuestion,
  onRecoverQuestion,
  onAsk,
  onStudyTarget,
  onEventTarget,
  eventBlockedReason,
  onTaskRetry,
  taskRetryForTurn,
  onStop,
  onConfirm,
  onCancel,
  onReconcile,
  demoScope,
  renderPlanRevision,
  renderPlanComparison,
  renderTronClass,
  renderPerception,
  deviceAnswerable,
  deviceSituationShared = false,
  allowBatchConfirmation,
  preferredWorkContext,
  workContexts = STUDENT_ONLY_ASSISTANT_WORK_CONTEXTS,
}: {
  inline?: boolean;
  schoolId: string;
  taskProfile?: AssistantRoleProfileId;
  onTaskProfile?: (profile: AssistantRoleProfileId) => void;
  taskProfileLocked?: boolean;
  ready: boolean;
  foodPickupEnabled?: boolean;
  fallback: boolean;
  consent: boolean;
  onConsent: (value: boolean) => void;
  /** Present only for a signed-in account that can keep a browser grant. */
  consentRemembered?: boolean;
  onRememberConsent?: (remember: boolean) => void;
  question: string;
  onQuestion: (value: string) => void;
  turns: V2Turn[];
  states: V2ActionStates;
  pending: boolean;
  pendingLabel?: string;
  asking: boolean;
  /** Advisory progress for the current ask; the final reply replaces it. */
  liveSteps?: AssistantLiveStep[];
  onStopAsk: () => void;
  error: string;
  recoverableQuestion: string;
  onRecoverQuestion: () => void;
  onAsk: () => void;
  onStudyTarget?: (target: AssistantCourseworkTarget, date?: string) => void;
  onEventTarget?: (turn: V2Turn, target: AssistantCampusEventTarget) => void;
  eventBlockedReason?: string;
  onTaskRetry?: (turn: V2Turn, stepIds: string[]) => void;
  taskRetryForTurn?: (turn: V2Turn) => AssistantTaskRetry | null;
  onStop?: () => void;
  onConfirm: (cards: V2Turn['reply']['cards']) => void;
  onCancel: (turn: V2Turn, index: number) => void;
  onReconcile?: (card: V2Card) => void;
  demoScope?: AccountDemoAssistantScope;
  renderPlanRevision?: (turn: V2Turn) => ReactNode;
  renderPlanComparison?: (turn: V2Turn) => ReactNode;
  renderTronClass?: (turn: V2Turn) => ReactNode;
  /** Extras of a turn the assistant answered from this device. */
  renderPerception?: (turn: V2Turn) => ReactNode;
  /** Sentences this device can answer or carry out by itself, with no consent or cloud needed. */
  deviceAnswerable?: (question: string) => boolean;
  /** The device's short summary of the user's situation goes along with a consented cloud answer. */
  deviceSituationShared?: boolean;
  allowBatchConfirmation?: (turn: V2Turn) => boolean;
  /** Display preference from an already-loaded workspace, never authorization. */
  preferredWorkContext?: AssistantWorkContext;
  /** 帳號實際擁有的工作情境（依「我的工作」證據）；沒有提供時只有學生與個人。 */
  workContexts?: AssistantWorkContextOptions;
}) {
  const workspace = useOptionalAssistantWorkspace();
  // Presentation is independent of the engine's inline draft and handoff contract.
  // The full workspace owns one scroll area; its log must not become a second one.
  const fullWorkspace = inline && workspace?.presentation === 'workspace';
  const fieldId = useId();
  const log = useRef<HTMLDivElement>(null);
  // Turns already present when this thread mounts are history, not new replies:
  // only a later reply unfolds (independent of the turn entrance below).
  const [revealFrom] = useState(turns.length);
  const shell = useRef<HTMLElement>(null);
  const dock = useRef<HTMLDivElement>(null);
  const end = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  // Touch screens: Return adds a line and the send button sends (lib/imeSafeEnter).
  const enterKey = useComposerEnterKey();
  const sendButton = useRef<HTMLButtonElement>(null);
  const followLatest = useRef(true);
  const revisionFocus = useRef(false);
  const [showJump, setShowJump] = useState(false);
  const [draft, setDraft] = useState(EMPTY_COMPOSER_DRAFT);
  const dataUse = useRef<HTMLDetailsElement>(null);
  const consentLabel = useRef<HTMLLabelElement>(null);
  // Turns already on screen when this thread mounts, or whose entrance has
  // finished, never animate again (a refocus or moving the workspace must not replay).
  const [settledTurns, setSettledTurns] = useState(turns.length);
  // The question just sent, shown as the reader's message while its reply is
  // pending. It belongs to the one read that submit started (`started`), never
  // to a later read begun elsewhere (a coursework choice, an event, a retry).
  const [sent, setSent] = useState<{ text: string; turnCount: number; started: boolean } | null>(
    null,
  );
  // The turn whose question was already on screen as pending, so its arrival does not replay the rise.
  const [echoed, setEchoed] = useState<{ index: number; text: string } | null>(null);
  const [slow, setSlow] = useState(false);
  const [settledQuestion, setSettledQuestion] = useState(question);
  const [consentAttempt, setConsentAttempt] = useState<string | null>(null);
  const [consentSend, setConsentSend] = useState(0);
  const consentSendPending = useRef(false);
  const scrollContainer = useCallback(
    () =>
      fullWorkspace
        ? (shell.current?.closest<HTMLElement>('[data-assistant-scroll-root]') ?? null)
        : inline
          ? log.current
          : null,
    [fullWorkspace, inline],
  );
  const [chosenWorkContext, setWorkContext] = useState<AssistantWorkContext | null>(null);
  // 「更多用法」 starts closed; choosing another work context reveals all of its uses.
  const [usesOpen, setUsesOpen] = useState(false);
  const [initialWorkContext] = useState(() => assistantWorkContextFromQuestion(question));
  const manuallySelectedContext = useRef(false);
  const contexts = workContexts.contexts;
  // 選單只列帳號實際擁有的情境；選過或帶入、但目前沒有資格的情境顯示成學生與個人。
  const workContext = assistantWorkContextWithin(
    chosenWorkContext ??
      (onTaskProfile && taskProfile !== 'student'
        ? assistantWorkContextForTaskProfile(taskProfile)
        : (preferredWorkContext ?? initialWorkContext)),
    contexts,
  );
  // 確認失去資格後，不再記住原本的選擇；之後重新取得資格也要由使用者再選一次。
  if (workContexts.settled && chosenWorkContext && !contexts.includes(chosenWorkContext))
    setWorkContext(null);
  // Only an explicit entry question initializes the task profile. Loaded workspace
  // preferences affect examples only; a later manual selection takes priority.
  // 帳號沒有的情境不會被帶入；證據確認後若有資格，才套用。
  const initialTaskProfile = assistantTaskProfileForWorkContext(
    assistantWorkContextWithin(initialWorkContext, contexts),
  );
  useEffect(() => {
    if (
      !onTaskProfile ||
      taskProfileLocked ||
      manuallySelectedContext.current ||
      taskProfile !== 'student'
    )
      return;
    if (initialTaskProfile !== taskProfile) onTaskProfile(initialTaskProfile);
  }, [onTaskProfile, taskProfileLocked, taskProfile, initialTaskProfile]);
  function chooseTaskProfile(next: AssistantRoleProfileId) {
    if (taskProfileLocked) return;
    manuallySelectedContext.current = true;
    setWorkContext(assistantWorkContextForTaskProfile(next));
    onTaskProfile?.(next);
  }
  function chooseWorkContext(next: AssistantWorkContext) {
    // The inline workspace has one context control. Keep its displayed context
    // aligned with the current operation while signed actions are unresolved.
    if (taskProfileLocked) return;
    manuallySelectedContext.current = true;
    setWorkContext(next);
    if (!taskProfileLocked) onTaskProfile?.(assistantTaskProfileForWorkContext(next));
  }
  useAssistantWorkspaceHandoff(inline, (entry) => {
    if (taskProfileLocked || pending || onStop)
      return {
        ok: false,
        message: '先完成、取消或核對目前的安排，再帶入新的問題與工作情境。原草稿尚未變更。',
      };
    if (entry.workContext) chooseWorkContext(entry.workContext);
    onQuestion(entry.prompt);
    return { ok: true };
  });
  const workflow = getAssistantRoleWorkflow(workContext);
  useEffect(() => {
    const root = shell.current;
    const node = dock.current;
    if ((inline && !fullWorkspace) || !root || !node) return;
    const scrollRoot = fullWorkspace ? scrollContainer() : null;
    const apply = () => {
      const height = Math.ceil(node.getBoundingClientRect().height);
      if (height > 0) root.style.setProperty('--assistant-dock-height', `${height}px`);
      if (scrollRoot && height > 0) {
        const top =
          root.getBoundingClientRect().top -
          scrollRoot.getBoundingClientRect().top +
          scrollRoot.scrollTop;
        root.style.setProperty(
          '--assistant-workspace-min-height',
          `${Math.max(0, scrollRoot.clientHeight - top)}px`,
        );
        // Large text and short windows must leave room to read and confirm
        // results. In that case the composer remains in the same scroll flow.
        const readingRoom = Math.max(160, parseFloat(getComputedStyle(root).fontSize) * 5);
        root.style.setProperty(
          '--assistant-workspace-dock-position',
          scrollRoot.clientHeight - height >= readingRoom ? 'sticky' : 'static',
        );
      }
    };
    apply();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(apply);
    observer.observe(node);
    if (scrollRoot) observer.observe(scrollRoot);
    return () => observer.disconnect();
  }, [inline, fullWorkspace, scrollContainer, turns.length, question, pending, draft]);
  useEffect(() => {
    const node = scrollContainer();
    const scrollTarget = inline ? node : window;
    if (!scrollTarget) return;
    // Listen only to this presentation's actual scroller. Page scrolling must
    // not move a companion conversation or a bounded primary workspace.
    const trackScroll = () => {
      if (!end.current || turns.length === 0) return;
      const nearLatest =
        inline && node
          ? node.scrollHeight - node.clientHeight - Math.max(0, node.scrollTop) <= 48
          : end.current.getBoundingClientRect().top - window.innerHeight <= 144;
      followLatest.current = nearLatest;
      setShowJump(!nearLatest);
    };
    scrollTarget.addEventListener('scroll', trackScroll, { passive: true });
    return () => scrollTarget.removeEventListener('scroll', trackScroll);
  }, [inline, scrollContainer, turns.length]);
  useEffect(() => {
    if (!followLatest.current || (!turns.length && !pending && !error)) return;
    const active = document.activeElement;
    // After a disabled-control blur, a later external focus does not bubble
    // through this thread. Treat a real destination differently from body/html.
    if (
      revisionFocus.current &&
      active instanceof Element &&
      active !== document.body &&
      active !== document.documentElement &&
      !shell.current?.contains(active)
    )
      revisionFocus.current = false;
    if (revisionFocus.current) {
      // Reply updates must not move the form while someone is editing a plan.
      // The existing jump action or a new question explicitly resumes following.
      followLatest.current = false;
      setShowJump(true);
      return;
    }
    if (inline) {
      const node = scrollContainer();
      if (node) node.scrollTop = node.scrollHeight;
      return;
    }
    // Automatic updates must finish before the next keyboard interaction. An
    // in-flight smooth scroll can outlive a later focus({ preventScroll: true }).
    // Only the explicit jump action below requests animated scrolling.
    end.current?.scrollIntoView({ behavior: 'instant', block: 'end' });
  }, [inline, scrollContainer, turns, pending, error]);
  // Browsers with `field-sizing: content` grow the field in CSS (up to eight
  // lines). Others measure the content, with the same eight-line limit.
  useLayoutEffect(() => {
    const node = field.current;
    if (!node || fieldSizingSupported()) return;
    const resize = () => {
      node.style.height = '0px';
      const content = node.scrollHeight;
      if (content <= 0) {
        // Hidden (e.g. a closed panel): leave the CSS minimum in charge.
        node.style.height = '';
        return;
      }
      const style = getComputedStyle(node);
      const line = parseFloat(style.lineHeight) || 24;
      const padding = parseFloat(style.paddingTop) + parseFloat(style.paddingBottom) || 0;
      node.style.height = Math.min(content, Math.ceil(line * 8 + padding)) + 'px';
    };
    resize();
    if (typeof ResizeObserver === 'undefined') return;
    let width = node.getBoundingClientRect().width;
    const observer = new ResizeObserver(() => {
      const nextWidth = node.getBoundingClientRect().width;
      if (Math.abs(nextWidth - width) < 1) return;
      width = nextWidth;
      resize();
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, [question, fullWorkspace]);
  const schoolQuery = '?schoolId=' + encodeURIComponent(schoolId);
  const navigation = taskProfile === 'student' && !!tronClassExplicitNavigationQuestion(question);
  const tronClass = taskProfile === 'student' && canAnswerTronClassQuestion(question);
  const publicCompound = !tronClass && publicCourseCompoundRequest(question, schoolId);
  const publicCourseIntent =
    !tronClass && !publicCompound && resolvePublicCourseAssistantIntent(question, schoolId);
  const profile = getAssistantRoleProfile(taskProfile)!;
  const foodPickup =
    !tronClass && taskProfile === 'student' && parseAssistantFoodPickupIntent(question) !== null;
  const readRoute = assistantQuestionReadRoute(
    taskProfile,
    localScheduleFollowup(question, turns.at(-1)?.reply.local),
  );
  const useProfileExamples =
    taskProfile !== 'student' && workContext === assistantWorkContextForTaskProfile(taskProfile);
  const studentWork = taskProfile === 'student' && workContext === 'student';
  const suggestions = useProfileExamples
    ? profile.examples.map((example) => example.prompt)
    : [
        ...(studentWork ? [PRIORITY_SUGGESTION] : []),
        ...workflow.suggestions,
        ...(studentWork ? [TODAY_CONFLICT_QUESTION, UPCOMING_CONFLICT_QUESTION] : []),
        ...(foodPickupEnabled && taskProfile === 'student' ? [PICKUP_SUGGESTION] : []),
      ];
  const suggestionsLocked =
    assistantTaskProfileForWorkContext(workContext) !== taskProfile &&
    (taskProfileLocked || !onTaskProfile);
  const courseworkFollowup =
    onStudyTarget &&
    taskProfile === 'student' &&
    (courseworkLocationQuestion(question) !== null || courseworkStudyFollowup(question) !== null);
  // A read in flight is stopped from the composer; writes and their checks are never stoppable.
  const stopRead = onStop ?? (pending && asking ? onStopAsk : undefined);
  const composable = !pending && !onStop && !!question.trim();
  // Reads answered without the cloud model. A pickup request is only ever
  // answered by its own planner, so cloud consent cannot unlock it.
  const directRoute =
    parseAgentAwarenessIntent(question) !== null ||
    deviceAnswerable?.(question) === true ||
    (taskProfile === 'student' && isAssistantFollowthroughQuestion(question)) ||
    (!!demoScope && !!accountDemoAssistantIntent(question)) ||
    !!readRoute.roleGuide ||
    !!readRoute.roleBriefing ||
    (foodPickup
      ? foodPickupEnabled
      : tronClass ||
        navigation ||
        parseCampusMapCommand(question) !== null ||
        (!!onEventTarget && parseCampusEventCommand(question) !== null) ||
        (!!onTaskRetry && isAssistantTaskRetryQuestion(question)) ||
        (!publicCompound &&
          (!!publicCourseIntent || readRoute.local || readRoute.personal || !!courseworkFollowup)));
  const needsCloud = composable && !directRoute && !foodPickup;
  const canSubmit = composable && (directRoute || (needsCloud && consent && ready));
  // Sending is held only because this conversation has no cloud consent yet:
  // explain it at the composer and offer the consent there, never preselected.
  const blockedByConsent = needsCloud && ready && !consent;
  const showConsentStep =
    blockedByConsent && (settledQuestion === question || consentAttempt === question);
  const cloudUnavailable = needsCloud && !ready;
  function submitQuestion() {
    // Rejected keyboard/form submits must not resume automatic scrolling.
    if (!canSubmit) {
      if (blockedByConsent) setConsentAttempt(question);
      return;
    }
    revisionFocus.current = false;
    followLatest.current = true;
    setShowJump(false);
    setSent({ text: question.trim(), turnCount: turns.length, started: false });
    setDraft(sendComposerDraft(draft, question));
    // The send control turns into stop (or is disabled) while the reply is
    // pending; keep a keyboard user's focus in the composer instead of losing it.
    if (sendButton.current && document.activeElement === sendButton.current)
      field.current?.focus({ preventScroll: true });
    onAsk();
  }
  // An entry composer's Enter is the person's send gesture. Honour it once,
  // only for the exact draft it named, and only through the same checks as
  // this composer's own send button; otherwise the draft waits here.
  const sendIntent = useContext(AssistantWorkspaceSendContext);
  const sendRequest = inline ? (sendIntent?.request ?? null) : null;
  const sendFromEntry = useRef<() => void>(() => undefined);
  useLayoutEffect(() => {
    sendFromEntry.current = () => {
      if (!sendRequest) return;
      sendIntent?.settle(sendRequest.id);
      if (Date.now() <= sendRequest.expiresAt && sendRequest.prompt === question.trim())
        submitQuestion();
    };
  });
  useEffect(() => {
    if (!sendRequest) return;
    let cancelled = false;
    // A child effect runs before the conversation's own lifetime effect. Let
    // that finish, including any recovered operation that claims the engine.
    void Promise.resolve().then(() => {
      if (!cancelled) sendFromEntry.current();
    });
    return () => {
      cancelled = true;
    };
  }, [sendRequest]);
  function consentAndSend() {
    if (!blockedByConsent) return;
    // Consent is the person's explicit choice for this conversation. The
    // question is sent on the next render, once the parent holds that consent.
    consentSendPending.current = true;
    onConsent(true);
    setConsentSend((count) => count + 1);
  }
  useEffect(() => {
    if (!consentSendPending.current) return;
    consentSendPending.current = false;
    // Runs once per explicit 「同意並送出」, after the parent has committed the
    // consent it owns; sending cannot happen in the click itself because the
    // parent's ask() still holds the pre-consent value there.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (consent && canSubmit) submitQuestion();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [consentSend]);
  useEffect(() => {
    if (settledQuestion === question) return;
    const timer = window.setTimeout(() => setSettledQuestion(question), CONSENT_SETTLE_MS);
    return () => window.clearTimeout(timer);
  }, [question, settledQuestion]);
  useEffect(() => {
    if (!pending) return;
    const timer = window.setTimeout(() => setSlow(true), SLOW_PENDING_MS);
    return () => {
      window.clearTimeout(timer);
      setSlow(false);
    };
  }, [pending]);
  // '/' focuses this composer while it is the main one on screen (not while typing elsewhere).
  const slashFocus = !inline || (!!workspace?.open && !workspace.paused);
  useEffect(() => {
    if (!slashFocus) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== '/' || event.defaultPrevented) return;
      if (event.ctrlKey || event.metaKey || event.altKey || isImeComposing(event)) return;
      if (isEditableTarget(event.target) || isEditableTarget(document.activeElement)) return;
      const node = field.current;
      if (!node || node.closest('[hidden], [inert]')) return;
      event.preventDefault();
      node.focus();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [slashFocus]);
  function onComposerKeyDown(event: ReactKeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === 'Escape' && stopRead && !isImeComposing(event)) {
      // Esc stops the pending read; the workspace stays open.
      event.preventDefault();
      event.stopPropagation();
      stopRead();
      return;
    }
    // In Chinese/Japanese IMEs Enter selects a candidate; it is not a send gesture.
    if (!shouldSubmitOnEnter(event, enterKey)) return;
    event.preventDefault();
    submitQuestion();
  }
  function showDataUse() {
    const details = dataUse.current;
    if (details) {
      details.open = true;
      details.querySelector('summary')?.focus();
      details.scrollIntoView?.({ block: 'nearest' });
      return;
    }
    const label = consentLabel.current;
    label?.scrollIntoView?.({ block: 'nearest' });
    label?.querySelector('input')?.focus();
  }
  function applyChip(phrase: string) {
    const suggestionProfile = assistantTaskProfileForWorkContext(workContext);
    if (suggestionProfile !== taskProfile && (taskProfileLocked || !onTaskProfile)) return;
    const next = chooseComposerSuggestion(draft, question, phrase);
    if (suggestionProfile !== taskProfile && next.question === phrase)
      chooseTaskProfile(suggestionProfile);
    setDraft(next.draft);
    if (next.question !== question) onQuestion(next.question);
    field.current?.focus();
  }
  function restoreDraft() {
    const next = restoreComposerDraft(draft, question);
    setDraft(next.draft);
    if (next.question !== question) onQuestion(next.question);
    field.current?.focus();
  }
  const consentDescription = (
    <>
      同意在本次對話將問題、對話紀錄、你明確保存的相關記憶，以及必要課表、作業、匯入紀錄摘要（成績欄位會遮罩）、個人事件、訂單取餐資訊、餐點偏好與社團貼文摘要
      {deviceSituationShared
        ? '，以及這台裝置整理的目前處境摘要（下一堂課、近期待繳、你設定的提醒與記下的偏好）'
        : ''}
      傳送 Groq
      {fallback ? '；若主要模型無法連線，可能改送到 Cloudflare Workers AI' : ''}
    </>
  );
  const rememberControl = onRememberConsent ? (
    consentRemembered ? (
      <p className={styles.consentRemembered}>
        已記住這個帳號的同意，之後的對話可直接送出。
        <button
          type="button"
          className={styles.consentLink}
          onClick={() => onRememberConsent(false)}
        >
          撤回同意
        </button>
      </p>
    ) : consent ? (
      <p className={styles.consentRemembered}>
        <button
          type="button"
          className={styles.consentLink}
          onClick={() => onRememberConsent(true)}
        >
          以後都同意
        </button>
        ，之後的對話不必再勾選，可隨時在設定撤回。
      </p>
    ) : null
  ) : null;
  const consentControl = (
    <>
      <label ref={consentLabel} className={styles.consent}>
        <input type="checkbox" checked={consent} onChange={(e) => onConsent(e.target.checked)} />
        {consentDescription}
      </label>
      {rememberControl}
    </>
  );
  const workContextControl = (
    <AssistantRoleTasks
      context={workContext}
      contexts={contexts}
      onContext={(next) => {
        if (!taskProfileLocked && next !== workContext) setUsesOpen(true);
        chooseWorkContext(next);
      }}
      schoolId={schoolId}
      linkedServiceIds={turns.flatMap((turn) =>
        turn.reply.roleGuide ? (turn.reply.serviceIds ?? []) : [],
      )}
      disabled={taskProfileLocked}
      compact={inline || turns.length > 0}
    />
  );
  const unavailableDetail =
    (taskProfile === 'student'
      ? '仍可直接查詢保存的課表、個人行程、匯入成績與已接通的 nuni 作業，也能使用已授權的 TronClass、查校園地點、核對下一堂課教室，從作業清單安排準備時間，或查詢清大、暨大的公開開課資料。'
      : '仍可核對保存的個人行程，或從建議接續目前的工作。') +
    (foodPickupEnabled && taskProfile === 'student'
      ? '也能把最近訂單的取餐時間排入個人行事曆，確認後才會儲存。'
      : '');
  const availabilityNotice = !ready ? (
    <div className={styles.notice} role="status">
      <p>雲端回答暫時無法使用，仍可查已接通的資料與校園服務。</p>
      <details className={styles.noticeMore}>
        <summary>了解更多</summary>
        <p>{unavailableDetail}</p>
      </details>
    </div>
  ) : null;
  const inlinePreferences = inline ? (
    <div className={styles.workspacePreferences}>
      {workContextControl}
      {taskProfileLocked && contexts.length > 1 && (
        <p className={styles.workspaceHint}>先完成或取消目前的安排，再切換工作情境。</p>
      )}
      {!ready && (
        <p className={styles.workspaceHint} role="status">
          雲端回答暫時無法使用，仍可查已接通的資料與校園服務。
        </p>
      )}
      <div className={styles.inlineSettings}>
        <label className={styles.inlineConsent}>
          <input
            type="checkbox"
            checked={consent}
            aria-describedby={`${fieldId}-data-use`}
            onChange={(event) => onConsent(event.target.checked)}
          />
          同意在本次對話使用 Groq 雲端回答
        </label>
        {rememberControl}
        <details ref={dataUse} className={styles.consentSettings}>
          <summary>本次對話的資料使用設定</summary>
          <p id={`${fieldId}-data-use`} className={styles.workspaceHint}>
            {consentDescription}
          </p>
          <p className={styles.workspaceHint}>
            工作情境只調整任務建議；資料查詢和操作仍依你原有的權限開放。可隨時取消上方同意。
          </p>
          {!ready && <p className={styles.workspaceHint}>{unavailableDetail}</p>}
        </details>
      </div>
    </div>
  ) : null;
  // Companion and page share one empty state: a greeting, a few starters that
  // only fill the draft, and everything else behind 「更多用法」.
  const companion = inline && !fullWorkspace;
  const starterPool =
    companion && studentWork
      ? [
          ASSISTANT_ROLE_BRIEFING_PROMPT,
          PRIORITY_SUGGESTION,
          '下一堂課在哪裡？',
          '這週有哪些作業要交？',
          TODAY_CONFLICT_QUESTION,
          UPCOMING_CONFLICT_QUESTION,
          ...(foodPickupEnabled ? [PICKUP_SUGGESTION] : []),
        ]
      : suggestions;
  // Pickup planning is offered only when this account's server enables it, and
  // it works without the cloud model, so it always keeps a visible slot.
  const starterSource =
    starterPool.includes(PICKUP_SUGGESTION) &&
    starterPool.indexOf(PICKUP_SUGGESTION) >= STARTER_LIMIT
      ? [
          ...starterPool
            .filter((phrase) => phrase !== PICKUP_SUGGESTION)
            .slice(0, STARTER_LIMIT - 1),
          PICKUP_SUGGESTION,
          ...starterPool.filter((phrase) => phrase !== PICKUP_SUGGESTION).slice(STARTER_LIMIT - 1),
        ]
      : starterPool;
  const showStarters = !companion || studentWork || ready || foodPickupEnabled || !!onTaskProfile;
  const starters = showStarters ? starterSource.slice(0, STARTER_LIMIT) : [];
  const moreStarters = showStarters ? starterSource.slice(STARTER_LIMIT) : [];
  const starterButton = (phrase: string) => (
    <button
      key={phrase}
      type="button"
      className={styles.chip}
      disabled={suggestionsLocked}
      onClick={() => applyChip(phrase)}
    >
      {phrase}
    </button>
  );
  const intro = inline
    ? null
    : taskProfile === 'student'
      ? '直接查課程、時間、教室與未交作業，也可查個人行程。連接並授權後，可請助理查詢 TronClass、下載教材與準備作業。安排事情時會先列出內容，確認後再處理。建立個人事件不會發送推播提醒。'
      : '查詢自己的行程與公開校園資訊，或接續目前的工作。個人時間安排會先預覽，確認後才儲存。';
  const EmptyHeading = companion ? 'h3' : 'h2';
  const emptyState =
    turns.length === 0 && !pending ? (
      <div className={styles.empty}>
        <EmptyHeading className={styles.greeting}>
          {taskProfile === 'student' ? GREETING : profile.title}
        </EmptyHeading>
        <p className={styles.emptyNote}>草稿可先修改再送出；安排行程會先顯示確認卡。</p>
        {starters.length > 0 && (
          <div className={styles.starters} role="group" aria-label="可以這樣開始">
            {starters.map(starterButton)}
          </div>
        )}
        {moreStarters.length > 0 || intro ? (
          <details
            className={styles.more}
            open={usesOpen}
            onToggle={(event) => setUsesOpen(event.currentTarget.open)}
          >
            <summary>更多用法</summary>
            <div className={styles.moreBody}>
              {moreStarters.length > 0 && (
                <div className={styles.starters} role="group" aria-label="其他問法">
                  {moreStarters.map(starterButton)}
                </div>
              )}
              {intro && <p className={styles.intro}>{intro}</p>}
              {!inline && (
                <nav className={styles.services} aria-label="校園服務入口">
                  <AssistantReplyLink href={'/map' + schoolQuery}>
                    校園地圖<span aria-hidden="true"> →</span>
                  </AssistantReplyLink>
                  <AssistantReplyLink href={'/bus' + schoolQuery}>
                    公車資訊<span aria-hidden="true"> →</span>
                  </AssistantReplyLink>
                  <AssistantReplyLink href={'/cafeteria' + schoolQuery}>
                    餐廳資訊<span aria-hidden="true"> →</span>
                  </AssistantReplyLink>
                </nav>
              )}
            </div>
          </details>
        ) : null}
      </div>
    ) : null;
  // One layout-stable pending block: the question just sent, then the phase
  // the client actually knows. The reply is not streamed, so nothing is faked.
  if (sent && !sent.started) {
    // The render right after a submit tells whether it started a read. One
    // answered at once (or refused) starts none, so its echo is dropped.
    if (pending && asking) setSent({ ...sent, started: true });
    else setSent(null);
  } else if (sent && !pending) {
    setSent(null);
  }
  const showSent = !!sent && sent.started && pending && asking && turns.length === sent.turnCount;
  if (showSent && (echoed?.index !== sent.turnCount || echoed.text !== sent.text))
    setEchoed({ index: sent.turnCount, text: sent.text });
  const pendingBlock = pending ? (
    <div className={styles.pending} data-assistant-pending>
      {showSent && (
        <div className={`${styles.row} ${styles.rowUser}`}>
          <div className={`${styles.bubble} ${styles.bubbleUser} ${styles.userEnter}`}>
            <p>{sent.text}</p>
          </div>
        </div>
      )}
      <div className={`${styles.row} ${styles.rowAssistant} ${styles.pendingReply}`}>
        {/* The placeholder reply is busy; the phase is announced by its own
            polite status beside it, so no busy ancestor holds it back. */}
        <span className={styles.typing} aria-busy="true" data-assistant-pending-reply="">
          <span aria-hidden="true" />
          <span aria-hidden="true" />
          <span aria-hidden="true" />
        </span>
        <p className={styles.pendingLabel} role="status">
          <span>{pendingLabel ?? (asking ? '正在整理回覆' : '正在核對操作結果')}</span>
          <ThinkingElapsed />
          {slow && (
            <span className={styles.pendingSlow}>
              {stopRead ? '仍在整理，可停止' : '仍在處理，請稍候'}
            </span>
          )}
        </p>
      </div>
      {asking && liveSteps.length > 0 && <LiveSteps steps={liveSteps} />}
    </div>
  ) : null;
  // The full workspace anchors its composer to the bottom of the screen, so
  // the step appears above the field and the hint stays: the line being typed
  // never moves. Elsewhere the composer sits in the flow and the step goes below.
  const consentAbove = fullWorkspace;
  const showHint = !showConsentStep || consentAbove;
  const describedBy = [showConsentStep && `${fieldId}-consent`, showHint && `${fieldId}-hint`]
    .filter(Boolean)
    .join(' ');
  const consentStep = showConsentStep ? (
    <div className={styles.consentStep} role="group" aria-labelledby={`${fieldId}-consent`}>
      <p id={`${fieldId}-consent`} className={styles.consentStepText}>
        這個問題需要雲端回答，同意後本次對話會傳送 Groq
        {fallback ? '（必要時改送 Cloudflare Workers AI）' : ''}。
      </p>
      <div className={styles.consentStepActions}>
        <button type="button" className={styles.consentStepPrimary} onClick={consentAndSend}>
          同意並送出
        </button>
        <button type="button" className={styles.consentStepSecondary} onClick={showDataUse}>
          會傳送哪些資料
        </button>
      </div>
    </div>
  ) : null;
  return (
    <section
      ref={shell}
      className={
        inline
          ? [styles.inlineShell, fullWorkspace && styles.workspaceThread].filter(Boolean).join(' ')
          : styles.shell
      }
      aria-label="任務對話"
      onFocusCapture={(event) => {
        const target = event.target;
        // Keep this intent if pending disables the editor and the browser blurs it.
        // A deliberate focus elsewhere in this thread replaces the intent.
        revisionFocus.current =
          target instanceof HTMLElement &&
          !!log.current?.contains(target) &&
          !!target.closest('[data-assistant-plan-revision="true"]');
      }}
      onBlurCapture={(event) => {
        const next = event.relatedTarget;
        if (next instanceof Node && !event.currentTarget.contains(next))
          revisionFocus.current = false;
      }}
    >
      {fullWorkspace && inlinePreferences}
      <div
        ref={log}
        className={styles.log}
        role="log"
        aria-label="對話紀錄"
        tabIndex={inline && !fullWorkspace ? 0 : undefined}
        aria-busy={pending || undefined}
      >
        {emptyState}
        {turns.map((turn, i) => {
          // Only a turn that arrives while this thread is open animates. If its
          // question was already shown as pending, only the reply fades in.
          const fresh = i >= settledTurns;
          const continued = fresh && echoed?.index === i && echoed.text === turn.question.trim();
          return (
            <article
              key={i}
              className={[styles.turn, fresh && styles.turnFresh, continued && styles.turnContinued]
                .filter(Boolean)
                .join(' ')}
              onAnimationEnd={
                fresh
                  ? (event) => {
                      if (
                        event.target instanceof HTMLElement &&
                        event.target.dataset.turnReply !== undefined
                      )
                        setSettledTurns((count) => Math.max(count, i + 1));
                    }
                  : undefined
              }
            >
              <div className={`${styles.row} ${styles.rowUser}`}>
                <div className={`${styles.bubble} ${styles.bubbleUser}`}>
                  <p>{turn.question}</p>
                </div>
              </div>
              <div className={`${styles.row} ${styles.rowAssistant}`} data-turn-reply="">
                <div
                  className={[
                    styles.bubble,
                    styles.bubbleAssistant,
                    i === turns.length - 1 && i >= revealFrom && styles.reveal,
                  ]
                    .filter(Boolean)
                    .join(' ')}
                  style={
                    i === turns.length - 1 && i >= revealFrom
                      ? revealStyle(turn.reply.answer)
                      : undefined
                  }
                >
                  {turn.publicCourse?.read ? (
                    <PublicCourseAssistantResult read={turn.publicCourse.read} />
                  ) : turn.publicCourse ? (
                    <p>{turn.reply.answer}</p>
                  ) : inline ? (
                    <SpokenReply text={turn.reply.answer} disabled={pending}>
                      <ReplyBody reply={turn.reply} />
                    </SpokenReply>
                  ) : (
                    <ReplyBody reply={turn.reply} />
                  )}
                  {renderTronClass?.(turn)}
                  {renderPerception?.(turn)}
                  {turn.reply.roleGuide && turn.reply.serviceIds && (
                    <AssistantServiceLinks
                      serviceIds={turn.reply.serviceIds}
                      schoolId={schoolId}
                      audience="platform"
                    />
                  )}
                  {onStudyTarget &&
                  taskProfile === 'student' &&
                  parseAssistantCourseworkTargets(turn.reply.courseworkTargets).length > 0 ? (
                    <div
                      className={styles.courseworkChoices}
                      role="group"
                      aria-label="安排作業準備時間"
                    >
                      <p className={styles.muted}>先找時段並預覽，確認後才加入個人行程。</p>
                      {parseAssistantCourseworkTargets(turn.reply.courseworkTargets).map(
                        (target) => (
                          <button
                            key={target.workspaceId + ':' + target.kind + ':' + target.taskId}
                            type="button"
                            className={styles.courseworkChoice}
                            disabled={pending || !!onStop}
                            aria-label={`替${target.courseTitle}的${target.title}安排30分鐘`}
                            onClick={() => onStudyTarget(target, turn.reply.courseworkDate)}
                          >
                            <strong>{target.title}</strong>
                            <span>
                              {target.courseTitle} ·{' '}
                              {formatTaipeiDateTime(target.dueAt, { seconds: false })} 截止
                            </span>
                            <span className={styles.courseworkAction}>安排 30 分鐘</span>
                          </button>
                        ),
                      )}
                    </div>
                  ) : null}
                  <AssistantCampusEvents
                    targets={turn.reply.eventTargets}
                    schoolId={schoolId}
                    pending={pending || !!onStop}
                    blockedReason={eventBlockedReason}
                    sourceOnly={turn.reply.campusEventPreview === true}
                    onSelect={onEventTarget ? (target) => onEventTarget(turn, target) : undefined}
                  />
                  {turn.reply.local && (
                    <LocalAssistantLinks
                      result={turn.reply.local}
                      schoolId={schoolId}
                      audience="platform"
                    />
                  )}
                  {turn.reply.demo ? <p className={styles.sim}>本人帳號展示資料</p> : null}
                  {turn.reply.simulation ? <p className={styles.sim}>模擬資料</p> : null}
                  <AssistantTaskPlan
                    schoolId={schoolId}
                    plan={turn.reply.taskPlan}
                    cards={turn.reply.cards}
                    states={states}
                    retry={taskRetryForTurn ? taskRetryForTurn(turn) : turn.reply.taskRetry}
                    pending={pending || !!onStop}
                    onRetry={onTaskRetry ? (stepIds) => onTaskRetry(turn, stepIds) : undefined}
                  />
                  <PublicCourseResults results={turn.reply.publicCourseResults} />
                  {turn.reply.steps.length ? (
                    <details className={styles.sources}>
                      <summary>查了哪些資料</summary>
                      <ul>
                        {turn.reply.steps.map((s, j) => (
                          <li key={j}>
                            {stepFamily(s.name)}：{stepStatus(s.status)}
                          </li>
                        ))}
                      </ul>
                    </details>
                  ) : null}
                  {!turn.publicCourse?.read && !parseAssistantTaskPlan(turn.reply.taskPlan) && (
                    <CopyReply text={turn.reply.answer} />
                  )}
                </div>
              </div>
              {renderPlanComparison?.(turn)}
              <AssistantCardStack
                cards={turn.reply.cards}
                allowBatchConfirmation={allowBatchConfirmation?.(turn) ?? true}
                states={states}
                pending={pending}
                onConfirm={onConfirm}
                onCancel={(index) => onCancel(turn, index)}
                onReconcile={onReconcile}
              />
              {demoScope && turn.reply.demo?.proposal && (
                <AccountDemoAssistantCard
                  key={JSON.stringify([
                    demoScope.context,
                    demoScope.accountId,
                    demoScope.schoolId,
                    turn.reply.demo.proposal.id,
                  ])}
                  proposal={turn.reply.demo.proposal}
                  scope={demoScope}
                />
              )}
              {!turn.reply.campusEventPreview && renderPlanRevision?.(turn)}
            </article>
          );
        })}
        {pendingBlock}
        {error ? (
          <p className={styles.alert} role="alert">
            {error}
            {assistantPermissionSettingsHref(error) && (
              <>
                {' '}
                <AssistantReplyLink href={assistantPermissionSettingsHref(error)!}>
                  設定 AI 代辦權限
                </AssistantReplyLink>
              </>
            )}
          </p>
        ) : null}
        {recoverableQuestion ? (
          <div className={styles.recover} role="group" aria-label="未完成的問題">
            <p>未完成的問題已保留，切換時不會刪除現在的草稿。</p>
            <p className={styles.recoverText}>{recoverableQuestion}</p>
            <button type="button" disabled={pending} onClick={onRecoverQuestion}>
              切換到這個問題
            </button>
          </div>
        ) : null}
        <div ref={end} className={styles.logEnd} />
      </div>
      <div ref={dock} className={styles.composerDock}>
        {showJump ? (
          <button
            type="button"
            className={styles.jumpLatest}
            onClick={() => {
              revisionFocus.current = false;
              followLatest.current = true;
              setShowJump(false);
              if (inline) {
                // Keep the surrounding page in place and focus the real scroller,
                // which survives presentation changes with the same conversation.
                const node = scrollContainer();
                if (node) {
                  node.focus({ preventScroll: true });
                  node.scrollTop = node.scrollHeight;
                }
              } else {
                end.current?.scrollIntoView({
                  behavior: prefersReducedMotion() ? 'auto' : 'smooth',
                  block: 'end',
                });
              }
            }}
          >
            回到最新回覆
          </button>
        ) : null}
        {turns.length > 0 && !inline ? (
          <div className={`${styles.chips} ${styles.chipsCompact}`} aria-label="建議問題">
            {suggestions.map((phrase) => (
              <button
                key={phrase}
                type="button"
                className={styles.chip}
                disabled={suggestionsLocked}
                onClick={() => applyChip(phrase)}
              >
                {phrase}
              </button>
            ))}
          </div>
        ) : null}
        {draft.saved !== null ? (
          <div className={draftStyles.restore} role="group" aria-label="已保留的輸入內容">
            <span>另有一份草稿已保留</span>
            <button type="button" onClick={restoreDraft}>
              切換保留草稿
            </button>
          </div>
        ) : null}
        {draft.notice ? (
          <p className={draftStyles.notice} role="status">
            {draft.notice}
          </p>
        ) : null}
        {consentAbove && consentStep}
        <form
          className={styles.composer}
          aria-label="傳送問題"
          onSubmit={(e) => {
            e.preventDefault();
            submitQuestion();
          }}
        >
          <label htmlFor={fieldId}>問題</label>
          <textarea
            id={fieldId}
            aria-describedby={describedBy}
            aria-keyshortcuts={slashFocus ? '/' : undefined}
            ref={field}
            value={question}
            maxLength={1000}
            rows={1}
            enterKeyHint={enterKey.enterKeyHint}
            placeholder={
              inline && turns.length
                ? '接著問…'
                : studentWork
                  ? '問 nuni…'
                  : useProfileExamples
                    ? profile.placeholder
                    : workflow.placeholder
            }
            onChange={(e) => {
              setDraft(editComposerDraft(draft));
              onQuestion(e.target.value);
            }}
            onKeyDown={onComposerKeyDown}
          />
          {inline && (
            <VoiceDictationButton
              disabled={pending || !ready}
              onTranscript={(text) => {
                setDraft(editComposerDraft(draft));
                onQuestion([question.trim(), text.trim()].filter(Boolean).join(' ').slice(0, 1000));
                field.current?.focus();
              }}
            />
          )}
          {stopRead ? (
            <button
              key="stop"
              type="button"
              className={`${styles.send} ${styles.stop}`}
              data-assistant-stop-read="true"
              onClick={() => {
                stopRead();
                field.current?.focus();
              }}
            >
              <StopIcon />
              <span className={styles.srOnly}>停止回答</span>
            </button>
          ) : (
            <button
              key="send"
              ref={sendButton}
              className={styles.send}
              disabled={!canSubmit}
              aria-describedby={showConsentStep ? `${fieldId}-consent` : undefined}
            >
              <SendIcon />
              <span className={styles.srOnly}>送出</span>
            </button>
          )}
        </form>
        {!consentAbove && consentStep}
        {showHint && (
          <p
            id={`${fieldId}-hint`}
            className={
              pending || cloudUnavailable
                ? styles.composerHint
                : `${styles.composerHint} ${styles.composerHintKeys}`
            }
          >
            {pending
              ? '正在處理上一個問題，可以先輸入下一句。'
              : cloudUnavailable
                ? '這個問題需要雲端回答，目前暫時無法使用。'
                : enterKey.newlineOnEnter
                  ? // Hidden on touch screens; it still describes the field correctly.
                    '換行不會送出，按送出按鈕傳送。'
                  : 'Enter 送出 · Shift + Enter 換行'}
          </p>
        )}
        {publicCourseIntent && (
          <p className={styles.muted}>直接查詢校方公開資料；到查課頁核對後再匯入課表。</p>
        )}
      </div>
      {!fullWorkspace && inlinePreferences}
      {/* The page leads with the greeting and composer, like the companion;
          role, work context, availability and per-conversation consent follow
          the composer. Consent stays an explicit, visible checkbox. */}
      {!inline && availabilityNotice}
      {!inline && onTaskProfile && (
        <AssistantRoleContext
          value={taskProfile}
          disabled={taskProfileLocked}
          onChange={(next) => {
            if (!taskProfileLocked && next !== taskProfile) setUsesOpen(true);
            chooseTaskProfile(next);
          }}
          options={contexts.map(assistantTaskProfileForWorkContext)}
        />
      )}
      {!inline && workContextControl}
      {!inline && consentControl}
    </section>
  );
}
