'use client';

import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/Button';
import { Input, Select } from '@/components/ui/Input';
import { ReviewConfirm, WriteResult } from '@/components/ui/ConfirmedWrite';
import type { SummaryItem } from '@/components/ui/Summary';
import { StatusPill } from '@/components/ui/StatusPill';
import { StatusView } from '@/components/ui/StatusView';
import { ClassroomSessionList, StudentClassroomCard, type MakeupStep } from './StudentClassroomCard';
import { asRecords, platformFetch, type PlatformResponse } from './platformFetch';
import { classroomLoginHref, workspacePath } from './constants';
import { CLASSROOM_ACCESS_ERROR, classroomAccessDenied } from './classroomAccess';
import { useActiveRequest } from './useActiveRequest';
import styles from './Platform.module.css';

type SessionRow = {
  id: string;
  title: string;
  state: string;
  checkInCount?: number;
  unitId?: string | null;
  shortCode?: string;
  checkedInByMe: boolean;
  makeupRequestState?: string;
};
type RosterPerson = {
  platformAccountId: string;
  displayName: string;
  punctuality?: string;
  makeupRequestState?: string;
};
type Props = {
  workspaceId: string;
  context: string;
  isTeacher: boolean;
  readOnly?: boolean;
  units: Array<{ id: string; title: string }>;
  beginRequest?: () => () => void;
  refreshVersion?: number;
};
type PendingDecision =
  | { kind: 'end'; session: SessionRow }
  | { kind: 'makeup'; session: SessionRow; person: RosterPerson; decision: 'accept' | 'reject' };
type WriteOutcome = { kind: 'done' | 'failed'; title: string; items: SummaryItem[] };
type RequestScope = { current: () => boolean; onDenied?: () => void };
type Send = (
  path: string,
  input?: Record<string, unknown>,
  method?: 'GET' | 'POST',
) => Promise<PlatformResponse | null>;
const rosterLabels: Record<string, string> = { present: '出席', absent: '缺席', late: '遲到' };

function sessionRows(value: unknown): SessionRow[] {
  return asRecords(value)
    .map((row) => ({
      id: typeof row.id === 'string' ? row.id : '',
      title: typeof row.title === 'string' ? row.title : '課堂',
      state: typeof row.state === 'string' ? row.state : '',
      checkInCount: typeof row.checkInCount === 'number' ? row.checkInCount : undefined,
      unitId: typeof row.unitId === 'string' ? row.unitId : null,
      shortCode: typeof row.shortCode === 'string' ? row.shortCode : undefined,
      checkedInByMe: row.checkedInByMe === true,
      makeupRequestState:
        typeof row.makeupRequestState === 'string' ? row.makeupRequestState : undefined,
    }))
    .filter((row) => row.id);
}

export function ClassroomSessions(props: Props) {
  // The parent also keys by account context. A course/role change must discard
  // this panel's private roster and any outstanding mutation callbacks.
  return (
    <ClassroomSessionScope
      key={`${props.context}:${props.workspaceId}:${props.isTeacher}:${props.readOnly}`}
      {...props}
    />
  );
}

function ClassroomSessionScope({
  workspaceId,
  context,
  isTeacher,
  readOnly = false,
  units,
  beginRequest,
  refreshVersion = 0,
}: Props) {
  const [title, setTitle] = useState('本堂課');
  const [unitId, setUnitId] = useState('');
  const [code, setCode] = useState('');
  const [sessions, setSessions] = useState<SessionRow[]>([]);
  const [roster, setRoster] = useState<Record<string, RosterPerson[]> | null>(null);
  const [rosterVersion, setRosterVersion] = useState(0);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [accessDenied, setAccessDenied] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [pendingDecision, setPendingDecision] = useState<PendingDecision | null>(null);
  const [outcome, setOutcome] = useState<WriteOutcome | null>(null);
  const [listFailed, setListFailed] = useState(false);
  const [checkInFailed, setCheckInFailed] = useState(false);
  const [makeupStep, setMakeupStep] = useState<MakeupStep>('idle');
  const [focusId, setFocusId] = useState<string | null>(null);
  const captureRequest = useActiveRequest();
  const blocked = useRef(false);
  const mutationPending = useRef(false);
  const listGeneration = useRef(0);
  const rosterGeneration = useRef(0);
  const base = `class-workspaces/${workspaceId}/classroom-sessions`;
  const live = sessions.find((row) => row.state === 'open') ?? null;
  // Both makeup endpoints require a closed classroom. Keep the last closed
  // classroom and its roster available after ending the live classroom.
  const reviewSession = live ?? sessions.find((row) => row.state === 'closed') ?? null;

  function requestScope(): RequestScope {
    const active = captureRequest();
    return { current: () => active() && !blocked.current, onDenied: beginRequest?.() };
  }
  function accept(result: PlatformResponse, scope: RequestScope, fallback: string): boolean {
    if (!scope.current()) return false;
    if (classroomAccessDenied(result)) {
      blocked.current = true;
      ++listGeneration.current;
      ++rosterGeneration.current;
      setSessions([]);
      setRoster(null);
      setCode('');
      setNotice('');
      setBusy(false);
      setLoading(false);
      setAccessDenied(true);
      setError(CLASSROOM_ACCESS_ERROR);
      scope.onDenied?.();
      if (result.status === 401)
        window.location.replace(classroomLoginHref(workspacePath(workspaceId)));
      return false;
    }
    if (!result.ok) throw new Error(fallback);
    return true;
  }
  async function reload(): Promise<SessionRow[] | null> {
    const scope = requestScope();
    if (!scope.current()) return null;
    const run = ++listGeneration.current;
    setLoading(true);
    setListFailed(false);
    try {
      const result = await platformFetch(base, 'GET', undefined, context);
      if (!scope.current() || run !== listGeneration.current) return null;
      if (!accept(result, scope, '目前讀不到課堂簽到。')) return null;
      const rows = sessionRows(result.body.sessions);
      setSessions(rows);
      setRosterVersion((value) => value + 1);
      return rows;
    } catch (failure) {
      if (scope.current() && run === listGeneration.current) {
        setError(failure instanceof Error ? failure.message : '目前讀不到課堂簽到。');
        setListFailed(true);
      }
      return null;
    } finally {
      if (scope.current() && run === listGeneration.current) setLoading(false);
    }
  }
  useEffect(() => {
    void reload();
    // The keyed lifetime handles course/role/account changes and Strict Mode replays.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refreshVersion, captureRequest]);

  useEffect(() => {
    setRoster(null);
    if (!reviewSession || !isTeacher || blocked.current) return;
    const request = requestScope();
    let active = true;
    const scope = { ...request, current: () => active && request.current() };
    const run = ++rosterGeneration.current;
    void platformFetch(
      `${base}/${encodeURIComponent(reviewSession.id)}/roster`,
      'GET',
      undefined,
      context,
    )
      .then((result) => {
        if (!scope.current() || run !== rosterGeneration.current) return;
        if (!accept(result, scope, '目前讀不到課堂名冊。')) return;
        const groups: Record<string, RosterPerson[]> = { present: [], absent: [], late: [] };
        for (const key of Object.keys(groups)) {
          groups[key] = asRecords(result.body[key]).map((row) => ({
            platformAccountId: String(row.platformAccountId || ''),
            displayName: String(row.displayName || '同學'),
            punctuality: typeof row.punctuality === 'string' ? row.punctuality : undefined,
            makeupRequestState:
              typeof row.makeupRequestState === 'string' ? row.makeupRequestState : undefined,
          }));
        }
        setRoster(groups);
      })
      .catch((failure) => {
        if (!scope.current() || run !== rosterGeneration.current) return;
        setRoster(null);
        setError(failure instanceof Error ? failure.message : '目前讀不到課堂名冊。');
      });
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reviewSession?.id, isTeacher, rosterVersion, captureRequest]);

  async function run(action: (send: Send) => Promise<void>, fallback: string): Promise<boolean> {
    const scope = requestScope();
    if (!scope.current() || mutationPending.current || loading || readOnly) return false;
    mutationPending.current = true;
    setBusy(true);
    setError('');
    setNotice('');
    const send: Send = async (path, input, method) => {
      if (!scope.current()) return null;
      const result = await platformFetch(path, method ?? (input ? 'POST' : 'GET'), input, context);
      return accept(result, scope, fallback) ? result : null;
    };
    try {
      await action(send);
      return scope.current();
    } catch (failure) {
      if (scope.current()) setError(failure instanceof Error ? failure.message : fallback);
      return false;
    } finally {
      if (scope.current()) {
        mutationPending.current = false;
        setBusy(false);
      }
    }
  }

  function decisionItems(decision: PendingDecision): SummaryItem[] {
    if (decision.kind === 'end')
      return [
        { label: '課堂', value: decision.session.title },
        ...(typeof decision.session.checkInCount === 'number'
          ? [{ label: '已簽到', value: `${decision.session.checkInCount} 人` }]
          : []),
      ];
    return [
      { label: '課堂', value: decision.session.title },
      { label: '學生', value: decision.person.displayName },
      { label: '決定', value: decision.decision === 'accept' ? '接受補簽' : '拒絕補簽' },
    ];
  }
  async function confirmDecision(decision: PendingDecision) {
    let written = false;
    const items = decisionItems(decision);
    if (decision.kind === 'end')
      await run(async (send) => {
        if (
          !(await send(`${base}/${encodeURIComponent(decision.session.id)}/end`, undefined, 'POST'))
        )
          return;
        written = true;
        setRoster(null);
        await reload();
      }, '課堂沒有結束成功，請稍後再試。');
    else
      await run(async (send) => {
        if (
          !(await send(`${base}/${encodeURIComponent(decision.session.id)}/makeup`, {
            platformAccountId: decision.person.platformAccountId,
            decision: decision.decision,
          }))
        )
          return;
        written = true;
        await reload();
      }, '補簽沒有完成，請稍後再試。');
    if (blocked.current) return;
    setPendingDecision(null);
    setOutcome(
      // A receipt from the write itself is what counts; a failed follow-up reload must not
      // turn a confirmed write into "未完成" (that would invite a duplicate retry).
      written
        ? {
            kind: 'done',
            title: decision.kind === 'end' ? '課堂已結束' : '補簽申請已處理',
            items,
          }
        : {
            kind: 'failed',
            title: decision.kind === 'end' ? '結束課堂未完成' : '審核補簽未完成',
            items,
          },
    );
  }

  const studentFocus = sessions.find((row) => row.id === focusId) ?? reviewSession;

  async function checkIn(target: SessionRow) {
    setCheckInFailed(false);
    const sent = await run(async (send) => {
      if (
        !(await send(
          `${base}/${encodeURIComponent(target.id)}/check-in`,
          code.trim() ? { code: code.trim() } : undefined,
          'POST',
        ))
      )
        return;
      setCode('');
      const rows = await reload();
      // Only a follow-up read is a receipt; the POST response is not.
      if (rows && !rows.some((row) => row.id === target.id && row.checkedInByMe))
        setNotice('尚未查到簽到紀錄，請更新簽到狀態。');
    }, '簽到沒有成功，請稍後再試。');
    if (!sent) setCheckInFailed(true);
  }

  async function requestMakeup(target: SessionRow) {
    setMakeupStep('sending');
    let posted = false;
    let rows: SessionRow[] | null = null;
    const sent = await run(async (send) => {
      if (
        !(await send(
          `${base}/${encodeURIComponent(target.id)}/makeup-requests`,
          undefined,
          'POST',
        ))
      )
        return;
      posted = true;
      rows = await reload();
    }, '補簽沒有送出，請稍後再試。');
    const confirmed = !!(rows as SessionRow[] | null)?.some(
      (row) => row.id === target.id && row.makeupRequestState,
    );
    // A POST the server accepted is not a failure; without a confirming read it stays pending.
    setMakeupStep(
      sent && confirmed ? 'idle' : posted && rows === null ? 'unconfirmed' : 'failed',
    );
  }

  return (
    <section className={styles.panel} aria-labelledby="classroom-session-heading">
      <h2 id="classroom-session-heading">課堂簽到</h2>
      {error ? (
        <p role="alert" className={styles.alert}>
          {error}
        </p>
      ) : null}
      {notice ? (
        <p role="status" className={styles.notice}>
          {notice}
        </p>
      ) : null}
      {accessDenied ? null : (
        <>
          <Button
            type="button"
            disabled={busy || loading}
            onClick={() => {
              setError('');
              void reload();
            }}
          >
            更新簽到
          </Button>
          {loading ? <p role="status">正在讀取課堂簽到…</p> : null}
          {readOnly ? (
            <div aria-label="課程狀態：已封存，可查看過往點名紀錄">
              <StatusPill tone="neutral" label="已封存" />
            </div>
          ) : null}
          {pendingDecision ? (
            <ReviewConfirm
              title={pendingDecision.kind === 'end' ? '確認結束課堂' : '確認審核補簽'}
              items={decisionItems(pendingDecision)}
              confirmLabel={pendingDecision.kind === 'end' ? '確認結束課堂' : '確認審核補簽'}
              confirmVariant={
                pendingDecision.kind === 'makeup' && pendingDecision.decision === 'reject'
                  ? 'danger'
                  : 'primary'
              }
              busy={busy}
              disabled={loading}
              onBack={() => setPendingDecision(null)}
              onConfirm={() => void confirmDecision(pendingDecision)}
            />
          ) : null}
          {outcome && !pendingDecision ? (
            <WriteResult
              kind={outcome.kind}
              title={outcome.title}
              items={outcome.items}
              message={
                outcome.kind === 'failed' ? '資料未確認儲存，請更新簽到後再確認。' : undefined
              }
              primary={{
                label: outcome.kind === 'failed' ? '更新簽到' : '返回課堂簽到',
                onClick: () => {
                  setOutcome(null);
                  if (outcome.kind === 'failed') {
                    setError('');
                    void reload();
                  }
                },
              }}
            />
          ) : null}
          {isTeacher && !readOnly ? (
            <form
              className={styles.form}
              onSubmit={(event) => {
                event.preventDefault();
                void run(async (send) => {
                  if (
                    !(await send(base, {
                      title: title.trim(),
                      idempotencyKey: `web-classroom-${crypto.randomUUID()}`,
                      ...(unitId ? { unitId } : {}),
                    }))
                  )
                    return;
                  await reload();
                }, '課堂沒有開始成功，請稍後再試。');
              }}
            >
              <Input
                label="課堂名稱"
                value={title}
                onChange={(event) => setTitle(event.target.value)}
                required
                maxLength={160}
                disabled={busy || loading || !!live}
              />
              {units.length ? (
                <Select
                  label="掛在哪個章節"
                  value={unitId}
                  onChange={(event) => setUnitId(event.target.value)}
                  disabled={busy || loading || !!live}
                  options={[
                    { value: '', label: '不掛章節' },
                    ...units.map((unit) => ({ value: unit.id, label: unit.title })),
                  ]}
                />
              ) : null}
              <Button type="submit" disabled={busy || loading || !!live || title.trim().length < 1}>
                {busy && !live ? '開始中…' : '開始課堂'}
              </Button>
            </form>
          ) : null}
          {isTeacher && live ? (
            <div className={styles.stack}>
              <p role="status">
                進行中：<strong>{live.title}</strong>
                {typeof live.checkInCount === 'number' ? ` · 已簽到 ${live.checkInCount} 人` : ''}
              </p>
              {isTeacher && live.shortCode ? (
                <p className={styles.code} aria-label="課堂短碼">
                  {live.shortCode}
                </p>
              ) : null}
              {isTeacher && !readOnly ? (
                <Button
                  type="button"
                  disabled={busy || loading || !!pendingDecision}
                  onClick={() => {
                    setOutcome(null);
                    setPendingDecision({ kind: 'end', session: live });
                  }}
                >
                  結束課堂
                </Button>
              ) : null}
            </div>
          ) : isTeacher && !loading ? (
            <p className={styles.muted}>目前沒有進行中的課堂。</p>
          ) : null}
          {!isTeacher && !loading ? (
            listFailed && sessions.length === 0 ? (
              <StatusView
                kind="error"
                size="compact"
                headingLevel={3}
                title="目前無法讀取課堂簽到"
                details={[{ label: '狀態', value: '課程存取或簽到來源無法核對' }]}
                retryLabel="重新讀取"
                onRetry={() => {
                  setError('');
                  void reload();
                }}
              />
            ) : !studentFocus ? (
              <StatusView kind="empty" size="compact" headingLevel={3} title="目前沒有進行中的課堂" />
            ) : (
              <>
                {!readOnly ? (
                  <StudentClassroomCard
                    session={studentFocus}
                    live={live?.id === studentFocus.id}
                    busy={busy}
                    code={code}
                    onCode={(value) => setCode(value)}
                    checkInFailed={checkInFailed}
                    makeupStep={makeupStep}
                    onCheckIn={() => void checkIn(studentFocus)}
                    onRetype={() => {
                      setCode('');
                      setCheckInFailed(false);
                      setError('');
                    }}
                    onMakeupReview={() => setMakeupStep('review')}
                    onMakeupCancel={() => setMakeupStep('idle')}
                    onMakeupSend={() => void requestMakeup(studentFocus)}
                    onRefresh={() => {
                      setError('');
                      setNotice('');
                      setMakeupStep('idle');
                      void reload();
                    }}
                  />
                ) : null}
                {readOnly || sessions.length > 1 ? (
                  <ClassroomSessionList
                    sessions={sessions}
                    courseActive={!readOnly}
                    focusId={studentFocus.id}
                    onFocus={(id) => {
                      setFocusId(id);
                      setMakeupStep('idle');
                      setCheckInFailed(false);
                    }}
                  />
                ) : null}
              </>
            )
          ) : null}
          {isTeacher && roster && reviewSession ? (
            <div className={styles.roster} aria-label="課堂名冊">
              {(['present', 'absent', 'late'] as const).map((group) => (
                <div key={group}>
                  <h3>
                    {rosterLabels[group]} {roster[group]?.length ?? 0}
                  </h3>
                  <ul className={styles.stack}>
                    {(roster[group] ?? []).length === 0 ? (
                      <li>現在沒有人</li>
                    ) : (
                      (roster[group] ?? []).map((person) => (
                        <li key={person.platformAccountId}>
                          <span>
                            {person.displayName}
                            {person.punctuality === 'makeup' ? ' · 補簽' : ''}
                          </span>
                          {!readOnly &&
                          group === 'absent' &&
                          reviewSession.state === 'closed' &&
                          person.makeupRequestState === 'pending' ? (
                            <div className={styles.actions}>
                              {(['accept', 'reject'] as const).map((decision) => (
                                <Button
                                  key={decision}
                                  size="sm"
                                  disabled={busy || loading || !!pendingDecision}
                                  onClick={() => {
                                    setOutcome(null);
                                    setPendingDecision({
                                      kind: 'makeup',
                                      session: reviewSession,
                                      person,
                                      decision,
                                    });
                                  }}
                                >
                                  {decision === 'accept' ? '接受補簽' : '拒絕補簽'}
                                </Button>
                              ))}
                            </div>
                          ) : null}
                        </li>
                      ))
                    )}
                  </ul>
                </div>
              ))}
            </div>
          ) : null}
        </>
      )}
    </section>
  );
}
