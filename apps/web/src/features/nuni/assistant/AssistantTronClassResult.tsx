'use client';

import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import type { TronClassAgentGrant } from '@campus/shared/src/tronClassAgentPermissions';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { isTronClassAuthorityError, type TronClassAgentClient, type TronClassAgentQuestion } from '@/lib/tronClassAgentClient';
import type { TronClassAgentAction } from '@/lib/tronClassAgentTypes';
import { tronClassErrorMessage, tronClassUploadKey, TronClassRequestError, type TronClassClient } from '@/lib/tronClassIntegrationClient';
import { canAssistantSubmitTronClassHomework, parsePlatformAssistantPermissionState } from '@campus/shared/src/platformAssistantPermissions';
import { browserRequest } from '@/features/nuni/Session';
import { buildTronClassWorkHref } from '@/lib/tronClassWorkLanding';
import { createTronClassDraftHandoff, discardTronClassDraftHandoff, readTronClassDraftHandoff,
  readTronClassPreparationHandoff, sameTronClassLocalDraft, type TronClassDraftHandoffScope } from '@/lib/tronClassDraftHandoff';
import { TronClassAgentAccess } from '@/features/tronclass/TronClassAgentAccess';
import { TronClassAssignment, type AttachmentQuestion } from '@/features/tronclass/TronClassAssignment';
import type { TronClassLocalDraft } from '@/features/tronclass/tronClassLocalDraft';
import { tronClassTime } from '@/features/tronclass/TronClassSource';
import { schoolCourseHref } from '@/lib/schoolCourseRoutes';
import type { V2Turn } from './types';
import styles from './AssistantTronClassResult.module.css';

const noAgentWrite = async (): Promise<never> => {
  throw new TronClassRequestError('TRONCLASS_AGENT_WRITE_UNAVAILABLE', '助理目前可準備與預覽作業，正式繳交尚未開放。');
};
const noAgentUpload = async (): Promise<never> => {
  throw new TronClassRequestError('TRONCLASS_ASSISTANT_TEXT_ONLY', '助理只能代交文字作業；有附件的作業請到作業頁自己送出。');
};
export type AssistantTronClassSubmissionClient =
  Pick<TronClassClient, 'prepare' | 'submit' | 'reconcile' | 'recoverOperation' | 'cancelPreparation'>;
type DirectSubmit = 'checking' | 'on' | 'off' | 'unknown';

/** Read fresh each time a homework opens. The server checks again when the student submits. */
async function readDirectSubmitGrant(context: string, signal: AbortSignal): Promise<boolean> {
  const state = parsePlatformAssistantPermissionState(await browserRequest('assistant-permissions/v3', context));
  signal.throwIfAborted();
  return canAssistantSubmitTronClassHomework(state.permissions);
}

export function AssistantTronClassResult({ data, question, composer, client, submissionClient, owner, context, pending, onAsk, onGrantRead, onAuthorityChanged }: {
  data: NonNullable<V2Turn['tronClass']>;
  question: string;
  composer?: AttachmentQuestion;
  client: TronClassAgentClient;
  /** The student's own submission client. Pass it only while the server allows assistant writes;
   *  it is then used only after the student opens the assistant grant. */
  submissionClient?: AssistantTronClassSubmissionClient;
  owner: string;
  context: string;
  pending: boolean;
  onAsk: (input: TronClassAgentQuestion) => void;
  onAuthorityChanged: () => void;
  onGrantRead: (grant: TronClassAgentGrant, acceptedCurrent: boolean) => void;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const search = useSearchParams();
  const pageKey = JSON.stringify([pathname, search?.toString() ?? '']);
  const result = data.result;
  const snapshot = result?.snapshot;
  // Only a confirmed student course may open the student editor.
  const courseworkRoles = new Map(snapshot?.courses.map(course => [course.id, course.courseRole]));
  const [returnDraft] = useState(() => {
    if (!result?.preparation || courseworkRoles.get(result.preparation.courseId) !== 'student') return null;
    const scope = { owner, context, campus: 'pu' as const, revision: result.revision,
      courseId: result.preparation.courseId, homeworkId: result.preparation.homeworkId };
    const retained = readTronClassPreparationHandoff(scope, result.requestId);
    return retained ? { ...retained, scope } : null;
  });
  const handoffFlight = useRef<{ from: string; scope: TronClassDraftHandoffScope; id: string; href: string; navigating: boolean } | null>(
    returnDraft ? { from: pageKey, scope: returnDraft.scope, id: returnDraft.id,
      href: buildTronClassWorkHref({ ...returnDraft.scope, draftHandoff: returnDraft.id })!, navigating: false } : null);
  const [navigationOrigin, setNavigationOrigin] = useState<string | null>(null);
  const [navigationError, setNavigationError] = useState('');
  if (navigationOrigin !== null && navigationOrigin !== pageKey) setNavigationOrigin(null);
  const continuing = navigationOrigin === pageKey;
  useEffect(() => {
    if (handoffFlight.current && handoffFlight.current.from !== pageKey) handoffFlight.current.navigating = false;
  }, [pageKey]);
  const [access, setAccess] = useState<'source' | 'current' | null>(data.accessRequired ? 'source' : null);
  const [selected, setSelected] = useState(() => result?.preparation &&
    courseworkRoles.get(result.preparation.courseId) === 'student'
    ? result.snapshot?.homework.find(item => item.courseId === result.preparation!.courseId && item.id === result.preparation!.homeworkId) ?? null
    : null);
  const selectedCourseRole = selected ? courseworkRoles.get(selected.courseId) : undefined;
  const [changed, setChanged] = useState(false);
  const sourceRevision = result?.revision ?? data.sourceRevision;
  const scopeKey = JSON.stringify([owner, context, sourceRevision, result?.requestId]);
  const [sourceScope, setSourceScope] = useState({ key: scopeKey, retired: false });
  if (!sourceScope.retired && (sourceScope.key !== scopeKey || data.inactive)) setSourceScope({ ...sourceScope, retired: true });
  const inactive = changed || !!data.inactive || sourceScope.retired || sourceScope.key !== scopeKey;
  // Homework the editor below has confirmed as submitted (a verified TronClass
  // receipt, a trusted readback, or the student's own submission seen on the
  // school site). Only that callback marks an item; unknown or pending stays as
  // the snapshot says. Scoped to this card's source so another account,
  // context or revision never inherits it.
  const [confirmedSubmitted, setConfirmedSubmitted] = useState<{ scope: string; keys: ReadonlySet<string> }>(
    () => ({ scope: scopeKey, keys: new Set() }));
  const submittedHere = confirmedSubmitted.scope === scopeKey ? confirmedSubmitted.keys : null;
  const markSubmitted = useCallback((courseId: number, homeworkId: number) => setConfirmedSubmitted(old => {
    const keys = new Set(old.scope === scopeKey ? old.keys : []);
    keys.add(`${courseId}:${homeworkId}`);
    return { scope: scopeKey, keys };
  }), [scopeKey]);
  const showAccess = access !== null;
  useEffect(() => {
    if (!handoffFlight.current || (!inactive && selectedCourseRole === 'student')) return;
    // Once the route has left this page the destination owns the handoff and
    // re-verifies identity itself. Its own course read invalidates the shared
    // snapshot, which retires this card; that must not destroy the draft the
    // destination is about to restore. A changed identity still discards it,
    // and sign-out clears every handoff.
    const flight = handoffFlight.current;
    handoffFlight.current = null;
    if (flight.from !== pageKey && flight.scope.owner === owner && flight.scope.context === context) return;
    discardTronClassDraftHandoff(flight.id);
  }, [inactive, scopeKey, selectedCourseRole, pageKey, owner, context]);
  const retryRevision = inactive || data.unconnected ? undefined : sourceRevision;
  const authorityChanged = useRef(onAuthorityChanged);
  useEffect(() => { authorityChanged.current = onAuthorityChanged; }, [onAuthorityChanged]);
  const invalidate = useCallback(() => {
    setSelected(null);
    setChanged(true);
    authorityChanged.current();
  }, []);
  useEffect(() => {
    if (selected && selectedCourseRole !== 'student') {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- a changed course role retires the old student preview
      setSelected(null);
    }
  }, [selected, selectedCourseRole]);
  const preparations = useRef(new Set<AbortController>());
  useEffect(() => {
    const requests = preparations.current;
    return () => {
      for (const controller of requests) controller.abort();
      requests.clear();
    };
  }, [client, owner, result?.revision, inactive, selectedCourseRole]);
  const preparationClient = useMemo(() => ({
    prepare: async (courseId: number, homeworkId: number, revision: string) => {
      const controller = new AbortController();
      preparations.current.add(controller);
      try { return await client.prepare(courseId, homeworkId, revision, controller.signal); }
      catch (reason) {
        if (!controller.signal.aborted && isTronClassAuthorityError(reason)) invalidate();
        throw reason;
      }
      finally { preparations.current.delete(controller); }
    },
    upload: noAgentWrite, submit: noAgentWrite, reconcile: noAgentWrite,
  }), [client, invalidate]);
  const selectedKey = selected ? `${selected.courseId}:${selected.id}` : null;
  const [directSubmit, setDirectSubmit] = useState<{ key: string | null; state: DirectSubmit }>({ key: null, state: 'off' });
  useEffect(() => {
    if (!submissionClient || !selectedKey || inactive) return;
    const controller = new AbortController();
    // eslint-disable-next-line react-hooks/set-state-in-effect -- each opened homework rereads the account's grant
    setDirectSubmit({ key: selectedKey, state: 'checking' });
    readDirectSubmitGrant(context, controller.signal).then(
      granted => { if (!controller.signal.aborted) setDirectSubmit({ key: selectedKey, state: granted ? 'on' : 'off' }); },
      () => { if (!controller.signal.aborted) setDirectSubmit({ key: selectedKey, state: 'unknown' }); });
    return () => controller.abort();
  }, [submissionClient, selectedKey, context, inactive]);
  const directSubmitState: DirectSubmit = directSubmit.key === selectedKey ? directSubmit.state : 'checking';
  const submitting = !!submissionClient && directSubmitState === 'on';
  const directClient = useMemo(() => submissionClient ? {
    prepare: submissionClient.prepare,
    upload: noAgentUpload,
    // The server rechecks the account's grant and accepts text only on this path.
    submit: (input: Parameters<TronClassClient['submit']>[0]) => submissionClient.submit({ ...input, attachments: [], via: 'assistant' }),
    reconcile: submissionClient.reconcile,
    recoverOperation: submissionClient.recoverOperation,
    cancelPreparation: submissionClient.cancelPreparation,
  } : null, [submissionClient]);
  const showHomework = result && ['homework', 'prepare'].includes(result.intent);
  const showMaterials = result && ['materials', 'download'].includes(result.intent);
  function continueDraft(draft: TronClassLocalDraft) {
    if (handoffFlight.current?.navigating) return;
    if (inactive || pending || !result || !selected || selectedCourseRole !== 'student' || !sourceRevision ||
        draft.courseId !== selected.courseId || draft.homeworkId !== selected.id)
      throw new Error('作業來源已更新，請重新開啟作業準備。');
    const scope = { owner, context, campus: 'pu' as const, revision: sourceRevision,
      courseId: selected.courseId, homeworkId: selected.id };
    if (handoffFlight.current) discardTronClassDraftHandoff(handoffFlight.current.id);
    let handoff: string | undefined;
    try {
      handoff = createTronClassDraftHandoff(scope, draft, result.requestId);
      const href = buildTronClassWorkHref({ ...scope, draftHandoff: handoff });
      if (!href) throw new Error('目前無法開啟這份作業，請重新查詢。');
      handoffFlight.current = { from: pageKey, scope, id: handoff, href, navigating: true };
      setNavigationError('');
      setNavigationOrigin(pageKey);
      router.push(href);
    } catch (reason) {
      if (handoff) discardTronClassDraftHandoff(handoff);
      handoffFlight.current = null;
      setNavigationOrigin(null);
      throw reason;
    }
  }
  function retryDraftNavigation() {
    const flight = handoffFlight.current;
    if (!flight || inactive || pending || selectedCourseRole !== 'student' || flight.scope.owner !== owner || flight.scope.context !== context ||
        flight.scope.revision !== sourceRevision) return;
    if (!readTronClassDraftHandoff(flight.id, flight.scope)) {
      handoffFlight.current = null;
      setNavigationOrigin(null);
      setNavigationError('這份草稿交接已失效，文字與附件仍保留。請再按一次帶著草稿繼續處理。');
      return;
    }
    try {
      setNavigationError('');
      router.push(flight.href);
    } catch {
      setNavigationError('頁面尚未開啟，文字與附件仍保留。請重新開啟這份草稿。');
    }
  }
  return <div className={styles.result} aria-label="TronClass 查詢結果">
    {data.unconnected && <Link className="btn" href="/classroom?campus=pu">連接 TronClass</Link>}
    {result && !inactive && <>
      <p className={styles.meta}>來源：靜宜大學 TronClass · 查詢時間：{tronClassTime(result.fetchedAt)}</p>
      {result.selection === 'course' || result.intent === 'courses' ? <div className={styles.choices} role="group" aria-label="選擇 TronClass 課程">
        {snapshot?.courses.map(course => result.selection === 'course'
          ? <button key={course.id} className={styles.choice} disabled={pending || inactive}
            onClick={() => onAsk({ question, courseId: course.id, revision: result.revision })}>
            <strong>{course.name}</strong>
          </button>
          : !inactive ? <Link key={course.id} className={styles.choice} prefetch={false} href={schoolCourseHref(course.id)}>
            <strong>{course.name}</strong>
          </Link> : <strong key={course.id}>{course.name}</strong>)}
      </div> : null}
      {showHomework && !!snapshot?.homework.length && <ul className={styles.items} aria-label="TronClass 作業">
        {snapshot.homework.map(homework => {
          const action = result.actions.find(action => action.kind === 'prepare_homework' && action.courseId === homework.courseId && action.homeworkId === homework.id);
          const editing = selected?.courseId === homework.courseId && selected.id === homework.id;
          const workHref = !inactive && !pending && !editing ? buildTronClassWorkHref({ courseId: homework.courseId,
            homeworkId: homework.id, revision: result.revision }) : null;
          return <li key={`${homework.courseId}:${homework.id}`}>
            <h4>{homework.title}</h4>
            <p className={styles.meta}>{homework.courseName} · {homework.deadline ? `${tronClassTime(homework.deadline)} 截止` : homework.deadlineLabel || '未提供截止時間'}</p>
            <p className={styles.meta}>{homework.submitted === true || submittedHere?.has(`${homework.courseId}:${homework.id}`)
              ? '已繳交' : homework.submitted === false ? '尚未繳交' : '尚未確認繳交狀態'}</p>
            {homework.description && <details><summary>作業要求</summary><p className={styles.literal}>{homework.description}</p></details>}
            {!inactive && <Link prefetch={false} aria-label={`查看作業：${homework.title}`}
              href={schoolCourseHref(homework.courseId, snapshot.courses.find(course => course.id === homework.courseId)?.courseRole === 'student'
                ? { homeworkId: homework.id } : { tab: 'homework' })}>查看作業</Link>}
            {action && !editing && courseworkRoles.get(homework.courseId) === 'student' && <button className="btn" disabled={pending || inactive}
              onClick={() => onAsk({ question: '幫我準備 TronClass 作業', courseId: homework.courseId, homeworkId: homework.id, revision: result.revision })}>準備 {homework.title}</button>}
            {workHref && <Link className="btn" href={workHref} aria-label={`繼續處理 ${homework.title}`}>繼續處理</Link>}
          </li>;
        })}
      </ul>}
      {result.intent === 'announcements' && !!snapshot?.announcements.length && <ul className={styles.items} aria-label="TronClass 公告">
        {snapshot.announcements.map(item => <li key={`${item.courseId}:${item.id}`}>
          <h4>{item.title}</h4><p className={styles.meta}>{item.courseName}{item.publishedAt ? ` · ${tronClassTime(item.publishedAt)}` : ''}</p>
          <p className={styles.literal}>{item.content}</p>
          {!inactive && typeof item.courseId === 'number' && <Link prefetch={false}
            href={schoolCourseHref(item.courseId, { tab: 'announcements' })}>查看課程公告</Link>}
        </li>)}
      </ul>}
      {showMaterials && !!snapshot?.materials.length && <ul className={styles.items} aria-label="TronClass 教材">
        {snapshot.materials.map(material => <li key={`${material.courseId}:${material.id}`}>
          <h4>{material.title}</h4><p className={styles.meta}>{material.courseName}</p>
          {material.content && <p className={styles.literal}>{material.content}</p>}
          {material.files.map((file, index) => {
            const action = result.actions.find(action => action.kind === 'download_material' && action.courseId === material.courseId && String(action.activityId) === String(material.id) && action.uploadKey === tronClassUploadKey(file.downloadHref));
            return action ? null : <p key={index} className={styles.meta}>{file.name}{!file.allowDownload ? ' · 此附件未開放下載' : !result.capabilities.downloadMaterials ? ' · 尚未允許助理下載' : ' · 尚無可確認的下載方式'}</p>;
          })}
          {!inactive && result.actions.map(action => action.kind === 'download_material' && action.courseId === material.courseId && String(action.activityId) === String(material.id)
            ? <AgentMaterialDownload key={`${action.id}:${result.requestId}`} action={action} client={client} disabled={pending} onAuthorityChanged={invalidate} /> : null)}
          {!inactive && typeof material.courseId === 'number' && <Link prefetch={false}
            href={schoolCourseHref(material.courseId, { tab: 'materials' })}>查看課程教材</Link>}
        </li>)}
      </ul>}
      {snapshot?.partial && <p className={styles.notice}>部分資料尚未查詢完成，這份清單可能不完整。請依下方紀錄重新查詢。</p>}
      {!!snapshot?.errors.length && <ul className={styles.meta}>{snapshot.errors.map((item, index) => <li key={index}>{item.message}</li>)}</ul>}
      {selected && selectedCourseRole === 'student' && !inactive && submissionClient && directSubmitState === 'checking' &&
        <p role="status" className={styles.meta}>正在確認助理繳交權限…</p>}
      {selected && selectedCourseRole === 'student' && !inactive && submitting && directClient && <>
        <p className={styles.meta}>你已開啟「繳交 TronClass 作業」。送出前會再請你核對課程、作業與完整內容，按下確認才會送到 TronClass。</p>
        <TronClassAssignment key={`direct:${owner}:${context}:${result.revision}:${selected.courseId}:${selected.id}`}
          client={directClient} revision={result.revision} owner={owner} homework={selected} textOnly
          onClose={() => setSelected(null)} onBusy={() => undefined} onSubmitted={() => markSubmitted(selected.courseId, selected.id)}
          onConnectionChanged={invalidate} />
      </>}
      {selected && selectedCourseRole === 'student' && !inactive && submissionClient && directSubmitState === 'unknown' &&
        <p role="alert" className={styles.error}>目前無法確認助理繳交權限，這次只會幫你準備草稿。</p>}
      {selected && selectedCourseRole === 'student' && !inactive && (!submissionClient || directSubmitState === 'off' || directSubmitState === 'unknown') && <TronClassAssignment key={`${owner}:${context}:${result.revision}:${selected.courseId}:${selected.id}`}
        client={preparationClient} revision={result.revision} owner={owner} homework={selected} prepareOnly
        attachmentQuestion={composer}
        onContinueDraft={continueDraft} continueDraftDisabled={pending || continuing}
        initialDraft={returnDraft?.draft}
        canRestoreDraft={returnDraft ? draft => {
          const current = readTronClassDraftHandoff(returnDraft.id, returnDraft.scope);
          return !!current && !inactive && sameTronClassLocalDraft(current, draft);
        } : undefined}
        onClose={() => {
          if (handoffFlight.current) discardTronClassDraftHandoff(handoffFlight.current.id);
          handoffFlight.current = null;
          setSelected(null);
        }} onBusy={() => undefined} onSubmitted={() => markSubmitted(selected.courseId, selected.id)}
        onConnectionChanged={invalidate} />}
      {selected && selectedCourseRole === 'student' && !inactive && continuing && <div className={styles.actions}>
        <p role="status" className={styles.meta}>正在開啟這份作業，文字與附件已保留。</p>
        <button className="btn" disabled={pending} onClick={retryDraftNavigation}>重新開啟這份草稿</button>
      </div>}
      {selected && !inactive && navigationError && <p role="alert" className={styles.error}>{navigationError}</p>}
      <details className={styles.record}>
        <summary>操作紀錄與可用功能</summary>
        <p className={styles.meta}>查詢時間：{tronClassTime(result.fetchedAt)}</p>
        {result.steps.length > 0 && <ol>{result.steps.map(step => <li key={step.id}>
          <strong>{step.status === 'completed' ? '已完成' : step.status === 'partial' ? '部分完成' : '未執行'}</strong> · {step.message}
        </li>)}</ol>}
        <ul>
          <li>查詢課程資料：{result.capabilities.readCourseData ? '已開啟' : '尚未開啟'}</li>
          <li>下載教材：{result.capabilities.downloadMaterials ? '已開啟' : '尚未開啟'}</li>
          <li>準備作業預覽：{result.capabilities.prepareHomework ? '已開啟' : '尚未開啟'}</li>
          <li>助理代送作業：{!submissionClient ? '尚未開放，目前只會準備草稿' : submitting ? '已開啟，每次送出前都要你確認'
            : <>尚未開啟（可到<Link href="/settings?section=assistant">設定的助理權限</Link>開啟）</>}</li>
        </ul>
        {result.capabilities.limitations.map((limitation, index) => <p key={index} className={styles.meta}>{limitation}</p>)}
      </details>
    </>}
    {inactive && <p role="status" className={styles.notice}>連接或權限已更新，請重新查詢以使用目前的設定。</p>}
    <div className={styles.actions}>
      <button className="btn" disabled={pending} onClick={() => onAsk({ question, ...(retryRevision ? { revision: retryRevision } : {}) })}>重新查詢 TronClass</button>
      <button className={styles.textButton} onClick={() => setAccess(showAccess ? null : inactive ? 'current' : 'source')}>{showAccess ? '收起助理權限' : '管理 TronClass 助理權限'}</button>
      <Link href="/classroom?campus=pu" className={styles.textButton}>課程與作業</Link>
    </div>
    {showAccess && <TronClassAgentAccess client={client} compact revision={access === 'source' ? sourceRevision : undefined}
      expectedVersion={access === 'source' ? result?.grantVersion : undefined}
      onRead={grant => onGrantRead(grant, access === 'current')} onSaved={invalidate} onConnectionChanged={invalidate} />}
  </div>;
}

function AgentMaterialDownload({ action, client, disabled, onAuthorityChanged }: {
  action: Extract<TronClassAgentAction, { kind: 'download_material' }>;
  client: TronClassAgentClient;
  disabled: boolean;
  onAuthorityChanged: () => void;
}) {
  const [status, setStatus] = useState<'ready' | 'downloading' | 'downloaded' | 'failed'>('ready');
  const [message, setMessage] = useState('');
  const lifetime = useRef<AbortController | null>(null);
  const lock = useRef(false);
  const download = useCallback(async (controller: AbortController) => {
    if (lock.current || controller.signal.aborted) return;
    lock.current = true;
    setStatus('downloading');
    setMessage('');
    try {
      const file = await client.downloadMaterial({ courseId: action.courseId, activityId: action.activityId,
        uploadKey: action.uploadKey, revision: action.revision }, controller.signal);
      if (controller.signal.aborted) return;
      const href = URL.createObjectURL(file.blob);
      const link = document.createElement('a');
      link.href = href;
      link.download = file.filename;
      document.body.appendChild(link);
      try { link.click(); } finally {
        link.remove();
        setTimeout(() => URL.revokeObjectURL(href), 1000);
      }
      setStatus('downloaded');
      setMessage(`已開始下載 ${file.filename} · ${tronClassTime(new Date().toISOString())}`);
    } catch (reason) {
      if (controller.signal.aborted) return;
      setStatus('failed');
      setMessage(tronClassErrorMessage(reason));
      if (isTronClassAuthorityError(reason)) onAuthorityChanged();
    } finally { lock.current = false; }
  }, [action, client, onAuthorityChanged]);

  useEffect(() => {
    const controller = new AbortController();
    lifetime.current = controller;
    // A single explicit, verified download request may run immediately. Deferring
    // lets Strict Mode's first cleanup cancel before any network request begins.
    if (action.automatic) void Promise.resolve().then(() => {
      if (!controller.signal.aborted) void download(controller);
    });
    return () => controller.abort();
  }, [action.automatic, download]);

  return <div className={styles.download}>
    <button className="btn" disabled={disabled || status === 'downloading'}
      onClick={() => { if (lifetime.current) void download(lifetime.current); }}>
      {status === 'downloading' ? '正在下載' : status === 'downloaded' ? '再次下載' : '下載'} {action.name}
    </button>
    {message && <p role={status === 'failed' ? 'alert' : 'status'} className={status === 'failed' ? styles.error : styles.meta}>{message}</p>}
  </div>;
}
