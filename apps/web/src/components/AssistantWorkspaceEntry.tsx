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
import { isImeComposing, shouldSubmitOnEnter } from '@/lib/imeSafeEnter';
import {
  useTodayAssistantSignals,
  type TodayAssistantSignals,
} from '@/components/today/todayAssistantContext';
import { useAuth } from './AuthGuard';
import { CampusIcon } from './CampusIcon';
import { campusServiceHref, useCampusNavigationSearch } from '@/lib/campusNavigation';
import { GUIDE_STARTERS, guideStarterText } from '@/features/guide/starters';
import { queueGuideQuestion } from '@/features/guide/session';
import type { AssistantWorkspace } from './AssistantWorkspaceContext';
import type { TodayAssistantHandle } from './TodayCampusEntry';
import { useWebLanguage } from '@/lib/useWebLanguage';
import styles from './AssistantWorkspaceEntry.module.css';

const GUEST_STARTERS = GUIDE_STARTERS;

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
  const t = useWebLanguage();
  const id = useId();
  const field = useRef<HTMLTextAreaElement>(null);
  const composing = useRef(false);
  const campus = useCampusBrowseContext();
  const search = useSearchParams();
  const campusSearch = useCampusNavigationSearch(search);
  const auth = useAuth();
  const nuni = useNuniSession();
  const signals = useTodayAssistantSignals();
  // The conversation opens right here, under this heading, not in a panel over Today.
  const answering = workspace.open && workspace.presentation === 'inline';
  // The inline answer area registers itself with the workspace once mounted.
  const inlineHostRef = useRef<HTMLDivElement>(null);
  const registerInlineHost = workspace.registerInlineHost;
  useLayoutEffect(() => {
    if (!registerInlineHost) return;
    registerInlineHost(inlineHostRef.current);
    return () => registerInlineHost(null);
  }, [registerInlineHost]);
  const personal = Boolean(auth.user || nuni.session) && campus.status === 'ready';
  const workflow = getAssistantRoleWorkflow(preferredWorkContext);
  const placeholder = workspace.guest
    ? '例如：100 元以內吃什麼？'
    : personal && workflow.id === 'teacher'
      ? TEACHING_REVIEW_PLAN_PROMPT
      : personal && workflow.id !== 'student'
        ? workflow.placeholder
        : '問 nuni…';
  const suggestions = !personal
    ? GUEST_STARTERS
    : workflow.id === 'student'
      ? studentStarters(workflow.suggestions, signals)
      : workflow.suggestions.slice(0, 3);
  const open = () => {
    if (workspace.paused) return;
    // Submitting here asks the question: a visitor's is answered from public
    // campus data, a signed-in one is sent by the conversation that opens below.
    const typed = workspace.draft.trim();
    if (workspace.guest && typed) {
      queueGuideQuestion(workspace.draft);
      workspace.setDraft('');
    }
    workspace.openWorkspace({
      workContext: preferredWorkContext,
      ...(typed ? (workspace.guest ? { asked: true } : { send: true }) : {}),
    });
  };
  useImperativeHandle(ref, () => ({ openAssistant: open }));
  useEffect(() => {
    onOpenChange?.(workspace.open);
  }, [onOpenChange, workspace.open]);

  // Closing the conversation here shows the composer again; focus returns to it
  // once it is visible, unless the person already moved elsewhere.
  const wasAnswering = useRef(answering);
  useLayoutEffect(() => {
    const closed = wasAnswering.current && !answering;
    wasAnswering.current = answering;
    if (!closed) return;
    const active = document.activeElement;
    if (!active || active === document.body || !active.checkVisibility?.())
      field.current?.focus({ preventScroll: true });
  }, [answering]);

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

  const hint = workspace.paused
    ? t('正在確認登入與校園…', 'Checking your account and campus…')
    : workspace.guest
      ? ''
      : personal
        ? ''
        : t(
            '個人課務需要登入；現在可先找公開服務。',
            'Browse campus services or sign in to see your coursework.',
          );

  return (
    <section
      className={styles.entry}
      aria-labelledby={`${id}-title`}
      data-answering={answering || undefined}
    >
      <h2 id={`${id}-title`} className={styles.entryTitle}>
        {t('問 nuni', 'Ask Nuni')}
      </h2>
      <div ref={inlineHostRef} className={styles.inlineHost} />
      <form
        hidden={answering}
        className={styles.composer}
        aria-label={t('開始校園任務', 'Start a campus task')}
        onSubmit={(event) => {
          event.preventDefault();
          if (!composing.current) open();
        }}
      >
        <label className={styles.srOnly} htmlFor={`${id}-draft`}>
          {t('想完成的事', 'What do you need help with?')}
        </label>
        <textarea
          ref={field}
          id={`${id}-draft`}
          className={styles.field}
          rows={1}
          maxLength={1000}
          disabled={workspace.paused}
          value={workspace.draft}
          placeholder={t(placeholder, 'What would you like help with?')}
          aria-describedby={`${id}-hint`}
          aria-keyshortcuts="/"
          enterKeyHint="send"
          onChange={(event) => workspace.setDraft(event.target.value)}
          onCompositionStart={() => {
            composing.current = true;
          }}
          onCompositionEnd={() => {
            composing.current = false;
          }}
          onKeyDown={(event) => {
            if (composing.current || !shouldSubmitOnEnter(event)) return;
            event.preventDefault();
            open();
          }}
        />
        <button
          type="submit"
          className={styles.submit}
          disabled={workspace.paused}
          data-assistant-workspace-trigger="true"
          aria-controls="campus-assistant-workspace"
          aria-expanded={workspace.open}
        >
          <span className={styles.submitLabel}>{t('送出', 'Ask')}</span>
          <CampusIcon name="arrow" size={18} />
        </button>
      </form>
      <div className={styles.footer} hidden={answering}>
        <p
          id={`${id}-hint`}
          className={hint ? styles.hint : styles.srOnly}
          role={workspace.paused ? 'status' : undefined}
        >
          {hint}
        </p>
        <Link href={campusServiceHref('/explore', campusSearch)} className={styles.exploreLink}>
          {t('探索用法', 'Explore examples')}
        </Link>
      </div>
      <div className={styles.suggestionSlot} hidden={answering}>
        {!workspace.paused && (
          // While there is a draft the starters step aside but keep their
          // space (even when they wrap), so typing never moves the page.
          <div
            className={styles.suggestions + (workspace.draft ? ' ' + styles.suggestionsAside : '')}
            role="group"
            aria-label={t('可以從這些事情開始', 'Suggested questions')}
            aria-hidden={workspace.draft ? true : undefined}
            inert={Boolean(workspace.draft)}
          >
            {suggestions.map((text) => (
              <button
                key={text}
                type="button"
                onClick={() => {
                  if (workspace.guest) {
                    queueGuideQuestion(guideStarterText(text, t));
                    workspace.openWorkspace({ workContext: preferredWorkContext, asked: true });
                    return;
                  }
                  workspace.setDraft(text);
                  field.current?.focus({ preventScroll: true });
                }}
              >
                {guideStarterText(text, t)}
              </button>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
