'use client';

import { useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { useSearchParams } from 'next/navigation';
import { getAssistantRoleProfile } from '@campus/shared/src/assistantRoleProfiles';
import { assistantWorkContextForTaskProfile } from '@campus/shared/src/assistantRoleWorkflows';
import { useCampusBrowseContext } from '@/lib/useCampusBrowseContext';
import { AssistantWorkspacePageHostContext, acceptsAssistantWorkspaceRoute, useOptionalAssistantWorkspace } from './AssistantWorkspaceContext';
import { AppFrame } from './AppFrame';
import { SchoolQuickPicker } from './SchoolQuickPicker';
import { queueGuideQuestion } from '@/features/guide/session';
import { useOptionalSelectedSchool } from './SelectedSchoolProvider';
import styles from '@/app/home.module.css';
import workspaceStyles from './AssistantWorkspace.module.css';

/** Direct links and new tabs enter the same workspace as the home and header.
 * Course-specific legacy links retain their explicitly scoped reader. */
export function AssistantWorkspacePage({ children }: { children: ReactNode }) {
  const workspace = useOptionalAssistantWorkspace();
  const registerHost = useContext(AssistantWorkspacePageHostContext);
  const stage = useRef<HTMLDivElement>(null);
  const attachHost = useCallback((host: HTMLDivElement | null) => {
    stage.current = host;
    registerHost?.(host);
  }, [registerHost]);
  const search = useSearchParams();
  const campus = useCampusBrowseContext({ schoolId: search?.get('schoolId') ?? undefined,
    campus: search?.get('campus') ?? undefined, school: search?.get('school') ?? undefined });
  const selection = useOptionalSelectedSchool();
  const query = search?.toString() ?? '';
  const scopedCourse = !acceptsAssistantWorkspaceRoute(search);
  const prompt = (search?.get('q') ?? '').slice(0, 1000);
  // Selecting a school can rewrite its URL aliases. That is the same question,
  // not permission to replay a previous account's entry under a new owner.
  const entryKey = JSON.stringify([prompt, search?.get('taskProfile') ?? '',
    search?.get('courseId') ?? '', search?.get('groupId') ?? '']);
  const identity = workspace?.identityKey ?? null;
  const [seed, setSeed] = useState({ entryKey, identity, consumed: false, invalidated: false });
  // Record an already observed owner even while readiness is paused. Only a
  // completely unknown initial identity may bind after hydration finishes.
  if (seed.entryKey !== entryKey) setSeed({ entryKey, identity, consumed: false, invalidated: false });
  else if (seed.identity === null && identity !== null && !seed.invalidated) setSeed({ ...seed, identity });
  else if (seed.identity !== null && identity !== null && seed.identity !== identity && !seed.invalidated)
    setSeed({ ...seed, invalidated: true });
  const sameIdentity = seed.identity === null || seed.identity === identity;
  useLayoutEffect(() => {
    const node = stage.current;
    if (!node) return;
    // The real shell can grow with notices, translated text or larger fonts.
    // Size the conversation from that measured layout, without guessing a header height.
    const update = () => node.style.setProperty('--assistant-stage-top',
      `${Math.max(0, Math.round(node.getBoundingClientRect().top + window.scrollY))}px`);
    update();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(update);
    const frame = node.closest('[data-workspace-shell]');
    if (frame) observer?.observe(frame);
    window.addEventListener('resize', update);
    return () => { observer?.disconnect(); window.removeEventListener('resize', update); };
  }, [scopedCourse, workspace?.open, workspace?.paused]);
  useEffect(() => {
    if (!workspace || scopedCourse || seed.entryKey !== entryKey) return;
    if (workspace.paused || seed.identity === null || seed.identity !== identity || seed.consumed || seed.invalidated) return;
    if (workspace.guest) {
      // Visitors are answered from public campus data, and the conversation
      // itself asks for the campus when a question needs one.
      if (prompt) queueGuideQuestion(prompt);
      workspace.openWorkspace();
      setSeed({ ...seed, consumed: true });
      return;
    }
    if (campus.status !== 'ready' || !campus.schoolId) return;
    const params = new URLSearchParams(query);
    const profile = getAssistantRoleProfile(params.get('taskProfile'));
    if (prompt) {
      if (workspace.requestEntry({ prompt, schoolId: campus.schoolId,
        ...(profile ? { workContext: assistantWorkContextForTaskProfile(profile.id) } : {}) }))
        setSeed({ ...seed, consumed: true });
    } else { workspace.openWorkspace(); setSeed({ ...seed, consumed: true }); }
  }, [workspace, identity, query, entryKey, prompt, scopedCourse, campus.schoolId, campus.status, seed]);

  if (!workspace || scopedCourse) return children;
  const guestCanAsk = Boolean(workspace.guest) && campus.status === 'unselected';
  return (
    <AppFrame mainClassName={workspaceStyles.wsPageMain}>
      <div ref={attachHost} className={workspaceStyles.wsPageStage} data-assistant-workspace-stage />
      {!workspace.open && (
        <header className={workspaceStyles.wsPageRecovery}>
          {campus.schoolName && <p className={workspaceStyles.wsEyebrow}>{campus.schoolName}</p>}
          <h1>{workspace.hasStarted ? '接續剛才的任務' : '校園助理'}</h1>
          {workspace.hasStarted && <p>對話與草稿留在這個分頁。</p>}
        </header>
      )}
      {prompt && sameIdentity && !seed.consumed && !seed.invalidated && campus.status !== 'ready' && !workspace.guest && (
        <section aria-label="保留的助理問題">
          <label htmlFor="workspace-entry-question">保留的問題</label>
          <textarea id="workspace-entry-question" readOnly value={prompt} rows={3}
            aria-describedby="workspace-entry-help" style={{ width: '100%', maxWidth: '40rem' }} />
          <p id="workspace-entry-help">問題尚未送出。確認校園後會帶入助理，再由你決定送出。</p>
        </section>
      )}
      {!workspace.open && campus.status !== 'ready' && !guestCanAsk && (
        <section className={workspaceStyles.wsPageSetup} aria-label="選擇助理使用的校園">
          {campus.status === 'loading' && <p role="status">正在確認校園，完成後就能接著開始。</p>}
          {campus.status === 'unselected' && <>
            <SchoolQuickPicker label="先選擇你的學校" hint="選好之後，助理就能查這所學校的課程與服務。" />
          </>}
          {campus.status === 'error' && <>
            <p role="alert">目前無法確認校園{prompt && sameIdentity && !seed.invalidated ? '，問題已保留' : ''}。</p>
            {selection?.onRetryCatalog && <button type="button" className={styles.secondary}
              onClick={() => void selection.onRetryCatalog?.()}>重新讀取校園</button>}
          </>}
        </section>
      )}
      {!workspace.open && (campus.status === 'ready' || guestCanAsk) && (
      <button type="button" className={styles.primary} disabled={workspace.paused}
        data-assistant-workspace-trigger aria-controls="campus-assistant-workspace"
        aria-expanded={workspace.open} onClick={() => workspace.openWorkspace()}>
        {workspace.paused ? '正在確認登入與校園…' : '開啟目前任務'}
      </button>
      )}
    </AppFrame>
  );
}
