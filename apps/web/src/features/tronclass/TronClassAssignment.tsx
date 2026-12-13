'use client';

import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { isTronClassActorRevoked } from '@campus/shared/src/tronClassIntegration';
import { isTronClassAcknowledgedReadbackResult } from '@campus/shared/src/tronClassSubmissionConfirmation';
import { decodeTronClassPreparationCancellation } from '@campus/shared/src/tronClassSubmissionCancellation';
import {
  tronClassErrorMessage,
  TronClassRequestError,
  type TronClassClient,
} from '@/lib/tronClassIntegrationClient';
import type {
  TronClassHomeworkItem,
  TronClassAcknowledgedReadbackConfirmation,
  TronClassPreparation,
  TronClassSubmissionReceipt,
  TronClassSubmissionResult,
} from '@/lib/tronClassIntegrationTypes';
import { tronClassWorkspaceHref } from '@/lib/tronClassWorkspaceLink';
import { SourceLink, tronClassTime } from './TronClassSource';
import { TronClassSubmissionHistory } from './TronClassSubmissionHistory';
import { TronClassAssignmentDetails } from './TronClassAssignmentDetails';
import { TronClassSubmissionAvailability } from './TronClassSubmissionAvailability';
import { sameTronClassDraftScope, type TronClassLocalDraft } from './tronClassLocalDraft';
import { useTronClassSchoolReturn } from './useTronClassSchoolReturn';
import { clearPendingOperation, legacyPendingOperationKey, pendingOperationId, pendingOperationKey, readPendingOperation, savePendingOperation } from './tronClassPendingOperation';
import styles from './tronclass.module.css';
import kit from '@/components/ui/Kit.module.css';

type Attachment = { id: string; file: File; status: 'ready' | 'uploading' | 'uploaded' | 'failed' };
type Phase = 'editing' | 'preview' | 'uploading' | 'submitting' | 'unknown' | 'submitted' | 'confirmed';
type AssignmentClient = Pick<TronClassClient, 'prepare' | 'upload' | 'submit' | 'reconcile'> &
  Partial<Pick<TronClassClient, 'downloadSubmissionAttachment' | 'cancelPreparation' | 'recoverOperation'>>;
type OperationScope = {
  client: AssignmentClient;
  owner: string;
  revision: string;
  courseId: number;
  homeworkId: number;
  operationId: string;
  storageKey: string;
};
const PENDING_CHANGED = '瀏覽器的操作紀錄已變更，請重新開啟作業後核對。';
const MAX_TOTAL_BYTES = 20 * 1024 * 1024;
const MAX_FILE_BYTES = 10 * 1024 * 1024;
const MAX_FILES = 4;

function connectionChanged(reason: unknown): reason is TronClassRequestError {
  return reason instanceof TronClassRequestError && isTronClassActorRevoked(reason.code);
}

function sizeLabel(size: number): string {
  if (size < 1024) return `${size} B`;
  return size >= 1024 * 1024
    ? `${(size / (1024 * 1024)).toFixed(1)} MB`
    : `${(size / 1024).toFixed(1)} KB`;
}

function preparationLimits(preparation: TronClassPreparation | null) {
  if (preparation?.rules?.status === 'confirmed') {
    return {
      confirmed: true,
      allowsText: preparation.rules.allowsText,
      allowsAttachments: preparation.rules.allowsAttachments,
      maxFiles: Math.min(MAX_FILES, preparation.maxFiles),
      maxFileBytes: Math.min(MAX_FILE_BYTES, preparation.maxFileBytes),
      maxTotalBytes: Math.min(MAX_TOTAL_BYTES, preparation.rules.maxTotalBytes),
      contentTypes: preparation.allowedContentTypes,
    };
  }
  // A local draft can contain text and files while school submission is unavailable.
  return {
    confirmed: false, allowsText: true, allowsAttachments: true,
    maxFiles: MAX_FILES, maxFileBytes: MAX_FILE_BYTES, maxTotalBytes: MAX_TOTAL_BYTES,
    contentTypes: [] as string[],
  };
}

function confirmationScope(preparation: TronClassPreparation) {
  // Match the native editor: refreshing a read timestamp does not change the
  // assignment, but school requirements must still match what the student saw.
  const details = preparation.details?.status === 'available'
    ? { ...preparation.details, fetchedAt: undefined }
    : preparation.details;
  return JSON.stringify([
    preparation.revision,
    preparation.courseId,
    preparation.homeworkId,
    preparation.title,
    preparation.description,
    preparation.deadline,
    preparation.canSubmit,
    preparation.rules,
    preparation.maxFiles,
    preparation.maxFileBytes,
    preparation.allowedContentTypes,
    details,
  ]);
}

// Only the question is shared with the conversation. Files stay with this scoped homework.
export type AttachmentQuestion = {
  question: string;
  edit: (value: string) => void;
  fieldId: string;
};

export function TronClassAssignment({
  client,
  revision,
  owner,
  studentKey,
  homework,
  onClose,
  onBusy,
  onConnectionChanged,
  onSubmitted,
  prepareOnly = false,
  attachmentQuestion,
  initialDraft,
  onDraftChange,
  onContinueDraft,
  continueDraftDisabled = false,
  canRestoreDraft,
  onDraftRestored,
  anchored = false,
  textOnly = false,
}: {
  client: AssignmentClient;
  revision: string;
  owner: string;
  studentKey?: string | null;
  homework: TronClassHomeworkItem;
  onClose: () => void;
  onBusy: (busy: boolean) => void;
  onConnectionChanged: (reason?: unknown) => void;
  onSubmitted: () => void;
  /** An Agent can prepare locally without inheriting manual submission authority. */
  prepareOnly?: boolean;
  attachmentQuestion?: AttachmentQuestion;
  /** Only the enclosing verified school identity may supply a draft. */
  initialDraft?: TronClassLocalDraft;
  onDraftChange?: (draft: TronClassLocalDraft | null) => void;
  /** Explicit local handoff only; this never grants Agent submission authority. */
  onContinueDraft?: (draft: TronClassLocalDraft) => void;
  continueDraftDisabled?: boolean;
  /** The panel owns the homework anchor only when it replaces the homework list. */
  anchored?: boolean;
  /** Recheck a handoff after the fresh prepare, before exposing its contents. */
  canRestoreDraft?: (draft: TronClassLocalDraft) => boolean;
  onDraftRestored?: (draft: TronClassLocalDraft) => boolean | void;
  /** The assistant card submits text only; attachments stay on the homework page. */
  textOnly?: boolean;
}) {
  const fieldId = useId();
  const [preparation, setPreparation] = useState<TronClassPreparation | null>(null);
  const [preparing, setPreparing] = useState(true);
  const [schoolVisit, setSchoolVisit] = useState<'waiting' | 'checking' | 'checked' | null>(null);
  const waitForSchoolReturn = useTronClassSchoolReturn();
  const cancelSchoolReturn = useRef<(() => void) | null>(null);
  const currentReturnRead = useRef<() => void>(() => {});
  const [prepareEpoch, setPrepareEpoch] = useState(0);
  const [prepareError, setPrepareError] = useState('');
  const [error, setError] = useState('');
  const [content, setContent] = useState('');
  const [pickingFiles, setPickingFiles] = useState(false);
  const [files, setFiles] = useState<Attachment[]>([]);
  const [phase, setPhase] = useState<Phase>('editing');
  const currentPhase = useRef<Phase>(phase);
  currentPhase.current = phase;
  const [confirmed, setConfirmed] = useState(false);
  const confirmedScope = useRef<string | null>(null);
  const [receipt, setReceipt] = useState<TronClassSubmissionReceipt | null>(null);
  const [readbackConfirmation, setReadbackConfirmation] = useState<TronClassAcknowledgedReadbackConfirmation | null>(null);
  const [restored, setRestored] = useState(false);
  const [checking, setChecking] = useState(false);
  const [recovering, setRecovering] = useState(false);
  const [operationLookupFailed, setOperationLookupFailed] = useState(false);
  const [lookupEpoch, setLookupEpoch] = useState(0);
  const [cancelling, setCancelling] = useState(false);
  const [copyMessage, setCopyMessage] = useState('');
  const [draftRecovered, setDraftRecovered] = useState(false);
  const [readingHistoryFile, setReadingHistoryFile] = useState(false);
  const historyFileRead = useRef<AbortController | null>(null);
  const appendHistoryFile = useRef<(file: File) => void>(() => {});
  const draftToRestore = useRef((!prepareOnly || !!onContinueDraft) && initialDraft &&
    sameTronClassDraftScope(initialDraft, homework.courseId, homework.id) ? initialDraft : null);
  const draftOrigin = useRef({ client, owner, studentKey, revision, courseId: homework.courseId, homeworkId: homework.id });
  const [awaitingDraftRecovery, setAwaitingDraftRecovery] = useState((!prepareOnly || !!onContinueDraft) && !!initialDraft &&
    sameTronClassDraftScope(initialDraft, homework.courseId, homework.id));
  const alive = useRef(true);
  const lock = useRef(false);
  const operation = useRef<string | null>(null);
  const activeScope = useRef({ client, owner, studentKey, revision, courseId: homework.courseId, homeworkId: homework.id });
  activeScope.current = { client, owner, studentKey, revision, courseId: homework.courseId, homeworkId: homework.id };
  const title = useRef<HTMLHeadingElement>(null);
  const answer = useRef<HTMLTextAreaElement>(null);
  const previewTitle = useRef<HTMLHeadingElement>(null);
  const receiptTitle = useRef<HTMLHeadingElement>(null);
  const previousPhase = useRef<Phase>(phase);
  const callbacks = useRef({ onConnectionChanged, onBusy, onSubmitted, onDraftChange,
    canRestoreDraft, onDraftRestored });
  useEffect(() => {
    callbacks.current = { onConnectionChanged, onBusy, onSubmitted, onDraftChange,
      canRestoreDraft, onDraftRestored };
  }, [onConnectionChanged, onBusy, onSubmitted, onDraftChange, canRestoreDraft, onDraftRestored]);
  const storageKey = pendingOperationKey(owner, studentKey, revision, homework.courseId, homework.id);
  const oldKey = legacyPendingOperationKey(owner, homework.courseId, homework.id);
  const working = phase === 'uploading' || phase === 'submitting' || checking || cancelling || recovering;
  const completed = phase === 'submitted' || phase === 'confirmed';
  const handoffEditor = prepareOnly && !!onContinueDraft;
  const submissionAllowed = !prepareOnly && !prepareError && preparation?.canSubmit === true &&
    preparation.rules?.status === 'confirmed';
  const editorPreparation = submissionAllowed ? preparation : null;
  const limits = preparationLimits(editorPreparation);
  const canAddAttachments = !textOnly && limits.allowsAttachments && limits.maxFiles > 0 &&
    limits.maxFileBytes > 0 && limits.maxTotalBytes > 0;

  function captureOperation(operationId: string): Readonly<OperationScope> {
    return Object.freeze({ client, owner, revision, courseId: homework.courseId, homeworkId: homework.id, operationId, storageKey });
  }

  function operationCurrent(expected: Readonly<OperationScope>) {
    const current = activeScope.current;
    return alive.current && current.client === expected.client && current.owner === expected.owner &&
      current.revision === expected.revision && current.courseId === expected.courseId &&
      current.homeworkId === expected.homeworkId && current.studentKey === studentKey && operation.current === expected.operationId;
  }

  function clearPending(expected: Readonly<OperationScope>): 'cleared' | 'changed' | 'unavailable' | 'stale' {
    if (!operationCurrent(expected)) return 'stale';
    try {
      return clearPendingOperation(expected.storageKey, expected.operationId);
    } catch {
      return 'unavailable';
    }
  }

  function finishPending(expected: Readonly<OperationScope>, failureMessage: string): boolean {
    const cleared = clearPending(expected);
    if (cleared === 'cleared') return operationCurrent(expected);
    if (cleared !== 'stale' && operationCurrent(expected)) {
      setPhase('unknown');
      setError(cleared === 'changed' ? PENDING_CHANGED : failureMessage);
    }
    return false;
  }

  useEffect(() => {
    // A recovered draft stays hidden until a fresh prepare confirms its scope.
    // This callback only retains local text/File handles, never upload status.
    if (prepareOnly || draftToRestore.current) return;
    callbacks.current.onDraftChange?.(completed || (!content && !files.length) ? null : {
      courseId: homework.courseId, homeworkId: homework.id, content,
      files: files.map(({ file }) => file),
    });
  }, [content, files, completed, homework.courseId, homework.id, prepareOnly]);

  useEffect(() => {
    alive.current = true;
    title.current?.focus();
    title.current?.scrollIntoView?.({ block: 'start', behavior: 'instant' });
    return () => {
      alive.current = false;
      callbacks.current.onBusy(false);
    };
  }, []);

  useEffect(() => {
    if (phase === 'preview') previewTitle.current?.focus();
    if (phase === 'submitted' || phase === 'confirmed') receiptTitle.current?.focus();
    if (phase === 'editing' && previousPhase.current === 'preview') answer.current?.focus();
    previousPhase.current = phase;
  }, [phase]);

  useEffect(() => {
    if (prepareOnly) {
      // Agent preparation never resumes a separate manual submission operation.
      // eslint-disable-next-line react-hooks/set-state-in-effect -- scoped preparation has no submission journal to restore
      setRestored(true);
      return;
    }
    const controller = new AbortController();
    setRecovering(false);
    setOperationLookupFailed(false);
    const restore = (id: string) => {
      operation.current = id;
      setConfirmed(false);
      setPhase('unknown');
    };
    let legacy: string | null = null;
    try {
      const existing = readPendingOperation(storageKey);
      if (existing) {
        restore(existing);
        setRestored(true);
        return;
      }
      legacy = pendingOperationId(sessionStorage.getItem(oldKey));
    } catch {
      // Local storage failures cannot authorize a new dispatch.
    }
    const lookup = client.recoverOperation;
    if (!lookup || (!legacy && !lookupEpoch)) {
      setRestored(true);
      return;
    }
    // Previously a key identified only the nuni owner. Ask the server before importing
    // it into a school identity. A manual lookup can also recover a lost final claim.
    const hint = legacy ?? undefined;
    setRecovering(true);
    setRestored(false);
    const findOperation = async () => {
      const id = await lookup(homework.courseId, homework.id, revision, hint, controller.signal);
      // The unscoped legacy ID can belong to another school student on this account.
      if (!id && hint && lookupEpoch && !controller.signal.aborted) {
        return lookup(homework.courseId, homework.id, revision, undefined, controller.signal);
      }
      return id;
    };
    void findOperation().then(id => {
      if (controller.signal.aborted) return;
      if (!id) {
        if (lookupEpoch) setCopyMessage('未找到這份作業可查證的站內繳交操作。');
        return;
      }
      try {
        if (!savePendingOperation(storageKey, id)) {
          setOperationLookupFailed(true);
          setError(PENDING_CHANGED);
          const saved = readPendingOperation(storageKey);
          if (saved) restore(saved);
          return;
        }
        if (legacy === id && sessionStorage.getItem(oldKey) === id) sessionStorage.removeItem(oldKey);
      } catch {
        // The verified server operation stays recoverable even if the browser cannot persist it.
      }
      restore(id);
    }, reason => {
      if (controller.signal.aborted) return;
      setOperationLookupFailed(true);
      if (connectionChanged(reason)) callbacks.current.onConnectionChanged(reason);
      else setError(tronClassErrorMessage(reason));
    }).finally(() => {
      if (!controller.signal.aborted) { setRecovering(false); setRestored(true); }
    });
    return () => controller.abort();
  }, [storageKey, oldKey, client, revision, homework.courseId, homework.id, lookupEpoch, prepareOnly]);

  useEffect(() => {
    if (prepareOnly || (phase !== 'editing' && phase !== 'preview')) return;
    function fromOtherTab(event: StorageEvent) {
      if (event.key !== storageKey || !pendingOperationId(event.newValue) || lock.current || operation.current) return;
      try {
        const id = readPendingOperation(storageKey);
        if (id) {
          operation.current = id;
          setConfirmed(false);
          setPhase('unknown');
        }
      } catch { /* A manual journal lookup is still available. */ }
    }
    window.addEventListener('storage', fromOtherTab);
    return () => window.removeEventListener('storage', fromOtherTab);
  }, [phase, prepareOnly, storageKey]);

  useEffect(() => {
    let current = true;
    const expected = { client, owner, studentKey, revision, courseId: homework.courseId, homeworkId: homework.id };
    const preparingOperation = operation.current;
    const sameScope = () => current && alive.current && activeScope.current.client === expected.client &&
      activeScope.current.owner === expected.owner && activeScope.current.revision === expected.revision &&
      activeScope.current.courseId === expected.courseId && activeScope.current.homeworkId === expected.homeworkId &&
      activeScope.current.studentKey === expected.studentKey;
    void client.prepare(homework.courseId, homework.id, revision).then(
      (value) => {
        if (!sameScope()) return;
        if (
          value.revision !== revision ||
          value.courseId !== homework.courseId ||
          value.homeworkId !== homework.id
        ) {
          callbacks.current.onConnectionChanged();
          return;
        }
        setPreparation(value);
        setSchoolVisit(visit => visit === 'checking' ? 'checked' : visit);
        const draft = draftToRestore.current;
        if (draft) {
          // A new handoff cannot be mistaken for an earlier, unresolved school
          // submission. Reopen or explicitly retry after the original operation.
          if ((callbacks.current.canRestoreDraft || callbacks.current.onDraftRestored) &&
              (preparingOperation || operation.current || currentPhase.current !== 'editing')) {
            setPrepareError('這份作業有先前的繳交需要核對，帶入的草稿尚未接手。請先核對原操作，再重新開啟草稿。');
            setPreparing(false);
            return;
          }
        }
        setPrepareError('');
        setPreparing(false);
      },
      (reason) => {
        if (!sameScope()) return;
        if (connectionChanged(reason)) {
          callbacks.current.onConnectionChanged(reason);
          return;
        }
        setPreparation(null);
        setSchoolVisit(visit => visit === 'checking' ? 'checked' : visit);
        setConfirmed(false);
        setPrepareError(tronClassErrorMessage(reason));
        setPreparing(false);
      },
    );
    return () => {
      current = false;
    };
  }, [client, owner, studentKey, homework.courseId, homework.id, revision, prepareEpoch]);

  useEffect(() => {
    const draft = draftToRestore.current;
    // A new local draft must not consume or replace an unresolved school write.
    // The operation lookup can finish after prepare; wait for both reads.
    if (!alive.current || !draft || preparing || prepareError || !preparation || !restored || recovering || operationLookupFailed ||
        phase !== 'editing' || operation.current || lock.current) return;
    const original = draftOrigin.current;
    if (original.client !== client || original.owner !== owner || original.studentKey !== studentKey ||
        original.revision !== revision || original.courseId !== homework.courseId || original.homeworkId !== homework.id ||
        preparation.revision !== revision || preparation.courseId !== homework.courseId || preparation.homeworkId !== homework.id) {
      draftToRestore.current = null;
      setAwaitingDraftRecovery(false);
      setPrepareError('這份草稿交接已失效，請返回助理重新帶入。');
      return;
    }
    if (callbacks.current.canRestoreDraft?.(draft) === false || callbacks.current.onDraftRestored?.(draft) === false) {
      draftToRestore.current = null;
      setAwaitingDraftRecovery(false);
      setError('這份草稿交接已失效，請返回助理重新帶入。');
      return;
    }
    draftToRestore.current = null;
    setContent(draft.content);
    setFiles(draft.files.map((file) => ({ id: crypto.randomUUID(), file, status: 'ready' })));
    setDraftRecovered(true);
    setAwaitingDraftRecovery(false);
  }, [client, owner, studentKey, revision, homework.courseId, homework.id, preparation,
    preparing, prepareError, restored, recovering, operationLookupFailed, phase]);

  function continueDraft() {
    if (!prepareOnly || !onContinueDraft || continueDraftDisabled || working || preparing ||
        prepareError || !preparation || !restored || awaitingDraftRecovery || !alive.current ||
        (phase !== 'editing' && phase !== 'preview')) return;
    const issue = validatePayload();
    if (issue) {
      setError(issue);
      return;
    }
    try {
      onContinueDraft({ courseId: homework.courseId, homeworkId: homework.id, content,
        files: files.map(({ file }) => file) });
      setError('');
    } catch {
      setError('目前無法帶入草稿，文字與附件仍保留。請再試一次。');
    }
  }

  function rememberLocalDraft(nextContent: string, nextFiles: Attachment[]) {
    if (prepareOnly) return;
    callbacks.current.onDraftChange?.(!nextContent && !nextFiles.length ? null : {
      courseId: homework.courseId, homeworkId: homework.id,
      content: nextContent, files: nextFiles.map(({ file }) => file),
    });
  }

  // The student can keep typing or changing local files while the school's file downloads.
  useLayoutEffect(() => {
    appendHistoryFile.current = (file) => {
      if (addFiles([file])) setCopyMessage(`已將 ${file.name} 加入本頁草稿。`);
    };
  });

  useLayoutEffect(() => () => {
    cancelSchoolReturn.current?.();
    historyFileRead.current?.abort();
  }, [client, owner, revision, homework.courseId, homework.id]);

  function cancelHistoryFileRead() {
    historyFileRead.current?.abort();
    historyFileRead.current = null;
    setReadingHistoryFile(false);
  }

  async function reuseHistoryFile(submissionId: string, uploadId: number) {
    if (!client.downloadSubmissionAttachment || historyFileRead.current || phase !== 'editing' ||
      prepareOnly || !canAddAttachments || awaitingDraftRecovery) return;
    const controller = new AbortController();
    historyFileRead.current = controller;
    setReadingHistoryFile(true);
    setCopyMessage('');
    setError('');
    try {
      const { blob, filename } = await client.downloadSubmissionAttachment({
        courseId: homework.courseId, homeworkId: homework.id, submissionId, uploadId, revision,
      }, controller.signal);
      if (!controller.signal.aborted) appendHistoryFile.current(new File([blob], filename, { type: blob.type }));
    } catch (reason) {
      if (!controller.signal.aborted) {
        if (connectionChanged(reason) || (reason instanceof TronClassRequestError &&
          ['SESSION_CHANGED', 'SIGN_IN_REQUIRED'].includes(reason.code))) callbacks.current.onConnectionChanged(reason);
        else setError(tronClassErrorMessage(reason));
      }
    } finally {
      if (historyFileRead.current === controller) {
        historyFileRead.current = null;
        if (alive.current) setReadingHistoryFile(false);
      }
    }
  }

  function addFiles(list: FileList | File[] | null) {
    if (!list || working || awaitingDraftRecovery || (prepareOnly && continueDraftDisabled) || phase !== 'editing') return;
    const next = [
      ...files,
      ...Array.from(list).map((file) => ({
        id: crypto.randomUUID(),
        file,
        status: 'ready' as const,
      })),
    ];
    const issue = validateFiles(next);
    if (issue) {
      setError(issue);
      return;
    }
    operation.current = null;
    const ready = next.map((item) => ({ ...item, status: 'ready' as const }));
    rememberLocalDraft(content, ready);
    setFiles(ready);
    setError('');
    return true;
  }

  function validateFiles(values: Attachment[], preparationValue = editorPreparation): string | null {
    const rules = preparationLimits(preparationValue);
    if (values.length > 0 && (!rules.allowsAttachments || rules.maxFiles === 0 ||
      rules.maxFileBytes === 0 || rules.maxTotalBytes === 0)) {
      return 'nuni 目前未開放這份作業的附件繳交，請移除附件，或到 TronClass 完成繳交。';
    }
    if (values.length > rules.maxFiles) return `一次最多可加入 ${rules.maxFiles} 個附件。`;
    if (values.some(({ file }) => !file.name || file.name.length > 200 || /[\\/\u0000-\u001f\u007f]/.test(file.name)))
      return '附件名稱須在 200 字以內，請移除無法使用的字元後重新選取。';
    if (values.some((item) => item.file.size === 0)) return '附件是空白檔案，請重新選擇。';
    if (values.some((item) => item.file.size > rules.maxFileBytes))
      return `單一附件不可超過 ${sizeLabel(rules.maxFileBytes)}。`;
    if (values.reduce((sum, item) => sum + item.file.size, 0) > rules.maxTotalBytes)
      return `附件合計不可超過 ${sizeLabel(rules.maxTotalBytes)}。`;
    if (values.some(({ file }) => file.type.length > 100 ||
      !/^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+$/i.test(file.type || 'application/octet-stream')))
      return '其中有無法辨識格式的附件，請重新選取檔案。';
    if (
      rules.contentTypes.length &&
      values.some((item) => !rules.contentTypes.includes(item.file.type || 'application/octet-stream'))
    )
      return '其中有目前無法在 nuni 繳交的檔案格式，請調整附件或至 TronClass 處理。';
    return null;
  }

  function validatePayload(preparationValue = editorPreparation, requireConfirmed = false): string | null {
    const rules = preparationLimits(preparationValue);
    if (requireConfirmed && !rules.confirmed)
      return '尚未確認這份作業的繳交規則，請重新讀取後再試。';
    if (!content.trim() && files.length === 0) return '請先輸入作業內容或加入附件。';
    if (content.length > 20000) return '作業文字最多 20,000 字，較長內容請改用附件。';
    if (content.trim() && !rules.allowsText)
      return '目前可在 nuni 以附件繳交，請將文字整理在附件內，並清空本頁的作業內容後再送出。';
    return validateFiles(files, preparationValue);
  }

  function preview() {
    if (working || !restored || awaitingDraftRecovery || (prepareOnly && continueDraftDisabled) || phase !== 'editing') return;
    const issue = validatePayload();
    if (issue) {
      setError(issue);
      return;
    }
    cancelHistoryFileRead();
    setError('');
    setConfirmed(false);
    setPhase('preview');
  }

  function acceptResult(value: TronClassSubmissionResult, expected: Readonly<OperationScope>) {
    if (!operationCurrent(expected)) return;
    const { operationId, courseId, homeworkId } = expected;
    if (value.status === 'confirmed') {
      if (!isTronClassAcknowledgedReadbackResult(value, {
        operationId, courseId, homeworkId,
      })) {
        setPhase('unknown');
        return;
      }
      if (!finishPending(expected, '原操作已確認，但瀏覽器紀錄尚未更新。請再次查證原操作。')) return;
      operation.current = null;
      draftToRestore.current = null;
      setAwaitingDraftRecovery(false);
      callbacks.current.onDraftChange?.(null);
      setReceipt(null);
      setReadbackConfirmation(value.confirmation);
      setPhase('confirmed');
      setError('');
      callbacks.current.onSubmitted();
      return;
    }
    const result = value.receipt;
    const verified =
      value.operationId === operationId &&
      value.status === 'submitted' &&
      result?.status === 'submitted' &&
      result.source === 'tronclass' &&
      result.courseId === courseId &&
      result.homeworkId === homeworkId &&
      !!result.id &&
      Number.isFinite(Date.parse(result.submittedAt));
    if (verified && result) {
      if (!finishPending(expected, '原操作已確認，但瀏覽器紀錄尚未更新。請再次查證原操作。')) return;
      operation.current = null;
      draftToRestore.current = null;
      setAwaitingDraftRecovery(false);
      callbacks.current.onDraftChange?.(null);
      setReadbackConfirmation(null);
      setReceipt(result);
      setPhase('submitted');
      setError('');
      callbacks.current.onSubmitted();
    } else {
      setPhase('unknown');
    }
  }

  async function submit() {
    if (prepareOnly || lock.current || phase !== 'preview' || !confirmed || !submissionAllowed || preparing || !restored)
      return;
    lock.current = true;
    callbacks.current.onBusy(true);
    setError('');
    setPhase('uploading');
    const operationId = operation.current ?? crypto.randomUUID();
    operation.current = operationId;
    const expected = captureOperation(operationId);
    let dispatched = false;
    let prepared = false;
    let journalSaved = false;
    try {
      const latest = await client.prepare(homework.courseId, homework.id, revision);
      if (!operationCurrent(expected)) return;
      if (
        latest.revision !== revision ||
        latest.courseId !== homework.courseId ||
        latest.homeworkId !== homework.id
      ) {
        callbacks.current.onConnectionChanged();
        return;
      }
      setPreparation(latest);
      prepared = true;
      if (!latest.canSubmit) {
        setPhase('editing');
        setConfirmed(false);
        setError(latest.blockedReason || '這份作業目前無法從 nuni 繳交，請查看原作業。');
        return;
      }
      const issue = validatePayload(latest, true);
      if (issue) {
        setPhase('editing');
        setConfirmed(false);
        setError(issue);
        return;
      }
      if (confirmationScope(latest) !== confirmedScope.current) {
        setPhase('editing');
        setConfirmed(false);
        setError('校方作業條件已變更，請查看最新要求並重新預覽。');
        return;
      }
      try {
        // Same-origin tabs reserve the local marker serially where the Web Locks API is available.
        // The server's transactional school-task lock also protects clients on different devices.
        const reserve = () => operationCurrent(expected) && savePendingOperation(storageKey, expected.operationId);
        const saved = navigator.locks ? await navigator.locks.request(storageKey, reserve) : reserve();
        if (!operationCurrent(expected)) return;
        if (!saved) {
          operation.current = readPendingOperation(storageKey);
          setConfirmed(false);
          setPhase('unknown');
          setError(PENDING_CHANGED);
          return;
        }
      } catch {
        operation.current = null;
        setPhase('editing');
        setConfirmed(false);
        setError('此瀏覽器無法保留繳交查證紀錄，請允許網站儲存空間後重試，或開啟原作業。');
        return;
      }
      journalSaved = true;
      for (const attachment of files) {
        if (!operationCurrent(expected)) return;
        if (attachment.status === 'uploaded') continue;
        setFiles((items) =>
          items.map((item) =>
            item.id === attachment.id ? { ...item, status: 'uploading' } : item,
          ),
        );
        try {
          const uploaded = await client.upload({
            courseId: homework.courseId,
            homeworkId: homework.id,
            revision,
            operationId,
            fileId: attachment.id,
            file: attachment.file,
          });
          if (!operationCurrent(expected)) return;
          if (
            uploaded.status !== 'uploaded' ||
            uploaded.fileId !== attachment.id ||
            uploaded.size !== attachment.file.size
          )
            throw new Error('UPLOAD_NOT_CONFIRMED');
          setFiles((items) =>
            items.map((item) =>
              item.id === attachment.id ? { ...item, status: 'uploaded' } : item,
            ),
          );
        } catch (reason) {
          if (operationCurrent(expected))
            setFiles((items) =>
              items.map((item) =>
                item.id === attachment.id ? { ...item, status: 'failed' } : item,
              ),
            );
          throw reason;
        }
      }
      if (!operationCurrent(expected)) return;
      setPhase('submitting');
      dispatched = true;
      const result = await client.submit({
        courseId: homework.courseId,
        homeworkId: homework.id,
        revision,
        operationId,
        content,
        attachments: files.map((file) => file.id),
        confirmed: true,
      });
      if (!operationCurrent(expected)) return;
      acceptResult(result, expected);
    } catch (reason) {
      if (!operationCurrent(expected)) return;
      if (!journalSaved) {
        // Nothing was dispatched before the recovery ID could be retained.
        operation.current = null;
        setFiles((items) => items.map((item) => ({ ...item, status: 'ready' })));
      }
      if (connectionChanged(reason)) {
        // A recorded operation survives reconnecting for read-only checks or
        // explicit preparation cancellation; a session error cannot clear it.
        callbacks.current.onConnectionChanged(reason);
        return;
      }
      if (!prepared) {
        setPreparation(null);
        setPrepareError(tronClassErrorMessage(reason));
      }
      setPhase(journalSaved ? 'unknown' : 'editing');
      setError(
        dispatched ? '尚未收到可核對的繳交結果，請先查證這次送出。'
          : journalSaved ? '附件準備中斷，請先停止這次準備，再重新預覽送出。'
          : prepared ? tronClassErrorMessage(reason) : '',
      );
    } finally {
      lock.current = false;
      if (alive.current) {
        if (!operationCurrent(expected)) {
          setPhase(value => value === 'uploading' || value === 'submitting'
            ? journalSaved ? 'unknown' : 'editing' : value);
        }
        callbacks.current.onBusy(false);
      }
    }
  }

  async function reconcile() {
    if (lock.current || !operation.current || phase !== 'unknown') return;
    const expected = captureOperation(operation.current);
    lock.current = true;
    callbacks.current.onBusy(true);
    setChecking(true);
    setError('');
    try {
      const result = await expected.client.reconcile(expected.operationId, expected.revision);
      if (!operationCurrent(expected)) return;
      acceptResult(result, expected);
    } catch (reason) {
      if (!operationCurrent(expected)) return;
      if (connectionChanged(reason)) {
        callbacks.current.onConnectionChanged(reason);
        return;
      }
      if (
        reason instanceof TronClassRequestError &&
        reason.code === 'TRONCLASS_SUBMISSION_NOT_STARTED'
      ) {
        // Only this explicit server verdict proves the final write was never dispatched.
        if (!finishPending(expected, '已確認未送出，但瀏覽器紀錄尚未更新。請再次查證後再編輯。')) return;
        operation.current = null;
        confirmedScope.current = null;
        setFiles((items) => items.map((item) => ({ ...item, status: 'ready' })));
        setConfirmed(false);
        setPhase('editing');
        setError('已確認未送出，請重新核對後再繳交。');
      } else setError(tronClassErrorMessage(reason));
    } finally {
      lock.current = false;
      if (alive.current) {
        setChecking(false);
        callbacks.current.onBusy(false);
      }
    }
  }

  async function cancelPreparation() {
    if (prepareOnly || !client.cancelPreparation || lock.current || !alive.current ||
      !operation.current || phase !== 'unknown') return;
    const expected = captureOperation(operation.current);
    lock.current = true;
    callbacks.current.onBusy(true);
    setCancelling(true);
    setError('');
    try {
      const value = await client.cancelPreparation({ operationId: expected.operationId, revision: expected.revision,
        courseId: expected.courseId, homeworkId: expected.homeworkId });
      if (!operationCurrent(expected)) return;
      const result = decodeTronClassPreparationCancellation(value, expected);
      if (!result) throw new TronClassRequestError('INVALID_RESPONSE', '尚未收到可確認的回覆，請稍後重新查詢。');
      if (result.status !== 'cancelled') {
        setError('這次送出尚未確認可停止，請繼續查證原操作。');
        return;
      }
      if (!finishPending(expected, '已停止準備，但瀏覽器紀錄尚未更新。請再次停止準備，清除紀錄後再編輯。')) return;
      operation.current = null;
      confirmedScope.current = null;
      setFiles((items) => items.map((item) => ({ ...item, status: 'ready' })));
      setConfirmed(false);
      setPhase('editing');
      setError('已停止這次準備。內容與附件已保留，請重新預覽後再繳交。');
    } catch (reason) {
      if (!operationCurrent(expected)) return;
      if (connectionChanged(reason)) callbacks.current.onConnectionChanged(reason);
      else setError(tronClassErrorMessage(reason));
    } finally {
      lock.current = false;
      // A refreshed client can keep this component mounted. Release only this
      // request's UI lock; the stale result never clears or edits its operation.
      if (alive.current) {
        setCancelling(false);
        callbacks.current.onBusy(false);
      }
    }
  }

  async function copyContent() {
    if (!content) return;
    try {
      await navigator.clipboard.writeText(content);
      if (alive.current) setCopyMessage('已複製作業內容。');
    } catch {
      if (alive.current) setCopyMessage('請選取作業文字後複製。');
    }
  }

  function retryPreparation() {
    if (preparing || working) return;
    cancelHistoryFileRead();
    setPreparing(true);
    setPrepareError('');
    setConfirmed(false);
    setPrepareEpoch((value) => value + 1);
  }

  useLayoutEffect(() => {
    currentReturnRead.current = () => {
      cancelSchoolReturn.current?.();
      if (lock.current || working || prepareOnly || completed) return;
      if (phase === 'unknown') {
        setSchoolVisit(null);
        void reconcile();
        return;
      }
      setSchoolVisit('checking');
      cancelHistoryFileRead();
      setPreparing(true);
      setPrepareError('');
      confirmedScope.current = null;
      setConfirmed(false);
      setPrepareEpoch(value => value + 1);
    };
  });
  function visitSchool() {
    if (prepareOnly || working || completed) return;
    confirmedScope.current = null;
    setConfirmed(false);
    setSchoolVisit('waiting');
    cancelSchoolReturn.current = waitForSchoolReturn(() => currentReturnRead.current());
  }

  const history = preparation?.history;
  const latestVersion = history?.entries.find(entry => entry.isLatest && entry.id === history.latestId);
  const observedSubmission = schoolVisit === 'checked' && !preparing && !prepareError &&
    history?.state === 'available' && latestVersion?.state === 'submitted' ? latestVersion.id : null;
  useEffect(() => {
    if (observedSubmission) callbacks.current.onSubmitted();
  }, [observedSubmission]);
  const previous = preparation?.receipt;
  const hasSchoolSubmission = latestVersion ? latestVersion.state === 'submitted' : !!previous || homework.submitted === true;
  const blocked = !preparing && !submissionAllowed;
  const localPreview = phase === 'preview' && !submissionAllowed;
  const displayTitle = preparation?.title ?? homework.title;
  const picker = handoffEditor && canAddAttachments && attachmentQuestion;
  const pickerOpen = picker && pickingFiles && phase === 'editing';
  const attachmentInput = (
    <label htmlFor={`${fieldId}-attachments`}>
      {picker ? '附件' : '作業附件'}
      <input
        id={`${fieldId}-attachments`}
        type="file"
        multiple
        aria-describedby={`${fieldId}-attachment-limits`}
        disabled={awaitingDraftRecovery || !canAddAttachments || (prepareOnly && continueDraftDisabled)}
        accept={limits.contentTypes.length ? limits.contentTypes.join(',') : undefined}
        onChange={(event) => {
          addFiles(event.target.files);
          event.target.value = '';
        }}
      />
    </label>
  );
  const displayDescription = preparation ? preparation.description : homework.description;
  const displayDeadline = preparation ? preparation.deadline : homework.deadline;

  return (
    <section
      id={anchored ? `tronclass-homework-${homework.courseId}-${homework.id}` : undefined}
      className={`${styles.panel} ${styles.assignment}`}
      aria-labelledby={`${fieldId}-title`}
    >
      <div className={styles.heading}>
        <div>
          {!handoffEditor && <p className={styles.eyebrow}>{homework.courseName}</p>}
          <h2 id={`${fieldId}-title`} ref={title} tabIndex={-1}>
            {handoffEditor ? phase === 'preview' ? '預覽作業草稿' : '助理 · 準備作業' : displayTitle}
          </h2>
        </div>
        <button type="button" className={styles.textButton} disabled={working || (prepareOnly && continueDraftDisabled)}
          aria-label={handoffEditor ? phase === 'preview' ? '返回作業準備' : '返回助理' : undefined}
          onClick={handoffEditor && phase === 'preview' ? () => setPhase('editing') : onClose}>
          {handoffEditor ? '返回' : prepareOnly ? '關閉作業準備' : '返回作業清單'}
        </button>
      </div>
      {handoffEditor && phase === 'editing' && <h3>{homework.courseName} · {displayTitle}</h3>}
      <p className={styles.muted}>
        {displayDeadline
          ? `${tronClassTime(displayDeadline)} 截止`
          : (!preparation && homework.deadlineLabel) || '未提供截止時間'}
      </p>
      {hasSchoolSubmission && !schoolVisit && !completed && phase !== 'unknown' && (
        <p className={styles.submitted}>
          {history?.state === 'group-available' ? '校方已記錄小組繳交' : '校方已記錄繳交'}
        </p>
      )}
      {displayDescription && (
        <div className={styles.assignmentBrief}>
          <h3>作業要求</h3>
          <p className={styles.bodyText}>{displayDescription}</p>
        </div>
      )}
      {!localPreview && !working && phase !== 'unknown' && <SourceLink href={homework.href}
        onOpen={visitSchool} primary={blocked && !completed && !hasSchoolSubmission}>在 TronClass 查看原作業</SourceLink>}
      {schoolVisit && !working && !completed && <div className={styles.notice}>
        <p role="status">{schoolVisit === 'waiting' ? '回到本頁會自動核對這份作業的校方紀錄。'
          : schoolVisit === 'checking' ? '正在核對這份作業的校方紀錄…'
            : !prepareError && latestVersion?.state === 'submitted'
              ? `校方目前版本已繳交${history?.state === 'group-available' ? '（小組）' : ''} · 紀錄 ${latestVersion.id}`
              : '目前無法確認校方版本已繳交。'}</p>
        {schoolVisit !== 'checking' && <button className="btn" onClick={() => currentReturnRead.current()}>
          重新核對這份作業
        </button>}
      </div>}
      {draftRecovered && <p className={styles.notice} role="status">
        已取回本頁保留的文字與附件。請重新核對內容與最新繳交條件；先前的上傳狀態不會沿用。
      </p>}
      {(preparing || (awaitingDraftRecovery && phase === 'editing' && !prepareError && !operationLookupFailed)) && (
        <p role="status" className={styles.muted}>
          正在確認繳交條件與既有紀錄…
        </p>
      )}
      {prepareError && (
        <div className={styles.notice}>
          <p role="alert">{prepareError}</p>
          <button
            className="btn"
            disabled={preparing || working}
            onClick={retryPreparation}
          >
            重新確認繳交條件
          </button>
        </div>
      )}
      {blocked && !hasSchoolSubmission && phase !== 'unknown' && !completed && (
        <div className={styles.notice}>
          <p>{preparation?.blockedReason || (prepareOnly && onContinueDraft
            ? (limits.confirmed ? '這份作業需到校方完成' : '無法確認作業設定')
            : prepareOnly ? '助理已開啟作業草稿。'
              : preparation?.rules?.status === 'confirmed' ? '這份作業需到校方完成' : '無法確認作業設定')}</p>
          {phase === 'editing' && prepareOnly && onContinueDraft && (
            <p>整理完成後，選擇「帶著草稿繼續處理」前往 nuni 作業頁。</p>
          )}
          {phase === 'editing' && !prepareOnly && <p>在校方繳交後回到本頁，即可核對這份作業。你也可以先在這裡整理草稿。</p>}
        </div>
      )}
      {error && (
        <p className={styles.error} role="alert">
          {error}
        </p>
      )}
      {phase === 'confirmed' && readbackConfirmation ? (
        <div className={styles.receipt} role="status">
          <h3 tabIndex={-1} ref={receiptTitle}>已確認校方版本</h3>
          <p>已核對這次送出的校方版本。</p>
          <p className={styles.muted}>確認時間：{tronClassTime(readbackConfirmation.confirmedAt)}</p>
          <p className={styles.muted}>來源紀錄時間：{readbackConfirmation.sourceRecordedAt
            ? tronClassTime(readbackConfirmation.sourceRecordedAt) : '尚無可確認的時間'}</p>
          <p className={styles.muted}>校方版本：{readbackConfirmation.submissionId}</p>
        </div>
      ) : phase === 'submitted' && receipt ? (
        <div className={styles.receipt} role="status">
          <h3 tabIndex={-1} ref={receiptTitle}>TronClass 已確認收到</h3>
          <Receipt receipt={receipt} />
        </div>
      ) : phase === 'unknown' ? (
        <div className={styles.notice}>
          <h3>核對繳交結果</h3>
          <p><strong>繳交結果待確認</strong></p>
          <p>目前還沒取得課程的收件紀錄。先核對 TronClass 是否收到，再決定後續處理。</p>
          {content && (
            <details>
              <summary>查看這次準備的文字</summary>
              <p className={styles.bodyText}>{content}</p>
            </details>
          )}
          <div className={styles.actions}>
            <button
              className="btn primary"
              disabled={checking || cancelling}
              aria-describedby={`${fieldId}-reconcile-hint`}
              onClick={() => void reconcile()}
            >
              {checking ? '正在查證…' : '核對結果'}
            </button>
            <span id={`${fieldId}-reconcile-hint`} className={kit.srOnly}>只核對原紀錄，不會重送作業</span>
            {!prepareOnly && client.cancelPreparation && (
              <button className="btn" disabled={checking || cancelling} onClick={() => void cancelPreparation()}>
                {cancelling ? '正在停止準備…' : '停止準備並返回編輯'}
              </button>
            )}
            <SourceLink href={homework.href} onOpen={visitSchool}>到 TronClass 核對</SourceLink>
          </div>
          {checking && <p role="status">正在核對學校的繳交紀錄…</p>}
        </div>
      ) : (
        <>
          {phase === 'editing' ? (
            <div className={styles.form}>
              {limits.confirmed && !hasSchoolSubmission && !(prepareOnly && onContinueDraft) && !(limits.allowsText && canAddAttachments) && <p className={styles.muted}>
                {limits.allowsText
                  ? textOnly ? '助理只代交文字；需要附件時請到作業頁自己送出。' : '目前可在 nuni 以文字繳交，附件請至 TronClass 處理。'
                  : canAddAttachments ? '目前可在 nuni 以附件繳交，請將作業文字整理在附件內。'
                    : textOnly ? '這份作業需要附件，助理無法代交，請到作業頁自己送出。' : 'nuni 目前未開放這份作業的繳交方式。'}
              </p>}
              <div className={styles.textField}>
                <label htmlFor={`${fieldId}-answer`}>作業內容</label>
                <textarea
                  id={`${fieldId}-answer`}
                  ref={answer}
                  value={content}
                  disabled={awaitingDraftRecovery || (prepareOnly && continueDraftDisabled)}
                  maxLength={20000}
                  rows={9}
                  placeholder="在這裡整理要繳交的內容…"
                  onChange={(event) => {
                    if (awaitingDraftRecovery || (prepareOnly && continueDraftDisabled)) return;
                    rememberLocalDraft(event.target.value, files);
                    setContent(event.target.value);
                    setCopyMessage('');
                  }}
                />
              </div>
              <p className={styles.characterCount}>{content.length.toLocaleString()} / 20,000 字</p>
              {picker ? (
                <>
                  <button type="button" className="btn" aria-expanded={Boolean(pickerOpen)}
                    aria-controls={pickerOpen ? fieldId + '-picker' : undefined} disabled={continueDraftDisabled || awaitingDraftRecovery}
                    onClick={() => setPickingFiles(value => !value)}>
                    選擇附件
                  </button>
                  {pickerOpen && <div id={fieldId + '-picker'} className={styles.attachmentPicker}>
                    {attachmentInput}
                    <label>
                      問題
                      <textarea rows={4} maxLength={1000} placeholder="請輸入問題"
                        aria-label="對話問題" value={picker.question} disabled={continueDraftDisabled}
                        onChange={event => picker.edit(event.target.value)} />
                    </label>
                    <button type="button" className="btn" onClick={() => {
                      setPickingFiles(false);
                      document.getElementById(picker.fieldId)?.focus();
                    }}>返回對話</button>
                  </div>}
                </>
              ) : attachmentInput}
              {(canAddAttachments || !hasSchoolSubmission) && <p id={`${fieldId}-attachment-limits`} className={styles.muted}>
                {canAddAttachments
                  ? `${limits.confirmed ? '本次附件上限' : '本頁整理上限'}：最多 ${limits.maxFiles} 個附件，每個 ${sizeLabel(limits.maxFileBytes)}，合計 ${sizeLabel(limits.maxTotalBytes)}。`
                  : 'nuni 目前未開放這份作業的附件繳交。'}
              </p>}
            </div>
          ) : (
            <div className={styles.preview}>
              <h3 ref={previewTitle} tabIndex={-1}>
                {working
                  ? phase === 'submitting'
                    ? '正在送出作業'
                    : '正在準備繳交'
                  : handoffEditor ? `${homework.courseName} · ${displayTitle}` : localPreview ? '作業草稿預覽' : '確認繳交'}
              </h3>
              <p className={styles.muted}>
                課程：{homework.courseName}
                <br />
                作業：{displayTitle}
              </p>
              {content ? (
                <p className={styles.bodyText}>{content}</p>
              ) : (
                <p className={styles.muted}>這份內容僅含附件。</p>
              )}
              <p className={styles.muted}>將送至此課程的 TronClass 作業。</p>
            </div>
          )}
          {files.length > 0 && (
            <ul className={styles.attachments} aria-label="準備的附件">
              {files.map((item) => (
                <li key={item.id}>
                  <div>
                    <strong>{item.file.name}</strong>
                    <span className={styles.muted}>
                      {sizeLabel(item.file.size)} ·{' '}
                      {item.status === 'uploaded'
                        ? '附件已上傳，尚待繳交'
                        : item.status === 'uploading'
                          ? '上傳中…'
                          : item.status === 'failed'
                            ? '上傳未完成'
                            : '已選取'}
                    </span>
                  </div>
                  {phase === 'editing' && (
                    <button
                      className={styles.textButton}
                      aria-label={`移除 ${item.file.name}`}
                      disabled={awaitingDraftRecovery || (prepareOnly && continueDraftDisabled)}
                      onClick={() => {
                        if (awaitingDraftRecovery || (prepareOnly && continueDraftDisabled)) return;
                        operation.current = null;
                        const remaining = files.filter((file) => file.id !== item.id)
                          .map((file) => ({ ...file, status: 'ready' as const }));
                        rememberLocalDraft(content, remaining);
                        setFiles(remaining);
                      }}
                    >
                      {prepareOnly && onContinueDraft ? '移除附件' : '移除'}
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
          {localPreview && !hasSchoolSubmission && !preparing && (prepareOnly || files.length > 0) && !(prepareOnly && onContinueDraft) && (
            <p className={styles.muted}>
              {prepareOnly ? '草稿留在助理畫面。可複製文字到作業頁，附件須重新選取。' : '請在原作業重新選取要繳交的附件。'}
            </p>
          )}
          {phase === 'preview' && submissionAllowed && (!prepareOnly || !onContinueDraft) && (
            <label className={styles.confirm}>
              <input
                type="checkbox"
                checked={confirmed}
                disabled={preparing || !preparation}
                onChange={(event) => {
                  if (preparing || !preparation) return;
                  confirmedScope.current = event.target.checked ? confirmationScope(preparation) : null;
                  setConfirmed(event.target.checked);
                }}
              />
              我已確認課程、作業內容與附件正確
            </label>
          )}
          {!prepareOnly && <p className={styles.muted}>
            返回作業清單會保留本頁的文字與附件。離開或重新整理本頁會清除草稿。
          </p>}
          <div className={styles.actions}>
            {prepareOnly && onContinueDraft && <button className="btn primary"
              disabled={continueDraftDisabled || working || preparing || !!prepareError || !restored ||
                awaitingDraftRecovery || (pickerOpen ? !files.length : !content.trim() && !files.length)}
              onClick={continueDraft}>
              {pickerOpen ? '前往作業附件' : '帶著草稿繼續處理'}
            </button>}
            {handoffEditor && phase === 'editing' && <button type="button" className="btn"
              disabled={continueDraftDisabled || working} onClick={onClose}>關閉作業準備</button>}
            {phase === 'editing' && !prepareOnly && <button className="btn"
              disabled={working || awaitingDraftRecovery || (!content && !files.length && !readingHistoryFile)}
              onClick={() => {
                cancelHistoryFileRead();
                setContent('');
                setFiles([]);
                setConfirmed(false);
                confirmedScope.current = null;
                rememberLocalDraft('', []);
                setError('');
                setCopyMessage('已清除本頁草稿。');
              }}>丟棄本頁草稿</button>}
            {phase === 'editing' ? (
              <button className={prepareOnly && onContinueDraft ? 'btn' : blocked || hasSchoolSubmission ? 'btn' : 'btn primary'}
                disabled={!restored || awaitingDraftRecovery || (prepareOnly && continueDraftDisabled)} onClick={preview}>
                {hasSchoolSubmission ? submissionAllowed ? '預覽再次繳交內容' : '預覽本頁草稿' : '預覽繳交內容'}
              </button>
            ) : (
              <>
                {localPreview && prepareOnly && onContinueDraft ? null : localPreview && prepareOnly ? (
                  <a className="btn primary" href={tronClassWorkspaceHref(homework.courseId, homework.id)}
                    target="_blank" rel="noopener noreferrer">開啟站內作業（另開分頁）</a>
                ) : localPreview ? (
                  <SourceLink href={homework.href} onOpen={visitSchool} primary={!hasSchoolSubmission}>在 TronClass 查看原作業</SourceLink>
                ) : (
                  <button
                    className={hasSchoolSubmission ? 'btn' : 'btn primary'}
                    disabled={working || !confirmed || !submissionAllowed || preparing}
                    onClick={() => void submit()}
                  >
                    {phase === 'uploading'
                      ? '準備附件中…'
                      : phase === 'submitting'
                        ? '正在繳交…'
                        : hasSchoolSubmission ? '確認再次繳交到 TronClass' : '確認繳交'}
                  </button>
                )}
                <button className="btn" disabled={working || (prepareOnly && continueDraftDisabled)} onClick={() => setPhase('editing')}>
                  {handoffEditor ? '返回修改草稿' : '返回編輯'}
                </button>
              </>
            )}
            <button
              className={styles.textButton}
              disabled={!content || working}
              onClick={() => void copyContent()}
            >
              複製作業內容
            </button>
            {phase === 'editing' && !prepareOnly && client.recoverOperation && <button type="button"
              className={styles.textButton} disabled={working || !restored}
              onClick={() => { setError(''); setCopyMessage(''); setLookupEpoch(value => value + 1); }}>
              {recovering ? '正在找回繳交操作…' : '找回先前的繳交操作'}
            </button>}
          </div>
          {copyMessage && (
            <p role="status" className={styles.muted}>
              {copyMessage}
            </p>
          )}
          {working && (
            <p role="status" className={styles.muted}>
              {phase === 'submitting'
                ? '正在核對 TronClass 的繳交紀錄，請保留這個畫面。'
                : '附件會逐一上傳，完成後才會送出作業。'}
            </p>
          )}
        </>
      )}
      {!preparing && !prepareError && preparation?.details && !completed && (
        <TronClassAssignmentDetails
          details={preparation.details}
          onRetry={retryPreparation}
          retryDisabled={working}
        />
      )}
      {!preparing && !prepareError && preparation?.availability && !completed && phase !== 'unknown' && (
        <TronClassSubmissionAvailability
          availability={preparation.availability}
          onRetry={retryPreparation}
          retryDisabled={working}
        />
      )}
      {!preparing && !working && !prepareError && preparation?.history && !completed && phase !== 'unknown' && (
        <TronClassSubmissionHistory
          history={preparation.history}
          onReuseFile={phase === 'editing' && !prepareOnly && restored && !awaitingDraftRecovery &&
            canAddAttachments && client.downloadSubmissionAttachment ? reuseHistoryFile : undefined}
          readingFile={readingHistoryFile}
          onReuseText={phase === 'editing' && restored && !awaitingDraftRecovery && !content ? (text) => {
            rememberLocalDraft(text, files);
            setContent(text);
            setError('');
            setCopyMessage('');
            answer.current?.focus();
          } : undefined}
          sourceHref={homework.href}
          onOpenSource={visitSchool}
          onRetry={retryPreparation}
          retryDisabled={working}
          attachmentDownload={client.downloadSubmissionAttachment ? {
            revision, download: client.downloadSubmissionAttachment,
            onConnectionChanged: (reason) => callbacks.current.onConnectionChanged(reason),
          } : undefined}
        />
      )}
      {previous && !completed && (
        <details className={styles.previous}>
          <summary>TronClass 的上次繳交紀錄 · {tronClassTime(previous.submittedAt)}</summary>
          <Receipt receipt={previous} />
        </details>
      )}
    </section>
  );
}

function Receipt({ receipt }: { receipt: TronClassSubmissionReceipt }) {
  return (
    <div>
      <p className={styles.muted}>繳交時間：{tronClassTime(receipt.submittedAt)}</p>
      {receipt.content && <p className={styles.bodyText}>{receipt.content}</p>}
      {receipt.attachments.length > 0 && (
        <ul className={styles.fileLinks} aria-label="已繳交的附件">
          {receipt.attachments.map((file, index) => (
            <li key={`${file.name}:${index}`}>
              {file.name} · {sizeLabel(file.size)}
            </li>
          ))}
        </ul>
      )}
      <p className={styles.muted}>繳交紀錄：{receipt.id}</p>
    </div>
  );
}
