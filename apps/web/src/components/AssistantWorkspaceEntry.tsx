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
    ? '例如：圖書館在哪裡？'
    : workflow.id === 'teacher'
      ? TEACHING_REVIEW_PLAN_PROMPT
      : workflow.id === 'student'
        ? '例如：這週有哪些作業？'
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
    <section className={styles.starter} aria-labelledby={`${id}-title`}>
      <div className={styles.starterHeading}>
        <h2 id={`${id}-title`}>今天想完成什麼？</h2>
        <Link href={campusServiceHref('/explore', campusSearch)} className={styles.exploreLink}>探索用法</Link>
      </div>
      <p className={styles.starterDescription}>
        {personal
          ? workflow.id === 'student'
            ? '查課表與待辦，或安排接下來的時間。'
            : workflow.purpose
          : '查地點、公車或活動，也可以先寫下問題。'}
      </p>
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
              : workspace.hasStarted
                ? '接續這個分頁的對話與草稿，確認後再送出'
                : '先帶入助理，確認內容後再送出'}
          </span>
          <button
            type="submit"
            disabled={workspace.paused}
            data-assistant-workspace-trigger="true"
            aria-controls="campus-assistant-workspace"
            aria-expanded={workspace.open}
          >
            {workspace.hasStarted ? '接續任務' : '開啟任務'}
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
