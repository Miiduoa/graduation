'use client';

import { useEffect, useId, useImperativeHandle, useLayoutEffect, useRef, type Ref } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import {
  getAssistantRoleWorkflow,
  TEACHING_REVIEW_PLAN_PROMPT,
  type AssistantWorkContext,
} from '@campus/shared/src/assistantRoleWorkflows';
import { ASSISTANT_ROLE_BRIEFING_PROMPT } from '@campus/shared/src/assistantRoleBriefing';
import { useCampusBrowseContext } from '@/lib/useCampusBrowseContext';
import { useNuniSession } from '@/features/nuni/Session';
import { isImeComposing, shouldSubmitOnEnter, useComposerEnterKey } from '@/lib/imeSafeEnter';
import {
  useTodayAssistantSignals,
  type TodayAssistantSignals,
} from '@/components/today/todayAssistantContext';
import { useAuth } from './AuthGuard';
import { CampusIcon } from './CampusIcon';
import { campusServiceHref, useCampusNavigationSearch } from '@/lib/campusNavigation';
import { GUIDE_STARTERS } from '@/features/guide/starters';
import { queueGuideQuestion } from '@/features/guide/session';
import type { AssistantWorkspace } from './AssistantWorkspaceContext';
import type { TodayAssistantHandle } from './TodayCampusEntry';
import styles from './TodayCampusEntry.module.css';

const GUEST_STARTERS = ['找圖書館', '查公車', '找校園活動'];

/**
 * Student starters that fit what Today already knows. They only prefill the
 * draft. Without signals (outside Today) the workflow's first three are used.
 */
export function studentStarters(
  suggestions: readonly string[],
  signals: TodayAssistantSignals | null,
): string[] {
  if (!signals) return suggestions.slice(0, 3);
  const { hour, hasClassAhead, hasWork } = signals;
  const wanted = [
    ASSISTANT_ROLE_BRIEFING_PROMPT,
    hasClassAhead ? '下一堂課在哪，幾點' : null,
    hasWork ? '這禮拜有什麼要交的' : null,
    hour !== null && hour >= 10 && hour < 14 ? '中午吃什麼' : null,
    hour !== null && hour >= 17 && hasWork ? '幫我排今晚寫作業' : null,
  ].filter((text): text is string => text !== null && suggestions.includes(text));
  for (const text of suggestions) {
    if (wanted.length >= 3) break;
    if (!wanted.includes(text)) wanted.push(text);
  }
  return wanted.slice(0, 4);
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

/** A greeting is presentation only. It is derived after hydration from the
 * campus clock, so server and client never disagree about the first render. */
export function homeGreeting(now: Date): string {
  const hour = Number(
    new Intl.DateTimeFormat('en-US', { hour: 'numeric', hourCycle: 'h23', timeZone: 'Asia/Taipei' })
      .format(now),
  );
  if (hour >= 5 && hour < 11) return '早安';
  if (hour >= 11 && hour < 18) return '午安';
  return '晚安';
}

/** The home composer is the same draft as the persistent workspace, never a second conversation. */
export function AssistantWorkspaceEntry({
  workspace,
  preferredWorkContext,
  ref,
  onOpenChange,
}: {
  workspace: AssistantWorkspace;
  preferredWorkContext?: AssistantWorkContext;
  ref?: Ref<TodayAssistantHandle>;
  onOpenChange?: (open: boolean) => void;
}) {
  const id = useId();
  const field = useRef<HTMLTextAreaElement>(null);
  const composing = useRef(false);
  const campus = useCampusBrowseContext();
  const search = useSearchParams();
  const campusSearch = useCampusNavigationSearch(search);
  const auth = useAuth();
  const nuni = useNuniSession();
  const signals = useTodayAssistantSignals();
  const personal = Boolean(auth.user || nuni.session) && campus.status === 'ready';
  const workflow = getAssistantRoleWorkflow(preferredWorkContext);
  const placeholder =
    personal && workflow.id === 'teacher'
      ? TEACHING_REVIEW_PLAN_PROMPT
      : personal && workflow.id !== 'student'
        ? workflow.placeholder
        : '問 nuni…';
  // A visitor's starters each have a real answer from public campus data.
  const suggestions = workspace.guest
    ? GUIDE_STARTERS
    : !personal
      ? GUEST_STARTERS
      : workflow.id === 'student'
        ? studentStarters(workflow.suggestions, signals)
        : workflow.suggestions.slice(0, 3);
  const open = () => {
    if (workspace.paused) return;
    // A visitor's question is answered right away from public campus data.
    // A signed-in draft is only carried into the assistant, never sent here.
    if (workspace.guest && workspace.draft.trim()) {
      queueGuideQuestion(workspace.draft);
      workspace.setDraft('');
    }
    // A draft already written means the person came to type it, not to read what was noticed.
    workspace.openWorkspace({ workContext: preferredWorkContext,
      ...(workspace.draft.trim() ? { toType: true } : {}) });
  };
  // Enter (or the send button) is an explicit send gesture. The conversation
  // still applies its own consent and readiness checks before anything leaves.
  const submit = () => {
    if (workspace.paused) return;
    // A visitor's question goes to the public-data guide, never to the account assistant.
    if (!workspace.guest && workspace.submitDraft && workspace.draft.trim()) workspace.submitDraft({ workContext: preferredWorkContext });
    else open();
  };
  useImperativeHandle(ref, () => ({ openAssistant: open }));
  useEffect(() => {
    onOpenChange?.(workspace.open);
  }, [onOpenChange, workspace.open]);

  // '/' focuses the composer from anywhere on Today, except while typing.
  const canFocus = !workspace.paused && !workspace.open;
  useEffect(() => {
    if (!canFocus) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== '/' || event.defaultPrevented) return;
      if (event.ctrlKey || event.metaKey || event.altKey || isImeComposing(event)) return;
      if (isEditableTarget(event.target) || isEditableTarget(document.activeElement)) return;
      event.preventDefault();
      field.current?.focus();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [canFocus]);

  // Browsers without `field-sizing: content` grow the field from its content.
  useLayoutEffect(() => {
    const node = field.current;
    if (!node || fieldSizingSupported()) return;
    node.style.height = 'auto';
    if (node.scrollHeight > 0) node.style.height = `${node.scrollHeight}px`;
  }, [workspace.draft]);

  // Touch screens: Return adds a line and the arrow button opens the assistant.
  const enterKey = useComposerEnterKey();
  const hint = workspace.paused
    ? '正在確認登入與校園…'
    : workspace.guest
      ? '不用登入，校園的事直接問'
      : workspace.submitDraft
        ? 'Enter 送出；需要時會先徵求同意，排程會先預覽'
        : personal
          ? ''
          : '個人課務需要登入；現在可先找公開服務。';
  const sends = Boolean(workspace.submitDraft && workspace.draft.trim());
  const label = sends ? '傳送給助理' : workspace.hasStarted ? '接續任務' : '開啟助理';

  return (
    <section className={styles.entry} aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`} className={styles.srOnly}>
        問 nuni
      </h2>
      <form
        className={styles.entryComposer}
        aria-label="開始校園任務"
        data-presence={workspace.draft.trim() ? 'ready' : undefined}
        onSubmit={(event) => {
          event.preventDefault();
          if (!composing.current) submit();
        }}
      >
        <label className={styles.srOnly} htmlFor={`${id}-draft`}>
          想完成的事
        </label>
        <textarea
          ref={field}
          id={`${id}-draft`}
          className={styles.entryField}
          rows={1}
          maxLength={1000}
          disabled={workspace.paused}
          value={workspace.draft}
          placeholder={placeholder}
          aria-describedby={`${id}-hint`}
          aria-keyshortcuts="/"
          enterKeyHint={enterKey.enterKeyHint}
          onChange={(event) => workspace.setDraft(event.target.value)}
          onCompositionStart={() => {
            composing.current = true;
          }}
          onCompositionEnd={() => {
            composing.current = false;
          }}
          onKeyDown={(event) => {
            if (composing.current || !shouldSubmitOnEnter(event, enterKey)) return;
            event.preventDefault();
            submit();
          }}
        />
        <button
          type="submit"
          className={styles.entrySubmit}
          disabled={workspace.paused}
          data-assistant-workspace-trigger="true"
          aria-controls="campus-assistant-workspace"
          aria-expanded={workspace.open}
        >
          <span className={styles.entrySubmitLabel}>{label}</span>
          <CampusIcon name="arrow" size={18} />
        </button>
      </form>
      <div className={styles.entryFooter}>
        <p
          id={`${id}-hint`}
          className={styles.entryHint}
          role={workspace.paused ? 'status' : undefined}
        >
          {hint}
        </p>
        <Link href={campusServiceHref('/explore', campusSearch)} className={styles.entryExploreLink}>
          探索用法
        </Link>
      </div>
      <div className={styles.entrySuggestionSlot}>
        {!workspace.paused && (
          // While there is a draft the starters step aside but keep their
          // space (even when they wrap), so typing never moves the page.
          <div
            className={
              styles.entrySuggestions + (workspace.draft ? ' ' + styles.entrySuggestionsAside : '')
            }
            role="group"
            aria-label="可以從這些事情開始"
            aria-hidden={workspace.draft ? true : undefined}
            inert={Boolean(workspace.draft)}
          >
            {suggestions.map((text) => (
              <button
                key={text}
                type="button"
                onClick={() => {
                  if (workspace.guest) {
                    queueGuideQuestion(text);
                    workspace.openWorkspace({ workContext: preferredWorkContext });
                    return;
                  }
                  workspace.setDraft(text);
                  field.current?.focus({ preventScroll: true });
                }}
              >
                {text}
              </button>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
