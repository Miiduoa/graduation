import type { PublicCourseAssistantRead } from '@campus/shared/src/publicCourseAssistantClient';

export type V2Card = {
  tool: string;
  args: Record<string, unknown>;
  token: string;
  mutationId: string;
  schoolId: string;
  destination: string;
  /** Display policy only; the server's signed token retains source authority. */
  sourceBound?: 'food-pickup' | 'grading-queue';
  /** A read hint; only the server can authenticate the original coursework. */
  coursework?: boolean;
  /** Kept with recovery cards; never derived from model-generated arguments. */
  conversationId?: string;
};

export type V2Step = { name: string; status: string; summary: string };

export type V2Reply = {
  answer: string;
  steps: V2Step[];
  cards: V2Card[];
  simulation?: boolean;
  /** Verified reader output stays literal and out of later model history. */
  dataRead?: boolean;
  /** Fixed capability guidance; not a completed private-data read. */
  roleGuide?: import('@campus/shared/src/assistantRoleProfiles').AssistantRoleProfileId;
  /** A model-free, read-only briefing in the explicitly selected work context. */
  roleBriefing?: { version: 1; profileId: import('@campus/shared/src/assistantRoleProfiles').AssistantRoleProfileId; date: string };
  serviceIds?: readonly import('@campus/shared/src/assistantServices').AssistantServiceId[];
  local?: import('@/lib/assistantLocalActions').LocalAssistantResult;
  demo?: import('@/lib/accountDemoAssistant').AccountDemoAssistantAnswer;
  courseworkTargets?: import('@/lib/assistantCoursework').AssistantCourseworkTarget[];
  courseworkSelectionRequired?: true;
  /** Retired school-source display; original dispatched cards remain readable/cancellable. */
  courseworkInactive?: true;
  courseworkDate?: string;
  /** Exact public records offered for an explicit, independently re-read selection. */
  eventTargets?: import('@/lib/assistantCampusEvent').AssistantCampusEventTarget[];
  /** True for a source-bound preview; false for a discovery that still needs
   * an explicit source choice. A preview's single source is not a new list. */
  campusEventPreview?: boolean;
  /** Server-prepared task results; validate before rendering or linking. */
  taskPlan?: import('@campus/shared/src/assistantTaskPlan').AssistantTaskPlan;
  /** Scoped read continuation; never an action-card confirmation. */
  taskRetry?: import('@campus/shared/src/assistantTaskRetry').AssistantTaskRetry;
  /** Reviewed public catalogs; validate their envelope before rendering cards. */
  publicCourseResults?: import('@campus/shared/src/assistantPublicCourseResults').AssistantPublicCourseResult[];
  /** User-provided text remains local to the submission flow, never model history. */
  assignmentDraft?: {
    targets: import('@campus/shared/src/assistantAssignmentTargets').AssistantAssignmentTarget[];
    body: string; selector: string; partial: boolean;
  };
};

export type V2Turn = {
  question: string;
  reply: V2Reply;
  /** Local request provenance, never copied from a server reply. A fresh
   * discovery preview cannot expose an older activity list to later ordinals. */
  campusEventDiscovery?: true;
  /** Preserve the original conversation when retrying this turn's scoped reads. */
  conversationId?: string;
  taskProfile?: import('@campus/shared/src/assistantRoleProfiles').AssistantRoleProfileId;
  /** Local public lookup, outside the model conversation and signed action cards. */
  publicCourse?: { read?: PublicCourseAssistantRead };
  /** Answered or noted on this device from what the assistant noticed. Never
   * sent anywhere and never part of model history. */
  perception?: {
    links: { label: string; href: string }[];
    suggestions: string[];
    basis: string;
    /** What this turn wrote to the device's memory, so it can be taken back. */
    saved: { id: string; text: string }[];
    undone?: true;
  };
  /** A private, typed TronClass result never becomes cloud model history. */
  tronClass?: {
    result?: import('@/lib/tronClassAgentTypes').TronClassAgentReply;
    accessRequired?: boolean;
    sourceRevision?: string;
    unconnected?: boolean;
    inactive?: boolean;
    /** A TronClass supplement appended after the planner answered a multi-clause
     * request. It never replaces the planner turn as follow-up context. */
    compoundQuestion?: string;
  };
};

export type V2ActionState =
  | { status: 'executing' | 'checking' }
  | { status: 'unknown' | 'blocked' | 'conflict' | 'historical'; message: string }
  | { status: 'absent'; retryable: boolean; message: string }
  | { status: 'cancelled' | 'superseded' }
  | { status: 'handoff'; href: string; message: string }
  | {
      status: 'submitted';
      receipt: import('@campus/shared/src/assistantAssignmentSubmission').AssistantAssignmentSubmissionReceipt;
      verificationWarning?: string;
    }
  | {
      status: 'verified';
      receipt: import('@campus/shared/src/assistantExecution').AssistantCalendarReceipt;
      local: 'ready' | 'unavailable';
      localMessage?: string;
      verificationWarning?: string;
    };

export type V2ActionStates = Record<string, V2ActionState>;

export type DueItem = {
  title: string;
  course?: string;
  dueLabel: string;
};
