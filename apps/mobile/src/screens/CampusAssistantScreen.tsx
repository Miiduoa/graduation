import { AssignmentReplyActions } from './AssignmentReplyActions';
import { useAssistantContinuation } from '../services/assistantContinuation';
import { takeSubmittedWorkspaceEntry } from '../services/workspaceEntry';
import { LegacyAssignmentReminders } from './LegacyAssignmentReminders';
import {
  TODAY_CONFLICT_QUESTION,
  UPCOMING_CONFLICT_QUESTION,
} from '@campus/shared/src/classCalendarOverlapQuestion';
import React, { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import {
  Linking,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  type LayoutChangeEvent,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { DisclosureChevron } from '../components/DisclosureChevron';
import { useReducedMotion } from '../hooks/useReducedMotion';
import { useHaptics } from '../ui/haptics';
import { ActionPressable } from '../ui/interactive/ActionPressable';
import { FadeIn, motionPressScale, useAnimateNextLayout } from '../ui/motion';
import { AssistantPendingDots } from './AssistantReplyPending';
import { ConfirmationSurface, SpringIn } from './assistantMotion';
import { assistantCardStyle, assistantShadow, continuousCorners } from './assistantSurface';
import {
  getAssistantRoleProfile,
  type AssistantRoleProfileId,
} from '@campus/shared/src/assistantRoleProfiles';
import { AssistantWorkContextPicker, type AssistantWorkContextStatus } from './AssistantWorkContextPicker';
import {
  ACCOUNT_TERMS,
  STUDENT_ONLY_ASSISTANT_WORK_CONTEXTS,
  assistantTaskProfileWithin,
  assistantWorkContextOptions,
  withSchoolWorkAssistantContext,
} from '@campus/shared/src/accountWork';
import { assistantTaskProfileForWorkContext } from '@campus/shared/src/assistantRoleWorkflows';
import { useAccountWork } from '../hooks/useAccountWork';
import { OfficialLibraryReply } from './OfficialLibraryReply';
import { AssistantConversationLayout, type AssistantPanel } from './AssistantConversationLayout';
import { resolveSchoolPublicServices } from '@campus/shared/src/schoolPublicServices';
import { resolvePublicCourseAssistantIntent } from '@campus/shared/src/publicCourseAssistant';
import { AIButton, aiTokens } from '../ui/aiFirst';
import { ActionButton, EntryGroup, EntryRow, StatePanel, kitType } from '../ui/kit';
import { getThemeVersion, subscribeToTheme, theme } from '../ui/theme';
import { NuniCourseworkReply, courseworkReplyTitle } from './NuniCourseworkReply';
import { NuniCourseworkStudyAction } from './NuniCourseworkStudyAction';
import { readNuniPlanCourseworkStudy } from '../features/nuniPlanCourseworkStudy';
import {
  createNuniCourseworkStudyBatchChecks,
  prepareNuniCourseworkStudyBatch,
} from '../features/nuniCourseworkStudyBatch';
import { NuniPlanStudyBatchPicker } from './NuniPlanStudyBatchPicker';
import { teacherReviewRequest } from '../features/nuniWorkContextReply';
import {
  createNativeAgentAwarenessClient,
  type NativeAgentAwarenessClient,
} from '../services/agentAwareness';
import {
  classCourseworkQuestion,
  type CourseworkChoice,
  type CourseworkRequests,
} from '../features/nuniCourseworkFollowUp';
import { SavedClassReplyCard, savedClassReplyTitle } from './SavedClassReplyCard';
import { ClassGapReplyCard } from './ClassGapReplyCard';
import { resumeOpenedCoursework } from '../features/nuniCourseworkSnapshot';
import { subscribeNuniAssignmentChanges } from '../services/nuniAssignmentChanges';
import type { PlatformTimetableAccess } from '../services/assistantTimetableSource';
import { AssistantClassNowHint } from './AssistantClassNowHint';
import { AssistantServiceReply } from './AssistantServiceReply';
import { AssistantCalendarAction } from './AssistantCalendarAction';
import { AssistantCalendarRecovery } from './AssistantCalendarRecovery';
import { AssistantCalendarBatchAction } from './AssistantCalendarBatchAction';
import { AssistantCalendarBatchRecovery } from './AssistantCalendarBatchRecovery';
import {
  sameAssistantCalendarEvent,
  type AssistantCalendarTask,
} from '../services/assistantCalendarExecution';
import { sameAssistantCalendarOrigin } from '../services/assistantCalendarJournal';
import {
  updateAssistantCalendarBatchTask,
  type AssistantCalendarBatchView,
} from '../services/assistantCalendarBatchExecution';
import {
  calendarTaskFromBatch,
  mergeCalendarBatchEvidence,
  useAssistantCalendarRecovery,
} from '../state/useAssistantCalendarRecovery';
import { useAssistantSessionExpiry } from '../state/useAssistantSessionExpiry';
import { useOptionalNuniSession } from '../state/nuniSession';
import { useAuth } from '../state/auth';
import { useSchool } from '../state/school';
import { toPublicSchoolId } from '@campus/shared/src/schoolIds';
import { useOptionalAgentPerception } from '../state/agentPerceptionContext';
import { agentDevicePort } from '../services/agentPerception/chatRoute';
import { AGENT_GUEST_OWNER } from '../services/agentPerception/identity';
import { agentHrefOpens, agentRouteForHref, type AgentRoute } from '../services/agentPerception/routes';
import type { AgentDevicePort } from '../services/agentPerception/types';
import { isSchoolNavigationReady, rootNavigateNested, rootNavigateNested2 } from '../app/rootNavigation';
import { AgentDeviceReply } from '../components/agentPerception/AgentDeviceReply';
import { AgentNoticedCard } from '../components/agentPerception/AgentNoticedCard';
import {
  agentDeviceReplyData,
  agentLearnsFromTurn,
  askCampusAssistant,
  getOnDeviceAssistantReadiness,
  OnDeviceAssistantError,
  type CampusAssistantMessage,
  type CampusAssistantMode,
  type OnDeviceAssistantReadiness,
} from '../features/campusAssistant';
import type { ServiceScreenProps } from './UnavailableFeatureScreen';
import { safeNavigate } from '../utils/safeNavigate';
import { getMobileQuickActions } from '../services/quickCampusActions';
import { resolveVerifiedServiceRoute } from '../services/verifiedServiceRoutes';
import type {
  CampusAgentWriteProposal,
  CampusAgentWriteTool,
} from '../features/campusAssistantActions';
import { CampusAgentActionReview } from './CampusAgentActionReview';
import { CampusSenseDashboard } from './CampusSenseDashboard';
import { CampusAnnouncementRows } from './CampusAnnouncementRows';
import { CampusEvidencePlanCard } from './CampusEvidencePlanCard';
import { CampusPlanComparisonCard } from './CampusPlanComparisonCard';
import {
  NuniPlanAssignmentOpenButton,
  type NuniPlanAssignmentNavigation,
} from './NuniPlanAssignmentOpenButton';
import {
  readNuniPlanAssignmentTarget,
  readNuniPlanQuizTarget,
  type NuniPlanAssignmentSource,
} from '../services/nuniPlanAssignmentTarget';
import { SavedCampusPlansPanel } from './SavedCampusPlansPanel';
import { useSavedCampusPlans } from '../state/useSavedCampusPlans';
import {
  createSavedCampusPlanSession,
  subscribeSavedCampusPlanInvalidation,
} from '../services/savedCampusPlans';
import { CampusLocalReadResults } from './CampusLocalReadResults';
import { PublicCourseAssistantReply } from './PublicCourseAssistantReply';
import { AssistantPublicCampusReply } from './AssistantPublicCampusReply';
import { NativeAssistantControls } from './NativeAssistantControls';
import { NativeAssistantReply } from './NativeAssistantReply';
import { NativeAssignmentComposer } from './NativeAssignmentComposer';
import { createNativeAssistantV2, nativeAssistantError, updateNativeAssistantTask, type NativeAssistantAccess, type NativeAssistantTask, type NativeAssistantV2Client } from '../services/nativeAssistantV2';
import { parseAssistantExecutionFollowup } from '@campus/shared/src/assistantDelegationIntent';
import { assistantPublicCampusRequest } from '../services/assistantPublicCampusRead';
import { canNavigateToMobileService } from '../services/assistantServiceNavigation';
import { assistantReplyOwner } from '../services/assistantReplyNotices';
import { useAssistantReplyNotice, type AssistantReplyNavigation } from '../hooks/useAssistantReplyNotice';
import type { LocalCampusReadResult } from '../services/localCampusToolProtocol';
import type { CampusEvidencePlan, CampusPlanRoute } from '../services/offlineCampusPlanner';
import { compareCampusPlans, type CampusPlanComparison } from '../services/campusPlanComparison';
import {
  CAMPUS_SENSE_MAX_AGE_MS,
  refreshCampusSenseSnapshot,
  validCampusSenseSnapshot,
  type CampusSenseSnapshot,
  type CampusSenseProgress,
} from '../services/campusSenseSnapshot';

const CURRENT_CLASS = '我現在有課嗎？';
const NEXT_CLASS = '下一堂課是什麼？';
const CLASS_ROOM = '在哪間教室？';
const CLASS_END = '幾點下課？';
const CLASS_WORK = '這堂課有什麼作業？';
const TODAY_GAPS = '今天有哪些空堂？';
const TODAY_ANNOUNCEMENTS = '今天發布了哪些校園公告？';
const TODAY_BRIEF = '今天要先處理什麼？';
const WEEK_BRIEF = '依手機課表與授權作業安排接下來七天的學習計畫';
/** After this long a pending reply says it is still working (spec §4). */
const LONG_WAIT_MS = 10_000;
/** How long an automatic scroll to the newest entry may take before scroll reports count again. */
const AUTO_SCROLL_MS = 600;

const SERVICE_AFTER_WRITE: Record<CampusAgentWriteTool, string> = {
  submitLeaveRequest: 'CoursesHome',
  createDormRepairRequest: 'Dormitory',
  reserveSeat: 'Library',
  borrowBook: 'Library',
  renewBook: 'Library',
  returnBook: 'Library',
  reserveWashingMachine: 'Dormitory',
  cancelWashingReservation: 'Dormitory',
};

function isTransientCampusSyncError(error: unknown): boolean {
  const candidate =
    error && typeof error === 'object' ? (error as { code?: unknown; message?: unknown }) : {};
  const code = typeof candidate.code === 'string' ? candidate.code.toLowerCase() : '';
  const message = typeof candidate.message === 'string' ? candidate.message.toLowerCase() : '';
  if (
    /permission-denied|unauthenticated|failed-precondition|invalid-argument|session-changed/.test(
      code + ' ' + message,
    )
  ) {
    return false;
  }
  // Only a clearly transient failure may reuse a still-valid in-memory snapshot.
  return /network|offline|unavailable|deadline-exceeded|timeout|timed out|connection/.test(
    code + ' ' + message,
  );
}

/**
 * A single conversation or tools card on the approved native surface.
 * The tools panel separates sections with a quieter label; chat replies use a heading.
 */
/** nuni brand mark (28) that opens each reply. Decorative: no "AI" label, hidden from readers. */
function BrandMark() {
  return (
    <View
      accessible={false}
      importantForAccessibility="no-hide-descendants"
      accessibilityElementsHidden
      style={{
        width: 28,
        height: 28,
        borderRadius: 9,
        ...continuousCorners,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: theme.colors.accent,
      }}
    >
      <Text style={{ color: theme.colors.onAccent, fontSize: 15, lineHeight: 20, fontWeight: '700' }}>
        n
      </Text>
    </View>
  );
}

function AssistantBlock({
  title,
  badge,
  badgeTone = 'muted',
  divider = true,
  mark = false,
  unframed = false,
  children,
}: {
  title?: string;
  badge?: string;
  badgeTone?: 'ai' | 'success' | 'warning' | 'danger' | 'muted';
  divider?: boolean;
  /** Opens the block with the nuni brand mark (replies and the pending reply). */
  mark?: boolean;
  unframed?: boolean;
  children: React.ReactNode;
}) {
  useSyncExternalStore(subscribeToTheme, getThemeVersion, getThemeVersion);
  return (
    <View
      style={{
        marginHorizontal: 16,
        marginBottom: divider ? 8 : 12,
        paddingTop: divider ? 12 : 8,
        gap: 8,
        ...(divider && !unframed
          ? { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: aiTokens.border }
          : null),
      }}
    >
      {mark && !title && !badge ? <BrandMark /> : null}
      {title || badge ? (
        <View
          style={{
            flexDirection: 'row',
            alignItems: mark ? 'center' : 'baseline',
            flexWrap: 'wrap',
            columnGap: 8,
          }}
        >
          {mark ? <BrandMark /> : null}
          {title ? (
            <Text
              accessibilityRole="header"
              style={{
                flexShrink: 1,
                color: divider ? aiTokens.textSecondary : aiTokens.text,
                fontSize: divider ? 13 : 18,
                fontWeight: '600',
              }}
            >
              {title}
            </Text>
          ) : null}
          {badge ? <Text style={{ color: aiTokens[badgeTone], fontSize: 12 }}>{badge}</Text> : null}
        </View>
      ) : null}
      <View style={{ gap: divider ? 8 : 12 }}>{children}</View>
    </View>
  );
}

function ReplySource({ children }: { children: string }) {
  const [expanded, setExpanded] = useState(false);
  useSyncExternalStore(subscribeToTheme, getThemeVersion, getThemeVersion);
  return (
    <View>
      <ActionPressable
        accessibilityRole="button"
        accessibilityLabel="回覆來源"
        accessibilityState={{ expanded }}
        onPress={() => setExpanded((value) => !value)}
        style={{
          alignSelf: 'flex-start',
          minHeight: 44,
          flexDirection: 'row',
          alignItems: 'center',
          gap: 6,
        }}
      >
        <Text style={{ color: aiTokens.textSecondary, fontSize: 14 }}>回覆來源</Text>
        <DisclosureChevron expanded={expanded} color={aiTokens.muted} />
      </ActionPressable>
      {expanded && (
        <Text selectable style={{ color: aiTokens.textSecondary, fontSize: 15, lineHeight: 24 }}>
          {children}
        </Text>
      )}
    </View>
  );
}

/** User and assistant turns share a readable card width at large text sizes. */
function UserBubble({ content, entrance = false }: { content: string; entrance?: boolean }) {
  useSyncExternalStore(subscribeToTheme, getThemeVersion, getThemeVersion);
  return (
    <FadeIn
      disabled={!entrance}
      accessible
      accessibilityLabel={`你的問題：${content}`}
      style={{
        alignSelf: 'flex-end',
        maxWidth: '86%',
        marginRight: 16,
        marginTop: 16,
        marginBottom: 4,
        paddingHorizontal: 16,
        paddingVertical: 12,
        borderRadius: 20,
        borderBottomRightRadius: 8,
        ...continuousCorners,
        backgroundColor: theme.colors.accentSoft,
      }}
    >
      <Text
        selectable
        style={{
          ...kitType.label,
          fontSize: 17,
          lineHeight: 24,
          fontWeight: '400',
          color: theme.colors.text,
        }}
      >
        {content}
      </Text>
    </FadeIn>
  );
}

/**
 * Plays a spring entrance (fade + 8dp rise) once, when a reply first mounts. Earlier
 * replies never replay it: re-renders and refocus keep them in place. Reduced motion
 * shows the reply in place without movement.
 */
function ReplyEntrance({
  onLayout,
  children,
}: {
  onLayout?: (event: LayoutChangeEvent) => void;
  children: React.ReactNode;
}) {
  return <SpringIn onLayout={onLayout}>{children}</SpringIn>;
}

type Starter = {
  label: string;
  group: 'timetable' | 'plan' | 'calendar' | 'ask';
  onPress: () => void;
  disabled?: boolean;
};

function SuggestionPill({ item }: { item: Starter }) {
  useSyncExternalStore(subscribeToTheme, getThemeVersion, getThemeVersion);
  const disabled = !!item.disabled;
  return (
    <ActionPressable
      accessibilityRole="button"
      accessibilityLabel={item.label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      pressScale={motionPressScale.button}
      onPress={item.onPress}
      style={({ pressed }) => ({
        minHeight: 44,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
        paddingHorizontal: 16,
        borderRadius: 22,
        ...continuousCorners,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: theme.colors.border,
        backgroundColor: pressed ? theme.colors.surface2 : theme.colors.surface,
        opacity: disabled ? 0.5 : 1,
      })}
    >
      <Ionicons
        name={STARTER_ICONS[item.group]}
        size={16}
        color={theme.colors.accent}
        accessible={false}
      />
      <Text
        style={{ ...kitType.label, fontSize: 15, fontWeight: '500', color: theme.colors.text }}
      >
        {item.label}
      </Text>
    </ActionPressable>
  );
}

/**
 * Empty conversation (Figma LA301): name-only suggestion pills. The first two lead; the
 * rest wait behind 更多用法 without group headings or captions.
 */
function StarterSuggestions({
  starters,
  more,
  onToggleMore,
  extra,
}: {
  starters: readonly Starter[];
  more: boolean;
  onToggleMore: () => void;
  /** Entry rows that always follow the lead suggestions (e.g. 最近的任務). */
  extra?: React.ReactNode;
}) {
  useSyncExternalStore(subscribeToTheme, getThemeVersion, getThemeVersion);
  if (!starters.length && !extra) return null;
  const lead = starters.slice(0, 2);
  const rest = starters.slice(2);
  const shown = more ? starters : lead;
  return (
    <View style={{ gap: 12 }}>
      {shown.length ? (
        // Bleeds past the block's side margin so pills scroll edge to edge.
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          style={{ marginHorizontal: -16 }}
          contentContainerStyle={{ paddingHorizontal: 16, gap: 8 }}
        >
          {shown.map((item) => (
            <SuggestionPill key={item.label} item={item} />
          ))}
        </ScrollView>
      ) : null}
      {extra ? <EntryGroup>{extra}</EntryGroup> : null}
      {rest.length ? (
        <ActionPressable
          accessibilityRole="button"
          accessibilityLabel="更多用法"
          accessibilityState={{ expanded: more }}
          onPress={onToggleMore}
          style={({ pressed }) => ({
            minHeight: 44,
            alignSelf: 'flex-start',
            flexDirection: 'row',
            alignItems: 'center',
            gap: 6,
            paddingHorizontal: 4,
            opacity: pressed ? 0.6 : 1,
          })}
        >
          <Text style={{ ...kitType.label, color: theme.colors.accent }}>更多用法</Text>
          <DisclosureChevron expanded={more} color={theme.colors.accent} />
        </ActionPressable>
      ) : null}
    </View>
  );
}

const STARTER_ICONS: Record<Starter['group'], React.ComponentProps<typeof Ionicons>['name']> = {
  timetable: 'calendar-outline',
  plan: 'list-outline',
  calendar: 'time-outline',
  ask: 'chatbubble-outline',
};

export function CampusAssistantScreen({ navigation, route }: ServiceScreenProps) {
  useSyncExternalStore(subscribeToTheme, getThemeVersion, getThemeVersion);
  const { user, loading } = useAuth();
  const platform = useOptionalNuniSession();
  // The global overlay and the ordinary assistant tab use AIChat, too. Bind
  // every entry to the current account instead of requiring a particular route.
  const platformReady = !platform?.loading && !platform?.pendingLogout && !platform?.error &&
    !!platform?.session && !!platform?.isSessionCurrent?.(platform.session.platformAccountId, platform.session.context);
  const platformRoute = route?.name === 'NuniTimetableAssistant' || platformReady;
  useAssistantSessionExpiry(platformRoute ? platform : null);
  const uid =
    loading ||
    platformRoute ||
    platform?.loading ||
    platform?.pendingLogout ||
    platform?.error ||
    platform?.session
      ? ''
      : (user?.uid ?? '');
  const { school, selection, selectionReady } = useSchool();
  // Older callers expose only school; an explicit empty selection still wins.
  const schoolId =
    selectionReady === false ? '' : selection ? (selection.schoolId ?? '') : school.id;
  const schoolName = schoolId ? school.name : '尚未選校';
  const resolved = !(
    selectionReady === false ||
    loading ||
    platform?.loading ||
    platform?.pendingLogout ||
    platform?.error
  );
  const session =
    platform?.loading || platform?.error || platform?.pendingLogout ? null : platform?.session;
  const accountId = session?.platformAccountId;
  const context = session?.context;
  const verifyPlatform = platform?.isSessionCurrent;
  const scope = JSON.stringify([
    uid,
    accountId,
    context,
    schoolId,
    schoolName,
    platformRoute,
    resolved,
  ]);
  const active = useRef(scope);
  active.current = scope;
  const platformTimetable = useMemo<PlatformTimetableAccess | undefined>(
    () =>
      resolved && platformRoute && accountId && context && verifyPlatform
        ? {
            accountId,
            isCurrent: () => active.current === scope && verifyPlatform(accountId, context),
          }
        : undefined,
    [resolved, platformRoute, accountId, context, verifyPlatform, scope],
  );
  const awarenessBffRequest = platform?.bffRequest;
  const awareness = useMemo(
    () =>
      platformTimetable && context && awarenessBffRequest && schoolId
        ? createNativeAgentAwarenessClient({
            accountId: platformTimetable.accountId,
            schoolId,
            context,
            bffRequest: awarenessBffRequest,
            isCurrent: platformTimetable.isCurrent,
          })
        : undefined,
    [platformTimetable, context, awarenessBffRequest, schoolId],
  );
  const prompt = typeof route?.params?.prompt === 'string' ? route.params.prompt : '';
  const profile = platformTimetable
    ? (getAssistantRoleProfile(route?.params?.taskProfile)?.id ?? 'student')
    : 'student';
  const entryId =
    typeof route?.params?.draftEntryId === 'string' ? route.params.draftEntryId.slice(0, 100) : '';
  // A mounted stack can receive a fresh entry after an account/campus change.
  // Bind each ID once; old route params stay invalid even if that scope returns.
  const draftIdentity = JSON.stringify([
    user?.uid,
    platform?.session?.platformAccountId,
    platform?.session?.context,
    selection ? (selection.schoolId ?? '') : school.id,
    platformRoute,
  ]);
  const handoffs = useRef({
    scope,
    identity: draftIdentity,
    seenEntryIds: new Set<string>(),
    pendingEntryId: null as string | null,
    acceptedEntryId: null as string | null,
  });
  if (handoffs.current.scope !== scope) {
    handoffs.current.scope = scope;
    handoffs.current.acceptedEntryId = null;
  }
  if (handoffs.current.identity !== draftIdentity) {
    handoffs.current.identity = draftIdentity;
    handoffs.current.pendingEntryId = null;
    handoffs.current.acceptedEntryId = null;
  }
  if (!handoffs.current.seenEntryIds.has(entryId)) {
    handoffs.current.seenEntryIds.add(entryId);
    handoffs.current.pendingEntryId = entryId;
  }
  // Readiness may finish without changing the identity that received the draft.
  // A different identity discards the pending entry instead of adopting it.
  if (resolved && handoffs.current.pendingEntryId === entryId) {
    handoffs.current.acceptedEntryId = entryId;
    handoffs.current.pendingEntryId = null;
  }
  const acceptsDraft = resolved && handoffs.current.acceptedEntryId === entryId;
  // Decided once per accepted entry, so a remount or a return never asks it again.
  const sendEntry = useRef<{ entryId: string; send: boolean } | null>(null);
  if (acceptsDraft && entryId && sendEntry.current?.entryId !== entryId)
    sendEntry.current = { entryId, send: takeSubmittedWorkspaceEntry(entryId) };
  const sendOnArrival = acceptsDraft && sendEntry.current?.entryId === entryId && sendEntry.current.send;
  return (
    <ScopedAssistantConversation
      key={JSON.stringify([
        scope,
        acceptsDraft ? prompt : '',
        acceptsDraft ? profile : 'student',
        acceptsDraft ? entryId : '',
      ])}
      accountWorkAuth={platformTimetable ? platform : null}
      uid={uid}
      platformTimetable={platformTimetable}
      platformContext={context}
      awareness={awareness}
      nativeBffRequest={platformTimetable && platform ? platform.bffRequest : undefined}
      platformAccountId={accountId}
      courseworkRequests={
        platformTimetable && context && platform
          ? {
              request: (path, input) => platform.request(path, context, input),
              bffRequest: (path) => platform.bffRequest(path, context),
            }
          : undefined
      }
      schoolId={schoolId}
      schoolName={schoolName}
      initialPrompt={acceptsDraft ? prompt : ''}
      initialTaskProfile={acceptsDraft ? profile : 'student'}
      initialDraftBlocked={!!entryId && !!prompt.trim() && resolved && !acceptsDraft}
      initialSend={sendOnArrival}
      isScopeCurrent={() => active.current === scope && resolved}
      navigation={navigation}
    />
  );
}
type AssistantShortcut =
  | { kind: 'brief'; question: string; savedPlanId?: string }
  | { kind: 'plan-study'; question: string; source: NuniPlanAssignmentSource }
  | { kind: 'plan-study-batch'; question: string; sources: readonly NuniPlanAssignmentSource[] }
  | { kind: 'services'; question: string }
  | { kind: 'coursework'; question: string; choice?: CourseworkChoice }
  | {
      kind: 'class';
      question: typeof CURRENT_CLASS | typeof NEXT_CLASS | typeof CLASS_ROOM | typeof CLASS_END;
    }
  | { kind: 'gap'; question: string }
  | { kind: 'selection'; question: string; checkedAt: string }
  /** A follow-up offered under an answer from this phone. */
  | { kind: 'suggestion'; question: string };

type ConversationProps = {
  uid: string;
  platformTimetable?: PlatformTimetableAccess;
  platformContext?: string;
  courseworkRequests?: CourseworkRequests;
  awareness?: NativeAgentAwarenessClient;
  nativeBffRequest?: NativeAssistantAccess['bffRequest'];
  /** The nuni session's account, also outside the platform route; whose "nuni 注意到" may show here. */
  platformAccountId?: string;
  schoolId: string;
  schoolName: string;
  initialPrompt: string;
  initialTaskProfile?: AssistantRoleProfileId;
  initialDraftBlocked?: boolean;
  /** The question was submitted on Today: ask it once, as if 送出 had been pressed here. */
  initialSend?: boolean;
  isScopeCurrent: () => boolean;
  navigation: ServiceScreenProps['navigation'];
};

type WorkContextChoices = {
  profiles: readonly AssistantRoleProfileId[];
  status: AssistantWorkContextStatus;
  onOpen: () => void;
};

function ScopedAssistantConversation({
  accountWorkAuth,
  ...props
}: ConversationProps & {
  /** 課表助理（nuni 帳號）才查「我的工作」；校方路徑只有學生與個人。 */
  accountWorkAuth: ReturnType<typeof useOptionalNuniSession>;
}) {
  // 使用者或入口要求的情境；實際使用的情境一定是「我的工作」已確認的其中之一。
  const [requested, setRequested] = useState<AssistantRoleProfileId>(
    props.initialTaskProfile ?? 'student',
  );
  const [workWanted, setWorkWanted] = useState(false);
  const checksWork = Boolean(props.platformTimetable && accountWorkAuth);
  // 平常沿用首頁剛查過的結果，不多讀；展開選單或入口要求工作情境時，沒有結果才查詢。
  const work = useAccountWork(checksWork ? accountWorkAuth : null, {
    reuse: workWanted || requested !== 'student' ? 'recent' : 'only',
  });
  // 本校管理員與公告編輯的資格在學校連線上，不在「我的工作」的 nuni 證據裡，另外帶入。
  const auth = useAuth();
  const schoolRole = auth.isAdmin ? 'admin' : auth.isEditor ? 'editor' : null;
  const options = withSchoolWorkAssistantContext(
    checksWork ? assistantWorkContextOptions(work) : STUDENT_ONLY_ASSISTANT_WORK_CONTEXTS,
    schoolRole,
  );
  const taskProfile = assistantTaskProfileWithin(requested, options.contexts);
  const drafts = useRef(
    new Map<AssistantRoleProfileId, string>([
      [props.initialTaskProfile ?? 'student', props.initialPrompt],
    ]),
  );
  // 確認沒有這份工作（或查不到）時回到學生與個人，入口帶來的草稿一起留下；
  // 之後重新確認到資格也不自動切換、不重開對話，由使用者在選單再選一次。
  const lookupDone = options.settled || (checksWork && work.failed && !work.pending);
  useEffect(() => {
    if (!lookupDone || requested === taskProfile) return;
    if (!drafts.current.has(taskProfile))
      drafts.current.set(taskProfile, drafts.current.get(requested) ?? '');
    setRequested(taskProfile);
  }, [lookupDone, requested, taskProfile]);
  const generation = useRef(0);
  const shown = useRef(taskProfile);
  if (shown.current !== taskProfile) {
    // 情境改變會開新對話；舊對話晚到的結果一律作廢。
    shown.current = taskProfile;
    generation.current += 1;
  }
  const version = generation.current;
  const current = () => generation.current === version && props.isScopeCurrent();
  // 入口要求的工作情境還在確認時先等結果，不先開一個學生對話再換掉。
  if (requested !== taskProfile && work.pending && !work.failed && checksWork) {
    return (
      <View accessibilityLiveRegion="polite" style={{ padding: 16 }}>
        <Text style={{ color: aiTokens.textSecondary }}>
          正在確認「{ACCOUNT_TERMS.workSection}」…
        </Text>
      </View>
    );
  }
  const choices: WorkContextChoices = {
    profiles: options.contexts.map(assistantTaskProfileForWorkContext),
    status: !checksWork || options.settled ? 'ready' : work.failed ? 'failed' : 'checking',
    onOpen: () => {
      setWorkWanted(true);
      if (work.failed) work.retry();
    },
  };
  return (
    <AssistantConversation
      {...props}
      key={taskProfile}
      taskProfile={taskProfile}
      workChoices={choices}
      initialPrompt={drafts.current.get(taskProfile) ?? drafts.current.get(requested) ?? ''}
      isScopeCurrent={current}
      onSelectProfile={(next, draft) => {
        if (
          !props.platformTimetable ||
          !current() ||
          !props.platformTimetable.isCurrent() ||
          next === taskProfile
        )
          return;
        if (!choices.profiles.includes(next)) return;
        drafts.current.set(taskProfile, draft);
        generation.current += 1;
        setRequested(next);
      }}
    />
  );
}

function AssistantConversation({
  taskProfile,
  onSelectProfile,
  uid,
  platformTimetable,
  platformContext,
  courseworkRequests,
  awareness,
  nativeBffRequest,
  platformAccountId,
  schoolId,
  schoolName,
  initialPrompt,
  initialDraftBlocked,
  initialSend,
  isScopeCurrent,
  navigation,
  workChoices,
}: ConversationProps & {
  taskProfile: AssistantRoleProfileId;
  onSelectProfile: (next: AssistantRoleProfileId, draft: string) => void;
  workChoices: WorkContextChoices;
}) {
  const workContext = !!platformTimetable && taskProfile !== 'student';
  const [messages, setMessages] = useState<
    Array<
      CampusAssistantMessage & {
        requiresService?: boolean;
        source?: CampusAssistantMode;
        plan?: CampusEvidencePlan;
        planComparison?: CampusPlanComparison;
        originalPlanId?: string;
        localReads?: LocalCampusReadResult[];
        proposals?: CampusAgentWriteProposal[];
      }
    >
  >([]);
  const [draft, setDraft] = useState(initialPrompt.slice(0, platformTimetable ? 10000 : 1600));
  const draftRef = useRef(draft);
  const composerInput = useRef<TextInput>(null);
  const [pendingQuestion, setPendingQuestion] = useState('');
  const [recoverableQuestion, setRecoverableQuestion] = useState('');
  const [mode, setMode] = useState<CampusAssistantMode>('device');
  const [confirmCampusMode, setConfirmCampusMode] = useState(false);
  const [deviceStatus, setDeviceStatus] = useState<OnDeviceAssistantReadiness | null>(null);
  const [sense, setSense] = useState<CampusSenseSnapshot | null>(null);
  const [, refreshSenseAge] = useState(0);
  const [syncBusy, setSyncBusy] = useState(false);
  const [syncProgress, setSyncProgress] = useState<CampusSenseProgress | null>(null);
  const [senseError, setSenseError] = useState('');
  const syncLock = useRef(false);
  const [panel, setPanel] = useState<AssistantPanel>('chat');
  const [openedSavedPlan, setOpenedSavedPlan] = useState<{ id: string; request: number } | null>(
    null,
  );
  const chatScroll = useRef<ScrollView>(null);
  const nearLatest = useRef(true);
  const [showJumpToLatest, setShowJumpToLatest] = useState(false);
  const lastRevealed = useRef(-1);
  // Top of the newest entry in the conversation, and when an automatic scroll settles.
  const latestTop = useRef<number | null>(null);
  const autoScrollUntil = useRef(0);
  const [deviceCheck, setDeviceCheck] = useState(0);
  const [error, setError] = useState('');
  const [activeShortcut, setActiveShortcut] = useState<AssistantShortcut | null>(null);
  const [busy, setBusy] = useState(false);
  const [studyBusy, setStudyBusy] = useState(false);
  const [cloudConsent, setCloudConsent] = useState(false);
  const [nativeBusy, setNativeBusy] = useState(false);
  const [nativeRecovery, setNativeRecovery] = useState<NativeAssistantTask[]>([]);
  const [nativeRecoveryError, setNativeRecoveryError] = useState('');
  const nativeFailedAttempt = useRef(false);
  const studyLock = useRef(false);
  const [linkError, setLinkError] = useState('');
  const [moreStarters, setMoreStarters] = useState(false);
  const [resumeOpen, setResumeOpen] = useState(false);
  const [longWait, setLongWait] = useState(false);
  const reducedMotion = useReducedMotion();
  const haptics = useHaptics();
  const animateNext = useAnimateNextLayout();
  const mounted = useRef(true);
  const lock = useRef(false);
  const inFlight = useRef<AbortController | null>(null);
  const replanInFlight = useRef<AbortController | null>(null);
  const planStudyInFlight = useRef<AbortController | null>(null);
  const campusSessionId = useRef<string | null>(null);
  const publicServices = resolveSchoolPublicServices(schoolId);
  const canAsk = mode === 'device' || Boolean(uid);
  const timetableOwner = platformTimetable
    ? `nuni:${platformTimetable.accountId}`
    : `firebase:${uid}`;
  const lastReply = messages.at(-1);
  const hasClass = !!(lastReply?.savedClassRead ?? lastReply?.courseworkRead?.anchor)?.classes
    .length;
  const reminderChoice =
    activeShortcut?.kind === 'coursework' &&
    activeShortcut.choice &&
    'reminder' in activeShortcut.choice
      ? activeShortcut.choice.reminder
      : undefined;
  const queryingGaps = activeShortcut?.kind === 'gap';
  const updatingReminder = reminderChoice === 'confirm' || reminderChoice === 'remove';
  const queryingQueue =
    !!platformTimetable &&
    taskProfile === 'teacher' &&
    busy &&
    !!teacherReviewRequest(pendingQuestion);
  const queryingWork =
    !!platformTimetable &&
    !workContext &&
    (activeShortcut?.kind === 'coursework' ||
      (!activeShortcut && !!classCourseworkQuestion(busy ? pendingQuestion : draft, hasClass)));
  const queryingPublicCourses =
    mode === 'device' &&
    resolvePublicCourseAssistantIntent(busy ? pendingQuestion : draft, schoolId)?.kind === 'search';
  const queryingPublicCampus = mode === 'device' && Boolean(assistantPublicCampusRequest(busy ? pendingQuestion : draft));
  const quickActions = platformTimetable ? [] : getMobileQuickActions(draft);
  const currentSense = validCampusSenseSnapshot(sense, { uid, schoolId });
  const latestSense = useRef(currentSense);
  latestSense.current = currentSense;
  useEffect(() => {
    if (!sense) return;
    const syncedAt = Date.parse(sense.checkedAt);
    if (!Number.isFinite(syncedAt)) return;
    const remaining = Math.max(0, syncedAt + CAMPUS_SENSE_MAX_AGE_MS - Date.now());
    const expiry = setTimeout(() => refreshSenseAge((value) => value + 1), remaining + 50);
    return () => clearTimeout(expiry);
  }, [sense?.checkedAt]);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      inFlight.current?.abort();
      inFlight.current = null;
    };
  }, []);
  // Say so when a reply is slow; the client cannot see a real stage beyond this.
  useEffect(() => {
    if (!busy) {
      setLongWait(false);
      return;
    }
    const timer = setTimeout(() => setLongWait(true), LONG_WAIT_MS);
    return () => clearTimeout(timer);
  }, [busy]);
  const changesDuringRead = useRef<Map<string, string> | null>(null);
  useEffect(() => {
    if (!platformTimetable || workContext) return;
    return subscribeNuniAssignmentChanges(({ accountId, context, workspaceId, assignmentId }) => {
      if (
        accountId !== platformTimetable.accountId ||
        context !== platformContext ||
        !platformTimetable.isCurrent()
      )
        return;
      changesDuringRead.current?.set(workspaceId, assignmentId);
      setMessages((previous) =>
        previous.map((message) => {
          const read = message.courseworkRead;
          return read?.result.kind === 'assignments' && read.result.workspace.id === workspaceId
            ? { ...message, courseworkRead: { ...read, changedAssignmentId: assignmentId } }
            : message;
        }),
      );
    });
  }, [platformContext, platformTimetable, workContext]);
  const current = () =>
    mounted.current && isScopeCurrent() && (!platformTimetable || platformTimetable.isCurrent());
  const currentRef = useRef(current);
  currentRef.current = current;
  const [nativeBinding, setNativeBinding] = useState<{ scope: string; client: NativeAssistantV2Client }>();
  const nativeAccountId = platformTimetable?.accountId;
  const nativeScope = JSON.stringify([nativeAccountId, platformContext, schoolId]);
  const nativeAssistant = nativeBinding?.scope === nativeScope && nativeBinding.client.isCurrent()
    ? nativeBinding.client : undefined;
  const latestNativeClient = useRef(nativeAssistant);
  latestNativeClient.current = nativeAssistant;
  useEffect(() => {
    if (!nativeAccountId || !platformContext || !nativeBffRequest) return;
    // Each effect lifetime owns its client. StrictMode's setup/cleanup replay
    // must not reuse an already disposed transport.
    const client = createNativeAssistantV2({ accountId: nativeAccountId, schoolId, context: platformContext,
      bffRequest: nativeBffRequest, isCurrent: () => currentRef.current() });
    setNativeBinding({ scope: nativeScope, client });
    setCloudConsent(false); setNativeBusy(false); setNativeRecovery([]); setNativeRecoveryError(''); nativeFailedAttempt.current = false;
    let active = true;
    void client.restore().then(tasks => {
      if (active && client.isCurrent()) setNativeRecovery(tasks);
    }).catch(failure => {
      if (active && client.isCurrent()) setNativeRecoveryError(nativeAssistantError(failure));
    });
    return () => { active = false; client.dispose(); };
  }, [nativeAccountId, platformContext, nativeBffRequest, schoolId, nativeScope]);
  const changeNativeTask = (client: NativeAssistantV2Client, task: NativeAssistantTask) => {
    if (!current() || latestNativeClient.current !== client || !client.isCurrent()) return;
    if (task.card.schoolId !== schoolId) return;
    nativeFailedAttempt.current = false;
    setMessages(previous => previous.map(message => {
      if (!message.nativeReply) return message;
      const nativeReply = updateNativeAssistantTask(message.nativeReply, task);
      return { ...message, nativeReply, ...(nativeReply.executionFollowup ? { content: nativeReply.answer } : {}) };
    }));
    setNativeRecovery(previous => previous.map(item => item.card.mutationId === task.card.mutationId &&
      item.card.token === task.card.token && item.card.conversationId === task.card.conversationId ? task : item));
  };
  const changeNativeBusy = (client: NativeAssistantV2Client, value: boolean) => {
    if (current() && latestNativeClient.current === client && client.isCurrent()) setNativeBusy(value);
  };
  const openWithContinuation = useAssistantContinuation(navigation, current);
  // A reply that lands while the person is elsewhere waits on the notification page.
  const replyOwner = assistantReplyOwner({ platformAccountId, uid });
  useAssistantReplyNotice({
    owner: replyOwner,
    uid: replyOwner.startsWith('firebase:') ? uid : '',
    schoolId,
    messages,
    isScopeCurrent: current,
    // The stack navigation also has isFocused and addListener; the narrower prop type leaves them out.
    navigation: navigation as AssistantReplyNavigation | undefined,
  });
  const openServiceRoute = (route: string, params?: Record<string, unknown>) =>
    openWithContinuation(() => safeNavigate(navigation, route, params));
  // "nuni 注意到" on this phone, only when its mind belongs to the person and campus of this conversation.
  const perception = useOptionalAgentPerception();
  const deviceOwner = platformTimetable ? `nuni:${platformTimetable.accountId}`
    : uid ? `firebase:${uid}` : platformAccountId ? `nuni:${platformAccountId}` : AGENT_GUEST_OWNER;
  const deviceIdentity = perception?.identity ?? null;
  const deviceFits = !!perception && !!deviceIdentity && !!schoolId && deviceIdentity.owner === deviceOwner &&
    toPublicSchoolId(deviceIdentity.schoolId) === toPublicSchoolId(schoolId);
  const deviceKey = deviceFits && perception.ready ? JSON.stringify([deviceIdentity.owner, deviceIdentity.schoolId]) : '';
  const latestDeviceKey = useRef(deviceKey);
  latestDeviceKey.current = deviceKey;
  const latestPerception = useRef(perception);
  latestPerception.current = perception;
  const devicePort = useMemo<AgentDevicePort | null>(() => {
    const port = deviceKey ? agentDevicePort(perception) : null;
    if (!port) return null;
    const key = deviceKey;
    return {
      ...port,
      // An answer for a mind that is no longer this conversation's is never shown.
      ask: async (text) => {
        const reply = await port.ask(text);
        if (latestDeviceKey.current !== key) throw new OnDeviceAssistantError('session-changed');
        return reply;
      },
    };
  }, [deviceKey, perception]);
  const [forgottenMemories, setForgottenMemories] = useState<ReadonlySet<string>>(() => new Set());
  /** Opens a screen named by an engine link, in this conversation's own navigation. */
  const openAgentRoute = (route: AgentRoute) => openWithContinuation(() => {
    if (route.nav === 'public') return safeNavigate(navigation, route.screen, route.params);
    if (route.nest) return rootNavigateNested2(route.tab, route.nest, route.screen, route.params);
    const nested = { screen: route.screen, initial: false, ...(route.params ? { params: route.params } : {}) };
    if (typeof navigation?.navigate === 'function') {
      try {
        navigation.navigate(route.tab, nested);
        return true;
      } catch {
        // The assistant overlay refuses a destination it cannot reach; the root navigation can.
      }
    }
    return rootNavigateNested(route.tab, route.screen, route.params);
  });
  const openAgentHref = (href: string | null) => {
    if (!current()) return;
    openAgentRoute(agentRouteForHref(href, { nav: isSchoolNavigationReady() ? 'school' : 'public', schoolId }));
  };
  /** A link gets a button only where this navigation has a page for it. */
  const agentLinkOpens = (href: string) =>
    agentHrefOpens(href, { nav: isSchoolNavigationReady() ? 'school' : 'public', schoolId });
  const openAgentSettings = () => {
    if (!current()) return;
    openAgentRoute(isSchoolNavigationReady()
      ? { nav: 'school', tab: '我的', screen: 'AgentPerceptionSettings' }
      : { nav: 'public', screen: 'AgentPerceptionSettings' });
  };
  const calendarContext = { uid, schoolId, platformTimetable, isCurrent: current };
  const courseworkBatchChecks = useMemo(
    () =>
      courseworkRequests && !workContext
        ? createNuniCourseworkStudyBatchChecks(courseworkRequests)
        : undefined,
    [courseworkRequests, workContext],
  );
  const calendarRecovery = useAssistantCalendarRecovery(calendarContext, (restored) => {
    if (!current()) return;
    setMessages((previous) =>
      previous.map((message) => {
        let calendarTask = message.calendarTask;
        let calendarBatch = message.calendarBatch;
        if (calendarTask) {
          calendarTask =
            restored.tasks.find(
              (task) => task.proposal.mutationId === calendarTask!.proposal.mutationId,
            ) ?? calendarTask;
          for (const batch of restored.batches)
            calendarTask = calendarTaskFromBatch(calendarTask, batch);
          if (restored.error && calendarTask.state === 'verified')
            calendarTask = {
              ...calendarTask,
              checking: false,
              warning: '這次重新載入未能核對行程，目前顯示先前回執與核對時間。',
            };
        }
        if (calendarBatch) {
          calendarBatch =
            restored.batches.find((batch) => batch.plan.id === calendarBatch!.plan.id) ??
            restored.tasks.reduce(
              (batch, task) => updateAssistantCalendarBatchTask(batch, task),
              calendarBatch,
            );
          if (restored.error || restored.batchError)
            calendarBatch = {
              ...calendarBatch,
              state: 'paused',
              checking: false,
              stop: {
                reason: 'unavailable',
                message: '重新載入時未能完整核對這份安排。請重新核對整份行程後再接續。',
              },
            };
        }
        return calendarTask === message.calendarTask && calendarBatch === message.calendarBatch
          ? message
          : { ...message, calendarTask, calendarBatch };
      }),
    );
  });
  const taskIsBusy = (task?: AssistantCalendarTask) =>
    task?.state === 'saving' ||
    task?.state === 'checking' ||
    (task?.state === 'verified' && task.checking);
  const batchIsBusy = (batch?: AssistantCalendarBatchView) =>
    batch?.state === 'running' || batch?.checking;
  const calendarBusy =
    nativeBusy ||
    studyBusy ||
    calendarRecovery.loading ||
    messages.some(({ calendarTask }) => taskIsBusy(calendarTask)) ||
    calendarRecovery.tasks.some(taskIsBusy) ||
    messages.some(({ calendarBatch }) => batchIsBusy(calendarBatch)) ||
    calendarRecovery.batches.some(batchIsBusy);
  const changeCalendarTask = (
    task: AssistantCalendarTask,
    originalId = task.proposal.mutationId,
  ) => {
    if (!current() || task.proposal.owner !== timetableOwner || task.proposal.schoolId !== schoolId)
      return;
    calendarRecovery.updateTask(task, originalId);
    setMessages((previous) =>
      previous.map((entry) => ({
        ...entry,
        ...(entry.calendarTask &&
        [originalId, task.proposal.mutationId].includes(entry.calendarTask.proposal.mutationId) &&
        sameAssistantCalendarOrigin(entry.calendarTask.proposal.origin, task.proposal.origin) &&
        (!task.proposal.origin ||
          (entry.calendarTask.proposal.mutationId === task.proposal.mutationId &&
            sameAssistantCalendarEvent(entry.calendarTask.proposal.event, task.proposal.event)))
          ? { calendarTask: task }
          : {}),
        ...(entry.calendarBatch
          ? { calendarBatch: updateAssistantCalendarBatchTask(entry.calendarBatch, task) }
          : {}),
      })),
    );
  };
  const changeCalendarBatch = (batch: AssistantCalendarBatchView, originalId = batch.plan.id) => {
    if (!current() || batch.plan.owner !== timetableOwner || batch.plan.schoolId !== schoolId)
      return;
    calendarRecovery.updateBatch(batch, originalId);
    setMessages((previous) =>
      previous.map((entry) => ({
        ...entry,
        ...(entry.calendarTask
          ? { calendarTask: calendarTaskFromBatch(entry.calendarTask, batch) }
          : {}),
        ...(entry.calendarBatch
          ? {
              calendarBatch:
                entry.calendarBatch.plan.id === originalId
                  ? entry.calendarBatch.plan.kind || batch.plan.kind
                    ? mergeCalendarBatchEvidence(entry.calendarBatch, batch)
                    : batch
                  : mergeCalendarBatchEvidence(entry.calendarBatch, batch),
            }
          : {}),
      })),
    );
  };
  const batchOperationIds = new Set(
    [
      ...calendarRecovery.batches,
      ...messages.flatMap((message) => (message.calendarBatch ? [message.calendarBatch] : [])),
    ].flatMap((batch) =>
      batch.steps.flatMap((step) =>
        step.state === 'recorded' &&
        sameAssistantCalendarEvent(step.event, step.task.proposal.event)
          ? [step.task.proposal.mutationId]
          : [],
      ),
    ),
  );
  const canSavePlans = !workContext && Boolean(uid || platformTimetable);
  const savedPlanScope = useMemo(
    () => (canSavePlans ? { owner: timetableOwner, schoolId } : null),
    [canSavePlans, timetableOwner, schoolId],
  );
  const savedPlans = useSavedCampusPlans(savedPlanScope, current);
  const canStartPlanAction = () =>
    current() && !lock.current && !syncLock.current && !studyLock.current && !calendarBusy;
  // Unsent reviews exist only in this thread. In-flight or uncertain writes must
  // keep their original confirmation/recheck controls until they are reconciled.
  const nativePending = (task: NativeAssistantTask) =>
    !['verified', 'submitted', 'revoked'].includes(task.state);
  const pendingNativeAction = nativeRecovery.some(nativePending) ||
    messages.some(message => !!message.nativeAssignmentDraft || message.nativeReply?.cards.some(card =>
      ['propose_personal_event', 'propose_assignment_submission'].includes(card.tool) &&
      nativePending(message.nativeReply?.tasks?.find(task => task.card.mutationId === card.mutationId) ?? { card, state: 'review' })));
  const pendingProfileAction = pendingNativeAction || messages.some(
    ({ calendarTask, calendarBatch }) =>
      calendarTask?.state === 'review' ||
      (calendarTask?.state === 'unknown' && calendarTask.reason === 'unavailable') ||
      calendarBatch?.state === 'review' ||
      calendarBatch?.state === 'paused',
  );
  const profileLocked = busy || syncBusy || calendarBusy || savedPlans.busy || pendingProfileAction;
  const selectProfile = (next: AssistantRoleProfileId) => {
    if (profileLocked || !canStartPlanAction()) return;
    onSelectProfile(next, draftRef.current);
  };
  const selectPanel = (next: AssistantPanel) => {
    if (!canStartPlanAction() || savedPlans.busy) return false;
    setPanel(next);
    return true;
  };
  useEffect(
    () =>
      subscribeSavedCampusPlanInvalidation(() => {
        if (!mounted.current || !isScopeCurrent()) return;
        replanInFlight.current?.abort();
        planStudyInFlight.current?.abort();
        setOpenedSavedPlan(null);
        setMessages((previous) =>
          previous.map((message) => {
            if (!message.planComparison) return message;
            const reply = { ...message };
            delete reply.planComparison;
            delete reply.originalPlanId;
            return reply;
          }),
        );
      }),
    [isScopeCurrent],
  );
  useEffect(() => {
    if (platformTimetable) return;
    let active = true;
    void getOnDeviceAssistantReadiness()
      .then((state) => {
        if (active && current()) setDeviceStatus(state);
      })
      .catch(() => {
        if (active && current()) setDeviceStatus(null);
      });
    return () => {
      active = false;
    };
  }, [deviceCheck, platformTimetable]);
  const editDraft = (text: string) => {
    if (studyLock.current || calendarBusy) return;
    // Asking only locks sending, not composing the next question.
    draftRef.current = text;
    setDraft(text);
    if (!lock.current) {
      setError('');
      setActiveShortcut(null);
    }
  };
  const recoverQuestion = () => {
    if (
      !recoverableQuestion ||
      !current() ||
      lock.current ||
      syncLock.current ||
      studyLock.current ||
      calendarBusy
    )
      return;
    const previousDraft = draftRef.current;
    draftRef.current = recoverableQuestion;
    setDraft(recoverableQuestion);
    setRecoverableQuestion(previousDraft.trim() ? previousDraft : '');
    setActiveShortcut(null);
    setError('');
    composerInput.current?.focus();
  };
  const changeMode = (next: CampusAssistantMode) => {
    if (lock.current || syncLock.current || studyLock.current || calendarBusy || next === mode)
      return;
    lastRevealed.current = -1;
    latestTop.current = null;
    setMode(next);
    setPanel('chat');
    // Keep local task receipts and unknown operations when changing answer
    // modes. They are excluded from model history by askCampusAssistant.
    setMessages((previous) =>
      previous.filter(
        (message, index) =>
          message.calendarTask ||
          message.calendarBatch ||
          message.nativeReply || message.nativeAssignmentDraft ||
          (message.role === 'user' &&
            (previous[index + 1]?.calendarTask || previous[index + 1]?.calendarBatch ||
              previous[index + 1]?.nativeReply || previous[index + 1]?.nativeAssignmentDraft)),
      ),
    );
    setError('');
    setActiveShortcut(null);
  };
  const progressFor = (controller: AbortController) => (progress: CampusSenseProgress) => {
    if (current() && !controller.signal.aborted && inFlight.current === controller)
      setSyncProgress(progress);
  };
  const cancelledSync = () => {
    setSenseError('已取消這次同步，未套用部分資料。先前摘要仍依原同步時間判定有效性。');
  };
  const syncCampus = async () => {
    if (!uid || lock.current || syncLock.current || calendarBusy || !current()) return;
    syncLock.current = true;
    setError('');
    setActiveShortcut(null);
    const controller = new AbortController();
    inFlight.current = controller;
    setSyncBusy(true);
    setSyncProgress(null);
    setSenseError('');
    try {
      const snapshot = await refreshCampusSenseSnapshot({
        scope: { uid, schoolId },
        isCurrent: current,
        signal: controller.signal,
        onProgress: progressFor(controller),
      });
      if (current() && !controller.signal.aborted) setSense(snapshot);
    } catch {
      if (current()) {
        if (controller.signal.aborted) cancelledSync();
        else {
          setSense(null);
          setSenseError(
            '資料同步失敗。請確認帳號、學校權限與網路，再試一次；沒有使用舊資料冒充最新結果。',
          );
        }
      }
    } finally {
      if (inFlight.current === controller) inFlight.current = null;
      syncLock.current = false;
      if (current()) {
        setSyncBusy(false);
        setSyncProgress(null);
      }
    }
  };
  const briefPlan = async (question: string, savedPlanId?: string) => {
    if (workContext || (!uid && !platformTimetable) || !canStartPlanAction()) return;
    const original = savedPlanId
      ? savedPlans.plans.find((saved) => saved.id === savedPlanId)
      : undefined;
    if (savedPlanId && !original) {
      setError('原計畫已不在清單中，請重新開啟已儲存計畫。');
      return;
    }
    // Sign-out can revoke saved data before the account itself changes.
    const savedSession = original ? createSavedCampusPlanSession(current) : null;
    const planCurrent = () => current() && (!savedSession || savedSession());
    haptics.commit();
    lock.current = true;
    syncLock.current = true;
    setBusy(true);
    setActiveShortcut({ kind: 'brief', question, ...(savedPlanId ? { savedPlanId } : {}) });
    setPanel('chat');
    setSyncBusy(!platformTimetable);
    setSyncProgress(null);
    setError('');
    setSenseError('');
    const controller = new AbortController();
    inFlight.current = controller;
    if (original) replanInFlight.current = controller;
    try {
      let snapshot: CampusSenseSnapshot | null = null;
      if (!platformTimetable) {
        try {
          snapshot = await refreshCampusSenseSnapshot({
            scope: { uid, schoolId },
            isCurrent: planCurrent,
            signal: controller.signal,
            onProgress: progressFor(controller),
          });
          if (!planCurrent() || controller.signal.aborted) return;
          setSense(snapshot);
        } catch (syncError) {
          if (!planCurrent()) return;
          if (controller.signal.aborted) {
            cancelledSync();
            return;
          }
          // A permission or contract failure revokes reliance on any prior summary.
          const transient = isTransientCampusSyncError(syncError);
          snapshot = transient ? validCampusSenseSnapshot(sense, { uid, schoolId }) : null;
          if (!snapshot) setSense(null);
          setSenseError(
            snapshot
              ? '校園連線失敗，改用先前已授權且未過期的摘要；這不是即時學校狀態。'
              : transient
                ? '校園連線失敗，改用手機已保存的個人課表；作業與公告沒有即時查證。'
                : '校園權限或資料無法驗證，已捨棄校園摘要；僅能使用手機內已保存的個人課表。',
          );
        }
      }
      if (!planCurrent() || controller.signal.aborted) return;
      setSyncBusy(false);
      setSyncProgress(null);
      const next: CampusAssistantMessage[] = [...messages, { role: 'user', content: question }];
      // Reuse the phone's deterministic read-only tools before asking its GGUF.
      const reply = await askCampusAssistant({
        scope: { uid, schoolId },
        schoolName,
        ...(platformTimetable
          ? { platformTimetable, taskProfile, courseworkRequests, awareness }
          : { senseSnapshot: snapshot }),
        messages: next,
        mode: 'device',
        isCurrent: planCurrent,
        signal: controller.signal,
      });
      if (controller.signal.aborted) {
        if (platformTimetable && planCurrent()) setError('已取消這次規劃，原計畫與進度仍保留。');
        return;
      }
      if (planCurrent()) {
        setMessages([
          ...next,
          {
            role: 'assistant',
            content: reply.content,
            requiresService: reply.hasActions,
            source: reply.source,
            tool: reply.tool,
            route: reply.route,
            serviceSelection: reply.serviceSelection,
            academicRead: reply.academicRead,
            classCalendarEvent: reply.classCalendarEvent,
            calendarTask: reply.calendarTask,
            calendarBatch: reply.calendarBatch,
            plan: reply.plan,
            ...(original && reply.plan
              ? {
                  planComparison: compareCampusPlans(original.plan, reply.plan),
                  originalPlanId: original.id,
                }
              : {}),
            localReads: reply.localReads,
            assignmentRead: reply.assignmentRead,
            savedClassRead: reply.savedClassRead,
            classGapRead: reply.classGapRead,
            courseworkList: reply.courseworkList,
            announcementRead: reply.announcementRead,
            publicCourseRead: reply.publicCourseRead,
            publicCampusRead: reply.publicCampusRead,
            libraryDirectory: reply.libraryDirectory,
          },
        ]);
        setActiveShortcut(null);
      }
    } catch {
      if (planCurrent()) {
        if (platformTimetable) {
          setError(
            controller.signal.aborted
              ? '已取消這次規劃，原計畫與進度仍保留。'
              : '暫時無法整理這次計畫。請核對個人課表與 nuni 課程後再試一次。',
          );
        } else if (!controller.signal.aborted) {
          setError('本機無法完成這次整理。請檢查已儲存課表或免費手機模型。');
        }
      }
    } finally {
      if (inFlight.current === controller) inFlight.current = null;
      if (replanInFlight.current === controller) replanInFlight.current = null;
      lock.current = false;
      syncLock.current = false;
      if (current()) {
        if (controller.signal.aborted)
          setError(
            platformTimetable ? '已取消這次規劃，原計畫與進度仍保留。' : '已停止這次本地整理。',
          );
        setBusy(false);
        setSyncBusy(false);
        setSyncProgress(null);
      }
    }
  };

  const startPlanStudy = async (source: NuniPlanAssignmentSource, question: string) => {
    const focusedNavigation = navigation as NuniPlanAssignmentNavigation | undefined;
    if (
      workContext ||
      !platformTimetable ||
      !courseworkRequests ||
      !canStartPlanAction() ||
      focusedNavigation?.isFocused?.() === false
    )
      return;
    const selected = { ...source };
    const controller = new AbortController();
    const savedSession = createSavedCampusPlanSession(current);
    haptics.commit();
    lock.current = true;
    inFlight.current = controller;
    planStudyInFlight.current = controller;
    setBusy(true);
    setError('');
    setActiveShortcut({ kind: 'plan-study', source: selected, question });
    setPanel('chat');
    const active = () =>
      inFlight.current === controller &&
      !controller.signal.aborted &&
      current() &&
      savedSession() &&
      focusedNavigation?.isFocused?.() !== false;
    const unsubscribeBlur = focusedNavigation?.addListener?.('blur', () => controller.abort());
    try {
      const result = await readNuniPlanCourseworkStudy({
        source: selected,
        context: { ...calendarContext, isCurrent: active },
        transport: courseworkRequests,
        signal: controller.signal,
      });
      if (!active()) return;
      if (result.kind !== 'ready') {
        setError(result.message);
        return;
      }
      const read = result.read;
      if (
        read.anchor.owner !== timetableOwner ||
        read.anchor.schoolId !== schoolId ||
        read.result.kind !== 'assignments' ||
        read.result.workspace.id !== selected.workspaceId ||
        result.assignmentId !== selected.assignmentId ||
        !read.result.assignments.some((item) => item.id === result.assignmentId)
      ) {
        setError('無法核對計畫中選取的原作業，請重新整理計畫。');
        return;
      }
      setMessages((previous) => [
        ...previous,
        { role: 'user', content: question },
        {
          role: 'assistant',
          source: 'device',
          tool: 'calendar-action',
          content:
            '已重新核對這份作業，接著依目前課表與個人行程尋找準備時間。選定並確認後才會建立行程。',
          courseworkRead: read,
          courseworkStudy: { assignmentIds: [result.assignmentId], suggestTime: true },
        },
      ]);
      setActiveShortcut(null);
    } catch {
      if (active()) setError('暫時無法核對這份作業，請重試，或先查看原作業。');
    } finally {
      unsubscribeBlur?.();
      if (inFlight.current === controller) inFlight.current = null;
      if (planStudyInFlight.current === controller) planStudyInFlight.current = null;
      lock.current = false;
      if (current()) {
        if (controller.signal.aborted) setError('已停止這次準備時間查詢，尚未建立行程。');
        setBusy(false);
      }
    }
  };

  const startPlanStudyBatch = async (
    sources: readonly NuniPlanAssignmentSource[],
    question = `替選取的 ${sources.length} 份作業各安排 30 分鐘準備時間`,
  ) => {
    const focusedNavigation = navigation as NuniPlanAssignmentNavigation | undefined;
    if (
      workContext ||
      !platformTimetable ||
      !courseworkRequests ||
      !canStartPlanAction() ||
      focusedNavigation?.isFocused?.() === false
    )
      return;
    const selected = sources.map((source) => ({ ...source }));
    const controller = new AbortController();
    const savedSession = createSavedCampusPlanSession(current);
    haptics.commit();
    lock.current = true;
    inFlight.current = controller;
    planStudyInFlight.current = controller;
    setBusy(true);
    setError('');
    setActiveShortcut({ kind: 'plan-study-batch', sources: selected, question });
    setPanel('chat');
    const active = () =>
      inFlight.current === controller &&
      !controller.signal.aborted &&
      current() &&
      savedSession() &&
      focusedNavigation?.isFocused?.() !== false;
    const unsubscribeBlur = focusedNavigation?.addListener?.('blur', () => controller.abort());
    try {
      const result = await prepareNuniCourseworkStudyBatch({
        sources: selected,
        context: { ...calendarContext, isCurrent: active },
        transport: courseworkRequests,
        signal: controller.signal,
      });
      if (!active()) return;
      if (result.kind !== 'ready') {
        setError(result.message);
        return;
      }
      if (
        result.batch.plan.owner !== timetableOwner ||
        result.batch.plan.schoolId !== schoolId ||
        result.batch.plan.kind !== 'coursework-study'
      ) {
        setError('無法核對這份準備安排的來源，請重新選取作業。');
        return;
      }
      setMessages((previous) => [
        ...previous,
        { role: 'user', content: question },
        {
          role: 'assistant',
          source: 'device',
          tool: 'calendar-action',
          content:
            '已依作業期限、目前課表與個人行程整理整份準備安排。請核對下方各筆時間，確認後會逐筆建立並讀回結果。',
          calendarBatch: result.batch,
        },
      ]);
      setActiveShortcut(null);
    } catch {
      if (active()) setError('目前無法完整核對這組作業與準備時段，請稍後重新預覽。');
    } finally {
      unsubscribeBlur?.();
      if (inFlight.current === controller) inFlight.current = null;
      if (planStudyInFlight.current === controller) planStudyInFlight.current = null;
      lock.current = false;
      if (current()) {
        if (controller.signal.aborted) setError('已停止這次整體準備安排，尚未建立行程。');
        setBusy(false);
      }
    }
  };

  const send = async (
    shortcut?: Exclude<AssistantShortcut, { kind: 'brief' | 'plan-study' | 'plan-study-batch' }>,
  ) => {
    const question = shortcut?.question ?? draft.trim();
    if (
      (!uid && mode === 'campus') ||
      !question ||
      lock.current ||
      syncLock.current ||
      studyLock.current ||
      calendarBusy ||
      !current()
    )
      return;
    if (
      shortcut?.kind === 'selection' &&
      shortcut.checkedAt !== validCampusSenseSnapshot(sense, { uid, schoolId })?.checkedAt
    )
      return;
    haptics.commit();
    lock.current = true;
    nearLatest.current = true;
    setShowJumpToLatest(false);
    setActiveShortcut(shortcut ?? null);
    setBusy(true);
    setError('');
    setPendingQuestion(question);
    // A read-only question can be in flight while the next draft is written.
    // Keep shortcuts independent: they must never consume an existing free-form draft.
    if (!shortcut) {
      draftRef.current = '';
      setDraft('');
      setRecoverableQuestion((previous) => (previous === question ? '' : previous));
    }
    let answered = false;
    const controller = new AbortController();
    inFlight.current = controller;
    const duringRead = platformTimetable ? new Map<string, string>() : null;
    changesDuringRead.current = duringRead;
    const asked: CampusAssistantMessage = { role: 'user', content: question };
    const next = [...messages, asked];
    const askedDeviceKey = deviceKey;
    if (mode === 'campus') {
      campusSessionId.current ??=
        typeof globalThis.crypto?.randomUUID === 'function'
          ? globalThis.crypto.randomUUID()
          : `campus-${Date.now().toString(16)}-${Math.random().toString(16).slice(2, 10)}`;
    }
    try {
      const reply = await askCampusAssistant({
        scope: { uid, schoolId },
        schoolName,
        ...(platformTimetable
          ? {
              platformTimetable,
              taskProfile,
              courseworkRequests,
              awareness,
              nativeAssistant,
              nativeRecovery,
              nativeContinuationBlocked: nativeFailedAttempt.current,
              cloudConsent: !shortcut && cloudConsent,
              ...(shortcut?.kind === 'coursework' && { courseworkChoice: shortcut.choice }),
            }
          : { senseSnapshot: currentSense }),
        messages: next,
        isCurrent: current,
        mode,
        ...(mode === 'device' ? { signal: controller.signal } : {}),
        ...(mode === 'campus' && campusSessionId.current
          ? { sessionId: campusSessionId.current }
          : {}),
        ...(devicePort ? { perception: devicePort } : {}),
      });
      if (reply.tool === 'agent-device' && latestDeviceKey.current !== askedDeviceKey) {
        if (current()) setError('帳號或學校已變更，這次回覆已捨棄。');
        return;
      }
      const anchor =
        reply.classCalendarEvent ??
        reply.classGapRead ??
        (platformTimetable ? (reply.savedClassRead ?? reply.courseworkRead?.anchor) : undefined);
      if (anchor && (anchor.owner !== timetableOwner || anchor.schoolId !== schoolId)) {
        if (current()) setError('無法核對這筆課表，請再查一次。');
        return;
      }
      if (reply.libraryDirectory && reply.libraryDirectory.schoolId !== schoolId) {
        if (current()) setError('校園已變更，請重新查詢圖書館服務。');
        return;
      }
      if (reply.publicCampusRead && reply.publicCampusRead.schoolId !== schoolId) {
        if (current()) setError('校園已變更，請重新查詢公告與活動。');
        return;
      }
      if (
        reply.academicRead &&
        (reply.academicRead.owner !== timetableOwner || reply.academicRead.schoolId !== schoolId)
      ) {
        if (current()) setError('無法核對這筆成績的帳號與學校，請再查一次。');
        return;
      }
      if (
        reply.courseworkList &&
        (reply.courseworkList.owner !== timetableOwner ||
          reply.courseworkList.schoolId !== schoolId)
      ) {
        if (current()) setError('無法核對這份作業清單的帳號與學校，請重新查詢。');
        return;
      }
      if (
        reply.calendarTask &&
        (reply.calendarTask.proposal.owner !== timetableOwner ||
          reply.calendarTask.proposal.schoolId !== schoolId)
      ) {
        if (current()) setError('無法核對這份行程的帳號與學校，請再提供一次。');
        return;
      }
      if (
        reply.calendarBatch &&
        (reply.calendarBatch.plan.owner !== timetableOwner ||
          reply.calendarBatch.plan.schoolId !== schoolId)
      ) {
        if (current()) setError('無法核對這份多筆行程的帳號與學校，請再提供一次。');
        return;
      }
      if (controller.signal.aborted && current()) {
        setError(
          shortcut?.kind === 'gap'
            ? '已取消空堂查詢。'
            : queryingPublicCampus
              ? '已取消公告與活動查詢。'
              : platformTimetable
              ? '已取消查詢。'
              : queryingPublicCourses
                ? '已取消公開課程查詢。'
                : '已停止本機回答。',
        );
        return;
      }
      if (current()) {
        if (nativeAssistant) for (const task of reply.nativeReply?.tasks ?? []) changeNativeTask(nativeAssistant, task);
        if (reply.calendarTask) calendarRecovery.updateTask(reply.calendarTask);
        if (reply.calendarBatch) calendarRecovery.updateBatch(reply.calendarBatch);
        const read = reply.courseworkRead;
        const changed =
          read?.result.kind === 'assignments' && duringRead?.get(read.result.workspace.id);
        // The message really reached a model and was answered: what it says about the person may be
        // noted on this phone (learning on, never a sensitive category), with a receipt to undo it.
        const learner = latestPerception.current;
        const learned =
          askedDeviceKey && latestDeviceKey.current === askedDeviceKey && learner &&
          agentLearnsFromTurn(reply, devicePort, question)
            ? learner.learn(question)
            : [];
        const agentReply =
          reply.agentReply ??
          (learned.length
            ? agentDeviceReplyData({ links: [], suggestions: [], basis: '', saved: learned })
            : undefined);
        setMessages((previous) => [
          ...previous.map((message) => {
            let nextMessage = message;
            if (reply.calendarTask)
              nextMessage = {
                ...nextMessage,
                ...(message.calendarTask?.proposal.mutationId ===
                reply.calendarTask.proposal.mutationId
                  ? { calendarTask: reply.calendarTask }
                  : {}),
                ...(message.calendarBatch
                  ? {
                      calendarBatch: updateAssistantCalendarBatchTask(
                        message.calendarBatch,
                        reply.calendarTask,
                      ),
                    }
                  : {}),
              };
            if (reply.calendarBatch)
              nextMessage = {
                ...nextMessage,
                ...(message.calendarTask
                  ? {
                      calendarTask: calendarTaskFromBatch(
                        message.calendarTask,
                        reply.calendarBatch,
                      ),
                    }
                  : {}),
                ...(nextMessage.calendarBatch
                  ? {
                      calendarBatch: mergeCalendarBatchEvidence(
                        nextMessage.calendarBatch,
                        reply.calendarBatch,
                      ),
                    }
                  : {}),
              };
            return nextMessage;
          }),
          asked,
          {
            role: 'assistant',
            content: reply.content,
            requiresService: reply.hasActions,
            source: reply.source,
            tool: reply.tool,
            route: reply.route,
            serviceSelection: reply.serviceSelection,
            academicRead: reply.academicRead,
            classCalendarEvent: reply.classCalendarEvent,
            calendarTask: reply.calendarTask,
            calendarBatch: reply.calendarBatch,
            plan: reply.plan,
            localReads: reply.localReads,
            assignmentRead: reply.assignmentRead,
            savedClassRead: reply.savedClassRead,
            classGapRead: reply.classGapRead,
            courseworkRead: read && changed ? { ...read, changedAssignmentId: changed } : read,
            courseworkList: reply.courseworkList,
            courseworkStudy: reply.courseworkStudy,
            announcementRead: reply.announcementRead,
            publicCourseRead: reply.publicCourseRead,
            publicCampusRead: reply.publicCampusRead,
            nativeReply: reply.nativeReply,
            nativeAssignmentDraft: reply.nativeAssignmentDraft,
            libraryDirectory: reply.libraryDirectory,
            proposals: reply.proposals,
            ...(agentReply ? { agentReply } : {}),
          },
        ]);
        answered = true;
        setActiveShortcut(null);
      }
    } catch (failure) {
      if (current()) {
        if (shortcut?.kind === 'gap') {
          setError(
            controller.signal.aborted ? '已取消空堂查詢。' : '暫時無法讀取手機課表，請再試一次。',
          );
        } else if (queryingPublicCampus) {
          setError(controller.signal.aborted ? '已取消公告與活動查詢。' : '這次無法完成公告與活動查詢，請再試一次。');
        } else if (platformTimetable) {
          setError(
            controller.signal.aborted ? '已取消查詢。' : nativeAssistant ? nativeAssistantError(failure) : '暫時無法取得這次查詢，可以再試一次。',
          );
        } else if (failure instanceof OnDeviceAssistantError) {
          if (failure.code === 'model-required') {
            setError('手機尚未下載本機模型，請先安裝免費模型。訊息已保留，未改用雲端。');
          } else if (failure.code === 'native-unavailable') {
            setError(
              '目前 App 沒有本地推論引擎。請使用包含 llama.rn 的 iOS／Android 原生版本，Expo Go 不支援。',
            );
          } else if (failure.code === 'model-busy') {
            setError('本機模型正在執行其他任務或安裝中；這次問題已保留，請稍後再送出。');
          } else if (failure.code === 'cancelled') {
            setError(queryingPublicCourses ? '已取消公開課程查詢。' : '已停止本機回答。');
          } else if (failure.code === 'session-changed') {
            setError('帳號或學校已變更，這次回覆已捨棄。');
          } else {
            setError('手機模型無法產生回答，請到模型管理頁確認模型是否已啟用。');
          }
        } else {
          setError(
            queryingPublicCourses
              ? '公開課程暫時無法查詢，請確認網路後重試。問題已保留。'
              : mode === 'device'
                ? '本機模型暫時無法回覆。請檢查本地模型，內容沒有傳送到雲端。'
                : '校園即時查詢失敗，問題已保留。請確認登入與網路狀態。',
          );
        }
      }
    } finally {
      changesDuringRead.current = null;
      if (inFlight.current === controller) inFlight.current = null;
      lock.current = false;
      if (current()) {
        if (answered) nativeFailedAttempt.current = false;
        else if (nativeAssistant && !parseAssistantExecutionFollowup(question)) nativeFailedAttempt.current = true;
        if (!answered && !shortcut) {
          // Errors, cancellations and scope-validation failures all preserve the original question.
          if (draftRef.current.trim()) setRecoverableQuestion(question);
          else {
            draftRef.current = question;
            setDraft(question);
          }
        }
        setPendingQuestion('');
        setBusy(false);
      }
    }
  };
  const openAnnouncement = (
    item: CampusSenseSnapshot['announcements']['items'][number],
    checkedAt: string,
  ) => {
    if (!current() || lock.current || syncLock.current || !item.source) return;
    const verified = validCampusSenseSnapshot(latestSense.current, { uid, schoolId });
    if (verified?.checkedAt !== checkedAt || verified.announcements.status !== 'available') return;
    const source = verified.announcements.items.find(
      (row) =>
        row.source?.kind === item.source?.kind &&
        row.source?.id === item.source?.id &&
        row.title === item.title,
    )?.source;
    if (source) openServiceRoute('公告詳情', { id: source.id, sourceKind: source.kind, schoolId });
  };
  const scrollToEntry = (event: LayoutChangeEvent) => {
    latestTop.current = event.nativeEvent.layout.y;
    if (!nearLatest.current) {
      setShowJumpToLatest(true);
      return;
    }
    // The scroll animates past older content; that is not the reader leaving the latest reply.
    autoScrollUntil.current = Date.now() + (reducedMotion ? 0 : AUTO_SCROLL_MS);
    chatScroll.current?.scrollTo({
      y: Math.max(0, event.nativeEvent.layout.y - 8),
      animated: !reducedMotion,
    });
  };
  const jumpToLatest = () => {
    nearLatest.current = true;
    setShowJumpToLatest(false);
    autoScrollUntil.current = Date.now() + (reducedMotion ? 0 : AUTO_SCROLL_MS);
    chatScroll.current?.scrollToEnd({ animated: !reducedMotion });
  };
  const onChatScrollPosition = (atBottom: boolean, position?: { offsetY: number }) => {
    // Reading the newest entry from its start is being at the latest reply, even when a long
    // reply continues below the screen; only scrolling back above it offers the way back.
    const atLatest =
      atBottom ||
      (latestTop.current !== null &&
        position !== undefined &&
        position.offsetY >= latestTop.current - 24);
    if (!atLatest && Date.now() < autoScrollUntil.current) return;
    nearLatest.current = atLatest;
    setShowJumpToLatest(!atLatest);
  };
  const revealReply = (index: number, event: LayoutChangeEvent) => {
    if (index !== messages.length - 1 || lastRevealed.current === index || panel !== 'chat') return;
    lastRevealed.current = index;
    scrollToEntry(event);
  };
  const openPlanRoute = (route: CampusPlanRoute) => {
    if (!canStartPlanAction()) return;
    if (platformTimetable) {
      if (route === '/timetable') openServiceRoute('PersonalTimetable');
      else if (route === '/classroom') openServiceRoute('NuniWorkspace', { tab: 'courses' });
      return;
    }
    const destination = resolveVerifiedServiceRoute(route);
    if (destination) openServiceRoute(destination.route, destination.params);
  };
  const savedPlanTools = canSavePlans ? (
    <SavedCampusPlansPanel
      key={openedSavedPlan?.request ?? 'saved-plans'}
      initialExpandedId={openedSavedPlan?.id}
      plans={savedPlans.plans}
      loading={savedPlans.loading}
      busy={busy || syncBusy || calendarBusy || savedPlans.busy}
      error={savedPlans.error}
      onRetry={() => {
        if (canStartPlanAction()) savedPlans.retry();
      }}
      onDelete={(id) => {
        if (canStartPlanAction()) void savedPlans.remove(id);
      }}
      onToggleStep={(id, stepId, done) => {
        if (canStartPlanAction()) void savedPlans.toggle(id, stepId, done);
      }}
      onReplan={(saved) => {
        if (current()) void briefPlan(saved.question, saved.id);
      }}
      onOpenRoute={openPlanRoute}
    />
  ) : null;
  // Campus mode sends the conversation to the cloud, so switching to it asks for consent once.
  const modeChoices = !platformTimetable ? (
    <AssistantBlock title="選擇處理方式">
      <EntryGroup>
        <EntryRow
          name="使用本機模式"
          icon="phone-portrait-outline"
          selected={mode === 'device'}
          disabled={busy || syncBusy || calendarBusy}
          accessibilityHint="在這支手機上整理回答，不連線到雲端"
          onPress={() => {
            if (!canStartPlanAction()) return;
            setConfirmCampusMode(false);
            changeMode('device');
          }}
        />
        <EntryRow
          name="查詢校園即時資訊"
          icon="globe-outline"
          selected={mode === 'campus'}
          disabled={busy || syncBusy || calendarBusy}
          accessibilityHint="需要網路與學校帳號；不會自動送出申請或付款"
          onPress={() => {
            if (!canStartPlanAction()) return;
            if (mode !== 'campus') setConfirmCampusMode(true);
          }}
        />
      </EntryGroup>
      {confirmCampusMode ? (
        <View style={{ gap: 12 }}>
          {/* Consent is asked at the mode change, rather than as standing page copy. */}
          <Text style={{ ...kitType.label, color: theme.colors.text }}>
            對話中的問題與查詢所需的校園資料會送到雲端處理。
          </Text>
          <AIButton
            label="同意並使用校園模式"
            disabled={busy || syncBusy || calendarBusy}
            onPress={() => {
              if (canStartPlanAction()) {
                setConfirmCampusMode(false);
                changeMode('campus');
              }
            }}
          />
          <AIButton label="保留本機模式" variant="ghost" onPress={() => setConfirmCampusMode(false)} />
        </View>
      ) : null}
      {mode === 'device' && !deviceStatus?.ready ? (
        <View style={{ gap: 8 }}>
          <Text
            accessibilityLiveRegion="polite"
            style={{ ...kitType.small, color: theme.colors.textSecondary }}
          >
            {deviceStatus?.reason || '正在檢查本機模型…'}
          </Text>
          <AIButton
            label="重新檢查模型狀態"
            variant="ghost"
            disabled={busy || syncBusy}
            onPress={() => setDeviceCheck((value) => value + 1)}
          />
        </View>
      ) : null}
    </AssistantBlock>
  ) : null;
  const accountTools =
    uid && typeof navigation?.navigate === 'function' ? (
      <AssistantBlock title="設定">
        <EntryGroup>
          <EntryRow
            name="代辦授權"
            icon="shield-checkmark-outline"
            disabled={busy || syncBusy || calendarBusy}
            onPress={() => {
              if (canStartPlanAction()) openServiceRoute('AssistantPermissions');
            }}
          />
          <EntryRow
            name="持續留意"
            icon="notifications-outline"
            disabled={busy || syncBusy || calendarBusy}
            onPress={() => {
              if (canStartPlanAction()) openServiceRoute('AssistantAwareness');
            }}
          />
          <EntryRow
            name="記憶"
            icon="bookmark-outline"
            disabled={busy || syncBusy || calendarBusy}
            onPress={() => {
              if (canStartPlanAction()) openServiceRoute('AssistantMemory');
            }}
          />
          <EntryRow
            name="nuni 注意到"
            icon="eye-outline"
            disabled={busy || syncBusy}
            onPress={openAgentSettings}
          />
        </EntryGroup>
      </AssistantBlock>
    ) : null;
  const campusTools = platformTimetable ? (
    savedPlanTools
  ) : (
    <>
      {savedPlanTools}
      {accountTools}
      {modeChoices}
      <LegacyAssignmentReminders
        key={`${uid}:${schoolId}`}
        uid={uid}
        schoolId={schoolId}
        snapshot={sense}
        isCurrent={current}
      />
      {/* CampusSenseDashboard 暫留：它是助理首頁的同步／簡報入口（「同步我的校園資料」「今日重點」
          「未來七天」），不是獨立的開發畫面；要下導覽需先重做同步入口，本版本先保留。 */}
      {mode === 'device' ? (
        <CampusSenseDashboard
          snapshot={currentSense}
          expired={Boolean(sense)}
          authenticated={Boolean(uid)}
          busy={busy}
          syncBusy={syncBusy}
          progress={syncProgress}
          error={senseError}
          onCancelSync={() => {
            if (!current() || !syncLock.current) return;
            inFlight.current?.abort();
            cancelledSync();
          }}
          assignmentContext={{ userId: uid, schoolId, isCurrent: current, navigation }}
          onOpenAnnouncement={
            navigation?.navigate && currentSense
              ? (item) => openAnnouncement(item, currentSense.checkedAt)
              : undefined
          }
          onOpenAnnouncements={
            navigation?.navigate
              ? () => {
                  if (current() && !lock.current && !syncLock.current) openServiceRoute('公告總覽');
                }
              : undefined
          }
          onSync={() => void syncCampus()}
          onBrief={() => void briefPlan(TODAY_BRIEF)}
          onWeekBrief={() => void briefPlan(WEEK_BRIEF)}
          onClear={() => {
            setSense(null);
            setSenseError('');
            setActiveShortcut(null);
            setError('');
          }}
        />
      ) : null}
      {publicServices?.services.courses ? (
      <AssistantBlock>
          <View style={{ gap: 8 }}>
            <AIButton
              label={`開啟${publicServices.services.courses.label}`}
              variant="ghost"
              onPress={() => {
                void Linking.openURL(publicServices.services.courses.url).catch(() => {
                  if (current()) setLinkError('無法開啟校方課程查詢頁，請稍後再試。');
                });
              }}
            />
            {linkError ? (
              <Text accessibilityRole="alert" style={{ color: aiTokens.danger }}>
                {linkError}
              </Text>
            ) : null}
          </View>
      </AssistantBlock>
      ) : null}
    </>
  );
  // What the composer's action does right now. Only device answers can be stopped.
  const stopLabel =
    calendarBusy || (updatingReminder && busy) || !(busy && mode === 'device')
      ? null
      : syncBusy
        ? '取消這次同步'
        : platformTimetable && activeShortcut?.kind === 'brief'
          ? '取消這次規劃'
          : activeShortcut?.kind === 'plan-study-batch'
            ? '取消整體準備安排'
            : activeShortcut?.kind === 'plan-study'
              ? '取消準備時間查詢'
              : queryingQueue
                ? '取消待批作業查詢'
                : queryingWork
                  ? '取消作業查詢'
                  : queryingGaps
                    ? '取消空堂查詢'
                    : queryingPublicCourses
                      ? '取消公開課程查詢'
                      : queryingPublicCampus
                        ? '取消公告與活動查詢'
                      : nativeAssistant && cloudConsent
                        ? '取消雲端查詢'
                      : '停止本機回答';
  // The short verb shown on the composer control; the full label stays its spoken name.
  const stopVerb = stopLabel?.startsWith('取消') ? '取消' : '停止';
  const waitingLabel = calendarBusy
    ? '核對行程中…'
    : updatingReminder && busy
      ? '處理提醒中…'
      : busy && !stopLabel
        ? '正在查詢…'
        : null;
  const retrying = !!error && !activeShortcut;
  const canSend = !busy && !syncBusy && !calendarBusy && !!draft.trim();
  // Asked once on arrival; a question that cannot be sent stays in the field.
  const pendingAutoSend = useRef(initialSend === true);
  useEffect(() => {
    if (!pendingAutoSend.current || !canSend) return;
    pendingAutoSend.current = false;
    void send();
    // `send` reads this render's state; only readiness decides when to ask.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canSend]);
  const pendingTitle = updatingReminder
    ? '正在處理作業提醒…'
    : platformTimetable && activeShortcut?.kind === 'brief'
      ? '正在整理學習計畫…'
      : activeShortcut?.kind === 'plan-study-batch'
        ? '正在核對作業並安排整體準備時間…'
        : activeShortcut?.kind === 'plan-study'
          ? '正在核對計畫中的作業…'
          : queryingQueue
            ? '正在核對授課權限與待批作業…'
            : queryingWork
              ? '正在核對課程與作業…'
              : syncBusy
                ? '正在同步校園資料…'
                : queryingGaps
                  ? '正在查手機課表的空堂…'
                  : queryingPublicCampus
                    ? '正在查詢公告與活動…'
                  : mode === 'device'
                    ? '手機正在整理回答…'
                    : '正在查詢校園資料…';
  // Empty conversation. Each group keeps the conditions it had as a separate block.
  const quietConversation = messages.length === 0 && !draft.trim() && !busy;
  const offersCalendarExamples =
    !workContext && !!(uid || platformTimetable) && quietConversation && !calendarBusy;
  const offersClassChecks =
    !workContext &&
    panel === 'chat' &&
    !!(uid || platformTimetable) &&
    mode === 'device' &&
    quietConversation &&
    !calendarBusy &&
    !error;
  const offersTimetable = !!platformTimetable && !workContext && quietConversation && !error;
  const offersQuestions = !platformTimetable && canAsk && quietConversation && !error;
  const showsStarter =
    offersCalendarExamples || offersClassChecks || offersTimetable || offersQuestions;
  const starterList = (upcoming: boolean): Starter[] => {
    const list: Starter[] = [];
    if (offersClassChecks) {
      for (const question of upcoming
        ? ([NEXT_CLASS, CURRENT_CLASS] as const)
        : ([CURRENT_CLASS, NEXT_CLASS] as const)) {
        list.push({
          label: question === CURRENT_CLASS ? '現在有課嗎？' : '查下一堂課',
          group: 'timetable',
          onPress: () => void send({ kind: 'class', question }),
        });
      }
    }
    if (offersQuestions && mode === 'campus') {
      for (const question of ['這週有哪些校園活動？', '最近有哪些校園公告？']) {
        list.push({ label: question, group: 'ask', onPress: () => editDraft(question) });
      }
    }
    if (offersQuestions && mode === 'device') {
      list.push({
        label: '查看所有功能',
        group: 'ask',
        onPress: () => void send({ kind: 'services', question: '你能做什麼？' }),
      });
      for (const question of [
        '請依手機儲存的課表整理學習安排',
        ...(currentSense ? ['我還有哪些作業待交？'] : []),
        '幫我把期末報告拆成可以完成的步驟',
      ]) {
        list.push({ label: question, group: 'ask', onPress: () => editDraft(question) });
      }
    }
    if (offersClassChecks && schoolId) {
      list.push({
        label: '查今日空堂',
        group: 'timetable',
        disabled: syncBusy,
        onPress: () => void send({ kind: 'gap', question: TODAY_GAPS }),
      });
    }
    if (offersTimetable) {
      list.push({
        label: '查看完整課表',
        group: 'timetable',
        onPress: () => {
          if (current()) openServiceRoute('PersonalTimetable');
        },
      });
      list.push({
        label: '匯入課表',
        group: 'timetable',
        onPress: () => {
          if (current()) openServiceRoute('PersonalImport', { kind: 'timetable' });
        },
      });
    }
    if (offersClassChecks && (uid || platformTimetable)) {
      list.push({
        label: '整理今日重點',
        group: 'plan',
        disabled: busy || syncBusy || calendarBusy,
        onPress: () => void briefPlan(TODAY_BRIEF),
      });
      list.push({
        label: '規劃未來七天',
        group: 'plan',
        disabled: busy || syncBusy || calendarBusy,
        onPress: () => void briefPlan(WEEK_BRIEF),
      });
    }
    if (offersClassChecks && uid) {
      const synced = currentSense?.announcements.status === 'available';
      list.push({
        label: synced ? '查今日公告' : '同步並查今日公告',
        group: 'plan',
        onPress: () =>
          void (synced && currentSense
            ? send({
                kind: 'selection',
                question: TODAY_ANNOUNCEMENTS,
                checkedAt: currentSense.checkedAt,
              })
            : briefPlan(TODAY_ANNOUNCEMENTS)),
      });
    }
    if (offersCalendarExamples) {
      list.push({
        label: '查今天有沒有行程撞課',
        group: 'calendar',
        onPress: () => editDraft(TODAY_CONFLICT_QUESTION),
      });
      list.push({
        label: '查未來七天的行程撞課',
        group: 'calendar',
        onPress: () => editDraft(UPCOMING_CONFLICT_QUESTION),
      });
      list.push({
        label: '填寫行程範例',
        group: 'calendar',
        onPress: () => editDraft('幫我明天 19:00 到 20:00 安排英文讀書'),
      });
      list.push({
        label: '填寫多筆行程範例',
        group: 'calendar',
        onPress: () =>
          editDraft(
            '幫我安排以下行程：\n明天 19:00 到 20:00 英文讀書\n後天 18:00 到 19:00 資料庫複習',
          ),
      });
    }
    if (offersTimetable) {
      list.push({
        label: '查看所有功能',
        group: 'ask',
        onPress: () => void send({ kind: 'services', question: '你能做什麼？' }),
      });
    }
    return list;
  };
  // M19 任務紀錄 lives in the school shell's assistant stack only.
  const taskLogEntry =
    !platformTimetable && !workContext && uid && typeof navigation?.navigate === 'function' ? (
      <EntryRow
        key="task-log"
        name="最近的任務"
        icon="time-outline"
        disabled={busy || syncBusy || calendarBusy}
        onPress={() => {
          if (current()) safeNavigate(navigation, 'AssistantTaskLog');
        }}
      />
    ) : null;
  // Recovered operations and saved plans wait behind one row instead of standing lists.
  const recoveredTasks = calendarRecovery.tasks.filter(
    (task) =>
      !batchOperationIds.has(task.proposal.mutationId) &&
      !messages.some(
        (message) => message.calendarTask?.proposal.mutationId === task.proposal.mutationId,
      ),
  );
  const recoveredBatches = calendarRecovery.batches.filter(
    (batch) =>
      !workContext && !messages.some((message) => message.calendarBatch?.plan.id === batch.plan.id),
  );
  const hasRecovered = recoveredTasks.length > 0 || recoveredBatches.length > 0;
  const hasSavedPlans = canSavePlans && savedPlans.plans.length > 0;
  const showResumeRow = (hasRecovered && !resumeOpen) || (!hasRecovered && hasSavedPlans);
  const renderStarters = (upcoming: boolean) => (
    <StarterSuggestions
      starters={starterList(upcoming)}
      more={moreStarters}
      extra={taskLogEntry}
      onToggleMore={() => {
        animateNext();
        setMoreStarters((value) => !value);
      }}
    />
  );
  return (
    <AssistantConversationLayout
      title="問 nuni"
      panel={panel}
      onSelect={selectPanel}
      locked={busy || syncBusy || calendarBusy}
      chatScroll={chatScroll}
      onChatScrollPosition={onChatScrollPosition}
      onBack={() => {
        inFlight.current?.abort();
        navigation?.goBack?.();
      }}
      tools={campusTools}
      toolsLabel={platformTimetable ? '已儲存計畫' : '助理工具'}
      floating={
        showJumpToLatest ? (
          <FadeIn>
            <ActionPressable
              accessibilityRole="button"
              accessibilityLabel="回到最新回覆"
              onPress={jumpToLatest}
              style={({ pressed }) => ({
                minHeight: 44,
                flexDirection: 'row',
                alignItems: 'center',
                gap: 6,
                paddingHorizontal: 16,
                borderRadius: theme.radius.full,
                borderWidth: StyleSheet.hairlineWidth,
                borderColor: aiTokens.border,
                backgroundColor: pressed ? aiTokens.panel : aiTokens.surface,
                ...continuousCorners,
                ...assistantShadow('raised'),
              })}
            >
              <Ionicons name="arrow-down" size={16} color={aiTokens.text} />
              <Text style={{ color: aiTokens.text, fontSize: 14, fontWeight: '600' }}>
                回到最新回覆
              </Text>
            </ActionPressable>
          </FadeIn>
        ) : null
      }
      composer={
        canAsk ? (
          <View style={{ paddingHorizontal: 16, paddingTop: 8, paddingBottom: 8, backgroundColor: aiTokens.bg }}>
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'flex-end',
                gap: 8,
                paddingVertical: 8,
                paddingLeft: 16,
                paddingRight: 8,
                ...assistantCardStyle(26),
              }}
            >
              <TextInput
                ref={composerInput}
                accessibilityLabel="詢問校園助理"
                value={draft}
                maxLength={platformTimetable ? 10000 : 1600}
                multiline
                editable={!studyBusy && !calendarBusy}
                onChangeText={editDraft}
                placeholder={messages.length ? '接著想做什麼？' : '想處理的事'}
                placeholderTextColor={theme.colors.muted}
                style={{
                  ...kitType.label,
                  flex: 1,
                  fontSize: 17,
                  lineHeight: 24,
                  fontWeight: '400',
                  // Grows to about five lines, then scrolls.
                  minHeight: 44,
                  maxHeight: 140,
                  paddingTop: 10,
                  paddingBottom: 10,
                  paddingHorizontal: 0,
                  color: theme.colors.text,
                  textAlignVertical: 'top',
                }}
              />
              <View style={{ justifyContent: 'flex-end' }}>
                {/* Attachments and voice input are not available in the app yet, so no dead controls. */}
                {stopLabel ? (
                  // While a device answer runs, the action becomes stop, named for what it stops.
                  <ActionButton
                    label={stopVerb}
                    accessibilityLabel={stopLabel}
                    variant="secondary"
                    icon="stop"
                    fullWidth={false}
                    style={{ minWidth: 96 }}
                    onPress={() => inFlight.current?.abort()}
                  />
                ) : waitingLabel ? (
                  // Nothing to stop here: a still, disabled 送出 that reports it is busy.
                  <View
                    accessible
                    accessibilityRole="button"
                    accessibilityLabel={waitingLabel}
                    accessibilityState={{ disabled: true, busy: true }}
                    style={{
                      minWidth: 72,
                      height: 44,
                      paddingHorizontal: 16,
                      borderRadius: 22,
                      alignItems: 'center',
                      justifyContent: 'center',
                      backgroundColor: theme.colors.disabledBg,
                    }}
                  >
                    <Text style={{ ...kitType.label, color: theme.colors.disabledText }}>送出</Text>
                  </View>
                ) : (
                  // Primary 52 「送出」 text button. send() plays the commit haptic itself.
                  <ActionPressable
                    accessibilityRole="button"
                    accessibilityLabel={retrying ? '重試查詢' : '送出問題'}
                    accessibilityState={{ disabled: !canSend }}
                    disabled={!canSend}
                    onPress={() => void send()}
                    style={({ pressed }) => ({
                      minWidth: 72,
                      height: 44,
                      paddingHorizontal: 16,
                      borderRadius: 22,
                      flexDirection: 'row',
                      gap: 4,
                      alignItems: 'center',
                      justifyContent: 'center',
                      backgroundColor: !canSend
                        ? theme.colors.disabledBg
                        : pressed
                          ? theme.colors.accentHover
                          : theme.colors.accent,
                    })}
                  >
                    <Ionicons
                      name={retrying ? 'refresh' : 'arrow-up'}
                      size={18}
                      color={canSend ? theme.colors.onAccent : theme.colors.disabledText}
                      accessible={false}
                    />
                    <Text
                      style={{
                        ...kitType.label,
                        color: canSend ? theme.colors.onAccent : theme.colors.disabledText,
                      }}
                    >
                      {retrying ? '重試' : '送出'}
                    </Text>
                  </ActionPressable>
                )}
              </View>
            </View>
          </View>
        ) : null
      }
    >
      {initialDraftBlocked && !draft.trim() && !messages.length ? (
        <AssistantBlock title="請重新帶入問題">
          <AIButton
            label="重新探索用法"
            variant="ghost"
            onPress={() => safeNavigate(navigation, 'Explore')}
          />
        </AssistantBlock>
      ) : null}
      {platformTimetable ? (
        <AssistantWorkContextPicker
          profileId={taskProfile}
          disabled={profileLocked}
          profiles={workChoices.profiles}
          status={workChoices.status}
          onOpen={workChoices.onOpen}
          onChange={selectProfile}
          onExample={editDraft}
          showExamples={!messages.length && !draft.trim() && !profileLocked}
        />
      ) : null}
      {nativeAssistant ? <NativeAssistantControls client={nativeAssistant} consent={cloudConsent}
        disabled={busy || syncBusy || calendarBusy}
        onOpenPermissions={() => { if (canStartPlanAction()) openServiceRoute('AssistantPermissions'); }}
        onConsent={value => { if (current() && latestNativeClient.current === nativeAssistant) setCloudConsent(value); }} /> : null}
      {nativeAssistant && nativeRecovery.length ? <AssistantBlock title="先前操作">
        <NativeAssistantReply client={nativeAssistant} recovered={nativeRecovery} disabled={busy || syncBusy || calendarBusy}
          navigation={navigation} onBusy={value => changeNativeBusy(nativeAssistant, value)}
          onTaskChange={task => changeNativeTask(nativeAssistant, task)} />
      </AssistantBlock> : null}
      {nativeRecoveryError ? <AssistantBlock><Text accessibilityRole="alert" style={{ color: aiTokens.danger }}>{nativeRecoveryError}</Text></AssistantBlock> : null}
      {showResumeRow ? (
        <View style={{ marginHorizontal: 16, marginBottom: 8 }}>
          <EntryRow
            name="接續上次的任務"
            icon="time-outline"
            disabled={busy || syncBusy || calendarBusy || savedPlans.busy}
            accessibilityHint={hasRecovered ? '顯示找回的行程操作' : '開啟已儲存計畫'}
            onPress={() => {
              if (hasRecovered) {
                animateNext();
                setResumeOpen(true);
              } else selectPanel('tools');
            }}
          />
        </View>
      ) : null}
      {!uid && mode === 'campus' && (
        <View style={{ marginHorizontal: 16, marginBottom: 8 }}>
          <StatePanel
            kind="unavailable"
            title="校園即時查詢需要登入"
            primaryAction={{ label: '使用本機模式', onPress: () => changeMode('device') }}
          />
        </View>
      )}
      <AssistantCalendarRecovery
        tasks={resumeOpen ? recoveredTasks : []}
        // The journal read blocks new sends, so its loading state stays visible.
        loading={calendarRecovery.loading}
        error={calendarRecovery.error}
        context={calendarContext}
        navigation={navigation}
        disabled={busy || syncBusy || calendarBusy}
        onRetry={() => {
          if (!busy && !syncBusy && !calendarBusy && current()) void calendarRecovery.reload();
        }}
        onChange={changeCalendarTask}
      />
      <AssistantCalendarBatchRecovery
        batches={resumeOpen ? recoveredBatches : []}
        error={calendarRecovery.batchError}
        context={calendarContext}
        navigation={navigation}
        disabled={busy || syncBusy || calendarBusy}
        sourceChecks={courseworkBatchChecks}
        onRetry={() => {
          if (!busy && !syncBusy && !calendarBusy && current()) void calendarRecovery.reload();
        }}
        onChange={changeCalendarBatch}
      />
      {!workContext && deviceFits && messages.length === 0 && !busy && !calendarBusy && !draft.trim() ? (
        <View style={{ marginHorizontal: 16, marginBottom: 8 }}>
          <AgentNoticedCard
            placement="assistant"
            visible={panel === 'chat'}
            nav={isSchoolNavigationReady() ? 'school' : 'public'}
            onOpenSettings={openAgentSettings}
            onOpenHref={openAgentHref}
            onAsk={(question) => {
              // Only fills the composer: the person still chooses whether to send it.
              if (lock.current || studyLock.current || calendarBusy || !current()) return false;
              editDraft(question);
              return true;
            }}
          />
        </View>
      ) : null}
      {showsStarter ? (
        <AssistantBlock divider={false}>
          {offersClassChecks ? (
            <AssistantClassNowHint
              uid={uid}
              schoolId={schoolId}
              platformTimetable={platformTimetable}
            >
              {(upcoming) => renderStarters(upcoming)}
            </AssistantClassNowHint>
          ) : (
            renderStarters(false)
          )}
        </AssistantBlock>
      ) : null}
      {messages.map((message, index) =>
        message.role === 'user' ? (
          <UserBubble key={index} content={message.content} />
        ) : message.classGapRead ? (
          <ReplyEntrance key={index} onLayout={(event) => revealReply(index, event)}>
            <ClassGapReplyCard
              query={message.classGapRead}
              content={message.content}
              latest={index === messages.length - 1}
              busy={busy || syncBusy || calendarBusy}
              onAsk={(question) => void send({ kind: 'gap', question })}
              onOpenTimetable={
                navigation?.navigate
                  ? () => {
                      if (current()) openServiceRoute('PersonalTimetable');
                    }
                  : undefined
              }
            />
          </ReplyEntrance>
        ) : (
          <ReplyEntrance key={index} onLayout={(event) => revealReply(index, event)}>
            <AssistantBlock
              divider={false}
              mark
              unframed={!!message.publicCampusRead}
              title={
                message.tool === 'native-v2'
                  ? undefined
                  : message.tool === 'agent-device'
                  ? 'nuni 注意到'
                  : message.courseworkStudy
                  ? '作業準備行程'
                  : message.calendarBatch
                    ? '多筆個人行程'
                    : message.tool === 'calendar-action'
                      ? '個人行程'
                      : message.tool === 'teaching-review-queue'
                        ? '授課作業待批概況'
                        : message.tool === 'class-calendar'
                          ? '今天的課表與行程'
                          : message.tool === 'saved-academics'
                            ? '成績與學分紀錄'
                            : message.serviceSelection
                              ? '功能入口'
                              : message.courseworkRead
                                ? courseworkReplyTitle(message.courseworkRead)
                                : message.courseworkList
                                  ? '待交作業'
                                  : message.libraryDirectory
                                    ? '圖書館服務'
                                    : message.tool === 'public-course-catalog'
                                      ? '公開開課查詢'
                                      : message.tool === 'public-campus'
                                        ? undefined
                                      : message.tool === 'school-directory'
                                        ? '學校聯絡資訊'
                                        : message.announcementRead
                                          ? '校園公告'
                                          : message.savedClassRead
                                            ? savedClassReplyTitle(message.savedClassRead)
                                            : message.localReads?.length
                                              ? '手機工具查詢'
                                              : message.plan
                                                ? '校園行動計畫'
                                                : !workContext && message.tool
                                                  ? '手機離線工具'
                                                  : undefined
              }
            >
              {message.nativeReply && nativeAssistant ? (
                <NativeAssistantReply reply={message.nativeReply} client={nativeAssistant}
                  disabled={busy || syncBusy || calendarBusy} navigation={navigation}
                  onBusy={value => changeNativeBusy(nativeAssistant, value)}
                  onTaskChange={task => changeNativeTask(nativeAssistant, task)} />
              ) : message.nativeAssignmentDraft && nativeAssistant ? (
                <NativeAssignmentComposer draft={message.nativeAssignmentDraft} client={nativeAssistant}
                  disabled={busy || syncBusy || calendarBusy}
                  onBusy={value => changeNativeBusy(nativeAssistant, value)}
                  onDismiss={(body, selector) => {
                    if (!current() || latestNativeClient.current !== nativeAssistant || !nativeAssistant.isCurrent()) return;
                    const text = `幫我繳交${selector ? `作業「${selector}」` : '這份作業'}${body ? `，內容：${body}` : ''}`;
                    draftRef.current = text; setDraft(text);
                    setMessages(previous => previous.filter((_, at) => at !== index));
                  }}
                  onReply={reply => {
                    if (!current() || latestNativeClient.current !== nativeAssistant || !nativeAssistant.isCurrent()) return;
                    setMessages(previous => previous.map((item, at) => at === index
                      ? { ...item, content: reply.answer, nativeReply: reply, nativeAssignmentDraft: undefined } : item));
                  }} />
              ) : message.libraryDirectory ? (
                <View style={{ gap: 8 }}>
                  <Text selectable style={{ color: aiTokens.text, fontSize: 16, lineHeight: 26 }}>
                    {message.content}
                  </Text>
                  <OfficialLibraryReply
                    directory={message.libraryDirectory}
                    disabled={busy || syncBusy}
                    isCurrent={current}
                  />
                </View>
              ) : message.publicCampusRead ? (
                <AssistantPublicCampusReply read={message.publicCampusRead} disabled={busy || syncBusy}
                  onOpenEvents={canNavigateToMobileService(navigation, '活動總覽') ? () => {
                    if (!current() || lock.current || syncLock.current || message.publicCampusRead?.schoolId !== schoolId ||
                        !canNavigateToMobileService(navigation, '活動總覽')) return;
                    openServiceRoute('活動總覽', { schoolId });
                  } : undefined}
                  canOpen={(item) => canNavigateToMobileService(navigation,
                    item.source === 'school-announcement' ? '公告詳情' : '活動詳情')}
                  onOpen={navigation?.navigate ? (item) => {
                    const read = message.publicCampusRead;
                    if (!current() || lock.current || syncLock.current || !read || read.schoolId !== schoolId ||
                        item.schoolId !== schoolId || !read.sections.some(section => section.items.includes(item))) return;
                    const route = item.source === 'school-announcement' ? '公告詳情' : '活動詳情';
                    if (!canNavigateToMobileService(navigation, route)) return;
                    openServiceRoute(route, { id: item.id, schoolId,
                      ...(item.source === 'school-announcement' ? { sourceKind: item.source } : { source: item.source }) });
                  } : undefined}
                />
              ) : message.publicCourseRead ? (
                <PublicCourseAssistantReply
                  read={message.publicCourseRead}
                  content={message.content}
                  disabled={busy || syncBusy}
                  onOpenCatalog={
                    canNavigateToMobileService(navigation, 'CourseCatalog')
                      ? () => {
                          const read = message.publicCourseRead;
                          if (!current() || lock.current || syncLock.current || !read ||
                              !canNavigateToMobileService(navigation, 'CourseCatalog')) return;
                          openServiceRoute('CourseCatalog', {
                            publicSchoolId: read.schoolId,
                            filter: { keyword: read.query, ...read.filters },
                            autoSearch: true,
                          });
                        }
                      : undefined
                  }
                />
              ) : platformTimetable && message.courseworkRead && message.courseworkStudy ? (
                <View style={{ gap: 10 }}>
                  <Text style={{ color: aiTokens.text, fontSize: 16, lineHeight: 24 }}>
                    {message.content}
                  </Text>
                  <NuniCourseworkStudyAction
                    read={message.courseworkRead}
                    assignmentIds={message.courseworkStudy.assignmentIds}
                    initialTime={message.courseworkStudy.time}
                    suggestTime={message.courseworkStudy.suggestTime}
                    suggestDate={message.courseworkStudy.suggestDate}
                    context={calendarContext}
                    requests={courseworkRequests}
                    task={message.calendarTask}
                    sourceCheckedAt={message.courseworkStudyCheckedAt}
                    latest={index === messages.length - 1}
                    disabled={busy || syncBusy || calendarBusy}
                    onBusyChange={(value) => {
                      studyLock.current = value;
                      if (current()) setStudyBusy(value);
                    }}
                    onRefresh={() =>
                      void send({ kind: 'coursework', question: '重新查詢這門課的作業' })
                    }
                    onOpenAssignment={(workspaceId, assignmentId) => {
                      if (current())
                        openServiceRoute('NuniWorkspace', {
                          tab: 'courses',
                          workspaceId,
                          assignmentId,
                          assistantAccountId: platformTimetable.accountId,
                        });
                    }}
                    onRecheckOperations={() => {
                      if (!busy && !syncBusy && !studyLock.current && !calendarBusy && current()) {
                        // An explicit recheck shows the recovered records it reads.
                        setResumeOpen(true);
                        void calendarRecovery.reload();
                      }
                    }}
                    onTask={(task, sourceCheckedAt, assignmentId) => {
                      if (
                        !current() ||
                        task.proposal.owner !== timetableOwner ||
                        task.proposal.schoolId !== schoolId
                      )
                        return;
                      changeCalendarTask(task);
                      setMessages((previous) =>
                        previous.map((entry, entryIndex) =>
                          entryIndex === index
                            ? {
                                ...entry,
                                calendarTask: task,
                                courseworkStudyCheckedAt: sourceCheckedAt,
                                ...(entry.courseworkStudy &&
                                  assignmentId && {
                                    courseworkStudy: {
                                      ...entry.courseworkStudy,
                                      assignmentIds: [assignmentId],
                                    },
                                  }),
                              }
                            : entry,
                        ),
                      );
                    }}
                  />
                </View>
              ) : platformTimetable && message.courseworkRead ? (
                <NuniCourseworkReply
                  read={message.courseworkRead}
                  latest={index === messages.length - 1}
                  busy={busy || syncBusy || calendarBusy}
                  onSelect={(choice, label) =>
                    void send({ kind: 'coursework', choice, question: label })
                  }
                  onAsk={(question) => void send({ kind: 'coursework', question })}
                  onRetry={() => void send({ kind: 'coursework', question: CLASS_WORK })}
                  onCheckClass={() =>
                    void send({
                      kind: 'class',
                      question: message.courseworkRead?.anchor.currentAt
                        ? CURRENT_CLASS
                        : NEXT_CLASS,
                    })
                  }
                  onLink={() =>
                    current() && openServiceRoute('PersonalImport', { kind: 'timetable' })
                  }
                  onOpen={(workspaceId, assignmentId) => {
                    if (
                      !current() ||
                      !openServiceRoute('NuniWorkspace', {
                        tab: 'courses',
                        workspaceId,
                        assignmentId,
                        assistantAccountId: platformTimetable.accountId,
                      })
                    )
                      return;
                    setMessages((previous) => {
                      const entry = previous[index];
                      const read = entry?.courseworkRead;
                      if (read?.result.kind !== 'assignments') return previous;
                      if (index === previous.length - 1)
                        return [
                          ...previous.slice(0, index),
                          {
                            ...entry,
                            courseworkRead: { ...read, openedAssignmentId: assignmentId },
                          },
                        ];
                      const resumed = resumeOpenedCoursework(previous, read, assignmentId);
                      const item = read.result.assignments.find((row) => row.id === assignmentId);
                      if (!item || !resumed) return previous;
                      return [
                        ...previous,
                        { role: 'user', content: `查看作業：${item.title}` },
                        {
                          role: 'assistant',
                          source: 'device',
                          tool: 'saved-timetable',
                          content: resumed.view?.message ?? '請重新核對這份作業。',
                          courseworkRead: resumed,
                        },
                      ];
                    });
                  }}
                />
              ) : message.savedClassRead ? (
                <SavedClassReplyCard
                  classes={message.savedClassRead.classes}
                  updatedAt={message.savedClassRead.updatedAt}
                  focus={message.savedClassRead.focus}
                  currentAt={message.savedClassRead.currentAt}
                  disabled={busy || syncBusy || !navigation?.navigate}
                  onOpen={(item) => {
                    const read = message.savedClassRead;
                    if (
                      !current() ||
                      !read ||
                      read.uid !== uid ||
                      read.schoolId !== schoolId ||
                      (platformTimetable && read.owner !== timetableOwner)
                    )
                      return;
                    openServiceRoute('PersonalTimetable', {
                      schoolId,
                      courseId: item.courseId,
                      date: item.date,
                      term: item.term,
                      startAt: Date.parse(`${item.date}T${item.startTime}:00+08:00`),
                      reminderScope: JSON.stringify({ owner: timetableOwner, schoolId }),
                    });
                  }}
                />
              ) : message.announcementRead ? (
                <View style={{ gap: 10 }}>
                  <Text selectable style={{ color: aiTokens.text, fontSize: 16, lineHeight: 26 }}>
                    {message.announcementRead.summary}
                  </Text>
                  <CampusAnnouncementRows
                    items={message.announcementRead.items}
                    disabled={busy || syncBusy}
                    onOpenAnnouncement={
                      navigation?.navigate &&
                      currentSense &&
                      message.announcementRead.userId === uid &&
                      message.announcementRead.schoolId === schoolId &&
                      message.announcementRead.checkedAt === currentSense.checkedAt
                        ? (item) => openAnnouncement(item, currentSense.checkedAt)
                        : undefined
                    }
                  />
                </View>
              ) : message.localReads?.length ? (
                <CampusLocalReadResults
                  results={message.localReads}
                  disabled={busy || syncBusy}
                  onOpenRoute={(route) => {
                    if (!current()) return;
                    const destination = resolveVerifiedServiceRoute(route);
                    if (current() && destination) openServiceRoute(destination.route, destination.params);
                  }}
                />
              ) : (
                <Text
                  selectable
                  style={{ color: aiTokens.text, fontSize: 17, lineHeight: 26 }}
                  // A reply about an application or payment never submits it; say so to screen readers.
                  accessibilityHint={
                    message.requiresService && !message.proposals?.length
                      ? '尚未送出任何申請或交易，請到對應服務確認辦理'
                      : undefined
                  }
                >
                  {message.plan ? message.plan.overview : message.content}
                </Text>
              )}
                            {message.agentReply ? (() => {
                const saved = message.agentReply.saved.filter((memory) => !forgottenMemories.has(memory.id));
                const learner = perception;
                return (
                  <AgentDeviceReply
                    reply={{
                      ...message.agentReply,
                      saved,
                      links: message.agentReply.links.filter((link) => agentLinkOpens(link.href)),
                    }}
                    undone={saved.length < message.agentReply.saved.length}
                    disabled={busy || syncBusy || calendarBusy}
                    onOpenHref={openAgentHref}
                    onSuggest={
                      index === messages.length - 1
                        ? (phrase) => {
                            const route = devicePort?.route(phrase);
                            if (route && (route.kind === 'instruction' || mode === 'device'))
                              void send({ kind: 'suggestion', question: phrase });
                            else editDraft(phrase);
                          }
                        : undefined
                    }
                    onUndo={
                      learner && deviceKey && saved.length
                        ? () => {
                            if (!current() || latestDeviceKey.current !== deviceKey) return;
                            learner.forget(saved.map((memory) => memory.id));
                            setForgottenMemories(
                              (previous) => new Set([...previous, ...saved.map((memory) => memory.id)]),
                            );
                          }
                        : undefined
                    }
                  />
                );
              })() : null}
{message.serviceSelection ? (
                <AssistantServiceReply
                  selection={message.serviceSelection}
                  audience={platformTimetable ? 'platform' : uid ? 'campus' : 'guest'}
                  schoolId={schoolId}
                  navigation={navigation}
                  disabled={busy || syncBusy}
                  isCurrent={current}
                />
              ) : null}
              {message.calendarTask ? (
                <ConfirmationSurface
                  resolved={message.calendarTask.state === 'verified' ? 'done' : null}
                >
                  <AssistantCalendarAction
                    task={message.calendarTask}
                    context={calendarContext}
                    navigation={navigation}
                    disabled={busy || syncBusy || calendarBusy}
                    onChange={(next) =>
                      changeCalendarTask(next, message.calendarTask!.proposal.mutationId)
                    }
                  />
                </ConfirmationSurface>
              ) : null}
              {message.calendarBatch ? (
                <ConfirmationSurface>
                  <AssistantCalendarBatchAction
                    batch={message.calendarBatch}
                    context={calendarContext}
                    sourceChecks={courseworkBatchChecks}
                    navigation={navigation}
                    disabled={busy || syncBusy || calendarBusy}
                    onChange={(next) => changeCalendarBatch(next, message.calendarBatch!.plan.id)}
                  />
                </ConfirmationSurface>
              ) : null}
              {platformTimetable &&
              index === messages.length - 1 &&
              !!message.savedClassRead?.classes.length ? (
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 8 }}>
                  <AIButton
                    label="查這堂課的作業"
                    variant="ghost"
                    disabled={busy}
                    onPress={() => void send({ kind: 'coursework', question: CLASS_WORK })}
                  />
                  {message.savedClassRead.focus !== 'room' && (
                    <AIButton
                      label="在哪間教室？"
                      variant="ghost"
                      disabled={busy}
                      onPress={() => void send({ kind: 'class', question: CLASS_ROOM })}
                    />
                  )}
                  {message.savedClassRead.focus !== 'time' && (
                    <AIButton
                      label="幾點下課？"
                      variant="ghost"
                      disabled={busy}
                      onPress={() => void send({ kind: 'class', question: CLASS_END })}
                    />
                  )}
                </View>
              ) : null}
              {index === messages.length - 1 && message.assignmentRead && currentSense && (
                <AssignmentReplyActions
                  read={message.assignmentRead}
                  snapshot={currentSense}
                  context={{ userId: uid, schoolId, isCurrent: current, navigation }}
                  disabled={busy || syncBusy}
                  onAsk={(question) =>
                    void send({ kind: 'selection', question, checkedAt: currentSense.checkedAt })
                  }
                />
              )}
              {message.plan ? (
                <>
                  {message.planComparison ? (
                    <CampusPlanComparisonCard
                      comparison={message.planComparison}
                      disabled={busy || syncBusy || calendarBusy || savedPlans.busy}
                      onOpenOriginal={
                        message.originalPlanId &&
                        savedPlans.plans.some((saved) => saved.id === message.originalPlanId)
                          ? () => {
                              if (!canStartPlanAction() || !message.originalPlanId) return;
                              setOpenedSavedPlan((previous) => ({
                                id: message.originalPlanId!,
                                request: (previous?.request ?? 0) + 1,
                              }));
                              setPanel('tools');
                            }
                          : undefined
                      }
                    />
                  ) : null}
                  <CampusEvidencePlanCard
                    plan={message.plan}
                    disabled={busy || syncBusy || calendarBusy}
                    navigation={navigation}
                    reminderContext={
                      platformTimetable
                        ? undefined
                        : {
                            userId: uid,
                            schoolId,
                            snapshot: currentSense,
                            isCurrent: current,
                          }
                    }
                    renderAssignmentAction={
                      platformTimetable && courseworkRequests
                        ? (assignment) => (
                            <View style={{ gap: 8 }}>
                              <NuniPlanAssignmentOpenButton
                                assignment={assignment}
                                context={{
                                  accountId: platformTimetable.accountId,
                                  schoolId,
                                  isCurrent: current,
                                  ...courseworkRequests,
                                  readTarget: readNuniPlanAssignmentTarget,
                                  readQuizTarget: readNuniPlanQuizTarget,
                                }}
                                navigation={navigation}
                                disabled={busy || syncBusy || calendarBusy}
                              />
                              {assignment.kind !== 'quiz' &&
                              assignment.nuniSource &&
                              assignment.nuniSource.accountId === platformTimetable.accountId &&
                              assignment.nuniSource.schoolId === schoolId ? (
                                <AIButton
                                  label={`安排「${assignment.title}」的準備時間`}
                                  variant="ghost"
                                  size="sm"
                                  disabled={busy || syncBusy || calendarBusy}
                                  onPress={() =>
                                    void startPlanStudy(
                                      assignment.nuniSource!,
                                      `為「${assignment.title}」找 30 分鐘準備時間`,
                                    )
                                  }
                                />
                              ) : null}
                            </View>
                          )
                        : undefined
                    }
                    onOpenRoute={openPlanRoute}
                  />
                  {platformTimetable && courseworkRequests ? (
                    <NuniPlanStudyBatchPicker
                      plan={message.plan}
                      accountId={platformTimetable.accountId}
                      schoolId={schoolId}
                      disabled={busy || syncBusy || calendarBusy}
                      onPrepare={(sources) => void startPlanStudyBatch(sources)}
                    />
                  ) : null}
                  {canSavePlans && messages[index - 1]?.role === 'user' ? (
                    <View style={{ marginTop: 14, gap: 8 }}>
                      {savedPlans.plans.some(
                        (saved) =>
                          saved.question === messages[index - 1].content.trim() &&
                          saved.plan.checkedAt === message.plan?.checkedAt &&
                          saved.plan.content === message.plan.content,
                      ) ? (
                        <>
                          <Text
                            accessibilityLiveRegion="polite"
                            style={{ color: aiTokens.success, fontSize: 13 }}
                          >
                            計畫已儲存
                          </Text>
                          <AIButton
                            label="查看已儲存計畫"
                            variant="ghost"
                            disabled={busy || syncBusy || calendarBusy || savedPlans.busy}
                            onPress={() => selectPanel('tools')}
                          />
                        </>
                      ) : (
                        <AIButton
                          label={savedPlans.busy ? '正在儲存計畫…' : '儲存這份計畫'}
                          variant="ghost"
                          disabled={
                            busy ||
                            syncBusy ||
                            calendarBusy ||
                            savedPlans.loading ||
                            savedPlans.busy
                          }
                          onPress={() => {
                            if (canStartPlanAction() && message.plan)
                              void savedPlans.save(messages[index - 1].content, message.plan);
                          }}
                        />
                      )}
                      {savedPlans.error ? (
                        <View style={{ gap: 6 }}>
                          <Text accessibilityRole="alert" style={{ color: aiTokens.danger }}>
                            {savedPlans.error}
                          </Text>
                          <AIButton
                            label="重新載入計畫"
                            variant="ghost"
                            disabled={
                              busy ||
                              syncBusy ||
                              calendarBusy ||
                              savedPlans.busy ||
                              savedPlans.loading
                            }
                            onPress={() => {
                              if (canStartPlanAction()) savedPlans.retry();
                            }}
                          />
                        </View>
                      ) : null}
                    </View>
                  ) : null}
                </>
              ) : null}
              {message.source === 'campus' &&
                index === messages.length - 1 &&
                message.proposals?.map((proposal, proposalIndex) => (
                  <CampusAgentActionReview
                    key={proposal.agentRunId + ':' + proposal.toolName + ':' + proposalIndex}
                    proposal={proposal}
                    userId={uid}
                    schoolId={schoolId}
                    isCurrent={current}
                    onOpenService={
                      typeof navigation?.navigate === 'function'
                        ? () => openServiceRoute(SERVICE_AFTER_WRITE[proposal.toolName])
                        : undefined
                    }
                    onOpenSettings={
                      typeof navigation?.navigate === 'function'
                        ? () => openServiceRoute('AssistantPermissions')
                        : undefined
                    }
                  />
                ))}
              {message.classCalendarEvent && navigation?.navigate && (
                <AIButton
                  label={`查看行程「${message.classCalendarEvent.title}」`}
                  disabled={busy || syncBusy}
                  onPress={() => {
                    const event = message.classCalendarEvent;
                    if (
                      !current() ||
                      !event ||
                      event.owner !== timetableOwner ||
                      event.schoolId !== schoolId
                    )
                      return;
                    safeNavigate(navigation, 'PersonalCalendar', {
                      eventId: event.eventId,
                      eventScope: JSON.stringify({ owner: event.owner, schoolId }),
                    });
                  }}
                />
              )}
              {message.tool === 'agent-device' ? null : message.tool === 'saved-academics' && message.academicRead ? (
                <ReplySource>來源是這台手機的個人匯入紀錄，沒有重新查詢校方成績。</ReplySource>
              ) : (
                !platformTimetable &&
                message.source === 'device' &&
                message.tool !== 'school-directory' &&
                message.tool !== 'public-course-catalog' &&
                message.tool !== 'public-campus' &&
                !message.savedClassRead &&
                !message.serviceSelection &&
                message.tool !== 'calendar-action' &&
                message.tool !== 'class-calendar' && (
                  <ReplySource>
                    {message.tool === 'local-agent'
                      ? '手機模型理解需求 · 本機工具核對資料 · 僅執行唯讀查詢'
                      : message.tool === 'campus-plan'
                        ? '手機端多步驟規劃 · 資料來源與期限已標示 · 未執行任何寫入'
                        : message.tool === 'campus-snapshot'
                          ? '手機規則計算 · 先前主動同步的授權摘要（非即時結果）'
                          : message.tool
                            ? '本機規則／已保存資料 · 未進行雲端推論或即時校園查詢'
                            : '手機模型生成 · 未進行校園網路查詢，重要資訊請到正式服務確認'}
                  </ReplySource>
                )
              )}
              {message.serviceSelection ||
              message.tool === 'calendar-action' ||
              message.tool === 'agent-device' ? null : platformTimetable &&
                message.route === '/timetable/import' ? (
                <AIButton
                  label="匯入課表"
                  disabled={busy}
                  onPress={() =>
                    current() && openServiceRoute('PersonalImport', { kind: 'timetable' })
                  }
                />
              ) : (!message.savedClassRead || !message.savedClassRead.classes.length) &&
                !message.plan &&
                !message.localReads?.length &&
                message.route &&
                (!platformTimetable || message.route === '/timetable') &&
                resolveVerifiedServiceRoute(message.route) ? (
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 12 }}>
                  {message.savedClassRead?.currentAt && index === messages.length - 1 && (
                    <AIButton
                      label="查下一堂課"
                      disabled={busy || syncBusy}
                      onPress={() => void send({ kind: 'class', question: NEXT_CLASS })}
                    />
                  )}
                  <AIButton
                    label={'開啟' + (resolveVerifiedServiceRoute(message.route)?.label ?? '')}
                    variant="ghost"
                    disabled={busy || syncBusy}
                    onPress={() => {
                      const destination = resolveVerifiedServiceRoute(message.route);
                      if (current() && destination) openServiceRoute(destination.route, destination.params);
                    }}
                  />
                </View>
              ) : !platformTimetable &&
                message.tool !== 'public-course-catalog' &&
                !message.savedClassRead &&
                !message.plan &&
                !message.localReads?.length &&
                index > 0 ? (
                <View style={{ marginTop: 12, gap: 8 }}>
                  {getMobileQuickActions(
                    messages[index - 1]?.role === 'user' ? messages[index - 1].content : '',
                  )
                    .slice(0, 3)
                    .map((action) => (
                      <AIButton
                        key={action.destination}
                        label={'查看' + action.label}
                        variant="ghost"
                        disabled={busy || syncBusy}
                        onPress={() => openServiceRoute(action.route, action.params)}
                      />
                    ))}
                </View>
              ) : null}
              {message.proposals?.length && index < messages.length - 1 ? (
                <Text style={{ color: aiTokens.muted, lineHeight: 22, marginTop: 12 }}>
                  這是先前的任務建議。若要確認執行狀態，請到對應服務頁面核對。
                </Text>
              ) : null}
            </AssistantBlock>
          </ReplyEntrance>
        ),
      )}
      {busy && (
        <View onLayout={scrollToEntry}>
          {(activeShortcut?.question ?? pendingQuestion) ? (
            <UserBubble entrance content={activeShortcut?.question ?? pendingQuestion} />
          ) : null}
          <AssistantBlock divider={false} mark>
            <FadeIn style={{ flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 24 }}>
              <AssistantPendingDots color={aiTokens.ai} />
              <Text
                accessibilityLiveRegion="polite"
                style={{ flex: 1, color: aiTokens.textSecondary, fontSize: 15, lineHeight: 22 }}
              >
                {pendingTitle}
              </Text>
            </FadeIn>
            {syncBusy ? (
              <Text
                accessibilityLiveRegion="polite"
                style={{
                  color: aiTokens.textSecondary,
                  lineHeight: 21,
                  fontVariant: ['tabular-nums'],
                }}
              >
                {syncProgress?.total != null
                  ? `已核對 ${syncProgress.loaded} / ${syncProgress.total} 筆作業`
                  : '正在核對校園資料的讀取權限…'}
              </Text>
            ) : null}
            {/* After a long wait, say it is still working and how to leave. The control is in the
                composer, so the line uses the same verb it shows (停止 or 取消). */}
            {longWait ? (
              <Text
                accessibilityLiveRegion="polite"
                style={{ color: aiTokens.muted, fontSize: 13, lineHeight: 20 }}
              >
                {stopLabel ? `仍在整理，可${stopVerb}` : '仍在整理，請稍候'}
              </Text>
            ) : null}
          </AssistantBlock>
        </View>
      )}
      {mode === 'device' && senseError ? (
        <Text
          accessibilityRole="alert"
          style={{ marginHorizontal: 16, color: aiTokens.textSecondary }}
        >
          {senseError}
        </Text>
      ) : null}
      {canAsk && quickActions.length > 0 && typeof navigation?.navigate === 'function' ? (
        <View
          style={{
            marginHorizontal: 16,
            gap: 10,
            paddingTop: 12,
            borderTopWidth: StyleSheet.hairlineWidth,
            borderTopColor: aiTokens.border,
          }}
        >
          <Text style={{ color: aiTokens.text, fontWeight: '700' }}>也可以直接使用對應服務</Text>
          {quickActions.map((action) => (
            <AIButton
              key={action.destination}
              label={'前往' + action.label}
              variant="ghost"
              disabled={busy || syncBusy}
              onPress={() => {
                if (!current()) return;
                openServiceRoute(action.route, action.params);
              }}
            />
          ))}
        </View>
      ) : null}
      {recoverableQuestion && recoverableQuestion !== draft && !busy ? (
        <View
          style={{
            marginHorizontal: 16,
            paddingLeft: 12,
            borderLeftWidth: 2,
            borderLeftColor: aiTokens.ai,
            gap: 8,
          }}
        >
          <Text selectable style={{ color: aiTokens.text, lineHeight: 21 }}>
            {recoverableQuestion}
          </Text>
          <AIButton
            label="切換到保留的問題"
            variant="ghost"
            size="sm"
            onPress={recoverQuestion}
            disabled={busy || syncBusy || calendarBusy || studyBusy}
          />
        </View>
      ) : null}
      {error ? (
        <View onLayout={scrollToEntry} style={{ marginHorizontal: 16, paddingVertical: 8 }}>
          <StatePanel
            kind="error"
            title={error}
            primaryAction={
              activeShortcut &&
              (activeShortcut.kind !== 'selection' ||
                activeShortcut.checkedAt === currentSense?.checkedAt) &&
              !(busy || syncBusy || calendarBusy)
                ? {
                    label:
                      activeShortcut.kind !== 'brief'
                        ? `重試「${activeShortcut.question}」`
                        : activeShortcut.question === TODAY_ANNOUNCEMENTS
                          ? '重新查今日公告'
                          : activeShortcut.question === TODAY_BRIEF
                            ? '重新整理今日重點'
                            : activeShortcut.question === WEEK_BRIEF
                              ? '重新規劃未來七天'
                              : '重試這次規劃',
                    onPress: () =>
                      void (activeShortcut.kind === 'brief'
                        ? briefPlan(activeShortcut.question, activeShortcut.savedPlanId)
                        : activeShortcut.kind === 'plan-study'
                          ? startPlanStudy(activeShortcut.source, activeShortcut.question)
                          : activeShortcut.kind === 'plan-study-batch'
                            ? startPlanStudyBatch(activeShortcut.sources, activeShortcut.question)
                            : send(activeShortcut)),
                  }
                : undefined
            }
          />
        </View>
      ) : null}
    </AssistantConversationLayout>
  );
}
