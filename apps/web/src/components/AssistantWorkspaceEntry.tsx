'use client';

import { useEffect, useId, useImperativeHandle, useRef, type Ref } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import {
  getAssistantRoleWorkflow, TEACHING_REVIEW_PLAN_PROMPT,
  type AssistantWorkContext,
} from '@campus/shared/src/assistantRoleWorkflows';
import { useCampusBrowseContext } from '@/lib/useCampusBrowseContext';
import { useNuniSession } from '@/features/nuni/Session';
import { useAuth } from './AuthGuard';
import { CampusIcon } from './CampusIcon';
import { campusServiceHref, useCampusNavigationSearch } from '@/lib/campusNavigation';
import { GUIDE_STARTERS } from '@/features/guide/starters';
import { queueGuideQuestion } from '@/features/guide/session';
import type { AssistantWorkspace } from './AssistantWorkspaceContext';
import type { TodayAssistantHandle } from './TodayCampusEntry';
import styles from './TodayCampusEntry.module.css';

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
  const personal = Boolean(auth.user || nuni.session) && campus.status === 'ready';
  const workflow = getAssistantRoleWorkflow(preferredWorkContext);
  const placeholder = !personal
    ? '例如：100 元以內吃什麼？'
    : workflow.id === 'teacher'
      ? TEACHING_REVIEW_PLAN_PROMPT
      : workflow.id === 'student'
        ? '例如：這週有哪些作業？'
        : workflow.placeholder;
  const suggestions = personal ? workflow.suggestions.slice(0, 3) : GUIDE_STARTERS;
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

  return (
    <section className={styles.starter} aria-labelledby={`${id}-title`}>
      <div className={styles.starterHeading}>
        <h2 id={`${id}-title`}>{workspace.guest ? '想知道什麼，直接問' : '詢問助理'}</h2>
        <Link href={campusServiceHref('/explore', campusSearch)} className={styles.exploreLink}>探索用法</Link>
      </div>
      <form
        className={styles.starterComposer}
        aria-label="開始校園任務"
        onSubmit={(event) => {
          event.preventDefault();
          if (!composing.current) open();
        }}
      >
        <label className={styles.srOnly} htmlFor={`${id}-draft`}>
          想完成的事
        </label>
        <textarea
          ref={field}
          id={`${id}-draft`}
          rows={2}
          maxLength={1000}
          disabled={workspace.paused}
          value={workspace.draft}
          placeholder={placeholder}
          aria-describedby={`${id}-hint`}
          onChange={(event) => workspace.setDraft(event.target.value)}
          onCompositionStart={() => {
            composing.current = true;
          }}
          onCompositionEnd={() => {
            composing.current = false;
          }}
          onKeyDown={(event) => {
            if (event.key !== 'Enter' || event.shiftKey) return;
            if (composing.current || event.nativeEvent.isComposing || event.keyCode === 229) return;
            event.preventDefault();
            open();
          }}
        />
        <div className={styles.composerFooter}>
          <span id={`${id}-hint`} role={workspace.paused ? 'status' : undefined}>
            {workspace.paused
              ? '正在確認登入與校園…'
              : workspace.guest
                ? '不用登入，校園的事直接問'
                : '內容會先確認再送出'}
          </span>
          <button
            type="submit"
            disabled={workspace.paused}
            data-assistant-workspace-trigger="true"
            aria-controls="campus-assistant-workspace"
            aria-expanded={workspace.open}
          >
            {workspace.hasStarted ? '接續任務' : '開啟助理'}
            <CampusIcon name="arrow" size={17} />
          </button>
        </div>
      </form>
      {!workspace.paused && !workspace.draft && (
        <div className={styles.suggestions} role="group" aria-label="可以從這些事情開始">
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
    </section>
  );
}
