'use client';

import { createContext, useContext } from 'react';
import type { AgentAskReply } from '@campus/shared/src/agentAsk';
import type { AgentInsightAction, AgentInsightRecord } from '@campus/shared/src/agentInsights';
import type { AgentMindMemory } from '@campus/shared/src/agentLearning';
import type { AgentBrief, AgentCoverageLine, AgentMindSettings, AgentMindState } from '@campus/shared/src/agentMind';
import type { AgentNotificationPermission } from '@/lib/agentPerception/notify';

/**
 * What the assistant has noticed on this device, and the ways to act on it.
 *
 * Everything here is read from, and saved to, this browser only. The value is
 * absent (`null`) wherever the provider is not mounted, so surfaces that can
 * live without it keep working unchanged.
 */
export type AgentPerceptionValue = {
  /** False until the first look for this account and campus has finished. */
  ready: boolean;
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
  /** The one thing worth interrupting for right now, or null. */
  nudge: AgentInsightRecord | null;
  coverage: AgentCoverageLine[];
  /** Whether this sentence is something the device can answer or carry out by itself. */
  canAnswer(question: string): boolean;
  /** Whether that answer rests on sources the device has actually read. */
  grounded(question: string): boolean;
  /** Answer or carry out; null when the sentence is not for the device. */
  ask(question: string): Promise<AgentAskReply | null>;
  /**
   * A sentence was said in a conversation, whoever answers it. A question the device left open
   * ("要什麼時候提醒你？") stays open only for a sentence that answers it, so a time said later,
   * about something else, is never taken for that answer.
   */
  heard(sentence: string): void;
  /** Pick up what a message says about the user. Returns what was newly remembered. */
  learn(message: string): AgentMindMemory[];
  act(action: Exclude<AgentInsightAction, { type: 'seen' }>): void;
  /** The user followed an insight's link. */
  open(id: string): void;
  markSeen(ids?: readonly string[]): void;
  forget(ids: readonly string[] | 'all'): void;
  unwatch(ids: readonly string[]): void;
  cancelReminders(ids: readonly string[]): void;
  updateSettings(patch: Partial<AgentMindSettings>): void;
  pause(until: number | null): void;
  /** A short description of the user's situation, for a model call they consented to. */
  situation(): string;
  refresh(): void;
  /** Forget everything gathered and taught on this device; settings stay. */
  erase(): void;
  dismissNudge(): void;
  notificationPermission: AgentNotificationPermission;
  /** Ask the browser for permission (needs a click) and turn system notifications on if granted. */
  requestSystemNotifications(): Promise<AgentNotificationPermission>;
};

export const AgentPerceptionContext = createContext<AgentPerceptionValue | null>(null);

/** Null where the assistant's attention layer is not mounted. */
export function useOptionalAgentPerception(): AgentPerceptionValue | null {
  return useContext(AgentPerceptionContext);
}
