'use client';
import Link from 'next/link';
import { hasPersonalProfileRequest, isPersonalProfileQuestion } from '@/lib/nuni/assistantV2/personalProfile';
import { isSiteKnowledgeQuestion, siteKnowledgeAnswer } from '@/lib/nuni/assistantV2/siteKnowledge';
import { parseAssistantTransitRequest } from '@/lib/nuni/assistantV2/transitRequest';
import { isFoodBudgetTransitQuestion } from '@/lib/nuni/assistantV2/foodTransitRequest';
import { AssistantReplyAnchor, AssistantReplyLink } from '@/components/AssistantReplyLink';
import {
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type Dispatch,
  type SetStateAction,
} from 'react';
import { useSearchParams } from 'next/navigation';
import { SiteShell } from '@/components/SiteShell';
import { PageLoadingCard } from '@/components/PageLoadingCard';
import { resolvePublicCourseAssistantIntent } from '@campus/shared/src/publicCourseAssistant';
import { answerPublicCourseQuestion } from '@campus/shared/src/publicCourseAssistantClient';
import { publicCourseCompoundRequest } from '@campus/shared/src/publicCourseCompound';
import {
  parseAssistantTaskPlan,
  type AssistantTaskPlan,
} from '@campus/shared/src/assistantTaskPlan';
import {
  isAssistantTaskRetryQuestion,
  parseAssistantTaskRetry,
} from '@campus/shared/src/assistantTaskRetry';
import {
  parseCampusMapCommand,
  type CampusMapCommand,
} from '@/lib/nuni/assistantV2/campusMapRequest';
import { useCampusBrowseContext } from '@/lib/useCampusBrowseContext';
import { useOptionalAssistantFollowthrough } from '@/components/AssistantFollowthroughContext';
import {
  assistantFollowthroughAnswer,
  isAssistantFollowthroughQuestion,
} from '@/lib/assistantFollowthrough';
import { parseAgentAwarenessIntent } from '@campus/shared/src/agentAwarenessIntent';
import { parseAssistantExecutionFollowup } from '@campus/shared/src/assistantDelegationIntent';
import { useOptionalAgentPerception } from '@/components/agentPerception/AgentPerceptionContext';
import { agentChatDefersToConversation, agentChatForgetTargets, agentChatRoute } from '@/components/agentPerception/chatRoute';
import { AssistantPerceptionReply } from './assistant/AssistantPerceptionReply';
import { useAssistantReplyNotice } from './assistant/useAssistantReplyNotice';
import {
  ASSISTANT_CONVERSATION_UNAVAILABLE,
  useAssistantConversationHandoff,
  type AssistantConversationOpenResult,
} from '@/components/AssistantWorkspaceContext';
import { answerAgentAwarenessQuestion } from '@/lib/agentAwarenessConversation';
import { agentAwarenessErrorMessage } from '@/lib/agentAwarenessClient';
import { useNuniSession } from './Session';
import type { AssistantIntent } from '@/lib/nuni/assistantContracts';
import { AssistantThread, assistantQuestionReadRoute } from './assistant/AssistantThread';
import { conversationNavigationBlock, conversationTitle } from './assistant/conversationNavigation';
import { isAssistantRoleBriefingReply } from './assistant/roleBriefing';
import { AssistantPlanRevision } from './assistant/AssistantPlanRevision';
import {
  AssistantPrecisePlanRevision,
  AssistantPrecisePlanComparison,
} from './assistant/AssistantPrecisePlanRevision';
import {
  buildPrecisePlanRevision,
  type PrecisePlanRevisionChange,
} from './assistant/precisePlanRevision';
import {
  AssistantPlanSelection,
  AssistantPlanSelectionComparison,
} from './assistant/AssistantPlanSelection';
import { buildPlanSelection } from './assistant/planSelection';
import { AssistantPlanShift, AssistantPlanShiftComparison } from './assistant/AssistantPlanShift';
import { buildShiftPlanRevision, type PlanShiftChange } from './assistant/shiftPlanRevision';
import {
  AssistantDraftRecoveryGroup,
  AssistantPlanDraftRecovery,
} from './assistant/AssistantPlanDraftRecovery';
import { usePlanRevisionDraft } from './assistant/usePlanRevisionDraft';
import { usePrecisePlanDraft } from './assistant/usePrecisePlanDraft';
import { useShiftPlanDraft } from './assistant/useShiftPlanDraft';
import { AssistantShiftPlanDraftRecovery } from './assistant/AssistantShiftPlanDraftRecovery';
import { shiftPlanDraftSourceMatch } from '@/lib/assistantShiftPlanDraft';
import { AssistantPrecisePlanDraftRecovery } from './assistant/AssistantPrecisePlanDraftRecovery';
import { precisePlanDraftSourceMatch } from '@/lib/assistantPrecisePlanDraft';
import { revisionDraftContentMatches, revisionDraftSource } from '@/lib/assistantPlanRevisionDraft';
import { AssistantPlanComparison } from './assistant/AssistantPlanComparison';
import {
  createPlanProtection,
  validatePlanProtection,
  type PlanProtection,
} from '@/lib/assistantPlanProtection';
import {
  buildPlanRevisionQuestion,
  getPlanRevisionEvents,
  hasUnresolvedAssistantAction,
  isUnattemptedCalendarPlan,
  type PlanRevisionEvent,
} from './assistant/planRevision';
import type { V2ActionState, V2ActionStates, V2Card, V2Reply, V2Turn } from './assistant/types';
import { parseAssistantAssignmentIntent, type AssistantAssignmentIntent } from '@campus/shared/src/assistantAssignmentIntent';
import { parseAssistantAssignmentTargetRead, selectAssistantAssignmentTarget,
  type AssistantAssignmentTarget } from '@campus/shared/src/assistantAssignmentTargets';
import { parseAssistantAssignmentSubmissionTask, parseAssistantAssignmentSubmissionArgs,
  parseAssistantAssignmentSubmissionResult, type AssistantAssignmentSubmissionTask } from '@campus/shared/src/assistantAssignmentSubmission';
import { readAssistantSubmissionJournal, saveAssistantSubmissionJournal,
  removeAssistantSubmissionJournal, markAssistantSubmissionJournalVerified } from '@/lib/assistantSubmissionJournal';
import {
  assistantAnswerWithExecution,
  assistantExecutionFollowupAnswer,
  assistantExecutionFollowupSource,
  assistantExecutionNeedsReadback,
  calendarExpectation,
  canConfirmAction,
  priorCalendarActionsVerified,
  withAssistantRequestDeadline,
} from './assistant/execution';
import { assistantPermissionMessage, inAppHref } from './assistant/copy';
import {
  parseAssistantCalendarEvent,
  parseAssistantCalendarExecutionResult,
} from '@campus/shared/src/assistantExecution';
import {
  assertAssistantCalendarLocalReady,
  mirrorAssistantCalendarReceipt,
} from '@/lib/assistantCalendarExecution';
import {
  readAssistantExecutionJournal,
  markAssistantExecutionJournalVerified,
  saveAssistantExecutionJournal,
  removeAssistantExecutionJournal,
} from '@/lib/assistantExecutionJournal';
import { assertTodayAgentFollowupCapacity } from '@/lib/todayAgentFollowups';
import {
  needsCourseworkTracking,
  retainAssistantCourseworkTracking,
} from '@/lib/assistantCourseworkTracking';
import {
  accountDemoAssistantIntent,
  prepareAccountDemoAssistant,
} from '@/lib/accountDemoAssistant';
import { isNextSavedClassGapQuestion } from '@/lib/assistantLocalSchedule';
import { answerAssistantLocally, localScheduleFollowup } from '@/lib/assistantLocalActions';
import { answerAssistantPersonalQuestion, personalAssistantReadIntent } from '@/lib/assistantPersonalReads';
import { isProvidenceSchoolId } from '@campus/shared/src/schoolIds';
import { subscribeTronClassConnectionSettled, subscribeTronClassSnapshotInvalidation } from '@/lib/tronClassSnapshotContinuity';
import {
  assistantCourseworkSourcePath,
  assistantCourseworkKey,
  courseworkLocationQuestion,
  courseworkStudyFollowup,
  courseworkStudyTarget,
  parseAssistantCourseworkTargets,
  type AssistantCourseworkSelection,
} from '@/lib/assistantCoursework';
import {
  campusEventIdentity,
  campusEventPreviewIssue,
  campusEventTargetKey,
  parseAssistantCampusEventTargets,
  parseCampusEventCommand,
  selectCampusEventTarget,
  type AssistantCampusEventTarget,
} from '@/lib/assistantCampusEvent';
import { AssistantServiceLinks } from '@/components/AssistantServiceLinks';
import { ASSISTANT_SERVICES } from '@campus/shared/src/assistantServices';
import type { AssistantWorkContext } from '@campus/shared/src/assistantRoleWorkflows';
import {
  STUDENT_ONLY_ASSISTANT_WORK_CONTEXTS,
  assistantTaskProfileWithin,
  type AssistantWorkContextOptions,
} from '@campus/shared/src/accountWork';
import { useAssistantWorkContexts } from '@/lib/useAssistantWorkContexts';
import {
  canAnswerTronClassQuestion,
  tronClassCompoundClauses,
  tronClassDisabledNavigationQuestion,
  tronClassExplicitNavigationQuestion,
} from '@/lib/tronClassAgentIntent';
import {
  createTronClassAgentClient,
  isTronClassAuthorityError,
  type TronClassAgentQuestion,
} from '@/lib/tronClassAgentClient';
import { createTronClassClient, TronClassRequestError } from '@/lib/tronClassIntegrationClient';
import { AssistantTronClassResult } from './assistant/AssistantTronClassResult';
import { parseAssistantFoodPickupIntent } from '@campus/shared/src/assistantFoodPickupIntent';
import {
  assistantRoleToolAllowed,
  getAssistantRoleProfile,
  type AssistantRoleProfileId,
} from '@campus/shared/src/assistantRoleProfiles';
import { ExternalMark } from '@/components/ExternalMark';
type Step = {
  intent: AssistantIntent;
  confirmation: string;
  summary?: string;
  answer?: string;
  simulation: boolean;
};
type InlineDraft = { text: string; setText: Dispatch<SetStateAction<string>> };
class AssistantPermissionFailure extends Error {}

// The server replays only selected reads and their original dependencies.
// Do not retire unrelated source steps or render a substituted service as a retry.
function matchesAssistantRetryScope(
  source: AssistantTaskPlan | null,
  result: AssistantTaskPlan | null,
  selectedIds: readonly string[],
): boolean {
  if (!source || !result) return false;
  const original = new Map(source.steps.map((step) => [step.id, step]));
  const expected = new Set<string>();
  function include(id: string): boolean {
    if (expected.has(id)) return true;
    const step = original.get(id);
    if (!step || step.cardIds?.length || step.status === 'ready') return false;
    expected.add(id);
    return step.dependsOn.every(include);
  }
  if (!selectedIds.every(include) || result.steps.length !== expected.size) return false;
  return result.steps.every((step) => {
    const before = original.get(step.id);
    return (
      expected.has(step.id) &&
      before !== undefined &&
      step.serviceId === before.serviceId &&
      step.status !== 'ready' &&
      !step.cardIds?.length &&
      step.dependsOn.length === before.dependsOn.length &&
      before.dependsOn.every((id) => step.dependsOn.includes(id))
    );
  });
}
export function Conversation({
  context,
  schoolId,
  accountId,
  cloudEnabled = true,
  inlineDraft,
  onFreeformReady,
  initialDraft = '',
  preferredWorkContext,
  initialTaskProfile = 'student',
  schoolUid,
  platformOperator,
}: {
  initialDraft?: string;
  initialTaskProfile?: AssistantRoleProfileId;
  context: string;
  schoolId: string;
  accountId: string;
  cloudEnabled?: boolean;
  inlineDraft?: InlineDraft;
  onFreeformReady?: (ready: boolean) => void;
  preferredWorkContext?: AssistantWorkContext;
  /** 學校連線的帳號，只用來確認本校的校方工作；null 是沒有學校連線，undefined 是還不知道。 */
  schoolUid?: string | null;
  /** 目前平台 session 的 isPlatformOperator；undefined 是還不知道。 */
  platformOperator?: boolean;
}) {
  const workContexts = useAssistantWorkContexts({ context, accountId, schoolId, schoolUid, platformOperator });
  const [v2, setV2] = useState(false);
  const [ready, setReady] = useState(false);
  const [providerReady, setProviderReady] = useState(false);
  const [planning, setPlanning] = useState(false);
  const [fallback, setFallback] = useState(false);
  // Site-wide assistant writes; the server checks the same switch on every submission.
  const [assistantWrites, setAssistantWrites] = useState(false);
  const [capabilityUnavailable, setCapabilityUnavailable] = useState(!cloudEnabled);
  const [capabilityChecked, setCapabilityChecked] = useState(!cloudEnabled);
  const [step, setStep] = useState<Step | null>(null);
  const [source, setSource] = useState('');
  const [href, setHref] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const controller = useRef(new AbortController());
  async function request(action: string, input?: object) {
    return withAssistantRequestDeadline(
      controller.current.signal,
      action === 'ask' ? 65000 : 15000,
      async (signal) => {
        const response = await fetch('/api/nuni/assistant/' + action, {
          method: input ? 'POST' : 'GET',
          credentials: 'same-origin',
          cache: 'no-store',
          redirect: 'error',
          signal,
          headers: {
            'X-Campus-Session': context,
            ...(input ? { 'Content-Type': 'application/json' } : {}),
          },
          ...(input ? { body: JSON.stringify(input) } : {}),
        });
        if (!response.ok) {
          throw new Error(
            response.status === 404
              ? '雲端助理尚未啟用。'
              : response.status === 429
                ? '查詢次數已達上限，請稍後再試。'
                : '目前無法查詢，請重新選擇或稍後再試。',
          );
        }
        return response.json();
      },
    );
  }
  useEffect(() => {
    if (!cloudEnabled) return;
    controller.current = new AbortController();
    const activeController = controller.current;
    let active = true;
    void request('capability')
      .then((value) => {
        if (active) {
          setV2(value.version === 2);
          onFreeformReady?.(value.version === 2 && value.enabled === true && value.ready === true);
          setReady(value.enabled === true);
          setProviderReady(value.ready === true);
          setPlanning(value.enabled === true && value.version === 2 && value.planning === true);
          setFallback(value.fallback === true);
          setAssistantWrites(value.writesEnabled === true);
          setCapabilityUnavailable(value.enabled !== true);
          setCapabilityChecked(true);
        }
      })
      .catch((e) => {
        if (active) {
          setError(e.message);
          setCapabilityUnavailable(true);
          setCapabilityChecked(true);
        }
      });
    return () => {
      active = false;
      activeController.abort();
    };
    // Conversation is remounted for each session and school scope.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  async function run(action: 'preview' | 'ask' | 'route', intent: AssistantIntent) {
    const signal = controller.current.signal;
    setPending(true);
    setError('');
    setHref('');
    setSource('');
    try {
      const value = await request(
        action,
        action === 'preview'
          ? { schoolId, intent }
          : { schoolId, intent, confirmation: step?.confirmation, consent: true },
      );
      if (signal.aborted) return;
      if (action === 'route') {
        setHref(value.href);
        setSource(value.source || '');
      } else setStep(value);
    } catch (e) {
      if (!signal.aborted) {
        setStep(null);
        setError(e instanceof Error ? e.message : '查詢失敗。');
      }
    } finally {
      if (!signal.aborted) setPending(false);
    }
  }
  if (!capabilityChecked) return <p role="status">正在確認助理是否啟用…</p>;
  if (v2 || capabilityUnavailable)
    return (
      <>
        {capabilityUnavailable && <p role="status">{error || '雲端助理尚未啟用。'}</p>}
        <V2Conversation
          context={context}
          schoolId={schoolId}
          initialDraft={initialDraft}
          accountId={accountId}
          inlineDraft={inlineDraft}
          ready={ready && providerReady}
          fallback={fallback}
          assistantWrites={assistantWrites}
          preferredWorkContext={preferredWorkContext}
          initialTaskProfile={initialTaskProfile}
          workContexts={workContexts}
          foodPickupEnabled={planning && !!accountId && !!context}
        />
      </>
    );
  return (
    <section aria-label="問 nuni">
      <V2Conversation
        context={context}
        schoolId={schoolId}
        initialDraft={initialDraft}
        accountId={accountId}
        preferredWorkContext={preferredWorkContext}
        initialTaskProfile={initialTaskProfile}
        workContexts={workContexts}
        inlineDraft={inlineDraft}
        ready={false}
        fallback={false}
      />
      <details>
        <summary>公開校園資訊查詢</summary>
        {!ready && <p role="status">{error || '正在確認助理是否啟用…'}</p>}
        {!ready && (
          <AssistantServiceLinks
            serviceIds={ASSISTANT_SERVICES.map((service) => service.id)}
            schoolId={schoolId}
            audience="platform"
          />
        )}
        {ready && (
          <>
            <nav aria-label="公開服務入口">
              <AssistantReplyLink href={'/map?schoolId=' + encodeURIComponent(schoolId)}>
                直接開啟校園地圖
              </AssistantReplyLink>{' '}
              ·{' '}
              <AssistantReplyLink href={'/bus?schoolId=' + encodeURIComponent(schoolId)}>
                直接開啟公車資訊
              </AssistantReplyLink>{' '}
              ·{' '}
              <AssistantReplyLink href={'/cafeteria?schoolId=' + encodeURIComponent(schoolId)}>
                直接開啟餐廳資訊
              </AssistantReplyLink>
            </nav>
            {!providerReady && <p role="status">模型目前無法使用，可直接開啟公開服務入口。</p>}
            <p>請選擇公開服務。確認摘要後才會將公開服務資料傳送給模型。</p>
            {(
              [
                ['map', '校園地圖'],
                ['bus', '公車資訊'],
                ['cafeteria', '餐廳資訊'],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                disabled={pending}
                onClick={() => {
                  setStep(null);
                  void run('preview', id);
                }}
              >
                {label}
              </button>
            ))}
            {schoolId === 'pu' && (
              <button
                disabled={pending}
                onClick={() => {
                  setStep(null);
                  void run('preview', 'pu-library');
                }}
              >
                蓋夏圖書館
              </button>
            )}
            {step && (
              <div role="log">
                {step.simulation && <p>模擬模式：無網路模型查詢。</p>}
                <p>{step.answer || step.summary}</p>
                {!step.answer ? (
                  <button
                    disabled={pending || !providerReady}
                    onClick={() => void run('ask', step.intent)}
                  >
                    同意外送上述公開資料並查詢
                  </button>
                ) : (
                  <button disabled={pending} onClick={() => void run('route', step.intent)}>
                    確認服務，取得站內入口
                  </button>
                )}
              </div>
            )}
            {href && <AssistantReplyLink href={href}>開啟服務頁面</AssistantReplyLink>}
            {source && (
              <AssistantReplyAnchor href={source} target="_blank" rel="noopener noreferrer">
                學校官方公開導覽<ExternalMark glyph={false} />
              </AssistantReplyAnchor>
            )}
            {error && <p role="alert">{error}</p>}
            {pending && <p role="status">查詢中…</p>}
          </>
        )}
      </details>
    </section>
  );
}
const ASSISTANT_PENDING_STATUS = {
  ask: '正在整理回覆',
  read: '正在讀取已接通的資料',
  publicCourse: '正在查詢公開課程資料',
  retry: '正在重查未完成的資料',
  event: '正在重新核對活動並準備行程預覽',
  submission: '正在核對作業與繳交內容',
  map: '正在核對教室與校園地點',
  confirm: '正在確認操作結果',
  reconcile: '正在核對執行結果',
  cancel: '正在確認撤銷結果',
} as const;

function eventPreparationBlockReason(
  turns: V2Turn[],
  states: V2ActionStates,
  journalReady: boolean,
): string {
  if (!journalReady) return '正在核對先前操作，完成後才能準備活動行程。';
  if (
    hasUnresolvedAssistantAction(states) ||
    turns.some((turn) =>
      turn.reply.cards.some((card) => {
        const state = states[card.mutationId];
        return !state || !['verified', 'submitted', 'historical', 'cancelled', 'superseded', 'handoff'].includes(state.status);
      }),
    )
  )
    return '請先確認或取消原本的待確認項目；尚未核對完成的操作請先重新核對。原確認卡會保留，不會被活動預覽取代。';
  return '';
}

function V2Conversation({
  context,
  schoolId,
  initialDraft,
  ready,
  fallback,
  assistantWrites = false,
  inlineDraft,
  accountId,
  preferredWorkContext,
  foodPickupEnabled = false,
  initialTaskProfile = 'student',
  workContexts = STUDENT_ONLY_ASSISTANT_WORK_CONTEXTS,
}: {
  context: string;
  schoolId: string;
  initialDraft: string;
  ready: boolean;
  fallback: boolean;
  /** The server's site-wide assistant write switch, from the capability read. */
  assistantWrites?: boolean;
  inlineDraft?: InlineDraft;
  accountId: string;
  preferredWorkContext?: AssistantWorkContext;
  foodPickupEnabled?: boolean;
  initialTaskProfile?: AssistantRoleProfileId;
  workContexts?: AssistantWorkContextOptions;
}) {
  const followthrough = useOptionalAssistantFollowthrough({ context, accountId, schoolId });
  const perception = useOptionalAgentPerception();
  // Device memories the user took back from a receipt in this conversation.
  const [forgottenMemories, setForgottenMemories] = useState<ReadonlySet<string>>(() => new Set());
  const conversation = useRef<string>(crypto.randomUUID());
  const [requestedTaskProfile, setTaskProfile] = useState<AssistantRoleProfileId>(initialTaskProfile);
  // 只採用帳號實際擁有的情境。證據查詢中或失敗時先用學生與個人，保留原本帶入的情境；
  // 確認後有資格才套用，確認沒有資格（或之後失去資格）就退回預設。
  const taskProfile = assistantTaskProfileWithin(requestedTaskProfile, workContexts.contexts);
  useEffect(() => {
    if (workContexts.settled && requestedTaskProfile !== taskProfile) setTaskProfile(taskProfile);
  }, [workContexts.settled, requestedTaskProfile, taskProfile]);
  // One agreement for this visit: a new conversation does not ask again. A reload,
  // another account or school, or cloud answers being switched off starts unticked.
  const [consent, setConsent] = useState(false);
  const [localQuestion, setLocalQuestion] = useState(initialDraft);
  const question = inlineDraft?.text ?? localQuestion;
  const setQuestion = inlineDraft?.setText ?? setLocalQuestion;
  const [turns, setTurns] = useState<V2Turn[]>([]);
  // A failed or stopped request may add no turn. It must still prevent an
  // ambiguous follow-up from selecting an earlier, unrelated operation.
  const executionFollowupStart = useRef(0);
  const [states, setStates] = useState<V2ActionStates>({});
  const actionStates = useRef<V2ActionStates>({});
  const verifiedCalendarActions = useRef(new Set<string>());
  const restoredCalendarCards = useRef(new Set<string>());
  const journalReadyRef = useRef(false);
  const [journalReady, setJournalReady] = useState(false);
  const busy = useRef(false);
  const [pending, setPending] = useState(false);
  const [pendingAction, setPendingAction] = useState<keyof typeof ASSISTANT_PENDING_STATUS>('ask');
  const [asking, setAsking] = useState(false);
  const askRequest = useRef<AbortController | null>(null);
  const tronClassAskRequest = useRef<AbortController | null>(null);
  const tronClassAuthorityEpoch = useRef(0);
  const schoolStudyCards = useRef(new Set<string>());
  const retiredSchoolStudyCards = useRef(new Set<string>());
  const tronClassObservedGrant = useRef<{ revision: string; version: string | null } | null>(null);
  const askStops = useRef(0);
  const [error, setError] = useState('');
  const [recoverableQuestion, setRecoverableQuestion] = useState('');
  const routeToken = useRef<string | undefined>(undefined);
  // Scoped to this mounted account/campus engine. No private conversation is
  // copied into a global store or a second account's browser persistence.
  type ConversationSnapshot = {
    id: string;
    title: string;
    conversationId: string;
    routeToken: string | undefined;
    turns: V2Turn[];
    states: V2ActionStates;
    question: string;
    requestedTaskProfile: AssistantRoleProfileId;
    consent: boolean;
    error: string;
    recoverableQuestion: string;
  };
  const [initialTurn, setInitialTurn] = useState<number>();
  const [conversationKey, setConversationKey] = useState<string>(() => crypto.randomUUID());
  useAssistantReplyNotice({ accountId, conversationKey, turns });
  const [savedConversations, setSavedConversations] = useState<ConversationSnapshot[]>([]);
  const retriedTaskSteps = useRef(new WeakMap<V2Turn, Set<string>>());
  const revisionConsent = useRef(consent);
  const revisionTurns = useRef(new Set<V2Turn>());
  const preciseRevisionTurns = useRef(new Set<V2Turn>());
  const selectionRevisionTurns = useRef(new Set<V2Turn>());
  const shiftRevisionTurns = useRef(new Set<V2Turn>());
  const protectedSelections = useRef(new WeakMap<V2Turn, number[]>());
  const [, refreshProtectedSelections] = useState(0);
  const rejectedProposalIds = useRef(new Set<string>());
  // Selection and group-shift per-card policies follow their revision descendants,
  // independently of comparison indices or any restored draft content.
  const individualConfirmationTurns = useRef(new WeakSet<V2Turn>());
  const planComparisons = useRef(
    new WeakMap<
      V2Turn,
      {
        before: PlanRevisionEvent[];
        after: PlanRevisionEvent[];
        preciseIndex?: number;
        retainedIndices?: number[];
        shiftedIndices?: number[];
        offsetMinutes?: number;
      }
    >(),
  );
  const controller = useRef<AbortController | null>(null);
  const localScope = { owner: 'platform:' + accountId, schoolId };
  const tronClassAgent = useMemo(
    () => createTronClassAgentClient({ kind: 'platform', context }),
    [context],
  );
  // The student's own submission client. The assistant card uses it only after
  // the account opens "繳交 TronClass 作業"; the server rechecks that grant.
  const tronClassSubmission = useMemo(
    () => createTronClassClient({ kind: 'platform', context }),
    [context],
  );
  const journalScope = { ...localScope, context };
  const verifiedSubmissionRecoveries = useRef(new Set<string>());
  const active = () => !!controller.current && !controller.current.signal.aborted;
  /** What this device can do with the sentence by itself: carry out an instruction, or answer from what it noticed. */
  const deviceRoute = (text: string) => agentChatRoute(perception, text);
  /** Appends the device's own answer as a turn. It is read from this browser and sent nowhere. */
  async function deviceReply(current: string, note = ''): Promise<'done' | 'stale' | 'empty'> {
    const scope = controller.current;
    const reply = perception ? await perception.ask(current).catch(() => null) : null;
    if (!active() || controller.current !== scope) return 'stale';
    if (!reply?.text) return 'empty';
    setTurns(previous => [...previous, { question: current, taskProfile,
      reply: { answer: note ? note + '\n' + reply.text : reply.text, steps: [], cards: [], dataRead: true },
      perception: { links: reply.links, suggestions: reply.suggestions, basis: reply.basis,
        saved: reply.saved.map(memory => ({ id: memory.id, text: memory.text })) } }]);
    setRecoverableQuestion(previous => previous === current ? '' : previous);
    return 'done';
  }
  async function answerOnDevice(current: string, keepDraft = false) {
    if (busy.current || !active()) return;
    busy.current = true;
    setPendingAction('ask');
    setPending(true);
    setError('');
    if (!keepDraft) setQuestion('');
    try {
      if (await deviceReply(current) === 'empty') {
        setError('這台裝置上的留意紀錄目前讀不到，請再試一次。');
        if (!keepDraft) setRecoverableQuestion(current);
      }
    } finally {
      busy.current = false;
      if (active()) setPending(false);
    }
  }
  /** A follow-up offered under a device answer: answered right away when the device can, otherwise left in the composer. */
  function askSuggested(phrase: string) {
    if (deviceRoute(phrase)) void answerOnDevice(phrase, true);
    else setQuestion(phrase);
  }
  function setAction(card: V2Card, value: V2ActionState) {
    if (!active()) return;
    actionStates.current = { ...actionStates.current, [card.mutationId]: value };
    setStates(actionStates.current);
  }
  useEffect(() => {
    const lifetime = new AbortController();
    controller.current = lifetime;
    journalReadyRef.current = false;
    try {
      const entries = [...readAssistantExecutionJournal(journalScope), ...readAssistantSubmissionJournal(journalScope)];
      verifiedCalendarActions.current = new Set(entries.filter(entry =>
        entry.card.tool === 'propose_personal_event' && entry.status === 'verified')
        .map(entry => entry.card.mutationId));
      verifiedSubmissionRecoveries.current = new Set(entries.filter(entry =>
        entry.card.tool === 'propose_assignment_submission' && 'status' in entry && entry.status === 'verified')
        .map(entry => entry.card.mutationId));
      if (entries.length) {
        const cards: V2Card[] = entries.map((entry) => ({
          ...entry.card,
          conversationId: entry.conversationId,
        }));
        restoredCalendarCards.current = new Set(cards.filter(card => card.tool === 'propose_personal_event').map((card) => card.mutationId));
        actionStates.current = Object.fromEntries(
          cards.map((card) => [
            card.mutationId,
            {
              status: verifiedSubmissionRecoveries.current.has(card.mutationId) || verifiedCalendarActions.current.has(card.mutationId)
                ? 'historical' as const : 'unknown' as const,
              message: verifiedSubmissionRecoveries.current.has(card.mutationId) || verifiedCalendarActions.current.has(card.mutationId)
                ? '已找回先前核對過的操作，正在查詢目前紀錄。'
                : '已找回先前操作，等待核對原結果；不會重新送出。',
            },
          ]),
        );
        setStates(actionStates.current);
        setTurns(
          cards.map((card) => ({
            question: card.tool === 'propose_assignment_submission' ? '核對先前繳交的作業' : '核對先前送出的行程',
            reply: {
              answer: '已保留原確認內容，這次先查核執行結果。',
              steps: [],
              cards: [card],
              ...(card.sourceBound !== undefined || card.tool === 'propose_assignment_submission' ? { dataRead: true } : {}),
            },
          })),
        );
        busy.current = true;
        setPendingAction('reconcile');
        setPending(true);
        // Deferring also lets a Strict Mode cleanup cancel its first mount's recovery.
        void Promise.resolve().then(async () => {
          if (lifetime.signal.aborted) return;
          try {
            for (const card of cards) {
              if (lifetime.signal.aborted) break;
              if (card.tool === 'propose_assignment_submission') await checkSubmission(card);
              else await checkCalendar(card);
              // A disconnected device should not wait through every saved card.
              if (actionStates.current[card.mutationId]?.status === 'unknown') break;
            }
          } finally {
            if (!lifetime.signal.aborted) {
              busy.current = false;
              setPending(false);
              journalReadyRef.current = true;
              setJournalReady(true);
            }
          }
        });
      } else {
        journalReadyRef.current = true;
        setJournalReady(true);
      }
    } catch (error) {
      setError(
        error instanceof Error ? error.message : '先前操作紀錄暫時讀不到，請保留目前頁面再試。',
      );
    }
    return () => lifetime.abort();
    // This component is keyed by the authenticated session, account and school.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const drafts = usePlanRevisionDraft({ accountId, schoolId, context }, active);
  const timeDrafts = usePrecisePlanDraft({ accountId, schoolId, context }, active);
  const shiftDrafts = useShiftPlanDraft({ accountId, schoolId, context }, active);
  function sourceForTurn(turn: V2Turn) {
    if (turn.reply.campusEventPreview) return null;
    if (turn.reply.cards.some((card) => card.schoolId !== schoolId)) return null;
    try {
      return revisionDraftSource(turn.reply.cards);
    } catch {
      return null;
    }
  }
  function clearTurnDraft(turn: V2Turn): { ok: boolean; message?: string } {
    const source = sourceForTurn(turn);
    if (!source) return { ok: true };
    // Each mode stores unfinished inputs for this exact source, never execution authority.
    // Clear sequentially before dispatch; any unverified storage result stops dispatch.
    const textResult = drafts.clearSource(source.key, true);
    if (!textResult.ok) return textResult;
    const timeResult = timeDrafts.clearSource(source.key, true);
    if (!timeResult.ok) return timeResult;
    return shiftDrafts.clearSource(source.key, true);
  }
  function canEditPlanDraft(turn: V2Turn) {
    return (
      !turn.reply.campusEventPreview &&
      active() &&
      !busy.current &&
      journalReadyRef.current &&
      turns.includes(turn) &&
      !hasUnresolvedAssistantAction(actionStates.current) &&
      isUnattemptedCalendarPlan(turn, actionStates.current) &&
      !revisionTurns.current.has(turn) &&
      !preciseRevisionTurns.current.has(turn) &&
      !selectionRevisionTurns.current.has(turn) &&
      !shiftRevisionTurns.current.has(turn)
    );
  }
  function changeProtectedSelection(turn: V2Turn, indices: readonly number[]) {
    if (
      !active() ||
      busy.current ||
      !turns.includes(turn) ||
      hasUnresolvedAssistantAction(actionStates.current)
    )
      return;
    const registered = [
      revisionTurns,
      preciseRevisionTurns,
      selectionRevisionTurns,
      shiftRevisionTurns,
    ].some((attempts) => attempts.current.has(turn));
    const retrying =
      registered &&
      turn.reply.cards.every(
        (card) =>
          actionStates.current[card.mutationId] === undefined ||
          actionStates.current[card.mutationId]?.status === 'cancelled',
      );
    if (
      (!isUnattemptedCalendarPlan(turn, actionStates.current) && !retrying) ||
      new Set(indices).size !== indices.length ||
      indices.some(
        (index) => !Number.isInteger(index) || index < 0 || index >= turn.reply.cards.length,
      )
    )
      return;
    // This changes only the current editing constraint. It never restores old
    // signatures, changes a signed card or sends an operation.
    protectedSelections.current.set(turn, [...indices]);
    refreshProtectedSelections((value) => value + 1);
  }
  async function send(action: string, input: object, askSignal?: AbortSignal) {
    const scopeSignal = controller.current!.signal;
    const signal = askSignal ?? scopeSignal;
    return withAssistantRequestDeadline(
      signal,
      action === 'ask' || action === 'retry'
        ? 65000
        : action === 'event-preview' || action === 'assignment-preview'
          ? 25000
          : action === 'map-read' || action === 'assignment-targets'
            ? 20000
            : 15000,
      async (requestSignal) => {
        const response = await fetch('/api/nuni/assistant/' + action, {
          method: 'POST',
          credentials: 'same-origin',
          cache: 'no-store',
          redirect: 'error',
          signal: requestSignal,
          headers: { 'Content-Type': 'application/json', 'X-Campus-Session': context },
          body: JSON.stringify({ schoolId, conversationId: conversation.current, ...input }),
        });
        const result = await response.json();
        const permissionMessage = assistantPermissionMessage(result.error);
        if (!response.ok && permissionMessage)
          throw new AssistantPermissionFailure(permissionMessage);
        if (!response.ok)
          throw new Error(
            typeof result.message === 'string' && result.message
              ? result.message
              : response.status === 409
                ? '資料或登入狀態已變更，請重新提議。'
                : response.status === 429
                  ? '已達查詢預算，請稍後再試。'
                  : '查詢未完成，請稍後再試。',
          );
        if (signal.aborted || scopeSignal.aborted) throw new Error('已取消');
        return result;
      },
    );
  }
  function sendCard(action: 'confirm' | 'cancel' | 'reconcile', card: V2Card) {
    return send(action, {
      token: card.token,
      args: card.args,
      conversationId: card.conversationId || conversation.current,
    });
  }
  function rememberCalendar(card: V2Card) {
    saveAssistantExecutionJournal(
      journalScope,
      {
        conversationId: card.conversationId || conversation.current,
        card,
      },
      active,
    );
  }
  function forgetCalendar(card: V2Card) {
    try {
      removeAssistantExecutionJournal(journalScope, card.mutationId, active);
    } catch {
      if (active())
        setError('行程結果已核對，待核對清單暫時無法更新；再次開啟時只會查核，不會重複建立。');
    }
  }
  const invalidateTronClassAuthority = useCallback((currentRequest?: AbortController) => {
    tronClassAuthorityEpoch.current += 1;
    if (tronClassAskRequest.current !== currentRequest) tronClassAskRequest.current?.abort();
    for (const id of schoolStudyCards.current) retiredSchoolStudyCards.current.add(id);
    const retireSchoolTurns = (previous: V2Turn[]) =>
      previous.map((item) => {
        if (item.tronClass) return { ...item, tronClass: { ...item.tronClass, inactive: true } };
        const profileSource = item.reply.steps.some(step => step.name === 'get_my_profile');
        const schoolSource = profileSource || item.reply.local?.schoolCoursework ||
          parseAssistantCourseworkTargets(item.reply.courseworkTargets).some(target => target.source === 'tronclass') ||
          item.reply.cards.some(card => schoolStudyCards.current.has(card.mutationId));
        if (!schoolSource) return item;
        // A dispatched operation has its own receipt/journal. Retire new writes,
        // while leaving the original card available for reconciliation or cancellation.
        const cards = item.reply.cards.filter(card => actionStates.current[card.mutationId] !== undefined);
        return { ...item, reply: { answer: cards.length
          ? '學校課程連線或權限已更新。已送出的行程操作可繼續核對，請重新查詢作業後再安排。'
          : profileSource ? '學校連線或權限已更新，請重新查詢個人資料。'
            : '學校課程連線或權限已更新，請重新查詢課程與作業。',
        steps: [], cards, dataRead: true, courseworkInactive: true as const } };
      });
    setTurns(retireSchoolTurns);
    setSavedConversations(previous => previous.map(snapshot => ({
      ...snapshot, turns: retireSchoolTurns(snapshot.turns),
    })));
  }, []);
  useEffect(() => {
    if (!isProvidenceSchoolId(schoolId)) return;
    const scope = { kind: 'platform' as const, accountId, context, schoolId: 'pu' as const };
    const invalidate = () => invalidateTronClassAuthority();
    const releaseSnapshot = subscribeTronClassSnapshotInvalidation(scope, invalidate);
    const releaseConnection = subscribeTronClassConnectionSettled(scope, invalidate);
    return () => { releaseSnapshot(); releaseConnection(); };
  }, [accountId, context, schoolId, invalidateTronClassAuthority]);
  // 情境因資格確認或失去資格而改變時，與手動切換一樣停止原情境的 TronClass 查詢。
  const appliedTaskProfile = useRef(taskProfile);
  useEffect(() => {
    if (appliedTaskProfile.current === taskProfile) return;
    appliedTaskProfile.current = taskProfile;
    invalidateTronClassAuthority();
  }, [taskProfile, invalidateTronClassAuthority]);
  function taskRetryForTurn(turn: V2Turn) {
    const retry = parseAssistantTaskRetry(turn.reply.taskRetry, turn.reply.taskPlan);
    if (!retry) return null;
    const retired = retriedTaskSteps.current.get(turn);
    const stepIds = retry.stepIds.filter((stepId) => !retired?.has(stepId));
    return stepIds.length ? { ...retry, stepIds } : null;
  }
  async function retryTasks(turn: V2Turn, stepIds: string[], prompt?: string) {
    if (!active() || busy.current || !journalReadyRef.current || !turns.includes(turn)) return;
    const retry = taskRetryForTurn(turn);
    const now = Date.now();
    if (
      !retry ||
      !Number.isFinite(now) ||
      retry.expiresAt <= now ||
      !stepIds.length ||
      new Set(stepIds).size !== stepIds.length ||
      stepIds.some((stepId) => !retry.stepIds.includes(stepId))
    ) {
      setError('這份查詢已無法接續，請重新描述要查的資料。');
      return;
    }
    const sourceConversation = turn.conversationId || conversation.current;
    const current =
      prompt ||
      (stepIds.length === 1
        ? '重新查詢' +
          (parseAssistantTaskPlan(turn.reply.taskPlan)?.steps.find((step) => step.id === stepIds[0])
            ?.label || '未完成項目')
        : '重查未完成項目');
    executionFollowupStart.current = turns.length;
    busy.current = true;
    const pendingAsk = new AbortController();
    askRequest.current = pendingAsk;
    const scopeSignal = controller.current!.signal;
    const abortForScope = () => pendingAsk.abort();
    if (scopeSignal.aborted) pendingAsk.abort();
    else scopeSignal.addEventListener('abort', abortForScope, { once: true });
    setAsking(true);
    setPendingAction('retry');
    setPending(true);
    setError('');
    if (prompt) setQuestion('');
    try {
      const reply = await send(
        'retry',
        { token: retry.token, stepIds, conversationId: sourceConversation },
        pendingAsk.signal,
      );
      if (pendingAsk.signal.aborted || scopeSignal.aborted) return;
      const taskPlan = parseAssistantTaskPlan(reply?.taskPlan);
      if (
        reply?.version !== 2 ||
        typeof reply.answer !== 'string' ||
        !Array.isArray(reply.steps) ||
        !Array.isArray(reply.cards) ||
        reply.cards.length ||
        !taskPlan ||
        !matchesAssistantRetryScope(
          parseAssistantTaskPlan(turn.reply.taskPlan),
          taskPlan,
          stepIds,
        ) ||
        (reply.taskRetry !== undefined && !parseAssistantTaskRetry(reply.taskRetry, taskPlan))
      )
        throw new Error('重查結果尚未通過核對，請稍後再試。');
      if (
        turn.reply.roleBriefing &&
        (!isAssistantRoleBriefingReply(reply, turn.reply.roleBriefing.profileId) ||
          reply.roleBriefing.date !== turn.reply.roleBriefing.date)
      )
        throw new Error('這次工作整理的情境或日期尚未通過核對，原本的結果仍保留。');
      // This response is read-only. It cannot replace, retire or reissue any
      // signed calendar/food card from the original turn.
      const retired = new Set(retriedTaskSteps.current.get(turn));
      for (const step of taskPlan.steps) if (retry.stepIds.includes(step.id)) retired.add(step.id);
      retriedTaskSteps.current.set(turn, retired);
      setTurns((previous) => [
        ...previous,
        {
          question: current,
          conversationId: sourceConversation,
          taskProfile: turn.taskProfile,
          reply: {
            ...reply,
            taskPlan,
            cards: [],
            dataRead: true,
            eventTargets: parseAssistantCampusEventTargets(reply.eventTargets, schoolId),
            courseworkTargets: parseAssistantCourseworkTargets(reply.courseworkTargets),
          },
        },
      ]);
      setRecoverableQuestion((previous) => (previous === current ? '' : previous));
    } catch (e) {
      if (!scopeSignal.aborted)
        setError(
          pendingAsk.signal.aborted
            ? '已停止這次重查，原本的結果與確認內容仍保留。'
            : e instanceof Error
              ? e.message
              : '重查未完成，請稍後再試。',
        );
    } finally {
      scopeSignal.removeEventListener('abort', abortForScope);
      if (askRequest.current === pendingAsk) askRequest.current = null;
      busy.current = false;
      if (!scopeSignal.aborted) {
        setAsking(false);
        setPending(false);
      }
    }
  }
  async function previewCampusEvent(
    turn: V2Turn,
    selected: AssistantCampusEventTarget,
    prompt?: string,
  ) {
    if (!active() || busy.current || !turns.includes(turn) || turn.reply.campusEventPreview) return;
    const target = parseAssistantCampusEventTargets(turn.reply.eventTargets, schoolId).find(
      (item) => campusEventTargetKey(item) === campusEventTargetKey(selected),
    );
    if (!target) {
      setError('這筆活動來源尚未通過核對，請重新查詢活動。');
      return;
    }
    await requestCampusEventPreview({ target }, prompt);
  }
  async function requestCampusMap(task: CampusMapCommand, current: string) {
    if (!active() || busy.current || !journalReadyRef.current) return;
    executionFollowupStart.current = turns.length;
    busy.current = true;
    const pendingAsk = new AbortController();
    askRequest.current = pendingAsk;
    const scopeSignal = controller.current!.signal;
    const abortForScope = () => pendingAsk.abort();
    if (scopeSignal.aborted) pendingAsk.abort();
    else scopeSignal.addEventListener('abort', abortForScope, { once: true });
    setAsking(true);
    setPendingAction('map');
    setPending(true);
    setError('');
    setQuestion('');
    const sourceConversation = crypto.randomUUID();
    try {
      // This independent read does not bootstrap or replace the chat route and
      // cannot retire any pending or unresolved calendar/food confirmation.
      const reply = await send(
        'map-read',
        { task, conversationId: sourceConversation },
        pendingAsk.signal,
      );
      if (pendingAsk.signal.aborted || scopeSignal.aborted) return;
      const taskPlan = parseAssistantTaskPlan(reply?.taskPlan);
      const taskRetry =
        reply?.taskRetry === undefined
          ? undefined
          : parseAssistantTaskRetry(reply.taskRetry, taskPlan);
      if (
        reply?.version !== 2 ||
        reply.modelCalls !== 0 ||
        reply.dataRead !== true ||
        typeof reply.answer !== 'string' ||
        reply.answer.length > 18000 ||
        !Array.isArray(reply.cards) ||
        reply.cards.length ||
        !taskPlan ||
        taskPlan.steps.length > 2 ||
        taskPlan.steps.some(
          (step) =>
            !['map', 'timetable'].includes(step.serviceId) ||
            step.cardIds?.length ||
            !['completed', 'partial', 'blocked'].includes(step.status),
        ) ||
        !Array.isArray(reply.steps) ||
        reply.steps.length > 2 ||
        reply.steps.some(
          (step: unknown) =>
            !step ||
            typeof step !== 'object' ||
            !['get_schedule', 'get_campus_map'].includes(
              (step as Record<string, unknown>).name as string,
            ) ||
            !['ok', 'cached', 'error'].includes(
              (step as Record<string, unknown>).status as string,
            ) ||
            typeof (step as Record<string, unknown>).summary !== 'string',
        ) ||
        (reply.taskRetry !== undefined && !taskRetry)
      )
        throw new Error('地點查詢結果尚未通過核對，請重新查詢。');
      setTurns((previous) => [
        ...previous,
        {
          question: current,
          conversationId: sourceConversation,
          reply: {
            answer: reply.answer,
            steps: reply.steps,
            cards: [],
            dataRead: true,
            taskPlan,
            ...(taskRetry ? { taskRetry } : {}),
            ...(reply.simulation === true ? { simulation: true } : {}),
          },
        },
      ]);
      setRecoverableQuestion((previous) => (previous === current ? '' : previous));
    } catch (cause) {
      if (!scopeSignal.aborted) {
        setError(
          pendingAsk.signal.aborted
            ? '已停止這次地點查詢，原本的結果與確認內容仍保留。'
            : cause instanceof Error
              ? cause.message
              : '地點查詢未完成，請稍後再試。',
        );
        setRecoverableQuestion(current);
      }
    } finally {
      scopeSignal.removeEventListener('abort', abortForScope);
      if (askRequest.current === pendingAsk) askRequest.current = null;
      busy.current = false;
      if (!scopeSignal.aborted) {
        setAsking(false);
        setPending(false);
      }
    }
  }
  async function requestCampusEventPreview(
    input: { target: AssistantCampusEventTarget } | { discovery: { index: number } },
    prompt?: string,
  ) {
    if (!active() || busy.current) return;
    const target = 'target' in input ? input.target : undefined;
    const problem =
      eventPreparationBlockReason(turns, actionStates.current, journalReadyRef.current) ||
      (target ? campusEventPreviewIssue(target, Date.now()) : null);
    if (problem) {
      setError(problem);
      return;
    }
    const current =
      prompt || (target ? `將「${target.title}」加入個人行事曆` : '查近期活動並準備個人行程');
    const sourceInput =
      'discovery' in input
        ? { discovery: input.discovery }
        : { event: campusEventIdentity(input.target) };
    executionFollowupStart.current = turns.length;
    busy.current = true;
    const pendingAsk = new AbortController();
    askRequest.current = pendingAsk;
    const scopeSignal = controller.current!.signal;
    const abortForScope = () => pendingAsk.abort();
    if (scopeSignal.aborted) pendingAsk.abort();
    else scopeSignal.addEventListener('abort', abortForScope, { once: true });
    setAsking(true);
    setPendingAction('event');
    setPending(true);
    setError('');
    if (prompt) setQuestion('');
    try {
      // Event previews have an independent issuance route. Never replace the
      // ordinary conversation or invalidate one of its existing confirmations.
      const bootstrap = await send(
        'event-preview',
        { conversationId: crypto.randomUUID(), ...sourceInput },
        pendingAsk.signal,
      );
      if (pendingAsk.signal.aborted || scopeSignal.aborted) return;
      if (
        bootstrap?.bootstrap !== true ||
        typeof bootstrap.conversationId !== 'string' ||
        !/^[A-Za-z0-9_-]{1,100}$/.test(bootstrap.conversationId) ||
        bootstrap.conversationId === conversation.current ||
        typeof bootstrap.routeToken !== 'string' ||
        !bootstrap.routeToken ||
        bootstrap.routeToken.length > 2048
      )
        throw new Error('活動預覽尚未取得有效的確認路徑，請重新查詢後再試。');
      const eventConversation = bootstrap.conversationId;
      const reply = await send(
        'event-preview',
        { conversationId: eventConversation, routeToken: bootstrap.routeToken, ...sourceInput },
        pendingAsk.signal,
      );
      if (pendingAsk.signal.aborted || scopeSignal.aborted) return;
      const freshTargets = parseAssistantCampusEventTargets(reply?.eventTargets, schoolId);
      const selectionRequired = 'discovery' in input && reply?.campusEventPreview === false;
      if (
        reply?.version !== 2 ||
        (!selectionRequired && reply.campusEventPreview !== true) ||
        typeof reply.answer !== 'string' ||
        !Array.isArray(reply.steps) ||
        reply.steps.length > 16 ||
        reply.steps.some(
          (step: unknown) =>
            !step ||
            typeof step !== 'object' ||
            !['name', 'status', 'summary'].every(
              (key) => typeof (step as Record<string, unknown>)[key] === 'string',
            ),
        ) ||
        !Array.isArray(reply.cards) ||
        reply.cards.length > (selectionRequired ? 0 : 1) ||
        freshTargets.length > (selectionRequired ? 5 : 1) ||
        (target &&
          freshTargets.some(
            (item) => campusEventTargetKey(item) !== campusEventTargetKey(target),
          )) ||
        (reply.eventTargets !== undefined &&
          (!Array.isArray(reply.eventTargets) || reply.eventTargets.length !== freshTargets.length))
      )
        throw new Error('活動預覽尚未通過核對，原本的確認內容仍保留。');
      const cards: V2Card[] = reply.cards.map((raw: V2Card) => {
        if (
          !raw ||
          raw.tool !== 'propose_personal_event' ||
          raw.schoolId !== schoolId ||
          typeof raw.token !== 'string' ||
          !raw.token ||
          raw.token.length > 4096 ||
          typeof raw.mutationId !== 'string' ||
          !/^av2_[a-f0-9]{32}$/.test(raw.mutationId) ||
          turns.some((previous) =>
            previous.reply.cards.some((card) => card.mutationId === raw.mutationId),
          ) ||
          typeof raw.destination !== 'string' ||
          !raw.destination ||
          raw.destination.length > 300 ||
          freshTargets.length !== 1
        )
          throw new Error('活動確認卡尚未通過核對，請重新查詢後再試。');
        const args = parseAssistantCalendarEvent(raw.args),
          fresh = freshTargets[0];
        if (campusEventPreviewIssue(fresh, Date.now()))
          throw new Error('活動確認內容尚無法由目前來源完整核對，請重新查詢後再試。');
        const start = new Date(Date.parse(fresh.startsAt) + 28_800_000).toISOString();
        const end = new Date(Date.parse(fresh.endsAt ?? '') + 28_800_000).toISOString();
        if (
          args.allDay ||
          args.title !== fresh.title ||
          args.location !== undefined ||
          args.date !== start.slice(0, 10) ||
          args.startTime !== start.slice(11, 16) ||
          args.endTime !== end.slice(11, 16) ||
          (args.endDate || args.date) !== end.slice(0, 10)
        )
          throw new Error('活動確認內容與重新核對的來源不一致，尚未建立行程。');
        return {
          tool: raw.tool,
          args: { ...args },
          token: raw.token,
          mutationId: raw.mutationId,
          schoolId,
          destination: raw.destination,
          conversationId: eventConversation,
          ...(typeof raw.coursework === 'boolean' ? { coursework: raw.coursework } : {}),
        };
      });
      setTurns((previous) => [
        ...previous,
        {
          question: current,
          ...('discovery' in input ? { campusEventDiscovery: true as const } : {}),
          conversationId: eventConversation,
          reply: {
            answer: reply.answer,
            steps: reply.steps,
            cards,
            campusEventPreview: !selectionRequired,
            dataRead: true,
            eventTargets: freshTargets,
            ...(reply.simulation === true ? { simulation: true } : {}),
          },
        },
      ]);
      setRecoverableQuestion((previous) => (previous === current ? '' : previous));
    } catch (e) {
      if (!scopeSignal.aborted) {
        setError(
          pendingAsk.signal.aborted
            ? '已停止這次活動預覽，原本的結果與確認內容仍保留。'
            : e instanceof Error
              ? e.message
              : '活動預覽未完成，請稍後再試。',
        );
        if (prompt) setRecoverableQuestion(current);
      }
    } finally {
      scopeSignal.removeEventListener('abort', abortForScope);
      if (askRequest.current === pendingAsk) askRequest.current = null;
      busy.current = false;
      if (!scopeSignal.aborted) {
        setAsking(false);
        setPending(false);
      }
    }
  }
  function stopAsk() {
    askStops.current += 1;
    askRequest.current?.abort();
  }
  function submissionPreparationBlocked() {
    return !journalReadyRef.current || hasUnresolvedAssistantAction(actionStates.current) ||
      turns.some(turn => turn.reply.cards.some(card => canConfirmAction(actionStates.current[card.mutationId])));
  }
  async function issueSubmissionPreview(task: AssistantAssignmentSubmissionTask, signal: AbortSignal): Promise<V2Reply> {
    if (submissionPreparationBlocked()) throw new Error('請先核對或取消目前的確認內容，再準備這份作業。');
    setPendingAction('submission');
    let reply = await send('assignment-preview', { task, ...(routeToken.current ? { routeToken: routeToken.current } : {}) }, signal);
    if (reply.bootstrap === true) {
      if (typeof reply.conversationId !== 'string' || !/^[A-Za-z0-9_-]{8,100}$/.test(reply.conversationId) ||
          typeof reply.routeToken !== 'string' || !/^[A-Za-z0-9_.-]{1,2048}$/.test(reply.routeToken))
        throw new Error('作業確認連線無法核對。');
      conversation.current = reply.conversationId;
      routeToken.current = reply.routeToken;
      reply = await send('assignment-preview', { task, routeToken: routeToken.current }, signal);
    }
    if (signal.aborted || !active()) throw new Error('已取消');
    if (reply.version !== 2 || reply.dataRead !== true || typeof reply.answer !== 'string' ||
        !Array.isArray(reply.steps) || !Array.isArray(reply.cards) || reply.cards.length !== 1)
      throw new Error('作業確認內容無法核對。');
    const card = reply.cards[0] as V2Card;
    const args = parseAssistantAssignmentSubmissionArgs(card.args);
    if (card.tool !== 'propose_assignment_submission' || card.schoolId !== schoolId ||
        args.workspaceId !== task.workspaceId || args.assignmentId !== task.assignmentId || args.body !== task.body ||
        typeof card.token !== 'string' || !/^[A-Za-z0-9_.-]{1,4096}$/.test(card.token) ||
        typeof card.mutationId !== 'string' || !/^[A-Za-z0-9_-]{8,100}$/.test(card.mutationId))
      throw new Error('作業確認內容與要求不同，這次沒有送出。');
    return { answer: reply.answer, steps: reply.steps, cards: [{ ...card, args, conversationId: conversation.current }], dataRead: true };
  }
  async function previewAssignment(turn: V2Turn, target: AssistantAssignmentTarget, body: string) {
    if (!active() || busy.current || taskProfile !== 'student' || !turns.includes(turn) ||
        !turn.reply.assignmentDraft?.targets.some(t => t.workspaceId === target.workspaceId && t.assignmentId === target.assignmentId)) return;
    executionFollowupStart.current = turns.length;
    const request = new AbortController(), scope = controller.current!;
    const abort = () => request.abort();
    scope.signal.addEventListener('abort', abort, { once: true });
    busy.current = true; askRequest.current = request; setPending(true); setAsking(true); setError('');
    try {
      const task = parseAssistantAssignmentSubmissionTask({ workspaceId: target.workspaceId, assignmentId: target.assignmentId, body });
      const reply = await issueSubmissionPreview(task, request.signal);
      if (!request.signal.aborted && active()) setTurns(previous => [...previous, {
        question: '繳交「' + target.assignmentTitle + '」', reply, conversationId: conversation.current, taskProfile: 'student',
      }]);
    } catch (error) {
      if (!scope.signal.aborted) setError(request.signal.aborted ? '已停止準備作業，填寫內容仍保留。'
        : error instanceof Error ? error.message : '作業確認內容尚未取得。');
    } finally {
      scope.signal.removeEventListener('abort', abort);
      if (askRequest.current === request) askRequest.current = null;
      busy.current = false;
      if (!scope.signal.aborted) { setPending(false); setAsking(false); }
    }
  }
  async function askAssignmentSubmission(current: string, intent: AssistantAssignmentIntent) {
    if (!active() || busy.current) return;
    executionFollowupStart.current = turns.length;
    if (taskProfile !== 'student' || !intent.supported) {
      setTurns(previous => [...previous, { question: current, reply: {
        answer: '這次沒有準備作業繳交。請指定要交的作業與文字內容。', cards: [], steps: [], dataRead: true,
      } }]);
      setQuestion(''); return;
    }
    const request = new AbortController(), scope = controller.current!;
    const abort = () => request.abort();
    scope.signal.addEventListener('abort', abort, { once: true });
    busy.current = true; askRequest.current = request; setPending(true); setAsking(true);
    setPendingAction('read'); setQuestion(''); setError('');
    let draft: V2Turn | undefined;
    try {
      const read = parseAssistantAssignmentTargetRead(await send('assignment-targets', {}, request.signal), { schoolId, accountId });
      if (request.signal.aborted || !active()) return;
      const target = selectAssistantAssignmentTarget(read.targets, intent.selector);
      draft = { question: current, taskProfile: 'student', reply: { cards: [], steps: [], dataRead: true,
        answer: !read.targets.length ? (read.partial ? '作業來源尚未查完整，請稍後重查。'
          : '目前查到的課程沒有尚未繳交的作業。') : read.partial ? '部分課程尚未查完整，請選擇這次要繳交的作業。'
          : target ? '請核對要繳交的文字內容。' : '請選擇這次要繳交的作業。',
        assignmentDraft: { targets: read.targets, partial: read.partial, body: intent.body, selector: intent.selector },
      } };
      if (target && intent.body && !read.partial && !submissionPreparationBlocked()) {
        const task = parseAssistantAssignmentSubmissionTask({
          workspaceId: target.workspaceId, assignmentId: target.assignmentId, body: intent.body,
        });
        const reply = await issueSubmissionPreview(task, request.signal);
        if (!request.signal.aborted && active()) setTurns(previous => [...previous, {
          question: current, reply, taskProfile: 'student', conversationId: conversation.current,
        }]);
      } else setTurns(previous => [...previous, draft!]);
    } catch (error) {
      if (!scope.signal.aborted) {
        if (draft) setTurns(previous => [...previous, draft!]);
        setError(request.signal.aborted ? '已停止準備作業；沒有送出繳交。'
          : error instanceof Error ? error.message : '作業來源尚未取得。');
        setRecoverableQuestion(current);
      }
    } finally {
      scope.signal.removeEventListener('abort', abort);
      if (askRequest.current === request) askRequest.current = null;
      busy.current = false;
      if (!scope.signal.aborted) { setPending(false); setAsking(false); }
    }
  }
  async function askExecutionFollowup(current: string) {
    if (!active() || busy.current) return;
    if (!journalReadyRef.current) {
      setError('先前操作紀錄尚未讀取完成，請先完成核對。');
      return;
    }
    const source = assistantExecutionFollowupSource(turns, schoolId, executionFollowupStart.current);
    const lifetime = controller.current;
    const operationActive = () => active() && controller.current === lifetime;
    busy.current = true;
    setPending(true);
    setPendingAction('reconcile');
    setError('');
    setQuestion('');
    try {
      // Follow-up language only permits reading an existing operation. Review
      // cards are left intact, including the original conversation and token.
      const checks = (source?.reply.cards ?? [])
        .filter(card => assistantExecutionNeedsReadback(card, actionStates.current[card.mutationId]))
        .slice(0, 5);
      for (const card of checks) {
        if (!operationActive() || card.schoolId !== schoolId) return;
        const checked = card.tool === 'propose_assignment_submission'
          ? await checkSubmission(card) : await checkCalendar(card);
        // A lost connection should not hold the conversation for every card.
        if (!checked) break;
      }
      if (!operationActive()) return;
      setTurns(previous => [...previous, {
        question: current,
        taskProfile,
        reply: {
          answer: assistantExecutionFollowupAnswer(source, actionStates.current, { schoolId, accountId }),
          cards: [], steps: [], dataRead: true,
        },
      }]);
      setRecoverableQuestion(previous => previous === current ? '' : previous);
    } finally {
      busy.current = false;
      if (operationActive()) setPending(false);
    }
  }
  /**
   * A multi-clause request keeps the original cross-service planning for the
   * whole sentence. Its TronClass clauses are then answered by the Agent as
   * additional turns, so neither side swallows the other.
   */
  async function askQuestion() {
    const current = question.trim();
    if (parseAssistantExecutionFollowup(current)) return askExecutionFollowup(current);
    const assignmentIntent = parseAssistantAssignmentIntent(current);
    if (assignmentIntent) return askAssignmentSubmission(current, assignmentIntent);
    if (parseAgentAwarenessIntent(current) || deviceRoute(current) === 'instruction') return ask();
    const clauses =
      taskProfile === 'student' && current && !busy.current
        ? tronClassCompoundClauses(current)
        : [];
    if (!clauses.length) return ask();
    const scope = controller.current;
    const stops = askStops.current;
    const epoch = tronClassAuthorityEpoch.current;
    let revision = tronClassObservedGrant.current?.revision;
    const firstRevision = await ask();
    revision ??= firstRevision ?? tronClassObservedGrant.current?.revision;
    for (const clause of clauses) {
      // Stop after a user stop, a scope change or any change in TronClass authority
      // (disabled, disconnected or permission required is reported at most once).
      if (
        !active() ||
        controller.current !== scope ||
        askStops.current !== stops ||
        tronClassAuthorityEpoch.current !== epoch ||
        busy.current
      )
        return;
      const resultRevision = await ask(undefined, {
        question: clause,
        compoundQuestion: current,
        ...(revision === undefined ? {} : { revision }),
      });
      revision ??= resultRevision;
    }
  }
  async function ask(
    selection?: AssistantCourseworkSelection,
    tronClassSelection?: TronClassAgentQuestion,
  ) {
    const current =
      tronClassSelection?.question ??
      (selection
        ? `幫「${selection.target.title}」${selection.date ? '在 ' + selection.date + ' ' : ''}找 30 分鐘準備時間`
        : question.trim());
    if (
      !current ||
      busy.current ||
      ((selection || tronClassSelection) && taskProfile !== 'student')
    )
      return;
    if (taskProfile === 'student' && !selection && !tronClassSelection && isNextSavedClassGapQuestion(current)) {
      const local = answerAssistantLocally(current, localScope);
      if (local) {
        setTurns(previous => [...previous, { question: current, taskProfile,
          reply: { answer: local.content, steps: [], cards: [], local } }]);
        setQuestion('');
        setError('');
        return;
      }
    }
    const personalProfileRead = !selection && !tronClassSelection && isPersonalProfileQuestion(current);
    const profileSourceRequested = !selection && !tronClassSelection && hasPersonalProfileRequest(current);
    const transitRead = !selection && !tronClassSelection && parseAssistantTransitRequest(current, schoolId) !== null;
    const directServerRead = personalProfileRead || transitRead || isFoodBudgetTransitQuestion(current);
    if (!selection && !tronClassSelection && isSiteKnowledgeQuestion(current)) {
      setTurns(previous => [...previous, { question: current, taskProfile,
        reply: { answer: siteKnowledgeAnswer(taskProfile, schoolId), steps: [], cards: [], dataRead: true } }]);
      setQuestion('');
      setError('');
      return;
    }
    if (!tronClassSelection?.compoundQuestion) executionFollowupStart.current = turns.length;
    // Whatever is said next closes a question the device left open ("要什麼時候提醒你？"), unless it answers it.
    perception?.heard(current);
    const awareness = !selection && !tronClassSelection ? parseAgentAwarenessIntent(current) : null;
    // "What needs my attention" is answered from what this device already sees. The account
    // brief stays in use wherever the device has nothing to say about the sentence.
    if (awareness?.kind === 'briefing' && perception?.enabled && deviceRoute(current)) {
      await answerOnDevice(current);
      return;
    }
    if (awareness) {
      if (!active()) return;
      busy.current = true;
      const pendingAsk = new AbortController();
      askRequest.current = pendingAsk;
      const scopeSignal = controller.current!.signal;
      const abort = () => pendingAsk.abort();
      scopeSignal.addEventListener('abort', abort, { once: true });
      setAsking(true);
      setPendingAction('ask');
      setPending(true);
      setError('');
      setQuestion('');
      try {
        const answer = await answerAgentAwarenessQuestion(
          current,
          { accountId, context, schoolId },
          pendingAsk.signal,
        );
        if (pendingAsk.signal.aborted || scopeSignal.aborted || !answer) return;
        // The account's memory and this device's own notes are two stores: a question about,
        // or a clean-up of, "everything you remember" covers both.
        const deviceMemories = perception?.state?.memories ?? [];
        let text = answer;
        if (awareness.kind === 'memories' && deviceMemories.length)
          text +=
            '\n\n這台裝置另外記下的（只在這台裝置本機）：\n' +
            deviceMemories
              .slice(-20)
              .map((memory) => '• ' + memory.text)
              .join('\n');
        if (awareness.kind === 'clear-memory' && deviceMemories.length) {
          perception?.forget('all');
          text += '\n這台裝置上記下的也一併清除了。';
        }
        // "忘記：…" also reaches the copy this device keeps of the same thing, and only says so when there is one.
        const named = awareness.kind === 'forget' && perception ? agentChatForgetTargets(perception, current) : null;
        if (named?.forget.length) {
          perception?.forget(named.forget.map((memory) => memory.id));
          text +=
            '\n這台裝置上記下的' +
            named.forget.map((memory) => '「' + memory.text + '」').join('、') +
            '已經忘掉了。';
        } else if (named?.unsure.length) {
          text +=
            '\n這台裝置上記下的內容有 ' +
            named.unsure.length +
            ' 筆相近（' +
            named.unsure
              .slice(0, 5)
              .map((memory) => '「' + memory.text + '」')
              .join('、') +
            (named.unsure.length > 5 ? '等' : '') +
            '），沒有刪除；要刪的話，請說出其中一筆的完整內容。';
        }
        setTurns((previous) => [
          ...previous,
          {
            question: current,
            taskProfile,
            reply: { answer: text, steps: [], cards: [], dataRead: true },
          },
        ]);
        setRecoverableQuestion((previous) => (previous === current ? '' : previous));
      } catch (error) {
        if (!scopeSignal.aborted) {
          // A lost account reply may follow a committed write. Keep the device result
          // separate and offer a read of account memory instead of replaying the command.
          const memoryWrite = awareness.kind !== 'briefing' && awareness.kind !== 'memories';
          const handled =
            !pendingAsk.signal.aborted &&
            awareness.kind !== 'update-memory' &&
            deviceRoute(current) !== null &&
            (await deviceReply(
              current,
              memoryWrite
                ? '帳號記憶的變更結果尚未確認，請說「你記得我什麼」重新讀取；以下是這台裝置上的結果。'
                : '帳號記憶目前讀不到；以下是這台裝置上的結果。',
            )) === 'done';
          if (!scopeSignal.aborted && memoryWrite) setRecoverableQuestion('你記得我什麼');
          if (!handled && !scopeSignal.aborted) {
            setError(
              pendingAsk.signal.aborted
                ? '已停止這次查詢；若剛剛送出記憶變更，請先查看最新記憶確認結果。'
                : agentAwarenessErrorMessage(error),
            );
            setRecoverableQuestion(memoryWrite ? '你記得我什麼' : current);
          }
        }
      } finally {
        scopeSignal.removeEventListener('abort', abort);
        if (askRequest.current === pendingAsk) askRequest.current = null;
        busy.current = false;
        if (!scopeSignal.aborted) {
          setAsking(false);
          setPending(false);
        }
      }
      return;
    }
    // An instruction to the assistant itself ("提醒我…", "幫我留意…", "記住…") is carried out on this
    // device before a data route can read it as a question about coursework or the calendar.
    if (
      !selection &&
      !tronClassSelection &&
      deviceRoute(current) === 'instruction' &&
      !accountDemoAssistantIntent(current) &&
      !parseCampusMapCommand(current) &&
      !parseCampusEventCommand(current) &&
      !isAssistantTaskRetryQuestion(current) &&
      parseAssistantFoodPickupIntent(current) === null
    ) {
      await answerOnDevice(current);
      return;
    }
    // Finding time and ordering work are given to the cloud conversation first. Without it, only the
    // student routes below fall back to the device; for any other profile the device answers here,
    // rather than leaving the sentence unanswered or giving the generic role guide.
    if (
      !selection &&
      !tronClassSelection &&
      (!consent || !ready) &&
      taskProfile !== 'student' &&
      agentChatDefersToConversation(perception, current) &&
      !accountDemoAssistantIntent(current) &&
      !parseCampusMapCommand(current) &&
      !parseCampusEventCommand(current)
    ) {
      await answerOnDevice(current);
      return;
    }
    const sourceKind =
      taskProfile === 'student' &&
      !selection &&
      !tronClassSelection &&
      courseworkLocationQuestion(current);
    if (sourceKind) {
      // Only the immediately preceding local read in this conversation can resolve "this one".
      const previous = turns.at(-1)?.reply.local;
      const candidate = previous?.kind === 'personal' ? previous.sourceCoursework : undefined;
      const source =
        candidate?.kind === sourceKind && assistantCourseworkSourcePath(candidate) &&
        (candidate.source !== 'tronclass' || (isProvidenceSchoolId(schoolId) &&
          candidate.revision === previous?.schoolCoursework?.revision))
          ? candidate
          : undefined;
      const courseworkTargets = source
        ? parseAssistantCourseworkTargets(previous?.courseworkTargets).filter(
            (task) =>
              assistantCourseworkKey(task) === assistantCourseworkKey(source) &&
              Date.parse(task.dueAt) > Date.now(),
          )
        : [];
      const content = source
        ? `打開「${source.courseTitle}」的「${source.title}」，就能查看${sourceKind === 'quiz' ? '作答方式與紀錄' : '繳交方式與紀錄'}。`
        : '我還不能確定是哪一份。你可以先問「今天先做什麼？」，或從「課程與作業」選擇。';
      setTurns((previousTurns) => [
        ...previousTurns,
        {
          question: current,
          reply: {
            answer: content,
            steps: [],
            cards: [],
            courseworkTargets,
            ...(previous?.courseworkSelectionRequired ? { courseworkSelectionRequired: true as const } : {}),
            local: {
              kind: 'personal',
              content,
              serviceIds: source ? [] : ['classroom'],
              sourceCoursework: source,
              courseworkTargets,
              ...(source?.source === 'tronclass' && previous?.schoolCoursework
                ? { schoolCoursework: previous.schoolCoursework } : {}),
            },
          },
        },
      ]);
      setQuestion('');
      setError('');
      return;
    }
    const compoundQuestion = tronClassSelection?.compoundQuestion;
    const navigationQuestion =
      !selection && !tronClassSelection ? tronClassExplicitNavigationQuestion(current) : null;
    const tronClass =
      taskProfile === 'student' &&
      !selection &&
      !navigationQuestion &&
      (!!tronClassSelection || canAnswerTronClassQuestion(current));
    const tronClassEpoch = tronClassAuthorityEpoch.current;
    if (!tronClass && !selection && accountDemoAssistantIntent(current)) {
      busy.current = true;
      setPending(true);
      setPendingAction('ask');
      setError('');
      setQuestion('');
      try {
        const demo = await prepareAccountDemoAssistant(
          current,
          { context, accountId, schoolId },
          undefined,
          active,
        );
        if (!active() || !demo) return;
        setTurns((previous) => [
          ...previous,
          {
            question: current,
            taskProfile,
            reply: { answer: demo.answer, steps: [], cards: [], demo },
          },
        ]);
        setRecoverableQuestion((previous) => (previous === current ? '' : previous));
      } catch (failure) {
        if (active()) {
          setError(
            failure instanceof Error && !/^[A-Z_]+$/.test(failure.message)
              ? failure.message
              : '展示資料目前讀不到，請稍後再試。',
          );
          setRecoverableQuestion(current);
        }
      } finally {
        busy.current = false;
        if (active()) setPending(false);
      }
      return;
    }
    const mapCommand = !tronClass && !selection ? parseCampusMapCommand(current) : null;
    if (
      mapCommand &&
      assistantRoleToolAllowed(taskProfile, 'get_campus_map') &&
      (mapCommand.kind === 'place' || assistantRoleToolAllowed(taskProfile, 'get_schedule'))
    ) {
      await requestCampusMap(mapCommand, current);
      return;
    }
    const eventCommand = !tronClass && !selection ? parseCampusEventCommand(current) : null;
    if (eventCommand) {
      if (eventCommand.kind === 'discover') {
        await requestCampusEventPreview({ discovery: { index: eventCommand.index } }, current);
        return;
      }
      const problem = eventPreparationBlockReason(
        turns,
        actionStates.current,
        journalReadyRef.current,
      );
      if (problem) {
        setError(problem);
        return;
      }
      // An unqualified "second one" belongs to the latest displayed context.
      // Explicit activity references can find the last activity list, but an
      // empty/invalid newer list never falls back to a previous successful one.
      // A fresh discovery preview also ends the previous query context: its
      // selected source is not a full list and cannot reveal an older list.
      const eligible: V2Turn[] = [];
      for (const turn of [...turns].reverse()) {
        if (turn.tronClass?.compoundQuestion) continue;
        if (turn.reply.campusEventPreview) {
          if (turn.campusEventDiscovery) break;
          continue;
        }
        eligible.push(turn);
      }
      const source = eventCommand.explicitActivity
        ? eligible.find((turn) => Object.hasOwn(turn.reply, 'eventTargets'))
        : eligible[0] && Object.hasOwn(eligible[0].reply, 'eventTargets')
          ? eligible[0]
          : undefined;
      const targets = parseAssistantCampusEventTargets(source?.reply.eventTargets, schoolId);
      const choice = selectCampusEventTarget(targets, eventCommand.selection);
      if (source && 'target' in choice) {
        await previewCampusEvent(source, choice.target, current);
        return;
      }
      setTurns((previous) => [
        ...previous,
        {
          question: current,
          reply: {
            answer: 'message' in choice ? choice.message : '請先選擇要加入的活動。',
            steps: [],
            cards: [],
            dataRead: true,
            eventTargets: targets,
          },
        },
      ]);
      setQuestion('');
      setError('');
      setRecoverableQuestion((previous) => (previous === current ? '' : previous));
      return;
    }
    if (!tronClass && !selection && isAssistantTaskRetryQuestion(current)) {
      const source = [...turns].reverse().find((turn) => {
        const retry = taskRetryForTurn(turn);
        return retry && retry.expiresAt > Date.now();
      });
      if (!source) {
        setError('目前沒有可接續的未完成資料查詢，請重新描述要查的項目。');
        return;
      }
      await retryTasks(source, taskRetryForTurn(source)!.stepIds, current);
      return;
    }
    const publicCompound =
      !tronClass && !selection && publicCourseCompoundRequest(current, schoolId);
    const publicCourseIntent =
      !tronClass &&
      !publicCompound &&
      !selection &&
      resolvePublicCourseAssistantIntent(current, schoolId);
    const followup =
      taskProfile === 'student' &&
      !tronClass &&
      !publicCompound &&
      !publicCourseIntent &&
      !selection
        ? courseworkStudyFollowup(current)
        : null;
    // TronClass supplements of a multi-clause request follow the planner turn
    // and must not hide the coursework it listed.
    const contextTurn = [...turns].reverse().find((turn) => !turn.tronClass?.compoundQuestion);
    const targets = parseAssistantCourseworkTargets(contextTurn?.reply.courseworkTargets);
    const studyDate = followup?.date ?? contextTurn?.reply.courseworkDate;
    let studySelection = selection;
    if (followup) {
      if (targets.length !== 1 || contextTurn?.reply.courseworkSelectionRequired) {
        const content = targets.length
          ? '要替哪一份安排？請選下方作業或測驗，我會重新核對來源與時段，再列出確認內容。'
          : '請先查詢未交作業，或從剛才的作業清單選擇一份，再幫你找 30 分鐘的準備空堂。';
        setTurns((previous) => [
          ...previous,
          {
            question: current,
            reply: {
              answer: content,
              steps: [],
              cards: [],
              dataRead: true,
              courseworkTargets: targets,
              ...(contextTurn?.reply.courseworkSelectionRequired ? { courseworkSelectionRequired: true as const } : {}),
              courseworkDate: studyDate,
            },
          },
        ]);
        setQuestion('');
        setError('');
        return;
      }
      studySelection = { target: targets[0], ...(studyDate ? { date: studyDate } : {}) };
    }
    if (studySelection?.target.source === 'tronclass' && !isProvidenceSchoolId(schoolId)) {
      setError('這份校方作業與目前校園不同，請切回原校園重新讀取。');
      return;
    }
    // Only the shared, complete pickup request can use the model-free server
    // planner. Its account/session still comes from the authenticated route.
    const localQuestion =
      navigationQuestion ?? localScheduleFollowup(current, turns.at(-1)?.reply.local);
    const readRoute =
      !tronClass && !publicCompound && !studySelection && !directServerRead
        ? assistantQuestionReadRoute(taskProfile, localQuestion)
        : null;
    const roleBriefing = readRoute?.roleBriefing;
    const roleGuide = readRoute?.roleGuide;
    if (roleGuide) {
      setTurns((previous) => [
        ...previous,
        {
          question: current,
          taskProfile,
          reply: {
            answer: roleGuide.answer,
            roleGuide: roleGuide.profileId,
            serviceIds: roleGuide.serviceIds,
            dataRead: true,
            steps: [],
            cards: [],
          },
        },
      ]);
      setQuestion('');
      setError('');
      return;
    }
    const foodPickup =
      !tronClass &&
      !studySelection &&
      taskProfile === 'student' &&
      parseAssistantFoodPickupIntent(current) !== null;
    if (foodPickup && !foodPickupEnabled) return;
    const local =
      !publicCompound &&
      !studySelection &&
      !foodPickup &&
      readRoute?.local &&
      answerAssistantLocally(
        localQuestion,
        { owner: accountId ? 'platform:' + accountId : '', schoolId },
        { deferMissingSchedule: ready && consent, preferCampusReads: readRoute.preferCampusReads },
      );
    if (local && !publicCourseIntent) {
      setTurns((previous) => [
        ...previous,
        { question: current, reply: { answer: local.content, steps: [], cards: [], local } },
      ]);
      setQuestion('');
      setError('');
      return;
    }
    const personalRead = !publicCompound && !studySelection && !foodPickup && readRoute?.personal;
    const personalIntent = personalRead ? personalAssistantReadIntent(current) : null;
    const localSchoolRead = isProvidenceSchoolId(schoolId) &&
      (personalIntent?.kind === 'coursework' || personalIntent?.kind === 'today-priority');
    const schoolStudySelection = studySelection?.target.source === 'tronclass';
    const followthroughRead =
      taskProfile === 'student' &&
      !tronClass &&
      !studySelection &&
      isAssistantFollowthroughQuestion(current);
    // Nothing else claims the sentence: answer from what this device has noticed when it has
    // really read the sources involved, or when no cloud answer is possible anyway.
    if (
      taskProfile === 'student' &&
      !selection &&
      !tronClassSelection &&
      !tronClass &&
      !publicCompound &&
      !publicCourseIntent &&
      !personalRead &&
      !studySelection &&
      !foodPickup &&
      !roleBriefing &&
      !followthroughRead &&
      !directServerRead &&
      deviceRoute(current) === 'read' &&
      (!consent || !ready || perception?.grounded(current))
    ) {
      await answerOnDevice(current);
      return;
    }
    if (
      (!consent || !ready) &&
      !tronClass &&
      !publicCourseIntent &&
      !personalRead &&
      !studySelection &&
      !foodPickup &&
      !roleBriefing &&
      !followthroughRead &&
      !directServerRead
    )
      return;
    busy.current = true;
    const pendingAsk = new AbortController();
    askRequest.current = pendingAsk;
    if (tronClass || localSchoolRead || schoolStudySelection || profileSourceRequested) tronClassAskRequest.current = pendingAsk;
    const scopeSignal = controller.current!.signal;
    const abortForScope = () => pendingAsk.abort();
    if (scopeSignal.aborted) pendingAsk.abort();
    else scopeSignal.addEventListener('abort', abortForScope, { once: true });
    setAsking(true);
    // Name the phase only when the route is already known here; otherwise stay generic.
    setPendingAction(
      tronClass || personalRead || followthroughRead || directServerRead
        ? 'read'
        : publicCourseIntent
          ? 'publicCourse'
          : 'ask',
    );
    setPending(true);
    // A compound clause follows the planner's reply and must not hide its error.
    if (!compoundQuestion) setError('');
    // Free the composer immediately so the next thought can be typed during a slow response.
    // The sent content remains captured in `current` and can be recovered on failure.
    if (!selection && !tronClassSelection) setQuestion('');
    let planWithMain = false;
    try {
      if (followthroughRead) {
        const result = followthrough
          ? await followthrough.refresh()
          : {
              items: [],
              checkedAt: null,
              error: '目前尚未啟用這個帳號與校園的持續追蹤，請從首頁核對先前安排。',
            };
        if (pendingAsk.signal.aborted || scopeSignal.aborted) return;
        setTurns((previous) => [
          ...previous,
          {
            question: current,
            taskProfile,
            reply: {
              answer: assistantFollowthroughAnswer(result),
              steps: [],
              cards: [],
              dataRead: true,
            },
          },
        ]);
        setRecoverableQuestion((previous) => (previous === current ? '' : previous));
        return;
      }
      if (tronClass) {
        try {
          const sourceRevision = tronClassObservedGrant.current?.revision;
          const result = await tronClassAgent.ask(
            tronClassSelection ?? {
              question: current,
              ...(sourceRevision === undefined ? {} : { revision: sourceRevision }),
            },
            pendingAsk.signal,
          );
          if (
            pendingAsk.signal.aborted ||
            scopeSignal.aborted ||
            tronClassEpoch !== tronClassAuthorityEpoch.current
          )
            return;
          const observed = tronClassObservedGrant.current;
          if (
            observed &&
            (observed.revision !== result.revision || observed.version !== result.grantVersion)
          )
            invalidateTronClassAuthority(pendingAsk);
          tronClassObservedGrant.current = {
            revision: result.revision,
            version: result.grantVersion,
          };
          setTurns((previous) => [
            ...previous,
            {
              question: current,
              reply: { answer: result.answer, steps: [], cards: [], dataRead: true },
              tronClass: { result, ...(compoundQuestion ? { compoundQuestion } : {}) },
            },
          ]);
          setRecoverableQuestion((previous) => (previous === current ? '' : previous));
          return result.revision;
        } catch (reason) {
          if (tronClassEpoch !== tronClassAuthorityEpoch.current) return;
          if (
            pendingAsk.signal.aborted ||
            scopeSignal.aborted ||
            !(reason instanceof TronClassRequestError)
          )
            throw reason;
          if (isTronClassAuthorityError(reason)) invalidateTronClassAuthority(pendingAsk);
          if (
            reason.sourceRevision &&
            tronClassObservedGrant.current?.revision !== reason.sourceRevision
          )
            tronClassObservedGrant.current = { revision: reason.sourceRevision, version: null };
          // The planner already answered the whole request, including any LMS handoff.
          if (compoundQuestion && reason.status === 503 && reason.code === 'TRONCLASS_DISABLED')
            return;
          if (
            !tronClassSelection &&
            reason.status === 503 &&
            reason.code === 'TRONCLASS_DISABLED'
          ) {
            const navigationQuestion = tronClassDisabledNavigationQuestion(current);
            const readRoute =
              navigationQuestion && assistantQuestionReadRoute(taskProfile, navigationQuestion);
            const navigation =
              navigationQuestion &&
              readRoute &&
              readRoute.local &&
              answerAssistantLocally(navigationQuestion, localScope, {
                preferCampusReads: readRoute.preferCampusReads,
              });
            if (navigation) {
              setTurns((previous) => [
                ...previous,
                {
                  question: current,
                  taskProfile,
                  reply: { answer: navigation.content, steps: [], cards: [], local: navigation },
                },
              ]);
              setRecoverableQuestion((previous) => (previous === current ? '' : previous));
              return;
            }
            // Queries the Agent cannot serve when the flag is off go back to the
            // original planner, matching merge-base behaviour.
            planWithMain = true;
          } else {
            setTurns((previous) => [
              ...previous,
              {
                question: current,
                reply: { answer: reason.message, steps: [], cards: [], dataRead: true },
                tronClass: {
                  sourceRevision:
                    tronClassSelection?.revision ??
                    reason.sourceRevision ??
                    tronClassObservedGrant.current?.revision,
                  accessRequired: reason.code.includes('AGENT_PERMISSION'),
                  unconnected:
                    reason.status === 401 ||
                    /RECONNECT_REQUIRED|NOT_CONNECTED|BINDING_CHANGED/.test(reason.code),
                  ...(compoundQuestion ? { compoundQuestion } : {}),
                },
              },
            ]);
          }
        }
        if (!planWithMain) return;
        setPendingAction('ask');
      }
      if (publicCourseIntent) {
        const result = await answerPublicCourseQuestion({
          question: current,
          schoolId,
          origin: 'web',
          signal: pendingAsk.signal,
          isCurrent: () => !pendingAsk.signal.aborted,
        });
        if (pendingAsk.signal.aborted || !result) return;
        setTurns((t) => [
          ...t,
          {
            question: current,
            reply: { answer: result.content, steps: [], cards: [] },
            publicCourse: { read: result.read },
          },
        ]);
        return;
      }
      if (personalRead) {
        const direct = await withAssistantRequestDeadline(pendingAsk.signal, 45000, (signal) =>
          answerAssistantPersonalQuestion(current, localScope, {
            context,
            signal,
            fallbackOnMissing: ready && consent,
          }),
        );
        if (pendingAsk.signal.aborted || scopeSignal.aborted ||
          (localSchoolRead && tronClassEpoch !== tronClassAuthorityEpoch.current)) return;
        if (direct) {
          if (direct.schoolCourseworkUnavailable) {
            invalidateTronClassAuthority(pendingAsk);
            tronClassObservedGrant.current = null;
          }
          if (direct.schoolCoursework) {
            const binding = direct.schoolCoursework;
            const observed = tronClassObservedGrant.current;
            if (observed && (observed.revision !== binding.revision || observed.version !== binding.grantVersion))
              invalidateTronClassAuthority(pendingAsk);
            tronClassObservedGrant.current = { revision: binding.revision, version: binding.grantVersion };
          }
          setTurns((previous) => [
            ...previous,
            {
              question: current,
              reply: {
                answer: direct.content,
                steps: [],
                cards: [],
                local: direct,
                courseworkTargets: parseAssistantCourseworkTargets(direct.courseworkTargets),
                ...(direct.courseworkSelectionRequired ? { courseworkSelectionRequired: true as const } : {}),
              },
            },
          ]);
          setRecoverableQuestion((previous) => (previous === current ? '' : previous));
          return;
        }
        // Nothing to answer from the read alone; any cloud answer is the next phase.
        setPendingAction('ask');
      }
      if ((!ready || !consent) && !studySelection && !foodPickup && !roleBriefing && !directServerRead) {
        // The live reader had nothing to give: what this device noticed may still answer it.
        if (
          taskProfile === 'student' &&
          !selection &&
          !tronClassSelection &&
          deviceRoute(current) === 'read'
        )
          await deviceReply(current);
        return;
      }
      const history =
        studySelection || foodPickup || roleBriefing || directServerRead
          ? []
          : turns
              .filter(
                (turn) =>
                  (turn.taskProfile ?? 'student') === taskProfile &&
                  !turn.tronClass &&
                  !turn.publicCourse &&
                  !turn.reply.local &&
                  !turn.reply.demo &&
                  !turn.reply.dataRead &&
                  turn.reply.publicCourseResults === undefined &&
                  turn.reply.eventTargets === undefined &&
                  !turn.reply.campusEventPreview &&
                  !turn.reply.steps.some((step) => step.name === 'get_imported_academics'),
              )
              .slice(-6)
              .flatMap((t) => [
                { role: 'user', content: t.question },
                {
                  role: 'assistant',
                  content: assistantAnswerWithExecution(t, actionStates.current),
                },
              ]);
      const studyTarget = studySelection ? courseworkStudyTarget(studySelection) : undefined;
      // With consent, the model also gets this device's short picture of the user's moment, as quoted data.
      const situation =
        consent && perception?.enabled && !studySelection && !foodPickup && !roleBriefing && !directServerRead
          ? perception.situation()
          : '';
      let reply = await send(
        'ask',
        {
          question: current,
          history,
          consent,
          taskProfile,
          routeToken: routeToken.current,
          ...(studyTarget ? { studyTarget } : {}),
          ...(situation ? { situation } : {}),
        },
        pendingAsk.signal,
      );
      if (pendingAsk.signal.aborted || scopeSignal.aborted ||
        ((schoolStudySelection || profileSourceRequested) && tronClassEpoch !== tronClassAuthorityEpoch.current)) return;
      if (reply.bootstrap) {
        conversation.current = reply.conversationId;
        routeToken.current = reply.routeToken;
        reply = await send(
          'ask',
          {
            question: current,
            history,
            consent,
            taskProfile,
            routeToken: routeToken.current,
            ...(studyTarget ? { studyTarget } : {}),
            ...(situation ? { situation } : {}),
          },
          pendingAsk.signal,
        );
      }
      if (pendingAsk.signal.aborted || scopeSignal.aborted ||
        ((schoolStudySelection || profileSourceRequested) && tronClassEpoch !== tronClassAuthorityEpoch.current)) return;
      if (roleBriefing && !isAssistantRoleBriefingReply(reply, taskProfile))
        throw new Error('這次工作整理的來源或情境尚未通過核對，請重新查詢。');
      reply = {
        ...reply,
        demo: undefined,
        cards: reply.cards.map((card: V2Card) => ({
          ...card,
          conversationId: conversation.current,
        })),
      };
      if (
        publicCompound ||
        reply.publicCourseResults !== undefined ||
        reply.eventTargets !== undefined ||
        reply.campusEventPreview ||
        parseAssistantTaskPlan(reply.taskPlan)
      )
        reply.dataRead = true;
      if (reply.eventTargets !== undefined)
        reply.eventTargets = parseAssistantCampusEventTargets(reply.eventTargets, schoolId);
      // The last selected source stays an untrusted hint for a fresh read, never a model-history fact.
      reply.courseworkTargets = parseAssistantCourseworkTargets(
        reply.courseworkTargets ?? (studySelection ? [studySelection.target] : undefined),
      );
      if (studySelection) {
        reply.dataRead = true;
        reply.courseworkDate = studySelection.date;
        if (schoolStudySelection)
          for (const card of reply.cards) schoolStudyCards.current.add(card.mutationId);
      }
      if (foodPickup || directServerRead) reply.dataRead = true;
      if (reply.cards.length) {
        for (const card of turns.flatMap((turn) => turn.reply.cards)) {
          if (
            (card.conversationId || conversation.current) === conversation.current &&
            canConfirmAction(actionStates.current[card.mutationId])
          )
            setAction(card, { status: 'superseded' });
        }
      }
      // What the sentence says about the user is noted on this device, with a receipt that can take it back.
      const learned =
        consent &&
        !selection &&
        !tronClassSelection &&
        !studySelection &&
        !foodPickup &&
        !roleBriefing &&
        !directServerRead
          ? perception?.learn(current) ?? []
          : [];
      setTurns((t) => [
        ...t,
        {
          question: current,
          reply,
          taskProfile,
          conversationId: conversation.current,
          ...(learned.length
            ? {
                perception: {
                  links: [],
                  suggestions: [],
                  basis: '',
                  saved: learned.map((memory) => ({ id: memory.id, text: memory.text })),
                },
              }
            : {}),
        },
      ]);
      setRecoverableQuestion((previous) => (previous === current ? '' : previous));
    } catch (e) {
      if ((tronClass || schoolStudySelection || profileSourceRequested) && tronClassEpoch !== tronClassAuthorityEpoch.current) return;
      if (localSchoolRead && !pendingAsk.signal.aborted && !scopeSignal.aborted) {
        invalidateTronClassAuthority(pendingAsk);
        tronClassObservedGrant.current = null;
      }
      if (!controller.current?.signal.aborted) {
        setError(
          pendingAsk.signal.aborted
            ? '已停止這次回答。原問題已保留，沒有執行任何確認操作。'
            : e instanceof Error
              ? e.message
              : '查詢失敗',
        );
        if (!selection && !tronClassSelection) setRecoverableQuestion(current);
      }
    } finally {
      scopeSignal.removeEventListener('abort', abortForScope);
      if (askRequest.current === pendingAsk) askRequest.current = null;
      if (tronClassAskRequest.current === pendingAsk) tronClassAskRequest.current = null;
      busy.current = false;
      if (!scopeSignal.aborted) {
        setAsking(false);
        setPending(false);
      }
    }
  }
  async function applyCalendarResult(card: V2Card, raw: unknown): Promise<boolean> {
    if (card.schoolId !== schoolId) throw new Error('校園已切換，請重新開啟確認卡。');
    const lifetime = controller.current;
    const operationActive = () =>
      !!lifetime && controller.current === lifetime && !lifetime.signal.aborted;
    if (!operationActive()) return false;
    const result = parseAssistantCalendarExecutionResult(raw, calendarExpectation(card));
    if (result.status === 'verified') {
      let localMessage = '';
      let verificationWarning = '';
      verifiedCalendarActions.current.add(card.mutationId);
      try { markAssistantExecutionJournalVerified(journalScope, card.mutationId, operationActive); }
      catch {
        verificationWarning = '行程已核對，但分頁的回復紀錄尚未更新；請保留目前回執。';
      }
      try {
        await mirrorAssistantCalendarReceipt(result, localScope, operationActive);
      } catch (error) {
        localMessage = error instanceof Error ? error.message : '此裝置尚未更新，請重新核對。';
      }
      if (!operationActive()) return false;
      if (
        !localMessage &&
        needsCourseworkTracking(card, restoredCalendarCards.current.has(card.mutationId))
      ) {
        try {
          const followup = await retainAssistantCourseworkTracking({
            scope: localScope,
            context,
            conversationId: card.conversationId || conversation.current,
            card,
            receipt: result,
            active: operationActive,
            read: (input) => send('followup', input),
          });
          if (followup && followup.calendar !== 'matching')
            verificationWarning +=
              '行程的最新狀態仍需確認，原安排與追蹤紀錄已保留。請重新核對或查看行事曆。';
        } catch (error) {
          verificationWarning +=
            '行程已核對，但安排追蹤尚未接續。' +
            (error instanceof Error ? error.message : '請重新核對原操作。');
        }
      }
      if (!operationActive()) return false;
      setAction(card, {
        status: 'verified',
        receipt: result,
        local: localMessage ? 'unavailable' : 'ready',
        ...(localMessage ? { localMessage } : {}),
        ...(verificationWarning ? { verificationWarning } : {}),
      });
      if (!localMessage && !verificationWarning) forgetCalendar(card);
      return !localMessage && !verificationWarning;
    }
    if (result.status === 'revoked') {
      setAction(card, { status: 'cancelled' });
      if (active()) forgetCalendar(card);
    } else if (result.status === 'conflict')
      setAction(card, {
        status: 'conflict',
        message: '這筆紀錄已變更，與確認內容不同；現有資料已保留，請開啟行事曆核對。',
      });
    else if (verifiedCalendarActions.current.has(card.mutationId))
      setAction(card, {
        status: 'historical',
        message: '先前已核對的行程目前查不到相符紀錄，請查看個人行事曆；原操作只能繼續查核。',
      });
    else
      setAction(card, {
        status: 'absent',
        retryable: result.retryable,
        message: result.retryable
          ? '查核時尚未找到這筆行程。可以用原確認重試，系統會防止重複建立。'
          : '查核時尚未找到相符行程，原確認目前不能再執行。若先前曾送出，請再次核對結果。',
      });
    return false;
  }
  function forgetSubmission(card: V2Card) {
    try { removeAssistantSubmissionJournal(journalScope, card.mutationId, active); }
    catch {
      if (active()) setError('作業結果已核對，待核對清單尚未更新；重新開啟時只會查原結果。');
    }
  }
  async function applySubmissionResult(card: V2Card, raw: unknown): Promise<boolean> {
    if (card.schoolId !== schoolId || card.tool !== 'propose_assignment_submission' || !active()) return false;
    const args = parseAssistantAssignmentSubmissionArgs(card.args);
    const result = parseAssistantAssignmentSubmissionResult(raw, {
      schoolId, mutationId: card.mutationId, platformAccountId: accountId, args,
    });
    if (result.status === 'verified') {
      verifiedSubmissionRecoveries.current.add(card.mutationId);
      setAction(card, { status: 'submitted', receipt: result });
      try { markAssistantSubmissionJournalVerified(journalScope, card.mutationId, active); }
      catch {
        setAction(card, { status: 'submitted', receipt: result,
          verificationWarning: '繳交結果已核對，分頁的回復紀錄尚未更新；重開時會重新查核。' });
      }
      return true;
    }
    if (result.status === 'revoked') {
      setAction(card, { status: 'cancelled' }); forgetSubmission(card);
    } else if (verifiedSubmissionRecoveries.current.has(card.mutationId)) setAction(card, {
      status: 'historical', message: '先前曾核對成功，目前紀錄已變更或無法對應；請查看作業的最新繳交紀錄。',
    });
    else if (result.status === 'conflict') setAction(card, {
      status: 'conflict', message: '目前的繳交紀錄與這次確認內容不同，請查看作業紀錄；現有內容已保留。',
    });
    else setAction(card, { status: 'absent', retryable: false,
      message: '尚未讀到符合這次操作的繳交紀錄，請再核對原結果；這次不會重新送出。' });
    return false;
  }
  async function checkSubmission(card: V2Card): Promise<boolean> {
    const previous = actionStates.current[card.mutationId];
    if (previous?.status === 'submitted') setAction(card, { ...previous, verificationWarning: '正在重新核對作業紀錄。' });
    else setAction(card, { status: 'checking' });
    setPendingAction('reconcile');
    try { return await applySubmissionResult(card, await sendCard('reconcile', card)); }
    catch {
      if (previous?.status === 'submitted')
        setAction(card, { ...previous, verificationWarning: '這次核對未完成，以下保留上次核對的時間與結果。' });
      else if (verifiedSubmissionRecoveries.current.has(card.mutationId))
        setAction(card, { status: 'historical', message: '先前曾核對成功，這次無法讀取最新紀錄；你仍可處理其他作業。' });
      else setAction(card, { status: 'unknown', message: '繳交結果尚未核對，請讀回原操作結果；沒有重新送出。' });
      return false;
    }
  }
  async function checkCalendar(card: V2Card): Promise<boolean> {
    const previous = actionStates.current[card.mutationId];
    if (previous?.status === 'verified')
      setAction(card, { ...previous, verificationWarning: '正在重新核對；以下保留上次核對結果。' });
    else setAction(card, { status: 'checking' });
    setPendingAction('reconcile');
    try {
      return await applyCalendarResult(card, await sendCard('reconcile', card));
    } catch {
      if (previous?.status === 'verified') {
        setAction(card, {
          ...previous,
          verificationWarning: '這次查核未完成，以下保留上次已核對的結果與時間。',
        });
        return false;
      }
      setAction(card, verifiedCalendarActions.current.has(card.mutationId) ? {
        status: 'historical', message: '先前曾核對成功，這次無法讀取最新行程紀錄；原操作只能繼續查核。',
      } : {
        status: 'unknown',
        message: '尚未核對執行結果。請重新核對同一筆操作，避免重複新增；後續安排已暫停。',
      });
      return false;
    }
  }
  async function execute(cards: V2Card[]) {
    if (busy.current) return;
    if (cards.some(card => retiredSchoolStudyCards.current.has(card.mutationId))) {
      setError('學校課程連線或權限已更新，請先核對原行程，再重新查詢作業後安排。');
      return;
    }
    // Selection previews promise a separate decision for every retained item.
    // Keep this guard even when a caller bypasses the presentation controls.
    if (
      cards.length > 1 &&
      cards.some((card) =>
        turns.some(
          (turn) =>
            turn.reply.cards.some((item) => item.mutationId === card.mutationId) &&
            individualConfirmationTurns.current.has(turn),
        ),
      )
    ) {
      if (active()) setError('請逐張核對並確認保留項目；這次沒有送出任何行程。');
      return;
    }
    busy.current = true;
    setPendingAction('confirm');
    setPending(true);
    setError('');
    try {
      for (const card of cards) {
        if (!active()) break;
        const turn = turns.find((value) =>
          value.reply.cards.some((item) => item.mutationId === card.mutationId),
        );
        const index =
          turn?.reply.cards.findIndex((item) => item.mutationId === card.mutationId) ?? -1;
        if (
          !turn ||
          index < 0 ||
          card.schoolId !== schoolId ||
          !canConfirmAction(actionStates.current[card.mutationId]) ||
          !priorCalendarActionsVerified(turn.reply.cards, index, actionStates.current)
        )
          break;
        if (card.tool === 'propose_personal_event') {
          const cleared = clearTurnDraft(turn);
          if (!cleared.ok) {
            setError(cleared.message || '草稿尚未確認清除，這次操作尚未送出。');
            break;
          }
          try {
            if (card.coursework === true)
              assertTodayAgentFollowupCapacity(localScope, card.mutationId);
            await assertAssistantCalendarLocalReady(card.args, localScope, active);
            if (retiredSchoolStudyCards.current.has(card.mutationId)) {
              setError('學校課程連線或權限已更新，這次未送出確認。請重新查詢作業。');
              break;
            }
            rememberCalendar(card);
          } catch (error) {
            setAction(card, {
              status: 'blocked',
              message:
                error instanceof Error ? error.message : '目前無法核對這台裝置的行程，尚未送出。',
            });
            break;
          }
        }
        if (card.tool === 'propose_assignment_submission') {
          try {
            parseAssistantAssignmentSubmissionArgs(card.args);
            saveAssistantSubmissionJournal(journalScope, {
              conversationId: card.conversationId || conversation.current, card,
            }, active);
          } catch (error) {
            setAction(card, { status: 'blocked', message: error instanceof Error ? error.message
              : '繳交操作紀錄尚未保存，這次沒有送出。' });
            break;
          }
        }
        // A previous card may have required a read-only reconcile; restore the write-stage label.
        setPendingAction('confirm');
        setAction(card, { status: 'executing' });
        try {
          const result = await sendCard('confirm', card);
          if (card.tool === 'propose_personal_event') {
            if (!(await applyCalendarResult(card, result))) break;
          } else if (card.tool === 'propose_assignment_submission') {
            if (!(await applySubmissionResult(card, result))) break;
          } else {
            const expectedHref =
              card.tool === 'propose_open_page' ? card.destination : card.args.href;
            const href = typeof result.href === 'string' ? inAppHref(result.href) : null;
            if (!href || href !== expectedHref) throw new Error('服務結果尚未核對。');
            setAction(card, {
              status: 'handoff',
              href,
              message:
                card.tool === 'propose_food_order'
                  ? '點餐內容已備妥，請到點餐頁完成確認與付款。'
                  : '服務入口已備妥。',
            });
          }
        } catch (error) {
          if (!active()) break;
          if (error instanceof AssistantPermissionFailure) {
            setError(error.message);
            // A prior attempt may still need its receipt read back; never retry a write here.
            if (card.tool === 'propose_personal_event') await checkCalendar(card);
            else if (card.tool === 'propose_assignment_submission') await checkSubmission(card);
            else setAction(card, { status: 'blocked', message: error.message });
            break;
          }
          // A lost response may follow a committed write. Recovery is read-only.
          if (card.tool === 'propose_personal_event') {
            if (!(await checkCalendar(card))) break;
          } else if (card.tool === 'propose_assignment_submission') {
            if (!(await checkSubmission(card))) break;
          } else {
            setAction(card, {
              status: 'unknown',
              message: '服務結果尚未核對，請到服務頁確認，避免重複送出。',
            });
            break;
          }
        }
      }
    } catch (e) {
      if (!controller.current?.signal.aborted)
        setError(e instanceof Error ? e.message : '確認失敗');
    } finally {
      busy.current = false;
      if (!controller.current?.signal.aborted) setPending(false);
    }
  }
  async function revisePlan(
    turn: V2Turn,
    instruction: string,
    protectedIndices: readonly number[] = [],
  ): Promise<{ ok: boolean; message: string }> {
    if (turn.reply.campusEventPreview)
      return { ok: false, message: '這是活動來源行程，請重新查詢來源後再準備。' };
    if (busy.current || !active() || !ready || !revisionConsent.current)
      return { ok: false, message: '請先等目前操作完成，並同意模型處理後再重新預覽。' };
    const continuing =
      revisionTurns.current.has(turn) &&
      turn.reply.cards.every(
        (card) =>
          actionStates.current[card.mutationId] === undefined ||
          actionStates.current[card.mutationId]?.status === 'cancelled',
      );
    if (
      !turns.includes(turn) ||
      turn.reply.cards.some((card) => card.schoolId !== schoolId) ||
      hasUnresolvedAssistantAction(actionStates.current) ||
      (!isUnattemptedCalendarPlan(turn, actionStates.current) && !continuing)
    )
      return { ok: false, message: '原提議尚未完成核對，請先核對原操作結果；這次沒有產生新安排。' };
    let current: string;
    let before: PlanRevisionEvent[];
    let protection: PlanProtection | undefined;
    try {
      before = getPlanRevisionEvents(turn);
      protection = createPlanProtection(
        turn.reply.cards.map((card) => card.args),
        protectedIndices,
      );
      if (protection && protection.protectedIndices.length === protection.originalEvents.length)
        return {
          ok: false,
          message: isUnattemptedCalendarPlan(turn, actionStates.current)
            ? '已選擇全部保留原樣，不需要重新預覽；原確認卡保持原狀。'
            : '已選擇全部保留原樣，但原提議已撤銷，不能恢復舊確認卡；這次沒有送出新的要求。',
        };
      current = buildPlanRevisionQuestion(turn, instruction, protectedIndices);
    } catch (cause) {
      return {
        ok: false,
        message: cause instanceof Error ? cause.message : '請核對修改條件後再試。',
      };
    }

    const cleared = clearTurnDraft(turn);
    if (!cleared.ok)
      return { ok: false, message: cleared.message || '草稿尚未確認清除，這次操作尚未送出。' };

    executionFollowupStart.current = turns.length;
    // Keep the original signed cards intact. A failed cancellation is never
    // permission to create another operation with the same intended outcome.
    revisionTurns.current.add(turn);
    if (turn.reply.cards.some((card) => actionStates.current[card.mutationId] === undefined))
      await cancel(turn, 0);
    if (!active()) return { ok: false, message: '已離開原對話，沒有加入新預覽。' };
    if (
      !turn.reply.cards.every(
        (card) => actionStates.current[card.mutationId]?.status === 'cancelled',
      )
    )
      return {
        ok: false,
        message: '原提議尚未全部撤銷。請先重新核對原操作結果，已儲存的行程不會被重新建立。',
      };
    if (!revisionConsent.current)
      return { ok: false, message: '舊提議已撤銷；模型同意已關閉，這次沒有送出新的預覽要求。' };

    // Something was said to the conversation: a question this device left open ("要什麼時候提醒你？") is
    // closed by it, so that a time typed later is not taken for its answer. The whole request is what was
    // said: "改到明天九點" alone would read as that answer, and it was typed about the plan.
    perception?.heard(current);
    busy.current = true;
    setPending(true);
    setError('');
    try {
      // The selected visible plan is sufficient context. Other conversations,
      // identifiers and execution tokens do not enter this revision request.
      // Even without locked items, identify this as a revision of the reviewed plan.
      const input = { question: current, history: [], consent: true, planProtection: protection };
      let reply = await send('ask', { ...input, routeToken: routeToken.current });
      if (reply.bootstrap) {
        if (!active() || !revisionConsent.current)
          return { ok: false, message: '模型同意已關閉或對話已變更，沒有繼續產生新預覽。' };
        conversation.current = reply.conversationId;
        routeToken.current = reply.routeToken;
        reply = await send('ask', { ...input, routeToken: routeToken.current });
      }
      if (!active() || !revisionConsent.current)
        return { ok: false, message: '模型同意已關閉或對話已變更，這次回覆沒有加入新預覽。' };
      if (!Array.isArray(reply.cards) || reply.cards.length === 0)
        return {
          ok: false,
          message:
            '尚未取得新預覽，舊提議已撤銷。請補充明確日期、時段或其他條件後再試。' +
            (typeof reply.answer === 'string' ? ' ' + reply.answer.slice(0, 400) : ''),
        };
      const previousIds = new Set([
        ...rejectedProposalIds.current,
        ...turns.flatMap((value) => value.reply.cards.map((card) => card.mutationId)),
      ]);
      if (
        new Set(reply.cards.map((card: V2Card) => card.mutationId)).size !== reply.cards.length ||
        reply.cards.some(
          (card: V2Card) =>
            card.tool !== 'propose_personal_event' ||
            card.schoolId !== schoolId ||
            typeof card.mutationId !== 'string' ||
            !card.mutationId ||
            previousIds.has(card.mutationId) ||
            typeof card.token !== 'string' ||
            !card.token,
        )
      )
        return {
          ok: false,
          message: '尚未取得新的純行程預覽。舊提議已撤銷，其他服務請另外提出並分開確認。',
        };
      if (protection) {
        const preservation = validatePlanProtection(
          protection,
          reply.cards.map((card: V2Card) => card.args),
        );
        if (!preservation.ok) {
          for (const card of reply.cards) rejectedProposalIds.current.add(card.mutationId);
          return {
            ok: false,
            message:
              '新預覽不符合保留條件，沒有提供新的可確認提議。' +
              preservation.message +
              ' 修改條件與保留選擇已保留，請調整後再試。',
          };
        }
      }
      const after = getPlanRevisionEvents({ question: current, reply });
      reply = {
        ...reply,
        demo: undefined,
        cards: reply.cards.map((card: V2Card) => ({
          ...card,
          conversationId: conversation.current,
        })),
      };
      for (const card of turns.flatMap((value) => value.reply.cards)) {
        if (
          (card.conversationId || conversation.current) === conversation.current &&
          canConfirmAction(actionStates.current[card.mutationId])
        )
          setAction(card, { status: 'superseded' });
      }
      const revisedTurn = { question: '修改原先安排：' + instruction.trim(), reply };
      const protectedEvents = protection.protectedIndices.map(
        (index) => protection.originalEvents[index],
      );
      const sameEvent = (left: PlanRevisionEvent, right: PlanRevisionEvent) =>
        ['title', 'date', 'endDate', 'allDay', 'startTime', 'endTime'].every(
          (field) =>
            Object.hasOwn(left, field) === Object.hasOwn(right, field) &&
            left[field as keyof PlanRevisionEvent] === right[field as keyof PlanRevisionEvent],
        );
      protectedSelections.current.set(
        revisedTurn,
        after.flatMap((event, index) =>
          protectedEvents.some((locked) => sameEvent(event, locked)) ? [index] : [],
        ),
      );
      if (individualConfirmationTurns.current.has(turn))
        individualConfirmationTurns.current.add(revisedTurn);
      // Comparison is local presentation data, never a replacement for signed cards.
      planComparisons.current.set(revisedTurn, { before, after });
      setTurns((previous) => [...previous, revisedTurn]);
      revisionTurns.current.delete(turn);
      return { ok: true, message: '這次重新預覽沒有寫入行程。請核對下方新卡，再決定是否確認。' };
    } catch (cause) {
      return {
        ok: false,
        message:
          '尚未取得新預覽，舊提議已撤銷，修改條件已保留。' +
          (cause instanceof Error ? ' ' + cause.message : '請稍後重試。'),
      };
    } finally {
      busy.current = false;
      if (active()) setPending(false);
    }
  }
  async function reviseTime(turn: V2Turn, change: PrecisePlanRevisionChange) {
    return reviseDirectPlan(turn, { kind: 'time', change });
  }
  async function reviseSelection(turn: V2Turn, keepMutationIds: string[]) {
    return reviseDirectPlan(turn, { kind: 'selection', keepMutationIds });
  }
  async function reviseShift(turn: V2Turn, change: PlanShiftChange) {
    return reviseDirectPlan(turn, { kind: 'shift', change });
  }
  async function reviseDirectPlan(
    turn: V2Turn,
    request:
      | { kind: 'time'; change: PrecisePlanRevisionChange }
      | { kind: 'selection'; keepMutationIds: string[] }
      | { kind: 'shift'; change: PlanShiftChange },
  ): Promise<{ ok: boolean; message: string }> {
    if (turn.reply.campusEventPreview)
      return { ok: false, message: '這是活動來源行程，請重新查詢來源後再準備。' };
    const selecting = request.kind === 'selection',
      shifting = request.kind === 'shift';
    const attempts = selecting
      ? selectionRevisionTurns.current
      : shifting
        ? shiftRevisionTurns.current
        : preciseRevisionTurns.current;
    if (busy.current || !active() || !journalReadyRef.current)
      return {
        ok: false,
        message: selecting
          ? '請先等目前操作與原結果核對完成，再選擇要建立的行程。'
          : '請先等目前操作與原結果核對完成，再調整時間。',
      };
    const continuing =
      attempts.has(turn) &&
      turn.reply.cards.every(
        (card) =>
          actionStates.current[card.mutationId] === undefined ||
          actionStates.current[card.mutationId]?.status === 'cancelled',
      );
    if (
      !turns.includes(turn) ||
      turn.reply.cards.some((card) => card.schoolId !== schoolId) ||
      hasUnresolvedAssistantAction(actionStates.current) ||
      (!isUnattemptedCalendarPlan(turn, actionStates.current) && !continuing)
    )
      return {
        ok: false,
        message: '原提議尚未完成核對，這次不會建立新預覽；已寫入的行程不能由此修改。',
      };
    let edit: {
      before: PlanRevisionEvent[];
      after: PlanRevisionEvent[];
      changed: boolean;
      label: string;
      preciseIndex?: number;
      retainedIndices?: number[];
      shiftedIndices?: number[];
      offsetMinutes?: number;
    };
    try {
      if (request.kind === 'time') {
        const time = buildPrecisePlanRevision(turn, request.change);
        edit = { ...time, preciseIndex: time.index };
      } else if (request.kind === 'shift') {
        const shift = buildShiftPlanRevision(
          turn,
          request.change,
          protectedSelections.current.get(turn) ?? [],
        );
        edit = { ...shift, shiftedIndices: shift.selectedIndices };
      } else {
        const selected = buildPlanSelection(turn, request.keepMutationIds);
        edit = {
          ...selected,
          retainedIndices: selected.keptIndices,
          label: `保留 ${selected.after.length} 項，不建立 ${selected.before.length - selected.after.length} 項`,
        };
      }
    } catch (cause) {
      return {
        ok: false,
        message: cause instanceof Error ? cause.message : '請核對要調整的原提議。',
      };
    }
    if (!edit.changed)
      return {
        ok: false,
        message: selecting
          ? '尚未排除任何項目，這次不會重新預覽；請查看原確認卡的狀態。'
          : '日期與時間沒有變更，這次不會重新預覽；請查看原確認卡的狀態。',
      };
    const cancellingAll = selecting && edit.after.length === 0;
    if (!cancellingAll && !routeToken.current)
      return { ok: false, message: '原提議來源已失效，請重新取得有效的行程預覽。' };
    const input = {
      routeToken: routeToken.current,
      originalCards: turn.reply.cards.map((card) => ({ token: card.token, args: card.args })),
      ...(request.kind === 'time'
        ? { change: request.change }
        : request.kind === 'shift'
          ? {
              shift: {
                mutationIds: edit.shiftedIndices!.map(
                  (index) => turn.reply.cards[index].mutationId,
                ),
                offsetMinutes: request.change.offsetMinutes,
                protectedMutationIds: (protectedSelections.current.get(turn) ?? []).map(
                  (index) => turn.reply.cards[index].mutationId,
                ),
              },
            }
          : {
              keepMutationIds: edit.retainedIndices!.map(
                (index) => turn.reply.cards[index].mutationId,
              ),
            }),
    };
    // No source is truncated or modified. The empty selection only cancels;
    // it never sends a revision request or attempts to create an empty plan.
    const bytes = new TextEncoder().encode(
      JSON.stringify({ schoolId, conversationId: conversation.current, ...input }),
    ).byteLength;
    if (!cancellingAll && bytes > 16384)
      return {
        ok: false,
        message: '這份提議超過可完整核對的大小，原確認卡未變更。請重新取得較少項目的預覽後再調整。',
      };
    const cleared = clearTurnDraft(turn);
    if (!cleared.ok)
      return { ok: false, message: cleared.message || '原草稿尚未確認清除，這次尚未送出。' };
    if (!cancellingAll) executionFollowupStart.current = turns.length;
    attempts.add(turn);
    if (turn.reply.cards.some((card) => actionStates.current[card.mutationId] === undefined))
      await cancel(turn, 0);
    if (!active()) return { ok: false, message: '已離開原對話，沒有加入新預覽。' };
    if (
      !turn.reply.cards.every(
        (card) => actionStates.current[card.mutationId]?.status === 'cancelled',
      )
    )
      return {
        ok: false,
        message: selecting
          ? '原提議尚未全部確認撤銷，不能宣稱已排除或提供新卡。請先核對原操作結果；不會刪除已存在的行程。'
          : '原提議尚未全部確認撤銷。請先核對原操作結果，再調整時間。',
      };
    if (cancellingAll) {
      attempts.delete(turn);
      return {
        ok: true,
        message:
          '整份待確認提議已確認撤銷，這次不建立任何項目。沒有呼叫模型、建立新預覽或刪除既有行程。',
      };
    }
    busy.current = true;
    setPending(true);
    setError('');
    try {
      // Deterministic revisions use the same signed-source route. None
      // includes a model question/history or reuses any original signed card.
      let reply = await send('revise', input);
      if (!active()) return { ok: false, message: '對話已變更，這次回覆沒有加入新預覽。' };
      const previousIds = new Set([
        ...rejectedProposalIds.current,
        ...turns.flatMap((value) => value.reply.cards.map((card) => card.mutationId)),
      ]);
      if (
        !Array.isArray(reply.cards) ||
        reply.cards.length !== edit.after.length ||
        new Set(reply.cards.map((card: V2Card) => card.mutationId)).size !== reply.cards.length ||
        reply.cards.some(
          (card: V2Card) =>
            card.tool !== 'propose_personal_event' ||
            card.schoolId !== schoolId ||
            typeof card.mutationId !== 'string' ||
            !card.mutationId ||
            previousIds.has(card.mutationId) ||
            typeof card.token !== 'string' ||
            !card.token,
        )
      )
        return { ok: false, message: '新預覽無法完整核對，沒有提供新的確認卡。修改欄位已保留。' };
      const after = createPlanProtection(
        reply.cards.map((card: V2Card) => card.args),
        [],
      ).originalEvents;
      const exact = (events: PlanRevisionEvent[]) =>
        JSON.stringify(
          events.map((event) =>
            Object.entries(event).sort(([left], [right]) => left.localeCompare(right)),
          ),
        );
      if (exact(after) !== exact(edit.after)) {
        for (const card of reply.cards) rejectedProposalIds.current.add(card.mutationId);
        return {
          ok: false,
          message: selecting
            ? '新預覽與指定保留項目的內容或順序不一致，沒有提供可確認的安排。'
            : '新預覽與指定的時間或其他原項目不一致，沒有提供可確認的安排。',
        };
      }
      reply = {
        ...reply,
        demo: undefined,
        cards: reply.cards.map((card: V2Card) => ({
          ...card,
          conversationId: conversation.current,
        })),
      };
      for (const card of turns.flatMap((value) => value.reply.cards)) {
        if (
          (card.conversationId || conversation.current) === conversation.current &&
          canConfirmAction(actionStates.current[card.mutationId])
        )
          setAction(card, { status: 'superseded' });
      }
      const revisedTurn = {
        question:
          (selecting ? '選擇要建立的行程：' : shifting ? '整組調整時間：' : '精確調整時間：') +
          edit.label,
        reply,
      };
      if (selecting || shifting || individualConfirmationTurns.current.has(turn))
        individualConfirmationTurns.current.add(revisedTurn);
      const sourceLocks = protectedSelections.current.get(turn) ?? [];
      protectedSelections.current.set(
        revisedTurn,
        selecting
          ? edit.retainedIndices!.flatMap((sourceIndex, index) =>
              sourceLocks.includes(sourceIndex) ? [index] : [],
            )
          : [...sourceLocks],
      );
      planComparisons.current.set(revisedTurn, {
        before: edit.before,
        after,
        ...(selecting
          ? { retainedIndices: edit.retainedIndices }
          : shifting
            ? { shiftedIndices: edit.shiftedIndices, offsetMinutes: edit.offsetMinutes }
            : { preciseIndex: edit.preciseIndex }),
      });
      setTurns((previous) => [...previous, revisedTurn]);
      attempts.delete(turn);
      return {
        ok: true,
        message: selecting
          ? '已依原順序重新預覽保留項目，內容保持原樣；沒有呼叫模型或寫入行程。請核對後逐張確認。'
          : shifting
            ? '整組時間調整已供預覽，沒有呼叫模型或寫入行程。請核對前後差異後逐張確認。'
            : '時間調整已供預覽，沒有呼叫模型或寫入行程。請核對後逐張確認。',
      };
    } catch (cause) {
      return {
        ok: false,
        message:
          (selecting
            ? '尚未取得所選行程的預覽；原提議已撤銷，保留選擇仍在此頁。'
            : shifting
              ? '整組時間預覽未完成，沒有提供部分新卡；原提議已撤銷，選取範圍與分鐘數仍保留。'
              : '尚未取得時間調整預覽；原提議已撤銷，修改欄位已保留。') +
          (cause instanceof Error ? ' ' + cause.message : '請核對後再試。'),
      };
    } finally {
      busy.current = false;
      if (active()) setPending(false);
    }
  }
  async function reconcile(card: V2Card) {
    if (busy.current || !['propose_personal_event', 'propose_assignment_submission'].includes(card.tool) || card.schoolId !== schoolId)
      return;
    busy.current = true;
    setPendingAction('reconcile');
    setPending(true);
    setError('');
    try {
      if (card.tool === 'propose_assignment_submission') await checkSubmission(card);
      else await checkCalendar(card);
    } finally {
      busy.current = false;
      if (active()) setPending(false);
    }
  }
  async function cancel(turn: V2Turn, cardIndex: number) {
    if (busy.current) return;
    busy.current = true;
    setPendingAction('cancel');
    setPending(true);
    setError('');
    try {
      const card = turn.reply.cards[cardIndex];
      const affected =
        card.tool === 'propose_personal_event' ? turn.reply.cards.slice(cardIndex) : [card];
      for (const current of affected) {
        const state = actionStates.current[current.mutationId];
        if (
          state?.status === 'cancelled' ||
          state?.status === 'superseded' ||
          state?.status === 'verified' ||
          state?.status === 'submitted' ||
          state?.status === 'handoff'
        )
          continue;
        if (!active() || current.schoolId !== schoolId) break;
        if (
          state?.status === 'unknown' ||
          state?.status === 'checking' ||
          state?.status === 'executing'
        )
          break;
        if (current.tool === 'propose_personal_event') {
          const cleared = clearTurnDraft(turn);
          if (!cleared.ok) {
            setError(cleared.message || '草稿尚未確認清除，這次操作尚未送出。');
            break;
          }
          try {
            rememberCalendar(current);
          } catch (error) {
            setAction(current, {
              status: 'blocked',
              message:
                error instanceof Error ? error.message : '操作紀錄尚未保存，這次沒有送出撤銷。',
            });
            break;
          }
        }
        setPendingAction('cancel');
        try {
          const result = await sendCard('cancel', current);
          if (current.tool === 'propose_personal_event') {
            await applyCalendarResult(current, result);
            if (
              !['cancelled', 'verified'].includes(actionStates.current[current.mutationId]?.status)
            )
              break;
          } else if (current.tool === 'propose_assignment_submission') {
            await applySubmissionResult(current, result);
            if (!['cancelled', 'submitted'].includes(actionStates.current[current.mutationId]?.status)) break;
          } else {
            if (result.revoked !== true) throw new Error('撤銷結果尚未核對。');
            setAction(current, { status: 'cancelled' });
          }
        } catch {
          if (!active()) break;
          if (current.tool === 'propose_personal_event') await checkCalendar(current);
          else if (current.tool === 'propose_assignment_submission') await checkSubmission(current);
          else
            setAction(current, {
              status: 'unknown',
              message: '撤銷結果尚未核對，請到服務頁確認。',
            });
          break;
        }
      }
    } catch {
      if (active()) setError('撤銷未完成，請核對結果。');
    } finally {
      busy.current = false;
      if (active()) setPending(false);
    }
  }
  function recoverQuestion() {
    if (busy.current || !recoverableQuestion) return;
    const previousQuestion = recoverableQuestion;
    // Swapping preserves a follow-up already typed while the failed request was running.
    setRecoverableQuestion(question.trim() ? question : '');
    setQuestion(previousQuestion);
    setError('');
  }
  const conversationBlockedReason = conversationNavigationBlock(turns, states, {
    pending,
    journalReady,
    recoveredDraft: !!(drafts.draft || timeDrafts.draft || shiftDrafts.draft),
  });
  function switchConversation(id?: string, turnIndex?: number): AssistantConversationOpenResult {
    if (!active()) return { ok: false, message: ASSISTANT_CONVERSATION_UNAVAILABLE };
    if (id === conversationKey) return { ok: true };
    const blocked = conversationNavigationBlock(turns, actionStates.current, {
      pending: busy.current || pending,
      journalReady: journalReadyRef.current,
      recoveredDraft: !!(drafts.draft || timeDrafts.draft || shiftDrafts.draft),
    });
    if (blocked) { setError(blocked); return { ok: false, message: blocked }; }
    const next = id !== undefined ? savedConversations.find((item) => item.id === id) : undefined;
    if (id !== undefined && !next) return { ok: false, message: ASSISTANT_CONVERSATION_UNAVAILABLE };
    const current: ConversationSnapshot = {
      id: conversationKey,
      title: conversationTitle(turns, question),
      conversationId: conversation.current,
      routeToken: routeToken.current,
      // Preserve the original turn objects: revision protections and one-time
      // retry policies are held in WeakMaps keyed by those exact objects.
      turns, states: actionStates.current, question, requestedTaskProfile, consent,
      error, recoverableQuestion,
    };
    setSavedConversations((previous) => [
      ...previous.filter((item) => item.id !== id && item.id !== conversationKey),
      ...((turns.length || question.trim() || recoverableQuestion) ? [current] : []),
    ]);
    tronClassAuthorityEpoch.current += 1;
    tronClassAskRequest.current?.abort();
    tronClassObservedGrant.current = null;
    conversation.current = next?.conversationId ?? crypto.randomUUID();
    routeToken.current = next?.routeToken;
    actionStates.current = next?.states ?? {};
    setStates(actionStates.current);
    setTurns((next?.turns ?? []).map((turn) => turn.tronClass
      ? { ...turn, tronClass: { ...turn.tronClass, inactive: true } }
      : turn));
    setQuestion(next?.question ?? '');
    const nextProfile = next?.requestedTaskProfile ?? initialTaskProfile;
    setTaskProfile(nextProfile);
    appliedTaskProfile.current = assistantTaskProfileWithin(nextProfile, workContexts.contexts);
    // Cloud consent belongs to this visit, not to one conversation.
    setError(next?.error ?? '');
    setRecoverableQuestion(next?.recoverableQuestion ?? '');
    setInitialTurn(turnIndex);
    setConversationKey(next?.id ?? crypto.randomUUID());
    return { ok: true };
  }
  useAssistantConversationHandoff((id) => switchConversation(id));
  return (
    <>
      <AssistantDraftRecoveryGroup>
        <AssistantPlanDraftRecovery
          draft={drafts.draft}
          restored={drafts.restored}
          status={drafts.status}
          blocked={!journalReady || pending || hasUnresolvedAssistantAction(states)}
          onRestore={drafts.restore}
          onDiscard={drafts.discard}
          onChange={drafts.changeRecovered}
        />
        <AssistantPrecisePlanDraftRecovery
          draft={timeDrafts.draft}
          restored={timeDrafts.restored}
          status={timeDrafts.status}
          blocked={!journalReady || pending || hasUnresolvedAssistantAction(states)}
          onRestore={timeDrafts.restore}
          onDiscard={timeDrafts.discard}
        />
        <AssistantShiftPlanDraftRecovery
          draft={shiftDrafts.draft}
          restored={shiftDrafts.restored}
          status={shiftDrafts.status}
          blocked={!journalReady || pending || hasUnresolvedAssistantAction(states)}
          onRestore={shiftDrafts.restore}
          onDiscard={shiftDrafts.discard}
        />
      </AssistantDraftRecoveryGroup>
      <AssistantThread
        key={conversationKey}
        conversationNavigation={{
          activeId: conversationKey,
          initialTurn,
          taskScope: { accountId, schoolId, previous: savedConversations },
          items: [
            { id: conversationKey, title: conversationTitle(turns, question) },
            ...savedConversations.slice().reverse().map(({ id, title }) => ({ id, title })),
          ],
          blockedReason: conversationBlockedReason,
          onCreate: () => switchConversation(),
          onSelect: switchConversation,
        }}
        preferredWorkContext={preferredWorkContext}
        inline={!!inlineDraft}
        schoolId={schoolId}
        taskProfile={taskProfile}
        workContexts={workContexts}
        onTaskProfile={(next) => {
          if (
            !active() ||
            busy.current ||
            hasUnresolvedAssistantAction(actionStates.current) ||
            turns.some((turn) =>
              turn.reply.cards.some((card) =>
                canConfirmAction(actionStates.current[card.mutationId]),
              ),
            )
          )
            return;
          const profile = getAssistantRoleProfile(next);
          if (profile && profile.id !== requestedTaskProfile) {
            invalidateTronClassAuthority();
            appliedTaskProfile.current = assistantTaskProfileWithin(
              profile.id,
              workContexts.contexts,
            );
            setTaskProfile(profile.id);
          }
        }}
        taskProfileLocked={
          pending ||
          hasUnresolvedAssistantAction(states) ||
          turns.some((turn) =>
            turn.reply.cards.some((card) => canConfirmAction(states[card.mutationId])),
          )
        }
        ready={ready}
        foodPickupEnabled={foodPickupEnabled}
        fallback={fallback}
        consent={consent}
        onConsent={(value) => {
          revisionConsent.current = value;
          setConsent(value);
        }}
        question={question}
        onQuestion={setQuestion}
        turns={turns}
        states={states}
        pending={pending}
        pendingLabel={ASSISTANT_PENDING_STATUS[pendingAction]}
        asking={asking}
        onStopAsk={stopAsk}
        error={error}
        recoverableQuestion={recoverableQuestion}
        onRecoverQuestion={recoverQuestion}
        onAsk={() => void askQuestion()}
        onStudyTarget={(target, date) => void ask({ target, date })}
        onAssignmentSubmission={(turn, target, body) => void previewAssignment(turn, target, body)}
        onEventTarget={(turn, target) => void previewCampusEvent(turn, target)}
        eventBlockedReason={eventPreparationBlockReason(turns, states, journalReady)}
        onTaskRetry={(turn, stepIds) => void retryTasks(turn, stepIds)}
        taskRetryForTurn={taskRetryForTurn}
        onStop={inlineDraft && asking ? stopAsk : undefined}
        onConfirm={(cards) => void execute(cards)}
        allowBatchConfirmation={(turn) => !individualConfirmationTurns.current.has(turn)}
        onCancel={(turn, index) => void cancel(turn, index)}
        onReconcile={(card) => void reconcile(card)}
        demoScope={{ context, accountId, schoolId }}
        deviceAnswerable={(text) => {
          const route = deviceRoute(text);
          return (
            route === 'instruction' ||
            (route === 'read' &&
              (taskProfile === 'student' || agentChatDefersToConversation(perception, text)))
          );
        }}
        deviceSituationShared={!!perception?.enabled}
        renderPerception={(turn) => {
          if (!turn.perception) return null;
          const saved = turn.perception.saved.filter((memory) => !forgottenMemories.has(memory.id));
          return (
            <AssistantPerceptionReply
              perception={{
                ...turn.perception,
                saved,
                ...(saved.length < turn.perception.saved.length ? { undone: true as const } : {}),
              }}
              disabled={pending}
              onSuggest={turn === turns.at(-1) ? askSuggested : undefined}
              onUndo={
                perception && saved.length
                  ? () => {
                      perception.forget(saved.map((memory) => memory.id));
                      setForgottenMemories(
                        (previous) => new Set([...previous, ...saved.map((memory) => memory.id)]),
                      );
                    }
                  : undefined
              }
            />
          );
        }}
        renderTronClass={(turn, composer) =>
          taskProfile === 'student' && turn.tronClass ? (
            <AssistantTronClassResult
              key={turn.tronClass.result?.requestId ?? turn.question}
              data={turn.tronClass}
              composer={composer}
              question={turn.question}
              client={tronClassAgent}
              submissionClient={assistantWrites ? tronClassSubmission : undefined}
              owner={localScope.owner}
              context={context}
              pending={pending}
              onAuthorityChanged={() => invalidateTronClassAuthority()}
              onGrantRead={(grant, acceptedCurrent) => {
                if (acceptedCurrent || !tronClassObservedGrant.current)
                  tronClassObservedGrant.current = {
                    revision: grant.revision,
                    version: grant.version,
                  };
              }}
              onAsk={(input) =>
                void ask(
                  undefined,
                  input.question === turn.question && turn.tronClass?.compoundQuestion
                    ? { ...input, compoundQuestion: turn.tronClass.compoundQuestion }
                    : input,
                )
              }
            />
          ) : null
        }
        renderPlanComparison={(turn) => {
          const comparison = planComparisons.current.get(turn);
          return comparison ? (
            comparison.shiftedIndices !== undefined ? (
              <AssistantPlanShiftComparison
                before={comparison.before}
                after={comparison.after}
                selectedIndices={comparison.shiftedIndices}
                offsetMinutes={comparison.offsetMinutes!}
              />
            ) : comparison.retainedIndices !== undefined ? (
              <AssistantPlanSelectionComparison
                before={comparison.before}
                retainedIndices={comparison.retainedIndices}
              />
            ) : comparison.preciseIndex !== undefined ? (
              <AssistantPrecisePlanComparison
                before={comparison.before}
                after={comparison.after}
                index={comparison.preciseIndex}
              />
            ) : (
              <AssistantPlanComparison {...comparison} />
            )
          ) : null;
        }}
        renderPlanRevision={(turn) => {
          if (turn.reply.campusEventPreview) return null;
          if (turn.reply.cards.some((card) => card.sourceBound !== undefined)) return null;
          const source = sourceForTurn(turn);
          return (
            <>
              <AssistantPlanSelection
                turn={turn}
                states={states}
                pending={pending}
                enabled={journalReady}
                onPreview={(ids) => reviseSelection(turn, ids)}
              />
              <AssistantPlanShift
                turn={turn}
                states={states}
                pending={pending}
                enabled={journalReady}
                protectedIndices={protectedSelections.current.get(turn) ?? []}
                onPreview={(change) => reviseShift(turn, change)}
                onReleaseProtection={(index) =>
                  changeProtectedSelection(
                    turn,
                    (protectedSelections.current.get(turn) ?? []).filter(
                      (value) => value !== index,
                    ),
                  )
                }
                draft={
                  source
                    ? {
                        status: shiftDrafts.editorStatuses[source.key],
                        pendingRecovery: !!shiftDrafts.draft,
                        recovery:
                          shiftDrafts.restored && shiftDrafts.draft
                            ? {
                                id: shiftDrafts.draft.id,
                                match: shiftPlanDraftSourceMatch(
                                  shiftDrafts.draft,
                                  source,
                                  protectedSelections.current.get(turn) ?? [],
                                ),
                              }
                            : undefined,
                        onChange: (content) => {
                          if (canEditPlanDraft(turn)) shiftDrafts.saveEditor(source, content);
                        },
                        onReplace: (content) => {
                          if (!canEditPlanDraft(turn))
                            return {
                              ok: false,
                              message: '目前提議或原操作仍待核對，尚未取代平移草稿。',
                            };
                          return shiftDrafts.replaceEditor(source, content);
                        },
                        onClear: () => shiftDrafts.clearSource(source.key),
                        onApply: () => {
                          if (!canEditPlanDraft(turn))
                            return {
                              ok: false,
                              message: '請先取得有效且未執行的提議，並核對原操作後再套用平移草稿。',
                            };
                          return shiftDrafts.apply(
                            source,
                            protectedSelections.current.get(turn) ?? [],
                          );
                        },
                      }
                    : undefined
                }
              />
              <AssistantPrecisePlanRevision
                turn={turn}
                states={states}
                pending={pending}
                enabled={journalReady}
                onPreview={(change) => reviseTime(turn, change)}
                draft={
                  source
                    ? {
                        status: timeDrafts.editorStatuses[source.key],
                        pendingRecovery: !!timeDrafts.draft,
                        recovery:
                          timeDrafts.restored && timeDrafts.draft
                            ? {
                                id: timeDrafts.draft.id,
                                match: precisePlanDraftSourceMatch(timeDrafts.draft, source),
                              }
                            : undefined,
                        onChange: (content) => {
                          if (canEditPlanDraft(turn)) timeDrafts.saveEditor(source, content);
                        },
                        onReplace: (content) => {
                          if (!canEditPlanDraft(turn))
                            return {
                              ok: false,
                              message: '目前提議或原操作仍待核對，尚未取代時間草稿。',
                            };
                          return timeDrafts.replaceEditor(source, content);
                        },
                        onClear: () => timeDrafts.clearSource(source.key),
                        onApply: () => {
                          if (!canEditPlanDraft(turn))
                            return {
                              ok: false,
                              message: '請先取得有效且未執行的提議，並核對原操作後再套用時間草稿。',
                            };
                          return timeDrafts.apply(source);
                        },
                      }
                    : undefined
                }
              />
              <AssistantPlanRevision
                turn={turn}
                states={states}
                pending={pending}
                protectedSelection={protectedSelections.current.get(turn) ?? []}
                onProtectedSelectionChange={(indices) => changeProtectedSelection(turn, indices)}
                enabled={ready && consent}
                onPreview={(instruction, indices) => revisePlan(turn, instruction, indices)}
                draft={
                  source
                    ? {
                        status: drafts.editorStatuses[source.key],
                        recovery:
                          drafts.restored && drafts.draft
                            ? {
                                id: drafts.draft.id,
                                sameContent: revisionDraftContentMatches(drafts.draft, source),
                              }
                            : undefined,
                        onChange: (instruction, indices) => {
                          if (
                            active() &&
                            isUnattemptedCalendarPlan(turn, actionStates.current) &&
                            !revisionTurns.current.has(turn) &&
                            !preciseRevisionTurns.current.has(turn) &&
                            !selectionRevisionTurns.current.has(turn) &&
                            !shiftRevisionTurns.current.has(turn)
                          )
                            drafts.saveEditor(source, {
                              instruction,
                              protectedIndices: [...indices],
                            });
                        },
                        onClear: () => drafts.clearSource(source.key),
                        onApply: () => {
                          if (
                            !active() ||
                            busy.current ||
                            !journalReadyRef.current ||
                            !ready ||
                            !revisionConsent.current ||
                            hasUnresolvedAssistantAction(actionStates.current) ||
                            !turns.includes(turn) ||
                            !isUnattemptedCalendarPlan(turn, actionStates.current) ||
                            revisionTurns.current.has(turn) ||
                            preciseRevisionTurns.current.has(turn) ||
                            selectionRevisionTurns.current.has(turn) ||
                            shiftRevisionTurns.current.has(turn)
                          )
                            return {
                              ok: false,
                              message: '目前提議或舊操作尚未完成核對，請先核對後再套用草稿。',
                            };
                          return drafts.apply(source);
                        },
                      }
                    : undefined
                }
              />
            </>
          );
        }}
      />
    </>
  );
}
function AssistantRoute({ cloudEnabled, schoolUid }: { cloudEnabled: boolean; schoolUid?: string | null }) {
  const auth = useNuniSession();
  const search = useSearchParams();
  const campus = useCampusBrowseContext({
    schoolId: search.get('schoolId') ?? undefined,
    campus: search.get('campus') ?? undefined,
    school: search.get('school') ?? undefined,
  });
  const initialDraft = (search.get('q') || '').slice(0, 1000);
  const initialTaskProfile =
    getAssistantRoleProfile(search.get('taskProfile'))?.id ??
    (auth.session?.isPlatformOperator ? 'platform' : 'student');
  if (auth.loading) return <p role="status">正在確認登入狀態…</p>;
  if (auth.pendingLogout || auth.error)
    return <p role="alert">登入狀態尚未確認，請先完成登入或登出。</p>;
  if (!auth.session) {
    const returnTo = '/ai-assistant' + (search.size ? `?${search.toString()}` : '');
    return (
      <Link href={'/login?returnTo=' + encodeURIComponent(returnTo)}>登入後就能問 nuni</Link>
    );
  }
  if (campus.status !== 'ready' || !campus.schoolId) return <p role="status">請先選擇學校。</p>;
  return (
    <Conversation
      key={JSON.stringify([
        auth.session.context,
        auth.session.platformAccountId,
        campus.schoolId,
        cloudEnabled,
        initialDraft,
        initialTaskProfile,
      ])}
      context={auth.session.context}
      accountId={auth.session.platformAccountId}
      cloudEnabled={cloudEnabled}
      schoolId={campus.schoolId}
      initialDraft={initialDraft}
      initialTaskProfile={initialTaskProfile}
      schoolUid={schoolUid}
      platformOperator={auth.session.isPlatformOperator === true}
    />
  );
}
export function Assistant({
  children,
  cloudEnabled = true,
  schoolUid,
}: {
  children?: ReactNode;
  cloudEnabled?: boolean;
  /** 學校連線的帳號，只用來確認本校的校方工作；null 是沒有學校連線，undefined 是還不知道。 */
  schoolUid?: string | null;
}) {
  return (
    <SiteShell title="助理">
      {children}
      <Suspense fallback={<PageLoadingCard message="載入中…" />}>
        <AssistantRoute cloudEnabled={cloudEnabled} schoolUid={schoolUid} />
      </Suspense>
    </SiteShell>
  );
}
