'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  canApproveCourseDirectly,
  classifyCourseVerificationFailure,
  courseVerificationStatusLabel,
  isCourseVerificationPending,
  isCourseVerificationPermissionError,
  summarizeCourseVerificationBatch,
  type CourseVerificationBatchOutcome,
  type CourseVerificationFailure,
  type CourseVerificationFlowStatus,
} from '@campus/shared/src/courseVerificationFlow';
import { Button } from '@/components/ui/Button';
import { Input, Textarea } from '@/components/ui/Input';
import { PageTitle, SectionHeading } from '@/components/ui/Headings';
import { SegmentedTabs } from '@/components/ui/SegmentedTabs';
import { StatusPill } from '@/components/ui/StatusPill';
import { StatusView } from '@/components/ui/StatusView';
import { SummaryCard } from '@/components/ui/Summary';
import { TaskCard } from '@/components/ui/Rows';
import { ActionFooter } from '@/components/ui/ActionFooter';
import {
  decideCourseVerificationForWeb,
  listCourseVerificationsForWeb,
  type CourseVerificationCourse,
} from './courseVerificationService';
import styles from './courseVerification.module.css';

type Decision = 'approve' | 'reject';
type FilterId = 'pending' | 'verified' | 'rejected' | 'all';
type Course = CourseVerificationCourse;

type Step =
  | { kind: 'list' }
  | { kind: 'scope' }
  | { kind: 'detail'; id: string }
  | { kind: 'confirm-approve'; id: string; reverify: boolean }
  | { kind: 'reject-form'; id: string }
  | { kind: 'confirm-reject'; id: string; reason: string }
  | {
      kind: 'result';
      id: string;
      name: string;
      decision: Decision;
      status: CourseVerificationFlowStatus | null;
      alreadyDecided: boolean;
      decidedAt: string | null;
    }
  | { kind: 'blocked'; id: string; name: string; failure: CourseVerificationFailure }
  | { kind: 'pending'; id: string; name: string; decision: Decision }
  | { kind: 'batch-select'; ids: string[] }
  | { kind: 'batch-confirm'; ids: string[] }
  | { kind: 'batch-run'; ids: string[]; outcomes: CourseVerificationBatchOutcome[]; running: boolean };

type LoadState =
  | { status: 'loading' }
  | { status: 'error'; error: unknown }
  | { status: 'ready'; courses: Course[]; truncated: boolean };

const FILTERS: { id: FilterId; label: string }[] = [
  { id: 'pending', label: '待審核' },
  { id: 'verified', label: '已認證' },
  { id: 'rejected', label: '已拒絕' },
  { id: 'all', label: '全部' },
];

function matchesFilter(course: Course, filter: FilterId): boolean {
  const status = course.verification?.status;
  if (filter === 'pending') return isCourseVerificationPending(status);
  if (filter === 'verified') return status === 'verified_teacher' || status === 'verified_org';
  if (filter === 'rejected') return status === 'rejected';
  return true;
}

function coursePill(course: Course) {
  const status = course.verification?.status;
  if (isCourseVerificationPending(status)) {
    return (course.memberCount ?? 0) > 1 ? (
      <StatusPill label="已有其他成員" tone="warning" />
    ) : (
      <StatusPill status="pending" label="待審核" />
    );
  }
  if (status === 'rejected') return <StatusPill label="已拒絕" tone="danger" />;
  return <StatusPill status="done" label={courseVerificationStatusLabel(status)} />;
}

function formatTime(value: string | null | undefined): string | null {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleString('zh-TW', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

function shortUid(uid: string | null | undefined) {
  return uid ? `${uid.slice(0, 8)}…` : '未知';
}

/** 課程認證（Figma R728D–R751D）。 */
export function CourseVerificationDesk({ uid, schoolId, schoolName }: { uid: string; schoolId: string; schoolName: string }) {
  const [state, setState] = useState<LoadState>({ status: 'loading' });
  const [step, setStep] = useState<Step>({ kind: 'list' });
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<FilterId>('pending');
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [rejectReason, setRejectReason] = useState('');
  const [reverifyNote, setReverifyNote] = useState('');
  const generation = useRef(0);
  const mounted = useRef(true);

  const load = useCallback(() => {
    const request = ++generation.current;
    setState({ status: 'loading' });
    listCourseVerificationsForWeb(uid, schoolId).then(
      (result) => {
        if (!mounted.current || request !== generation.current) return;
        setState({
          status: 'ready',
          courses: Array.isArray(result.courses) ? result.courses : [],
          truncated: Boolean(result.truncated),
        });
      },
      (error) => {
        if (mounted.current && request === generation.current) setState({ status: 'error', error });
      },
    );
  }, [uid, schoolId]);

  useEffect(() => {
    mounted.current = true;
    load();
    return () => {
      mounted.current = false;
      generation.current += 1;
    };
  }, [load]);

  const courses = state.status === 'ready' ? state.courses : [];
  const byId = useMemo(() => new Map(courses.map((c) => [c.id, c])), [courses]);
  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return courses.filter((c) => matchesFilter(c, filter) && (!q || c.name.toLowerCase().includes(q)));
  }, [courses, filter, search]);

  const backToList = (refresh: boolean) => {
    setFormError(null);
    setStep({ kind: 'list' });
    if (refresh) load();
  };

  const submit = (course: Course, decision: Decision, text: string | null) =>
    decideCourseVerificationForWeb(uid, {
      schoolId,
      groupId: course.id,
      decision,
      expectedStatus: course.verification?.status ?? 'unverified',
      ...(decision === 'approve' ? { note: text } : { reason: text }),
    });

  async function runDecision(course: Course, decision: Decision, text: string | null) {
    setSubmitting(true);
    setFormError(null);
    try {
      const result = await submit(course, decision, text);
      if (!mounted.current) return;
      setStep({
        kind: 'result',
        id: course.id,
        name: course.name,
        decision,
        status: result.status ?? null,
        alreadyDecided: Boolean(result.alreadyDecided),
        decidedAt: result.decidedAt ?? null,
      });
    } catch (error) {
      if (!mounted.current) return;
      const failure = classifyCourseVerificationFailure(error);
      if (failure.kind === 'unknown-outcome') setStep({ kind: 'pending', id: course.id, name: course.name, decision });
      else if (failure.kind === 'error') setFormError(failure.message);
      else setStep({ kind: 'blocked', id: course.id, name: course.name, failure });
    } finally {
      if (mounted.current) {
        setSubmitting(false);
        load();
      }
    }
  }

  async function runBatch(ids: string[]) {
    const selected = ids.map((id) => byId.get(id)).filter((c): c is Course => Boolean(c));
    let outcomes: CourseVerificationBatchOutcome[] = [];
    setStep({ kind: 'batch-run', ids, outcomes, running: true });
    for (const course of selected) {
      let outcome: CourseVerificationBatchOutcome;
      try {
        await submit(course, 'approve', '批次認證');
        outcome = { id: course.id, name: course.name, result: 'done' };
      } catch (error) {
        const failure = classifyCourseVerificationFailure(error);
        outcome = {
          id: course.id,
          name: course.name,
          result: failure.kind === 'unknown-outcome' ? 'unknown' : 'failed',
          reason: failure.message,
        };
      }
      if (!mounted.current) return;
      outcomes = [...outcomes, outcome];
      setStep({ kind: 'batch-run', ids, outcomes, running: true });
    }
    setStep({ kind: 'batch-run', ids, outcomes, running: false });
    load();
  }

  if (state.status === 'loading' && step.kind === 'list') {
    return <StatusView kind="loading" title="正在讀取課程認證" />;
  }
  if (state.status === 'error') {
    if (isCourseVerificationPermissionError(state.error)) {
      const failure = classifyCourseVerificationFailure(state.error);
      return (
        <div className={styles.stack}>
          <PageTitle title="課程認證" />
          <StatusView
            kind="unavailable"
            title="沒有課程認證權限"
            description={failure.message}
            action={{ label: '重新確認帳號', onClick: load }}
          />
        </div>
      );
    }
    return (
      <div className={styles.stack}>
        <PageTitle title="課程認證" />
        <StatusView
          kind="error"
          title="無法讀取課程認證"
          onRetry={load}
          retryLabel="重新讀取"
          secondaryAction={{ label: '返回群組', href: `/groups?schoolId=${encodeURIComponent(schoolId)}` }}
        />
      </div>
    );
  }

  const courseItems = (c: Course, extra: { label: string; value: string; tone?: 'danger' | 'warning' }[] = []) => [
    { label: '課程', value: c.name },
    { label: '建立者', value: shortUid(c.createdBy) },
    ...extra,
  ];

  if (step.kind === 'result') {
    const approved = step.decision === 'approve';
    if (step.alreadyDecided) {
      return (
        <div className={styles.stack}>
          <PageTitle title="這門課先前已處理" />
          <SummaryCard
            items={[
              { label: '課程', value: step.name },
              { label: '目前認證', value: courseVerificationStatusLabel(byId.get(step.id)?.verification?.status) },
              { label: '本次處理', value: '沒有重複寫入' },
            ]}
          />
          <ActionFooter>
            <Button size="action" variant="primary" onClick={() => backToList(false)}>
              返回清單
            </Button>
          </ActionFooter>
        </div>
      );
    }
    const time = formatTime(step.decidedAt);
    return (
      <div className={styles.stack} data-testid="course-verify-result">
        <PageTitle title={approved ? '課程已通過認證' : '已拒絕課程認證'} />
        <SummaryCard
          titleAccessory={<StatusPill status="done" label="認證結果已更新" />}
          items={[
            { label: '課程', value: step.name },
            approved
              ? { label: '認證', value: courseVerificationStatusLabel(step.status ?? 'verified_teacher') }
              : { label: '結果', value: courseVerificationStatusLabel(step.status ?? 'rejected') },
            { label: '處理人', value: '我' },
            ...(time ? [{ label: '時間', value: time }] : []),
          ]}
        />
        <ActionFooter>
          <Button size="action" variant="primary" onClick={() => backToList(false)}>
            {approved ? '返回課程認證' : '返回認證清單'}
          </Button>
        </ActionFooter>
      </div>
    );
  }

  if (step.kind === 'blocked') {
    const membersJoined = step.failure.reason === 'course-members-joined';
    return (
      <div className={styles.stack}>
        <StatusView
          kind="unavailable"
          title={step.failure.title}
          description={step.failure.message}
          details={[{ label: '課程', value: step.name }]}
          action={
            membersJoined
              ? { label: '拒絕認證', onClick: () => setStep({ kind: 'reject-form', id: step.id }) }
              : { label: '重新讀取清單', onClick: () => backToList(true) }
          }
        />
      </div>
    );
  }

  if (step.kind === 'pending') {
    return (
      <div className={styles.stack}>
        <StatusView
          kind="unavailable"
          title="認證結果待確認"
          details={[
            { label: '課程', value: step.name },
            { label: '狀態', value: '尚未取得結果' },
            { label: '原決定', value: step.decision === 'approve' ? '認證為老師課程' : '拒絕認證' },
          ]}
          action={{
            label: '重新讀取目前認證',
            onClick: () => {
              load();
              setStep({ kind: 'detail', id: step.id });
            },
          }}
        />
      </div>
    );
  }

  if (step.kind === 'batch-select') {
    const eligible = courses.filter((c) => canApproveCourseDirectly(c));
    const blocked = courses.filter(
      (c) => isCourseVerificationPending(c.verification?.status) && !canApproveCourseDirectly(c),
    );
    const toggle = (id: string) =>
      setStep({ kind: 'batch-select', ids: step.ids.includes(id) ? step.ids.filter((x) => x !== id) : [...step.ids, id] });
    return (
      <div className={styles.stack}>
        <PageTitle title="選擇批次認證課程" />
        {eligible.length ? (
          <fieldset className={styles.choiceList}>
            <legend className={styles.srOnly}>可直接認證的課程</legend>
            {eligible.map((c) => (
              <label key={c.id} className={styles.choice}>
                <input type="checkbox" checked={step.ids.includes(c.id)} onChange={() => toggle(c.id)} />
                <span>{`${c.name} · ${shortUid(c.createdBy)} · ${c.memberCount ?? 0} 位成員`}</span>
              </label>
            ))}
          </fieldset>
        ) : (
          <StatusView kind="empty" title="目前沒有可直接認證的課程" />
        )}
        {blocked.length ? (
          <section className={styles.stack} aria-labelledby="course-verify-blocked-heading">
            <SectionHeading id="course-verify-blocked-heading" title="目前無法直接認證" />
            {blocked.map((c) => (
              <TaskCard
                key={c.id}
                title={c.name}
                status={<StatusPill status="pending" label="需先核對" />}
                meta={`${shortUid(c.createdBy)} · 已有 ${c.memberCount ?? 0} 位成員`}
                onClick={() => setStep({ kind: 'detail', id: c.id })}
              />
            ))}
          </section>
        ) : null}
        <ActionFooter label="批次認證動作">
          <Button size="action" variant="secondary" onClick={() => backToList(false)}>
            取消批次
          </Button>
          <Button
            size="action"
            variant="primary"
            disabled={step.ids.length === 0}
            onClick={() => setStep({ kind: 'batch-confirm', ids: step.ids })}
          >
            {`核對 ${step.ids.length} 門課程`}
          </Button>
        </ActionFooter>
      </div>
    );
  }

  if (step.kind === 'batch-confirm') {
    return (
      <div className={styles.stack}>
        <PageTitle title="確認批次認證" />
        <SummaryCard
          items={[
            { label: '學校', value: schoolName },
            { label: '課程', value: step.ids.map((id) => byId.get(id)?.name).filter(Boolean).join('、') },
            { label: '數量', value: `${step.ids.length} 門` },
            { label: '備註', value: '批次認證' },
          ]}
        />
        <ActionFooter label="批次認證動作">
          <Button size="action" variant="secondary" onClick={() => setStep({ kind: 'batch-select', ids: step.ids })}>
            返回選擇
          </Button>
          <Button size="action" variant="primary" onClick={() => void runBatch(step.ids)}>
            確認認證
          </Button>
        </ActionFooter>
      </div>
    );
  }

  if (step.kind === 'batch-run') {
    const summary = summarizeCourseVerificationBatch(step.outcomes);
    const label = (o: CourseVerificationBatchOutcome) =>
      o.result === 'done' ? '已認證' : o.result === 'unknown' ? '待確認' : '未認證';
    if (step.running) {
      const current = byId.get(step.ids[step.outcomes.length] ?? '');
      return (
        <div className={styles.stack} aria-busy="true">
          <PageTitle title="正在逐筆認證" />
          <SummaryCard
            items={[
              { label: '進度', value: `${step.outcomes.length} / ${step.ids.length}` },
              ...(current ? [{ label: '目前處理', value: current.name }] : []),
            ]}
          />
          {step.outcomes.map((o) => (
            <SummaryCard key={o.id} items={[{ label: '課程', value: o.name }, { label: '狀態', value: label(o) }]} />
          ))}
          <ActionFooter>
            <Button size="action" variant="primary" disabled>
              查看這批結果
            </Button>
          </ActionFooter>
        </div>
      );
    }
    const retryIds = summary.notDone
      .map((o) => o.id)
      .filter((id) => {
        const c = byId.get(id);
        return c ? canApproveCourseDirectly(c) : false;
      });
    return (
      <div className={styles.stack} data-testid="course-verify-batch-result">
        <PageTitle title={summary.allDone ? `已認證 ${summary.doneCount} 門課程` : '部分課程尚未認證'} />
        <SummaryCard
          titleAccessory={
            summary.allDone ? <StatusPill status="done" /> : <StatusPill status="error" label="部分未完成" />
          }
          items={[
            { label: '已認證', value: `${summary.doneCount} 門` },
            { label: '未認證', value: `${summary.notDoneCount} 門`, tone: summary.notDoneCount ? 'danger' : 'default' },
          ]}
        />
        {summary.notDone.map((o) => (
          <SummaryCard
            key={o.id}
            items={[
              { label: '課程', value: o.name },
              { label: '結果', value: label(o), tone: o.result === 'unknown' ? 'warning' : 'danger' },
              ...(o.reason ? [{ label: '原因', value: o.reason, tone: 'danger' as const }] : []),
            ]}
          />
        ))}
        <ActionFooter label="批次結果動作">
          <Button size="action" variant="secondary" onClick={() => backToList(false)}>
            返回清單
          </Button>
          {retryIds.length ? (
            <Button size="action" variant="primary" onClick={() => setStep({ kind: 'batch-select', ids: retryIds })}>
              重新選擇未完成項目
            </Button>
          ) : null}
        </ActionFooter>
      </div>
    );
  }

  if (step.kind === 'scope') {
    const q = search.trim().toLowerCase();
    const loaded = q ? courses.filter((c) => c.name.toLowerCase().includes(q)) : [];
    return (
      <div className={styles.stack}>
        <PageTitle title={`目前顯示 ${courses.length} 門課程`} />
        <SummaryCard items={[{ label: '已載入', value: `${courses.length} 門` }]} />
        <Input
          label="搜尋已載入課程"
          value={search}
          inputSize="xl"
          aria-describedby="course-verify-scope-hint"
          onChange={(event) => setSearch(event.target.value)}
        />
        <span id="course-verify-scope-hint" className={styles.srOnly}>
          統計與搜尋只涵蓋這次已載入的課程
        </span>
        {q ? <p className={styles.count}>{`${loaded.length} 門課程`}</p> : null}
        {loaded.length ? (
          <div className={styles.list}>
            {loaded.map((c) => (
              <TaskCard
                key={c.id}
                title={c.name}
                status={coursePill(c)}
                onClick={() => setStep({ kind: 'detail', id: c.id })}
              />
            ))}
          </div>
        ) : null}
        <ActionFooter label="已載入範圍動作">
          <Button size="action" variant="secondary" onClick={() => backToList(false)}>
            返回清單
          </Button>
          <Button size="action" variant="primary" onClick={() => backToList(true)}>
            重新整理
          </Button>
        </ActionFooter>
      </div>
    );
  }

  if (step.kind !== 'list') {
    const course = byId.get(step.id);
    if (!course) {
      return (
        <StatusView
          kind="empty"
          title="找不到這門課"
          action={{ label: '重新讀取清單', onClick: () => backToList(true) }}
        />
      );
    }
    const status = course.verification?.status;
    const errorBox = formError ? (
      <p role="alert" className={styles.error}>
        {formError}
      </p>
    ) : null;

    if (step.kind === 'detail') {
      const decided = [shortUid(course.verification?.decidedBy), formatTime(course.verification?.decidedAt)]
        .filter((part) => part && part !== '未知')
        .join(' · ');
      if (isCourseVerificationPending(status) && !canApproveCourseDirectly(course)) {
        return (
          <div className={styles.stack}>
            <StatusView
              kind="unavailable"
              title="已有其他成員加入"
              details={courseItems(course, [
                { label: '成員', value: `${course.memberCount ?? 0} 位` },
                { label: '狀態', value: '無法直接認證' },
              ])}
              action={{ label: '拒絕認證', onClick: () => setStep({ kind: 'reject-form', id: course.id }) }}
            />
            <Button size="action" variant="secondary" onClick={() => backToList(false)}>
              返回清單
            </Button>
          </div>
        );
      }
      return (
        <div className={styles.stack}>
          <PageTitle title={status === 'rejected' ? '已拒絕的課程' : '核對課程認證'} />
          {errorBox}
          <SummaryCard
            titleAccessory={coursePill(course)}
            items={courseItems(course, [
              { label: '成員', value: `${course.memberCount ?? 0} 位` },
              status === 'rejected'
                ? { label: '拒絕原因', value: course.verification?.rejectionReason || '未填寫' }
                : { label: '目前狀態', value: courseVerificationStatusLabel(status) },
              ...(decided ? [{ label: '處理人／時間', value: decided }] : []),
              ...(isCourseVerificationPending(status) && formatTime(course.createdAt)
                ? [{ label: '建立時間', value: formatTime(course.createdAt) as string }]
                : []),
            ])}
          />
          <ActionFooter label="課程認證動作">
            {isCourseVerificationPending(status) ? (
              <Button size="action" variant="danger" onClick={() => setStep({ kind: 'reject-form', id: course.id })}>
                拒絕認證
              </Button>
            ) : null}
            <Button size="action" variant="secondary" onClick={() => backToList(false)}>
              返回清單
            </Button>
            {isCourseVerificationPending(status) ? (
              <Button
                size="action"
                variant="primary"
                onClick={() => setStep({ kind: 'confirm-approve', id: course.id, reverify: false })}
              >
                認證為老師課程
              </Button>
            ) : status === 'rejected' ? (
              <Button
                size="action"
                variant="primary"
                onClick={() => {
                  setReverifyNote('');
                  setStep({ kind: 'confirm-approve', id: course.id, reverify: true });
                }}
              >
                重新認證
              </Button>
            ) : null}
          </ActionFooter>
        </div>
      );
    }

    if (step.kind === 'confirm-approve') {
      return (
        <div className={styles.stack}>
          <PageTitle title={step.reverify ? '重新認證課程' : '確認認證為老師課程'} />
          {errorBox}
          <SummaryCard
            items={
              step.reverify
                ? [
                    { label: '課程', value: course.name },
                    { label: '目前狀態', value: courseVerificationStatusLabel(status) },
                  ]
                : courseItems(course, [{ label: '認證結果', value: '老師課程' }])
            }
          />
          {step.reverify ? (
            <Textarea
              label="備註"
              value={reverifyNote}
              maxLength={500}
              onChange={(event) => setReverifyNote(event.target.value)}
            />
          ) : null}
          <ActionFooter label="確認認證動作">
            <Button
              size="action"
              variant="secondary"
              disabled={submitting}
              onClick={() => setStep({ kind: 'detail', id: course.id })}
            >
              取消
            </Button>
            <Button
              size="action"
              variant="primary"
              loading={submitting}
              disabled={submitting}
              onClick={() =>
                void runDecision(course, 'approve', step.reverify ? reverifyNote.trim() || '重新認證' : null)
              }
            >
              {step.reverify ? '確認重新認證' : '確認認證'}
            </Button>
          </ActionFooter>
        </div>
      );
    }

    if (step.kind === 'reject-form') {
      return (
        <div className={styles.stack}>
          <PageTitle title="拒絕課程認證" />
          <SummaryCard items={[{ label: '課程', value: course.name }]} />
          <Textarea
            label="拒絕原因（選填）"
            value={rejectReason}
            maxLength={500}
            onChange={(event) => setRejectReason(event.target.value)}
          />
          <ActionFooter label="拒絕認證動作">
            <Button size="action" variant="secondary" onClick={() => setStep({ kind: 'detail', id: course.id })}>
              取消
            </Button>
            <Button
              size="action"
              variant="primary"
              onClick={() => setStep({ kind: 'confirm-reject', id: course.id, reason: rejectReason.trim() })}
            >
              核對拒絕內容
            </Button>
          </ActionFooter>
        </div>
      );
    }

    return (
      <div className={styles.stack}>
        <PageTitle title="確認拒絕課程認證" />
        {errorBox}
        <SummaryCard
          items={[
            { label: '課程', value: course.name },
            { label: '拒絕原因', value: step.reason || '未填寫' },
          ]}
        />
        <ActionFooter label="拒絕認證動作">
          <Button
            size="action"
            variant="secondary"
            disabled={submitting}
            onClick={() => setStep({ kind: 'reject-form', id: course.id })}
          >
            返回修改
          </Button>
          <Button
            size="action"
            variant="danger"
            loading={submitting}
            disabled={submitting}
            onClick={() => void runDecision(course, 'reject', step.reason || null)}
          >
            確認拒絕
          </Button>
        </ActionFooter>
      </div>
    );
  }

  const truncated = state.status === 'ready' && state.truncated;
  const filtering = search.trim().length > 0 || filter !== 'pending';
  return (
    <div className={styles.stack}>
      <PageTitle
        title="課程認證"
        action={
          <Button size="action" variant="primary" onClick={() => setStep({ kind: 'batch-select', ids: [] })}>
            批次認證
          </Button>
        }
      />
      <div className={styles.toolbar}>
        <Input label="學校" value={schoolName} readOnly inputSize="xl" />
        <Input
          label="搜尋課程"
          value={search}
          inputSize="xl"
          onChange={(event) => setSearch(event.target.value)}
        />
      </div>
      <SegmentedTabs tabs={FILTERS} selected={filter} onSelect={setFilter} label="認證狀態" />
      {truncated ? (
        <p className={styles.scope}>
          <button
            type="button"
            className={styles.scopeButton}
            aria-describedby="course-verify-scope-note"
            onClick={() => setStep({ kind: 'scope' })}
          >
            <StatusPill label={`目前顯示 ${courses.length} 門課程`} tone="neutral" />
          </button>
          <span id="course-verify-scope-note" className={styles.srOnly}>
            統計與搜尋只涵蓋這次已載入的課程
          </span>
        </p>
      ) : null}
      {search.trim() ? <p className={styles.count}>{`${filtered.length} 門課程`}</p> : null}
      {filtered.length ? (
        <div className={styles.list}>
          {filtered.map((c) => (
            <TaskCard
              key={c.id}
              title={c.name}
              status={coursePill(c)}
              meta={`${shortUid(c.createdBy)} · ${c.memberCount ?? 0} 位成員`}
              onClick={() => {
                setFormError(null);
                setRejectReason('');
                setStep({ kind: 'detail', id: c.id });
              }}
            />
          ))}
        </div>
      ) : courses.length === 0 ? (
        <StatusView kind="empty" title="目前沒有課程" action={{ label: '重新整理', onClick: load }} />
      ) : (
        <StatusView
          kind="empty"
          title="找不到符合的課程"
          action={
            filtering
              ? {
                  label: '清除篩選',
                  onClick: () => {
                    setSearch('');
                    setFilter('all');
                  },
                }
              : { label: '重新整理', onClick: load }
          }
          secondaryAction={filtering ? { label: '重新整理', onClick: load } : undefined}
        />
      )}
      <Button size="action" variant="default" onClick={load}>
        重新整理
      </Button>
    </div>
  );
}
