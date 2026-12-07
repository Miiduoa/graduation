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
import { useClientHydrated } from '@/lib/useClientHydrated';
import { campusServiceHref, useCampusNavigationSearch } from '@/lib/campusNavigation';
import { GUIDE_STARTERS } from '@/features/guide/starters';
import { queueGuideQuestion } from '@/features/guide/session';
import type { AssistantWorkspace } from './AssistantWorkspaceContext';
import type { TodayAssistantHandle } from './TodayCampusEntry';
import styles from './TodayCampusEntry.module.css';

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

function SendIcon() {
  return (
    <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor"
      strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      <path d="M12 19V5m-6 6 6-6 6 6" />
    </svg>
  );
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
  const personal = Boolean(auth.user || nuni.session) && campus.status === 'ready';
  const hydrated = useClientHydrated();
  const greeting = hydrated ? `${homeGreeting(new Date())}，` : '';
  const workflow = getAssistantRoleWorkflow(preferredWorkContext);
  const placeholder = !personal
    ? '問任何校園的事，例如圖書館在哪'
    : workflow.id === 'teacher'
      ? TEACHING_REVIEW_PLAN_PROMPT
      : workflow.id === 'student'
        ? '問 nuni，例如這週有哪些作業'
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

  const sends = Boolean(workspace.submitDraft && workspace.draft.trim());
  const label = sends ? '傳送給助理' : workspace.hasStarted ? '接續任務' : '開啟助理';
  return (
    <section className={styles.starter} aria-labelledby={`${id}-title`}>
      <div className={styles.starterHeading}>
        <h2 id={`${id}-title`}>
          <span className={styles.srOnly}>詢問助理：</span>
          {greeting}想先處理什麼？
        </h2>
      </div>
      <form
        className={styles.starterComposer}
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
          rows={1}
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
            submit();
          }}
        />
        <div className={styles.composerFooter}>
          <span id={`${id}-hint`} role={workspace.paused ? 'status' : undefined}>
            {workspace.paused ? '正在確認登入與校園…'
              : workspace.guest ? '不用登入，校園的事直接問'
              : workspace.submitDraft ? 'Enter 送出；需要時會先徵求同意，排程會先預覽'
              : '內容會先確認再送出'}
          </span>
          <button
            type="submit"
            className={styles.sendButton}
            disabled={workspace.paused}
            aria-label={label}
            title={label}
            data-assistant-workspace-trigger="true"
            aria-controls="campus-assistant-workspace"
            aria-expanded={workspace.open}
          >
            <SendIcon />
          </button>
        </div>
      </form>
      <div className={styles.suggestions}>
        {!workspace.paused && !workspace.draft && (
          <div className={styles.suggestionChips} role="group" aria-label="可以從這些事情開始">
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
        <Link href={campusServiceHref('/explore', campusSearch)} className={styles.exploreLink}>探索用法</Link>
      </div>
    </section>
  );
}
