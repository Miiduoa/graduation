'use client';

import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { NuniError, type NuniAssignment } from '@campus/shared/src/nuni';
import {
  parseAssistantAssignmentSubmissionResult,
  type AssistantAssignmentSubmissionReceipt,
  type AssistantAssignmentSubmissionResult,
} from '@campus/shared/src/assistantAssignmentSubmission';
import {
  locateAssistantSubmissionJournals,
  readAssistantSubmissionJournal,
  removeAssistantSubmissionJournal,
  type AssistantSubmissionJournalEntry,
} from '@/lib/assistantSubmissionJournal';
import { withAssistantRequestDeadline } from './assistant/execution';

type Options = {
  accountId: string;
  context: string;
  schoolId: string | null;
  workspaceId: string;
  assignmentId: string;
  enabled: boolean;
  paused: boolean;
  loadCurrent(): Promise<NuniAssignment[]>;
  acceptCurrent(value: NuniAssignment): NuniAssignment;
};
type RecoveryRead = {
  ready: boolean;
  entries: AssistantSubmissionJournalEntry[];
  otherSchools: string[];
  error: string;
};
export type AssignmentRecoveryResult = {
  phase: 'checking' | 'unknown' | 'absent' | 'conflict' | 'historical' | 'revoked';
  message: string;
};
const initial = (): RecoveryRead => ({ ready: false, entries: [], otherSchools: [], error: '' });
const changed = () => new NuniError(409, 'ASSIGNMENT_SUBMISSION_CHANGED');

export function assignmentMatchesRecoveryReceipt(
  assignment: NuniAssignment,
  receipt: AssistantAssignmentSubmissionReceipt,
): boolean {
  const value = assignment.mySubmission;
  return (
    assignment.id === receipt.assignmentId &&
    assignment.workspaceId === receipt.workspaceId &&
    value?.assignmentId === receipt.assignmentId &&
    value.platformAccountId === receipt.platformAccountId &&
    value.state === 'submitted' &&
    value.body === receipt.body &&
    Date.parse(value.submittedAt) === Date.parse(receipt.submittedAt) &&
    !value.files?.length
  );
}

function read(options: Options): RecoveryRead {
  if (!options.enabled) return { ...initial(), ready: true };
  if (options.paused) return initial();
  try {
    const identity = { owner: 'platform:' + options.accountId, context: options.context };
    const task = { workspaceId: options.workspaceId, assignmentId: options.assignmentId };
    const schools = locateAssistantSubmissionJournals(identity, task);
    const entries =
      options.schoolId && schools.includes(options.schoolId)
        ? readAssistantSubmissionJournal({ ...identity, schoolId: options.schoolId }).filter(
            (entry) =>
              entry.card.args.workspaceId === options.workspaceId &&
              entry.card.args.assignmentId === options.assignmentId,
          )
        : [];
    return {
      ready: true,
      entries,
      otherSchools: schools.filter((school) => school !== options.schoolId),
      error: '',
    };
  } catch (error) {
    return {
      ...initial(),
      ready: true,
      error: error instanceof Error ? error.message : '待核對作業暫時無法讀取，請先核對原操作。',
    };
  }
}

function blocks(value: RecoveryRead): boolean {
  return !value.ready || !!value.error || value.entries.length > 0 || value.otherSchools.length > 0;
}

/** Session-tab evidence is checked both for display and synchronously at every manual write boundary. */
export function useAssignmentSubmissionRecovery(options: Options) {
  const binding = useMemo(
    () => ({
      accountId: options.accountId,
      context: options.context,
      schoolId: options.schoolId,
      workspaceId: options.workspaceId,
      assignmentId: options.assignmentId,
      enabled: options.enabled,
      paused: options.paused,
    }),
    [
      options.accountId,
      options.context,
      options.schoolId,
      options.workspaceId,
      options.assignmentId,
      options.enabled,
      options.paused,
    ],
  );
  const latest = useRef(options);
  const active = useRef<typeof binding | null>(null);
  const flight = useRef<AbortController | null>(null);
  const [state, setState] = useState<{ binding: typeof binding; value: RecoveryRead } | null>(null);
  const [outcomes, setOutcomes] = useState<Record<string, AssignmentRecoveryResult>>({});
  const [completed, setCompleted] = useState<AssistantAssignmentSubmissionReceipt[]>([]);
  const [pending, setPending] = useState<string | null>(null);
  const value =
    state?.binding === binding
      ? state.value
      : options.enabled
        ? initial()
        : { ...initial(), ready: true };
  const current = () => active.current === binding && !binding.paused;

  function refresh() {
    const next = read(latest.current);
    if (active.current === binding)
      setState((previous) =>
        previous?.binding === binding && JSON.stringify(previous.value) === JSON.stringify(next)
          ? previous
          : { binding, value: next },
      );
    return next;
  }

  useLayoutEffect(() => {
    latest.current = options;
  });
  useLayoutEffect(() => {
    active.current = binding;
    setOutcomes({});
    setCompleted([]);
    setPending(null);
    refresh();
    const check = () => {
      if (document.visibilityState !== 'hidden') refresh();
    };
    const storage = (event: StorageEvent) => {
      try {
        if (event.storageArea === window.sessionStorage) check();
      } catch {
        check();
      }
    };
    window.addEventListener('focus', check);
    window.addEventListener('pageshow', check);
    window.addEventListener('storage', storage);
    document.addEventListener('visibilitychange', check);
    document.addEventListener('focusin', check, true);
    document.addEventListener('pointerdown', check, true);
    return () => {
      active.current = null;
      flight.current?.abort();
      flight.current = null;
      window.removeEventListener('focus', check);
      window.removeEventListener('pageshow', check);
      window.removeEventListener('storage', storage);
      document.removeEventListener('visibilitychange', check);
      document.removeEventListener('focusin', check, true);
      document.removeEventListener('pointerdown', check, true);
    };
    // The immutable binding fences A -> B -> A, including equal credentials on return.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [binding]);

  function assertCanMutate() {
    if (!current() || flight.current || blocks(refresh())) throw changed();
  }

  async function reconcile(entry: AssistantSubmissionJournalEntry) {
    if (!current() || flight.current || !binding.schoolId || document.visibilityState === 'hidden')
      return;
    const stored = refresh();
    const unchanged = () => {
      if (!current()) return false;
      const latest = read(options);
      if (latest.error || !latest.ready) return false;
      const candidate = latest.entries.find(
        (item) => item.card.mutationId === entry.card.mutationId,
      );
      return (
        !!candidate &&
        candidate.conversationId === entry.conversationId &&
        JSON.stringify(candidate.card) === JSON.stringify(entry.card)
      );
    };
    if (stored.error || !unchanged()) return;
    const controller = new AbortController();
    flight.current = controller;
    const isActive = () => current() && flight.current === controller && !controller.signal.aborted;
    const mutationId = entry.card.mutationId;
    const result = (next: AssignmentRecoveryResult) => {
      if (isActive()) setOutcomes((previous) => ({ ...previous, [mutationId]: next }));
    };
    setPending(mutationId);
    result({ phase: 'checking', message: '正在核對原繳交操作…' });
    try {
      const checked: AssistantAssignmentSubmissionResult = await withAssistantRequestDeadline(
        controller.signal,
        15000,
        async (signal) => {
          const response = await fetch('/api/nuni/assistant/reconcile', {
            method: 'POST',
            credentials: 'same-origin',
            cache: 'no-store',
            redirect: 'error',
            signal,
            headers: { 'Content-Type': 'application/json', 'X-Campus-Session': binding.context },
            body: JSON.stringify({
              schoolId: binding.schoolId,
              conversationId: entry.conversationId,
              token: entry.card.token,
              args: entry.card.args,
            }),
          });
          const raw: unknown = await response.json();
          if (!response.ok) throw new Error('這次尚未取得可核對的繳交結果，請再核對原操作。');
          return parseAssistantAssignmentSubmissionResult(raw, {
            schoolId: binding.schoolId!,
            mutationId,
            platformAccountId: binding.accountId,
            args: entry.card.args,
          });
        },
      );
      if (!isActive() || !unchanged()) return;
      if (checked.status !== 'verified') {
        const historical = entry.status === 'verified';
        result({
          phase: historical ? 'historical' : checked.status,
          message: historical
            ? '先前曾核對成功，目前紀錄已變更或無法對應；請保留原紀錄並再次核對。'
            : checked.status === 'conflict'
              ? '目前繳交紀錄與這次原操作不同，現有內容已保留，請再次核對。'
              : checked.status === 'revoked'
                ? '原操作已停止。請回助理確認這筆操作的保留紀錄。'
                : '尚未讀到符合原操作的繳交紀錄，請再次核對原結果。',
        });
        return;
      }
      // A verified old operation alone does not authorize overwriting a newer submission.
      const rows = await withAssistantRequestDeadline(controller.signal, 15000, () =>
        latest.current.loadCurrent(),
      );
      if (!isActive() || !unchanged()) return;
      const matches = rows.filter(
        (item) => item.id === binding.assignmentId && item.workspaceId === binding.workspaceId,
      );
      if (matches.length !== 1 || !assignmentMatchesRecoveryReceipt(matches[0], checked)) {
        result({
          phase: 'historical',
          message: '原操作已有回執，但目前作業紀錄與回執不同；請先核對最新繳交紀錄。',
        });
        return;
      }
      const applied = latest.current.acceptCurrent(matches[0]);
      if (!isActive() || !unchanged() || !assignmentMatchesRecoveryReceipt(applied, checked)) {
        result({
          phase: 'historical',
          message: '核對期間作業紀錄已更新，原操作仍保留，請重新核對。',
        });
        return;
      }
      removeAssistantSubmissionJournal(
        {
          owner: 'platform:' + binding.accountId,
          context: binding.context,
          schoolId: binding.schoolId,
        },
        mutationId,
        isActive,
      );
      if (!isActive()) return;
      setCompleted((previous) => [
        ...previous.filter((item) => item.mutationId !== mutationId),
        checked,
      ]);
      refresh();
    } catch (error) {
      result({
        phase: entry.status === 'verified' ? 'historical' : 'unknown',
        message:
          error instanceof Error &&
          !(error instanceof NuniError) &&
          /[\u4e00-\u9fff]/.test(error.message)
            ? error.message
            : '繳交結果尚未核對，請再次核對原操作。',
      });
    } finally {
      if (isActive()) {
        flight.current = null;
        setPending(null);
        refresh();
      }
    }
  }

  return {
    ...value,
    outcomes: state?.binding === binding ? outcomes : {},
    completed: state?.binding === binding ? completed : [],
    pending: state?.binding === binding ? pending : null,
    blocked: options.enabled && (blocks(value) || pending !== null),
    refresh,
    assertCanMutate,
    reconcile,
  };
}

export type AssignmentSubmissionRecovery = ReturnType<typeof useAssignmentSubmissionRecovery>;
