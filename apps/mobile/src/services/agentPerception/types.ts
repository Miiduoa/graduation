import type { AgentAskIntent, AgentAskReply } from '@campus/shared/src/agentAsk';
import type { AgentInsightAction, AgentInsightRecord } from '@campus/shared/src/agentInsights';
import type { AgentMindMemory } from '@campus/shared/src/agentLearning';
import type { AgentBrief, AgentCoverageLine, AgentMindSettings, AgentMindState } from '@campus/shared/src/agentMind';
import type { AgentMindIdentity } from './identity';

/** The OS permission for system notifications, as expo-notifications reports it. */
export type AgentNotificationPermission = 'granted' | 'denied' | 'undetermined';

/**
 * What "nuni 注意到" has noticed on this phone, and the ways to act on it.
 *
 * Mirrors AgentPerceptionValue in apps/web/src/components/agentPerception/AgentPerceptionContext.tsx,
 * member for member and with the same meanings. Where the phone differs:
 * - `identity` is added: whose mind this is (the tap bridge checks a notification's scope with it).
 * - `refresh`, `erase` and `requestSystemNotifications` return promises: they read or clear device
 *   storage or ask the OS, which is asynchronous here. Every other decision (act, open, markSeen,
 *   forget, ...) is applied to the state in memory at once and saved through the store's write
 *   queue, so it stays synchronous as on the web.
 * - `notificationPermission` is the OS permission ('unsupported' does not occur on a phone), and
 *   `requestSystemNotifications` asks the OS and turns system notifications on when granted.
 * - Recording a visit is the engine's `visit`, called by the navigation listener; it is not here.
 *
 * The value is null wherever the provider is not mounted (useOptionalAgentPerception).
 */
export type AgentPerceptionValue = {
  /** False until the first look for this identity and campus has finished. */
  ready: boolean;
  /** Whose mind this is; null while the identity is unresolved (loading, signing out). */
  identity: AgentMindIdentity | null;
  state: AgentMindState | null;
  /** The clock of the last look; all wording on screen is relative to it. */
  now: number;
  /** The user's switch for the whole thing. */
  enabled: boolean;
  brief: AgentBrief | null;
  /** What currently deserves attention, most important first. */
  active: AgentInsightRecord[];
  /** How many of those the user has not looked at yet. */
  newCount: number;
  /** The unseen ones worth a badge: background notes ("fyi") wait until the user looks. */
  badgeCount: number;
  /** The one thing worth interrupting for right now inside the app, or null. */
  nudge: AgentInsightRecord | null;
  coverage: AgentCoverageLine[];
  /** Whether this sentence is something the phone can answer or carry out by itself. */
  canAnswer(question: string): boolean;
  /** Whether that answer rests on sources the phone has actually read. */
  grounded(question: string): boolean;
  /** Answer or carry out; null when the sentence is not for the phone. */
  ask(question: string): Promise<AgentAskReply | null>;
  /**
   * A sentence was said in a conversation, whoever answers it. A question the phone left open
   * ("要什麼時候提醒你？") stays open only for a sentence that answers it, so a time said later,
   * about something else, is never taken for that answer.
   */
  heard(sentence: string): void;
  /** Pick up what a message says about the user. Returns what was newly remembered. */
  learn(message: string): AgentMindMemory[];
  act(action: Exclude<AgentInsightAction, { type: 'seen' }>): void;
  /** The user followed an insight's link (or tapped its system notification). */
  open(id: string): void;
  markSeen(ids?: readonly string[]): void;
  forget(ids: readonly string[] | 'all'): void;
  unwatch(ids: readonly string[]): void;
  cancelReminders(ids: readonly string[]): void;
  updateSettings(patch: Partial<AgentMindSettings>): void;
  pause(until: number | null): void;
  /** A short description of the user's situation, for a model call they consented to; '' when none. */
  situation(): string;
  /** Look again now, network sources that are due included. Resolves once the pass is done. */
  refresh(): Promise<void>;
  /** Forget everything gathered and taught on this phone (settings stay), and its planned notifications. */
  erase(): Promise<void>;
  dismissNudge(): void;
  notificationPermission: AgentNotificationPermission;
  /** Ask the OS for permission and turn system notifications on if granted. Resolves with the answer. */
  requestSystemNotifications(): Promise<AgentNotificationPermission>;
};

/**
 * How a chat sentence relates to the phone (see chatRoute.ts):
 * 'instruction' is carried out on the phone before any data route reads the sentence;
 * 'read' is answered from what was noticed only when nothing more specific claims the sentence.
 */
export type AgentDeviceRoute = { kind: 'instruction' | 'read'; intent: AgentAskIntent['type'] } | null;

/**
 * What the campus assistant chat (features/campusAssistant.ts) is given of "nuni 注意到".
 * Built from the context value with agentDevicePort in chatRoute.ts; optional for the chat, which
 * behaves as before without it.
 */
export type AgentDevicePort = {
  /** The engine has loaded this identity's mind (the web's `ready`). */
  ready: boolean;
  /** The user's switch. Instructions are still carried out when off (e.g. 恢復), as on the web. */
  enabled: boolean;
  /** Learning from conversation is on (and consent for the situation line in a local model prompt). */
  learn: boolean;
  route(text: string): AgentDeviceRoute;
  /** Whether a read of this sentence rests on sources the phone has read (agentAskIsGrounded). */
  grounded(text: string): boolean;
  ask(text: string): Promise<AgentAskReply | null>;
  /** The chat was sent this sentence, whoever answers it: closes a question the phone left open unless it answers it. */
  heard(text: string): void;
  /** What the phone remembers about the user, as one line; null when nothing. */
  memoriesText(): string | null;
  /** Forget everything the phone remembers about the user. False when it remembered nothing. */
  forgetAll(): boolean;
  /**
   * Forget what the phone remembers that a 「忘記：…」 sentence names. The account it was said to goes by
   * the whole text, so the phone forgets the one note named: the only one that holds the words, or the
   * one whose whole text was said. `forgot` holds the texts forgotten; `unsure` the notes that merely
   * hold the words, which were left alone. Both are empty when the sentence is not a forget or nothing
   * on the phone matches.
   */
  forgetMatching(text: string): { forgot: string[]; unsure: string[] };
  /** buildAgentSituation for a local model prompt; null when there is none or learning is off. */
  situation(): string | null;
};
