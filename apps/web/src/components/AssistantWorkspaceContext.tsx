'use client';

import { createContext, useContext, useLayoutEffect, useRef, type Dispatch, type SetStateAction } from 'react';
import type { AssistantWorkContext } from '@campus/shared/src/assistantRoleWorkflows';

export type AssistantWorkspaceEntryRequest = {
  prompt: string;
  workContext?: AssistantWorkContext;
  schoolId?: string | null;
};
/** An explicit course/group link belongs to its existing scoped reader. */
export function acceptsAssistantWorkspaceRoute(search: { get(key: string): string | null } | null | undefined) {
  return !search?.get('courseId') && !search?.get('groupId');
}
type EntryResult = { ok: true } | { ok: false; message: string };
export type AssistantConversationOpenResult = EntryResult;
export type AssistantConversationOpenHandler = (conversationKey: string) => AssistantConversationOpenResult;
export const ASSISTANT_CONVERSATION_UNAVAILABLE =
  '原對話已不在這個分頁，通知中的回覆摘要仍可查看。';
export const AssistantConversationHandoffContext = createContext<{
  register: (handler: AssistantConversationOpenHandler) => () => void;
} | null>(null);

/** Only the currently mounted account/campus engine can resume one of its conversations. */
export function useAssistantConversationHandoff(handler: AssistantConversationOpenHandler) {
  const handoff = useContext(AssistantConversationHandoffContext);
  const latest = useRef(handler);
  useLayoutEffect(() => { latest.current = handler; });
  useLayoutEffect(() => {
    if (!handoff) return;
    return handoff.register((conversationKey) => latest.current(conversationKey));
  }, [handoff]);
}

export type AssistantWorkspaceEntryHandler = (entry: AssistantWorkspaceEntryRequest) => EntryResult;
export const AssistantWorkspaceHandoffContext = createContext<{
  register: (handler: AssistantWorkspaceEntryHandler) => () => void;
} | null>(null);

/** Only the mounted workspace engine receives an explicit entry. The handler
 * checks its own pending operations before changing a question or task profile. */
export function useAssistantWorkspaceHandoff(enabled: boolean, handler: AssistantWorkspaceEntryHandler) {
  const handoff = useContext(AssistantWorkspaceHandoffContext);
  const latest = useRef(handler);
  useLayoutEffect(() => { latest.current = handler; });
  useLayoutEffect(() => {
    if (!enabled || !handoff) return;
    return handoff.register((entry) => latest.current(entry));
  }, [enabled, handoff]);
}

export interface AssistantWorkspace {
  open: boolean;
  hasStarted: boolean;
  attentionCount?: number;
  paused: boolean;
  draft: string;
  setDraft: Dispatch<SetStateAction<string>>;
  /**
   * `toType`: the person opens it to type (for example with a draft already written), so the
   * typing field gets focus even when there are noticed items to read.
   */
  openWorkspace(options?: {
    workContext?: AssistantWorkContext;
    toType?: boolean;
    /** The draft was submitted where it was typed: send it once the conversation can take it. */
    send?: boolean;
    /** A question was already handed on (a visitor's is answered from public data). */
    asked?: boolean;
  }): void;
  /** Explicit entry only; never sends a request or silently replaces a draft. */
  requestEntry(entry: AssistantWorkspaceEntryRequest): boolean;
  /** Resume an exact in-memory conversation without replacing an unrelated draft or operation. */
  openConversation?: AssistantConversationOpenHandler;
  minimize(restoreFocus?: boolean): void;
  scopeKey: string;
  /** Identity without route/campus; null only while initial identity is unknown.
   * A retained identity remains observable during a paused refresh. */
  identityKey: string | null;
  /** Presentation only. Both surfaces use the same mounted conversation. */
  presentation?: 'workspace' | 'inline' | 'companion';
  /** No account is signed in: questions are answered from public campus data. */
  guest?: boolean;
  /** Today supplies a place under its own composer, so a question asked there is
   * answered there instead of in a panel over the page. */
  registerInlineHost?: (host: HTMLDivElement | null) => void;
}

/** A page supplies a destination for the provider's existing portal container.
 * The page never owns or recreates the conversation. */
export const AssistantWorkspacePageHostContext = createContext<
  ((host: HTMLDivElement | null) => void) | null
>(null);

export const ASSISTANT_WORKSPACE_ID = 'campus-assistant-workspace';
export const AssistantWorkspaceContext = createContext<AssistantWorkspace | null>(null);

export function useOptionalAssistantWorkspace(): AssistantWorkspace | null {
  return useContext(AssistantWorkspaceContext);
}
