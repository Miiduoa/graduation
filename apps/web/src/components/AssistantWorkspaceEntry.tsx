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
    // A visitor's question is answered right away from public campus data.
    // A signed-in draft is only carried into the assistant, never sent here.
    if (workspace.guest && workspace.draft.trim()) {
      queueGuideQuestion(workspace.draft);
      workspace.setDraft('');
    }
    workspace.openWorkspace({ workContext: preferredWorkContext });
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

  const hint = workspace.paused
    ? t('正在確認登入與校園…', 'Checking your account and campus…')
    : workspace.guest
      ? t('不用登入，校園的事直接問', 'Ask about campus without signing in.')
      : personal
        ? ''
        : t(
            '個人課務需要登入；現在可先找公開服務。',
            'Browse campus services or sign in to see your coursework.',
          );

  return (
    <section className={styles.entry} aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`} className={styles.entryTitle}>
        {t('問 nuni', 'Ask Nuni')}
      </h2>
      <p className={styles.entryPurpose}>
        {workspace.guest
          ? t(
              '問校園助理「圖書館怎麼走？」或「下一班公車幾點到？」',
              'Ask your campus guide for directions to the library or the next bus.',
            )
          : t(
              '用一句話問校園 AI 助理，例如「幫我排今天的讀書計畫」。',
              'Ask your campus AI assistant a question, such as “Help me plan my study day.”',
            )}
      </p>
      <form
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
          <span className={styles.submitLabel}>{t('開啟助理', 'Open assistant')}</span>
          <CampusIcon name="arrow" size={18} />
        </button>
      </form>
      <div className={styles.footer}>
        <p id={`${id}-hint`} className={styles.hint} role={workspace.paused ? 'status' : undefined}>
          {hint}
        </p>
        <Link href={campusServiceHref('/explore', campusSearch)} className={styles.exploreLink}>
          {t('探索用法', 'Explore examples')}
        </Link>
      </div>
      <div className={styles.suggestionSlot}>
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
                    workspace.openWorkspace({ workContext: preferredWorkContext });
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
