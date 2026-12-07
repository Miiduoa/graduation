'use client';

import { useEffect, useId, useImperativeHandle, useRef, useState, type Ref } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import {
  getAssistantRoleWorkflow, TEACHING_REVIEW_PLAN_PROMPT,
  type AssistantWorkContext,
} from '@campus/shared/src/assistantRoleWorkflows';
import { useCampusBrowseContext } from '@/lib/useCampusBrowseContext';
import { useNuniSession } from '@/features/nuni/Session';
import { assistantGreeting } from '@/lib/assistantGreeting';
import { useAuth } from './AuthGuard';
import { CampusIcon } from './CampusIcon';
import { campusServiceHref, useCampusNavigationSearch } from '@/lib/campusNavigation';
import { useContentSizedTextarea } from '@/lib/useContentSizedTextarea';
import type { AssistantWorkspace } from './AssistantWorkspaceContext';
import type { TodayAssistantHandle } from './TodayCampusEntry';
import styles from './TodayCampusEntry.module.css';

/**
 * The home composer is the page's primary surface: nuni is an assistant first.
 * It shares one draft with the persistent workspace, never a second conversation.
 */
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
  useContentSizedTextarea(field, workspace.draft);
  const campus = useCampusBrowseContext();
  const search = useSearchParams();
  const campusSearch = useCampusNavigationSearch(search);
  const auth = useAuth();
  const nuni = useNuniSession();
  // Computed once per mount so the heading never flips while someone is typing.
  const [greeting] = useState(() => assistantGreeting());
  const personal = Boolean(auth.user || nuni.session) && campus.status === 'ready';
  const workflow = getAssistantRoleWorkflow(preferredWorkContext);
  const placeholder = !personal
    ? '問問 nuni：圖書館幾點關？'
    : workflow.id === 'teacher'
      ? TEACHING_REVIEW_PLAN_PROMPT
      : workflow.id === 'student'
        ? '問問 nuni：這週有哪些作業？'
        : workflow.placeholder;
  const suggestions = personal
    ? workflow.suggestions.slice(0, 3)
    : ['找圖書館', '查公車', '找校園活動'];
  const open = () => {
    if (!workspace.paused) workspace.openWorkspace({ workContext: preferredWorkContext });
  };
  useImperativeHandle(ref, () => ({ openAssistant: open }));
  useEffect(() => {
    onOpenChange?.(workspace.open);
  }, [onOpenChange, workspace.open]);

  return (
    <section className={styles.hero} aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`} className={styles.greeting} suppressHydrationWarning>
        {greeting}，想先處理什麼？
      </h2>
      <form
        className={styles.composer}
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
            open();
          }}
        />
        <button
          type="submit"
          className={`${styles.sendButton} pressable`}
          disabled={workspace.paused}
          aria-label={workspace.hasStarted ? '接續任務' : '開啟助理'}
          data-assistant-workspace-trigger="true"
          aria-controls="campus-assistant-workspace"
          aria-expanded={workspace.open}
        >
          <CampusIcon name="send" size={20} strokeWidth={2.2} />
        </button>
      </form>
      <p
        id={`${id}-hint`}
        className={workspace.paused ? styles.composerStatus : styles.srOnly}
        role={workspace.paused ? 'status' : undefined}
      >
        {workspace.paused ? '正在確認登入與校園…' : '內容會先確認再送出'}
      </p>
      {!workspace.paused && !workspace.draft && (
        <div className={styles.chips} role="group" aria-label="可以從這些事情開始">
          {suggestions.map((text) => (
            <button
              key={text}
              type="button"
              onClick={() => {
                workspace.setDraft(text);
                field.current?.focus({ preventScroll: true });
              }}
            >
              {text}
            </button>
          ))}
          <Link href={campusServiceHref('/explore', campusSearch)} className={styles.chipLink}>
            探索用法
          </Link>
        </div>
      )}
    </section>
  );
}
