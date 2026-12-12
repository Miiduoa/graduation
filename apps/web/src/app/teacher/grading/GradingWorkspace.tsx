'use client';

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { useRouter } from 'next/navigation';
import {
  gradeQueueLabel,
  matchesGradeQueueFilter,
  sortGradeQueue,
  type GradeQueueFilter,
} from '@campus/shared/src/lmsReviewQueue';
import { PrivateAttachment } from '@/components/PrivateAttachment';
import { Button } from '@/components/ui/Button';
import { DataTable, type DataTableState } from '@/components/ui/DataTable';
import { Input, Select, Textarea } from '@/components/ui/Input';
import { StatusPill } from '@/components/ui/StatusPill';
import { StatusView } from '@/components/ui/StatusView';
import { SummaryCard, SummaryList } from '@/components/ui/Summary';
import {
  clearGradingDraft,
  readGradingDrafts,
  saveGradingDraft,
  scoreError,
  type GradingDraft,
  type GradingDraftScope,
} from '@/lib/gradingDrafts';
import {
  loadGradeRevisions,
  loadTeacherSubmissions,
  newGradeRevisionId,
  publishSubmissionGrade,
  reviseSubmissionGrade,
  type AssignmentReview,
  type GradeRevision,
  type ReviewedSubmission,
} from '@/lib/teacherAssignments';
import { TeacherCourseError } from '@/lib/teacherCourse';
import {
  loadCourseStudentNames,
  studentLabel,
  taipeiShortDateTime,
  teacherGradingHref,
} from '@/lib/teacherDesk';
import local from '../teacherDesk.module.css';

const FILTERS: GradeQueueFilter[] = ['all', 'needs_grade', 'graded'];
const UNSAVED = '資料未確認儲存，已保留本次填寫內容。';

type Load =
  | { status: 'loading' }
  | { status: 'ready'; review: AssignmentReview; names: Record<string, string> }
  | { status: 'error'; message: string; denied: boolean };

type Outcome =
  | { kind: 'published'; uid: string }
  | { kind: 'publishFailed'; uid: string; message: string }
  | { kind: 'draftSaved'; uid: string }
  | { kind: 'draftFailed'; uid: string }
  | null;

type Revision =
  | { step: 'edit' | 'confirm'; score: string; feedback: string; reason: string; checked: boolean }
  | { step: 'done' }
  | { step: 'failed'; message: string; score: string; feedback: string; reason: string }
  | { step: 'history'; rows: GradeRevision[] | null; error: string }
  | null;

function errorMessage(error: unknown, fallback: string) {
  return error instanceof Error && error.message ? error.message : fallback;
}

type TileStatus = '已公布' | '批改中' | '已存草稿' | '待批改';

function tileStatus(
  submission: ReviewedSubmission,
  selected: boolean,
  drafts: Record<string, GradingDraft>,
): TileStatus {
  if (submission.score !== null) return '已公布';
  if (selected) return '批改中';
  if (drafts[submission.uid]) return '已存草稿';
  return '待批改';
}

function TilePill({ status }: { status: TileStatus }) {
  if (status === '已公布') return <StatusPill status="done" label="已公布" />;
  if (status === '批改中') return <StatusPill status="processing" label="批改中" />;
  if (status === '已存草稿') return <StatusPill label="已存草稿" tone="neutral" />;
  return <StatusPill status="pending" label="待批改" />;
}

export function GradingWorkspace({
  uid,
  schoolId,
  courseId,
  assignmentId,
  initialStudent,
  mode,
  onHeaderAction,
}: {
  uid: string;
  schoolId: string;
  courseId: string;
  assignmentId: string;
  initialStudent: string;
  mode: 'queue' | 'published';
  onHeaderAction: (node: ReactNode) => void;
}) {
  const router = useRouter();
  const scope = useMemo(() => ({ uid, schoolId, courseId }), [uid, schoolId, courseId]);
  const draftScope: GradingDraftScope = useMemo(
    () => ({ uid, schoolId, courseId, assignmentId }),
    [uid, schoolId, courseId, assignmentId],
  );
  const [state, setState] = useState<Load>({ status: 'loading' });
  const [selected, setSelected] = useState(initialStudent);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<GradeQueueFilter>('all');
  // Drafts are device data for this assignment; the workspace is keyed by course and assignment.
  const [drafts, setDrafts] = useState<Record<string, GradingDraft>>(() =>
    readGradingDrafts(draftScope),
  );
  const [values, setValues] = useState<Record<string, { score: string; feedback: string }>>({});
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<Outcome>(null);
  const [revision, setRevision] = useState<Revision>(null);
  const revisionToken = useRef<string | null>(null);
  const busyRef = useRef(false);
  const mounted = useRef(false);
  const generation = useRef(0);

  const load = useCallback(async () => {
    const run = ++generation.current;
    setState({ status: 'loading' });
    try {
      const [review, names] = await Promise.all([
        loadTeacherSubmissions(scope, assignmentId),
        loadCourseStudentNames(courseId),
      ]);
      if (!mounted.current || run !== generation.current) return null;
      setState({ status: 'ready', review, names });
      return review;
    } catch (error) {
      if (mounted.current && run === generation.current)
        setState({
          status: 'error',
          message: errorMessage(error, '無法確認作業繳交紀錄。'),
          denied: error instanceof TeacherCourseError,
        });
      return null;
    }
  }, [scope, assignmentId, courseId]);

  useLayoutEffect(() => {
    mounted.current = true;
    void Promise.resolve().then(load);
    return () => {
      mounted.current = false;
      generation.current += 1;
    };
  }, [load]);

  const review = state.status === 'ready' ? state.review : null;
  const names = state.status === 'ready' ? state.names : {};
  const ordered = useMemo(() => (review ? sortGradeQueue(review.submissions) : []), [review]);
  const needle = query.trim().toLowerCase();
  const visible = ordered.filter(
    (row) =>
      matchesGradeQueueFilter(row, filter) &&
      (!needle || studentLabel(row.uid, names).toLowerCase().includes(needle)),
  );
  const current =
    ordered.find((row) => row.uid === selected) ??
    (mode === 'queue' ? (ordered.find((row) => row.score === null) ?? ordered[0]) : undefined);
  const currentUid = current?.uid ?? '';
  const saved = drafts[currentUid];
  const input = values[currentUid] ?? {
    score: saved?.score ?? '',
    feedback: saved?.feedback ?? '',
  };
  const dirty =
    !!current &&
    current.score === null &&
    touched &&
    (input.score !== (saved?.score ?? '') || input.feedback !== (saved?.feedback ?? ''));
  const points = review?.points ?? 0;
  const scoreProblem = touched && input.score ? scoreError(input.score, points) : '';

  const saveDraft = useCallback(() => {
    if (!current || current.score !== null) return;
    try {
      const draft = saveGradingDraft(draftScope, current.uid, input);
      setDrafts((all) => ({ ...all, [current.uid]: draft }));
      setTouched(false);
      setOutcome({ kind: 'draftSaved', uid: current.uid });
    } catch {
      setOutcome({ kind: 'draftFailed', uid: current.uid });
    }
  }, [current, draftScope, input]);
  const saveRef = useRef(saveDraft);
  useEffect(() => {
    saveRef.current = saveDraft;
  }, [saveDraft]);

  const showHeader = mode === 'queue' && !!current && current.score === null;
  useEffect(() => {
    onHeaderAction(
      showHeader ? (
        <Button
          type="button"
          variant="secondary"
          size="action"
          disabled={!dirty || busy}
          onClick={() => saveRef.current()}
        >
          保存評分草稿
        </Button>
      ) : null,
    );
  }, [showHeader, dirty, busy, onHeaderAction]);
  useEffect(() => () => onHeaderAction(null), [onHeaderAction]);

  function choose(studentUid: string) {
    setSelected(studentUid);
    setTouched(false);
    setOutcome(null);
    setRevision(null);
    revisionToken.current = null;
  }

  function edit(field: 'score' | 'feedback', value: string) {
    setTouched(true);
    setOutcome(null);
    setValues((all) => ({ ...all, [currentUid]: { ...input, [field]: value } }));
  }

  async function publish() {
    if (!current || busyRef.current) return;
    const problem = scoreError(input.score, points);
    if (problem) {
      setTouched(true);
      return;
    }
    busyRef.current = true;
    setBusy(true);
    setOutcome(null);
    const run = generation.current;
    try {
      await publishSubmissionGrade(
        scope,
        assignmentId,
        current.uid,
        Number(input.score),
        input.feedback,
      );
      if (!mounted.current || run !== generation.current) return;
      clearGradingDraft(draftScope, current.uid);
      setDrafts((all) => {
        const next = { ...all };
        delete next[current.uid];
        return next;
      });
      await load();
      if (mounted.current) setOutcome({ kind: 'published', uid: current.uid });
    } catch (error) {
      if (mounted.current && run === generation.current)
        setOutcome({
          kind: 'publishFailed',
          uid: current.uid,
          message: errorMessage(error, '這次變更未完成，請核對內容與目前狀態。'),
        });
    } finally {
      busyRef.current = false;
      if (mounted.current) setBusy(false);
    }
  }

  async function confirmRevision() {
    if (!current || current.score === null || !revision || revision.step !== 'confirm') return;
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    const draft = revision;
    try {
      revisionToken.current ??= newGradeRevisionId(courseId, assignmentId, current.uid);
      await reviseSubmissionGrade(
        scope,
        assignmentId,
        current.uid,
        revisionToken.current,
        { score: current.score, feedback: current.feedback, gradedAt: current.gradedAt },
        Number(draft.score),
        draft.feedback,
        draft.reason,
      );
      revisionToken.current = null;
      await load();
      if (mounted.current) setRevision({ step: 'done' });
    } catch (error) {
      if (mounted.current)
        setRevision({
          step: 'failed',
          message: errorMessage(error, '這次變更未完成，請核對內容與目前狀態。'),
          score: draft.score,
          feedback: draft.feedback,
          reason: draft.reason,
        });
    } finally {
      busyRef.current = false;
      if (mounted.current) setBusy(false);
    }
  }

  async function openHistory() {
    if (!current) return;
    setRevision({ step: 'history', rows: null, error: '' });
    try {
      const rows = await loadGradeRevisions(scope, assignmentId, current.uid);
      if (mounted.current) setRevision({ step: 'history', rows, error: '' });
    } catch (error) {
      if (mounted.current)
        setRevision({
          step: 'history',
          rows: [],
          error: errorMessage(error, '無法讀取更正紀錄。'),
        });
    }
  }

  function nextPending() {
    const next = ordered.find((row) => row.score === null && row.uid !== currentUid);
    if (next) choose(next.uid);
  }

  if (state.status === 'loading') return <StatusView kind="loading" title="正在讀取作業繳交…" />;
  if (state.status === 'error') {
    return state.denied ? (
      <StatusView
        kind="error"
        title="授課權限已變更"
        details={[{ label: '存取狀態', value: state.message, tone: 'danger' }]}
        onRetry={() => void load()}
        retryLabel="重新確認權限"
        secondaryAction={{ label: '返回工作台', href: '/teacher' }}
      />
    ) : (
      <StatusView
        kind="error"
        title="無法讀取作業繳交"
        details={[{ label: '錯誤', value: state.message, tone: 'danger' }]}
        onRetry={() => void load()}
        retryLabel="重新讀取"
      />
    );
  }

  const reviewData = state.review;

  if (mode === 'published') {
    const published = reviewData.submissions
      .filter((row) => row.score !== null)
      .sort((a, b) => (b.gradedAt ?? '').localeCompare(a.gradedAt ?? ''));
    const tableState: DataTableState = published.length
      ? { kind: 'ready' }
      : { kind: 'empty', title: '尚無公布紀錄' };
    return (
      <SummaryCard title={reviewData.title}>
        <DataTable
          caption="公布紀錄"
          state={tableState}
          rows={published}
          getRowKey={(row) => row.uid}
          onRowClick={(row) =>
            router.push(teacherGradingHref({ courseId, assignmentId, student: row.uid }))
          }
          columns={[
            {
              key: 'student',
              header: '學生',
              rowHeader: true,
              render: (row) => studentLabel(row.uid, names),
            },
            {
              key: 'score',
              header: '分數',
              render: (row) => `${row.score} / ${reviewData.points}`,
            },
            { key: 'at', header: '公布時間', render: (row) => taipeiShortDateTime(row.gradedAt) },
            {
              key: 'revisions',
              header: '更正',
              render: (row) => (row.revisionCount > 0 ? `${row.revisionCount} 次` : '—'),
            },
          ]}
        />
      </SummaryCard>
    );
  }

  if (reviewData.submissions.length === 0) {
    return (
      <StatusView
        kind="empty"
        title="尚無作業繳交"
        details={[{ label: '作業', value: reviewData.title }]}
        action={{ label: '返回列表', href: teacherGradingHref() }}
      />
    );
  }

  const name = current ? studentLabel(current.uid, names) : '';

  return (
    <div className={local.grading}>
      <SummaryCard title={reviewData.title} headingLevel={2}>
        <div className={local.cardBody}>
          <Input
            type="search"
            label="搜尋學生"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
          <Select
            label="評分狀態"
            value={filter}
            onChange={(event) => setFilter(event.target.value as GradeQueueFilter)}
            options={FILTERS.map((value) => ({ value, label: gradeQueueLabel(value) }))}
          />
          {needle ? (
            <p className={local.stateLine} role="status">
              找到 {visible.length} 位學生
            </p>
          ) : null}
          {visible.length === 0 ? (
            <StatusView
              kind="empty"
              size="compact"
              title="目前沒有符合條件的資料。"
              action={{
                label: '清除篩選',
                onClick: () => {
                  setQuery('');
                  setFilter('all');
                },
              }}
            />
          ) : (
            <ul className={local.tiles} aria-label="繳交名單">
              {visible.map((row) => {
                const status = tileStatus(row, row.uid === currentUid, drafts);
                return (
                  <li key={row.uid}>
                    <button
                      type="button"
                      className={local.tile}
                      aria-current={row.uid === currentUid ? 'true' : undefined}
                      onClick={() => choose(row.uid)}
                    >
                      <span className={local.tileName}>{studentLabel(row.uid, names)}</span>
                      <TilePill status={status} />
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </SummaryCard>

      {current ? (
        <SummaryCard as="div">
          <section className={local.document} aria-label={`${name}的繳交`}>
            <div className={local.fileHeader}>
              <h3>{name}</h3>
              <p className={local.stateLine}>{taipeiShortDateTime(current.submittedAt)} 收件</p>
            </div>
            <h4 className={local.queueHeading}>作答內容</h4>
            <p className={local.answer}>{current.content || '—'}</p>
            {current.attachments?.map((path, index) => (
              <PrivateAttachment key={path} path={path} ordinal={index + 1} />
            ))}
          </section>
        </SummaryCard>
      ) : null}

      {current ? (
        <SummaryCard title="評分">
          {current.score === null ? (
            <form
              className={local.rubric}
              onSubmit={(event) => {
                event.preventDefault();
                void publish();
              }}
            >
              {outcome?.kind === 'publishFailed' && outcome.uid === current.uid ? (
                <div className={local.cardBody} role="alert">
                  <strong>評分與回覆未完成</strong>
                  <p className={local.fieldError}>{outcome.message}</p>
                  <SummaryList items={[{ label: '處理狀態', value: UNSAVED, tone: 'warning' }]} />
                  <Button
                    type="button"
                    variant="secondary"
                    size="action"
                    onClick={() => void load()}
                  >
                    查詢目前狀態
                  </Button>
                </div>
              ) : null}
              <Input
                label={`分數 *（滿分 ${points}）`}
                inputMode="decimal"
                value={input.score}
                disabled={busy || points <= 0}
                error={scoreProblem || undefined}
                onChange={(event) => edit('score', event.target.value)}
              />
              <div className={local.totalRow}>
                <span>總分</span>
                <span>
                  {input.score && !scoreError(input.score, points) ? input.score : '—'} / {points}
                </span>
              </div>
              <Textarea
                label="回饋"
                rows={4}
                maxLength={4000}
                value={input.feedback}
                disabled={busy}
                onChange={(event) => edit('feedback', event.target.value)}
              />
              {outcome?.kind === 'draftSaved' && outcome.uid === current.uid ? (
                <p className={local.stateLine} role="status">
                  草稿已保存
                </p>
              ) : null}
              {outcome?.kind === 'draftFailed' && outcome.uid === current.uid ? (
                <p className={local.fieldError} role="alert">
                  無法在這台裝置保存草稿，已保留畫面內容。
                </p>
              ) : null}
              <div className={local.actionStack}>
                <Button
                  type="button"
                  variant="secondary"
                  size="action"
                  fullWidth
                  disabled={!dirty || busy}
                  onClick={saveDraft}
                >
                  保存草稿
                </Button>
                <Button
                  type="submit"
                  variant="primary"
                  size="action"
                  fullWidth
                  disabled={busy || points <= 0}
                  loading={busy}
                >
                  公布此筆成績
                </Button>
              </div>
            </form>
          ) : (
            <PublishedPanel
              studentName={name}
              submission={current}
              points={points}
              published={outcome?.kind === 'published' && outcome.uid === current.uid}
              hasNext={ordered.some((row) => row.score === null)}
              onNext={nextPending}
              revision={revision}
              setRevision={(next) => {
                revisionToken.current = null;
                setRevision(next);
              }}
              busy={busy}
              onConfirm={() => void confirmRevision()}
              onHistory={() => void openHistory()}
              onRecheck={() => void load()}
            />
          )}
        </SummaryCard>
      ) : null}
    </div>
  );
}

function PublishedPanel({
  studentName,
  submission,
  points,
  published,
  hasNext,
  onNext,
  revision,
  setRevision,
  busy,
  onConfirm,
  onHistory,
  onRecheck,
}: {
  studentName: string;
  submission: ReviewedSubmission;
  points: number;
  published: boolean;
  hasNext: boolean;
  onNext: () => void;
  revision: Revision;
  setRevision: (next: Revision) => void;
  busy: boolean;
  onConfirm: () => void;
  onHistory: () => void;
  onRecheck: () => void;
}) {
  const scoreText = `${submission.score} / ${points}`;
  if (revision?.step === 'history') {
    return (
      <div className={local.rubric}>
        <h3 className={local.queueHeading}>成績更正歷程</h3>
        {revision.error ? (
          <p className={local.fieldError} role="alert">
            {revision.error}
          </p>
        ) : null}
        <DataTable
          caption="成績更正歷程"
          state={
            revision.rows === null
              ? { kind: 'loading', label: '正在讀取更正紀錄…' }
              : revision.rows.length === 0
                ? { kind: 'empty', title: '沒有更正紀錄' }
                : { kind: 'ready' }
          }
          rows={revision.rows ?? []}
          getRowKey={(row) => row.id}
          columns={[
            { key: 'at', header: '時間', render: (row) => taipeiShortDateTime(row.changedAt) },
            { key: 'before', header: '更正前', render: (row) => String(row.beforeScore) },
            { key: 'after', header: '更正後', render: (row) => String(row.afterScore) },
            { key: 'reason', header: '原因', render: (row) => row.reason },
          ]}
        />
        <Button
          type="button"
          variant="secondary"
          size="action"
          fullWidth
          onClick={() => setRevision(null)}
        >
          返回評分
        </Button>
      </div>
    );
  }
  if (revision?.step === 'edit' || revision?.step === 'confirm') {
    const problem = revision.score ? scoreError(revision.score, points) : '請輸入更正後分數。';
    const reasonProblem = revision.reason.trim().length < 5 ? '更正原因請輸入 5–500 字。' : '';
    if (revision.step === 'confirm') {
      return (
        <div className={local.rubric}>
          <h3 className={local.queueHeading}>確認更正已發布評分</h3>
          <SummaryList
            items={[
              { label: '學生', value: studentName },
              { label: '目前成績', value: scoreText },
              { label: '更正後分數', value: `${revision.score} / ${points}` },
              { label: '更正後評語', value: revision.feedback || '—' },
              { label: '更正原因', value: revision.reason },
            ]}
          />
          <label className={local.confirm}>
            <input
              type="checkbox"
              checked={revision.checked}
              onChange={(event) => setRevision({ ...revision, checked: event.target.checked })}
            />
            我已核對內容
          </label>
          <div className={local.actionStack}>
            <Button
              type="button"
              variant="primary"
              size="action"
              fullWidth
              disabled={!revision.checked || busy}
              loading={busy}
              onClick={onConfirm}
            >
              確認更正並保留紀錄
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="action"
              fullWidth
              disabled={busy}
              onClick={() => setRevision({ ...revision, step: 'edit', checked: false })}
            >
              返回修改
            </Button>
          </div>
        </div>
      );
    }
    return (
      <form
        className={local.rubric}
        onSubmit={(event) => {
          event.preventDefault();
          if (!problem && !reasonProblem)
            setRevision({ ...revision, step: 'confirm', checked: false });
        }}
      >
        <SummaryList items={[{ label: '目前成績', value: scoreText }]} />
        <Input
          label={`更正後分數 *（滿分 ${points}）`}
          inputMode="decimal"
          value={revision.score}
          error={revision.score ? problem || undefined : undefined}
          onChange={(event) => setRevision({ ...revision, score: event.target.value })}
        />
        <Textarea
          label="更正後評語"
          rows={3}
          maxLength={4000}
          value={revision.feedback}
          onChange={(event) => setRevision({ ...revision, feedback: event.target.value })}
        />
        <Textarea
          label="更正原因 *"
          rows={3}
          maxLength={500}
          value={revision.reason}
          onChange={(event) => setRevision({ ...revision, reason: event.target.value })}
        />
        <div className={local.actionStack}>
          <Button
            type="submit"
            variant="primary"
            size="action"
            fullWidth
            disabled={Boolean(problem || reasonProblem)}
          >
            確認內容
          </Button>
          <Button
            type="button"
            variant="secondary"
            size="action"
            fullWidth
            onClick={() => setRevision(null)}
          >
            取消
          </Button>
        </div>
      </form>
    );
  }
  return (
    <div className={local.rubric}>
      {published ? (
        <p className={local.stateLine} role="status">
          評分已發布
        </p>
      ) : null}
      {revision?.step === 'done' ? (
        <p className={local.stateLine} role="status">
          成績已更正
        </p>
      ) : null}
      {revision?.step === 'failed' ? (
        <div className={local.cardBody} role="alert">
          <strong>更正已發布評分未完成</strong>
          <p className={local.fieldError}>{revision.message}</p>
          <SummaryList items={[{ label: '處理狀態', value: UNSAVED, tone: 'warning' }]} />
          <div className={local.actionStack}>
            <Button
              type="button"
              variant="secondary"
              size="action"
              fullWidth
              onClick={() =>
                setRevision({
                  step: 'edit',
                  score: revision.score,
                  feedback: revision.feedback,
                  reason: revision.reason,
                  checked: false,
                })
              }
            >
              返回修改
            </Button>
            <Button type="button" variant="secondary" size="action" fullWidth onClick={onRecheck}>
              查詢目前狀態
            </Button>
          </div>
        </div>
      ) : null}
      <SummaryList
        items={[
          { label: '分數', value: scoreText },
          { label: '回饋', value: submission.feedback || '—' },
          { label: '公布時間', value: taipeiShortDateTime(submission.gradedAt) },
        ]}
      />
      <div className={local.actionStack}>
        {published && hasNext ? (
          <Button type="button" variant="primary" size="action" fullWidth onClick={onNext}>
            下一份待評作業
          </Button>
        ) : null}
        <Button
          type="button"
          variant="secondary"
          size="action"
          fullWidth
          onClick={() =>
            setRevision({
              step: 'edit',
              score: String(submission.score),
              feedback: submission.feedback,
              reason: '',
              checked: false,
            })
          }
        >
          更正成績
        </Button>
        {submission.revisionCount > 0 ? (
          <Button type="button" variant="default" size="action" fullWidth onClick={onHistory}>
            成績更正歷程
          </Button>
        ) : null}
      </div>
    </div>
  );
}
