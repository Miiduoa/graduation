'use client';

import { PrivateAttachment } from '@/components/PrivateAttachment';
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import {
  gradeQueueLabel,
  matchesGradeQueueFilter,
  sortGradeQueue,
  type GradeQueueFilter,
} from '@campus/shared/src/lmsReviewQueue';
import { useAuth } from '@/components/AuthGuard';
import {
  loadTeacherSubmissions,
  loadGradeRevisions,
  loadEditableTeacherAssignment,
  toTaipeiDateTimeInput,
  updateTeacherAssignment,
  newGradeRevisionId,
  reviseSubmissionGrade,
  type ReviewedSubmission,
  type GradeRevision,
  newTeacherAssignmentId,
  publishSubmissionGrade,
  publishTeacherAssignment,
  type AssignmentReview,
} from '@/lib/teacherAssignments';
import type { TeacherScope } from '@/lib/teacherCourse';
import {
  ASSIGNMENT_FOCUS_MISSING,
  parseAssignmentFocusId,
  resolveAssignmentFocus,
  teacherSubmissionListHref,
} from './assignmentDeepLink';
import styles from './TeacherAssignments.module.css';

const GRADE_FILTERS: GradeQueueFilter[] = ['all', 'needs_grade', 'graded'];

export type GradeDraftCache = Map<string, { baseline: string; score: string; feedback: string }>;

function draftBaseline(row: ReviewedSubmission, points: number) {
  return JSON.stringify([row.submittedAt, row.content, row.attachments ?? [], points]);
}

type Props = {
  schoolId: string;
  courseId: string;
  assignments: { id: string; title: string }[];
  refresh: () => void;
  continuous?: { assignmentId: string; drafts: GradeDraftCache; next?: () => void };
};

function timeLabel(value: string | null) {
  return value
    ? new Date(value).toLocaleString('zh-TW', { timeZone: 'Asia/Taipei' })
    : '時間未提供';
}

function message(error: unknown, fallback: string) {
  return error instanceof Error && error.message ? error.message : fallback;
}

export function TeacherAssignments({ schoolId, courseId, assignments, refresh, continuous }: Props) {
  const { user } = useAuth();
  const searchParams = useSearchParams();
  const focusAssignmentId = continuous?.assignmentId ?? parseAssignmentFocusId(searchParams.get('assignmentId'));
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [dueAt, setDueAt] = useState('');
  const [points, setPoints] = useState('100');
  const [allowLateSubmission, setAllowLateSubmission] = useState(false);
  const [publishChecked, setPublishChecked] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [saveSuccess, setSaveSuccess] = useState('');
  const [published, setPublished] = useState<{ title: string; points: string; dueAt: string; allowLate: boolean } | null>(null);
  const [editSaved, setEditSaved] = useState<string | null>(null);
  /** A failed read of the editable copy is not a failed write. */
  const [editErrorKind, setEditErrorKind] = useState<'load' | 'save'>('save');
  const assignmentIdRef = useRef<string | null>(null);
  const savingRef = useRef(false);
  const deepLinkOpened = useRef('');
  const [reviewId, setReviewId] = useState<string | null>(null);
  const [review, setReview] = useState<AssignmentReview | null>(null);
  const [reviewError, setReviewError] = useState('');
  const [loadingReview, setLoadingReview] = useState(false);
  const [gradeValues, setGradeValues] = useState<Record<string, { score: string; feedback: string }>>({});
  const [student, setStudent] = useState('');
  const [draftNotice, setDraftNotice] = useState('');
  const [receipt, setReceipt] = useState('');
  const receiptHeading = useRef<HTMLParagraphElement>(null);
  const gradingLock = useRef(false);
  useEffect(() => { if (receipt) receiptHeading.current?.focus(); }, [receipt]);
  const [gradingUid, setGradingUid] = useState<string | null>(null);
  const [gradeError, setGradeError] = useState('');
  const reviewGeneration = useRef(0);
  const [editingUid, setEditingUid] = useState<string | null>(null);
  const [revisionReason, setRevisionReason] = useState('');
  const [revising, setRevising] = useState(false);
  const revisingRef = useRef(false);
  const revisionToken = useRef<string | null>(null);
  const [gradeHistory, setGradeHistory] = useState<{ uid: string; rows: GradeRevision[] } | null>(null);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState('');
  const historyGeneration = useRef(0);
  const [editingAssignment, setEditingAssignment] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState({ title: '', description: '', dueAt: '', allowLateSubmission: false, updatedAt: null as string | null });
  const [editError, setEditError] = useState('');
  const [editBusy, setEditBusy] = useState(false);
  const [gradeFilter, setGradeFilter] = useState<GradeQueueFilter>('needs_grade');
  const scope: TeacherScope = { uid: user?.uid ?? '', schoolId, courseId };
  const assignmentFocus = resolveAssignmentFocus(
    assignments.map((row) => row.id),
    focusAssignmentId,
  );
  const draftKey = (assignment: string, uid: string) => JSON.stringify([courseId, assignment, uid]);
  useEffect(() => () => {
    reviewGeneration.current += 1;
    deepLinkOpened.current = '';
  }, []);
  const queuedSubmissions = useMemo(() => {
    if (!review) return [];
    return sortGradeQueue(review.submissions).filter((row) =>
      matchesGradeQueueFilter(row, gradeFilter),
    );
  }, [review, gradeFilter]);

  const selectedStudent = queuedSubmissions.find(row => row.uid === student) ?? queuedSubmissions[0];
  const visibleSubmissions = continuous && selectedStudent ? [selectedStudent] : queuedSubmissions;

  async function publish(event: FormEvent) {
    event.preventDefault();
    if (!user || savingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    setSaveError('');
    setSaveSuccess('');
    setPublished(null);
    try {
      assignmentIdRef.current ??= newTeacherAssignmentId(courseId);
      await publishTeacherAssignment(scope, assignmentIdRef.current, {
        title,
        description,
        dueAt,
        points: Number(points),
        allowLateSubmission,
      });
      assignmentIdRef.current = null;
      setPublished({ title: title.trim(), points, dueAt, allowLate: allowLateSubmission });
      setTitle('');
      setDescription('');
      setDueAt('');
      setPoints('100');
      setAllowLateSubmission(false);
      setPublishChecked(false);
      setSaveSuccess('作業已發布，學生可從課程頁查看與繳交。');
      refresh();
    } catch (error) {
      setSaveError(message(error, '尚未確認發布成功，請先更新作業列表。'));
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }

  async function openReview(id: string, reload = false) {
    if (reviewId === id && !reload) {
      reviewGeneration.current += 1;
      setReviewId(null);
      setReview(null);
      return;
    }
    const generation = ++reviewGeneration.current;
    setReviewId(id);
    setDraftNotice('');
    setReceipt('');
    setReview(null);
    setReviewError('');
    setGradeError('');
    setGradeValues({});
    setEditingUid(null);
    setRevisionReason('');
    setGradeFilter('needs_grade');
    revisionToken.current = null;
    historyGeneration.current += 1;
    setGradeHistory(null);
    setHistoryError('');
    setLoadingReview(true);
    try {
      const data = await loadTeacherSubmissions(scope, id);
      if (reviewGeneration.current === generation) {
        setReview(data);
        if (continuous) {
          const restored: typeof gradeValues = {};
          for (const row of data.submissions) {
            const key = draftKey(id, row.uid);
            const saved = continuous.drafts.get(key);
            if (!saved) continue;
            if (row.score === null && saved.baseline === draftBaseline(row, data.points)) {
              restored[row.uid] = { score: saved.score, feedback: saved.feedback };
            } else {
              continuous.drafts.delete(key);
            }
          }
          setGradeValues(restored);
        }
        setGradeFilter(
          continuous || data.submissions.some((row) => row.score === null) ? 'needs_grade' : 'all',
        );
      }
    } catch (error) {
      if (reviewGeneration.current === generation)
        setReviewError(message(error, '無法確認作業繳交紀錄。'));
    } finally {
      if (reviewGeneration.current === generation) setLoadingReview(false);
    }
  }

  useEffect(() => {
    if (!focusAssignmentId || !assignmentFocus.found) return;
    if (deepLinkOpened.current === focusAssignmentId) return;
    deepLinkOpened.current = focusAssignmentId;
    void openReview(focusAssignmentId, true);
    // Deep-link bootstrap only; avoid reopening when openReview identity changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusAssignmentId, assignmentFocus.found, assignments]);

  async function grade(event: FormEvent, studentUid: string) {
    event.preventDefault();
    if (!reviewId || gradingLock.current || !user) return;
    const input = gradeValues[studentUid];
    if (!input || !input.score.trim()) {
      setGradeError('請輸入分數。');
      return;
    }
    gradingLock.current = true;
    setReceipt('');
    setGradingUid(studentUid);
    setGradeError('');
    const generation = reviewGeneration.current;
    try {
      const submission = review?.submissions.find(row => row.uid === studentUid);
      if (!submission) return;
      await publishSubmissionGrade(scope, reviewId, studentUid, Number(input.score), input.feedback, submission);
      if (generation !== reviewGeneration.current) return;
      const updated = await loadTeacherSubmissions(scope, reviewId);
      if (generation === reviewGeneration.current) {
        setReview(updated);
        if (continuous) {
          const recorded = updated.submissions.find(row => row.uid === studentUid);
          if (!recorded || recorded.score !== Number(input.score) || recorded.feedback !== input.feedback.trim()) {
            setReview(null);
            setReviewError('繳交紀錄已變更，請重新讀取並核對這筆評分。');
            return;
          }
          setReceipt(`${studentUid} 的評分已發布：${recorded.score} / ${updated.points} 分`);
        }
        continuous?.drafts.delete(draftKey(reviewId, studentUid));
        setDraftNotice('');
        setGradeValues(values => {
          const next = { ...values };
          delete next[studentUid];
          return next;
        });
      }
    } catch (error) {
      if (generation === reviewGeneration.current)
        setGradeError(message(error, '評分尚未確認，請重新讀取紀錄。'));
    } finally {
      gradingLock.current = false;
      setGradingUid(null);
    }
  }

  function startRevision(submission: ReviewedSubmission) {
    setEditingUid(submission.uid);
    setRevisionReason('');
    setGradeError('');
    revisionToken.current = null;
    setGradeValues((values) => ({
      ...values,
      [submission.uid]: {
        score: String(submission.score),
        feedback: submission.feedback,
      },
    }));
  }

  async function revise(event: FormEvent, submission: ReviewedSubmission) {
    event.preventDefault();
    if (revisingRef.current || !user || !reviewId || submission.score === null) return;
    const input = gradeValues[submission.uid];
    if (!input?.score.trim()) {
      setGradeError('請輸入更正後的分數。');
      return;
    }
    const generation = reviewGeneration.current;
    revisingRef.current = true;
    setRevising(true);
    setGradeError('');
    try {
      revisionToken.current ??= newGradeRevisionId(courseId, reviewId, submission.uid);
      await reviseSubmissionGrade(
        scope, reviewId, submission.uid, revisionToken.current,
        { score: submission.score, feedback: submission.feedback, gradedAt: submission.gradedAt },
        Number(input.score), input.feedback, revisionReason,
      );
      const updated = await loadTeacherSubmissions(scope, reviewId);
      if (generation === reviewGeneration.current) {
        setReview(updated);
        setEditingUid(null);
        setRevisionReason('');
        revisionToken.current = null;
        setGradeHistory(null);
      }
    } catch (error) {
      if (generation === reviewGeneration.current)
        setGradeError(message(error, '無法確認成績更正，請重新讀取紀錄。'));
    } finally {
      revisingRef.current = false;
      setRevising(false);
    }
  }

  async function showHistory(studentUid: string) {
    if (!reviewId) return;
    if (gradeHistory?.uid === studentUid) {
      historyGeneration.current += 1;
      setGradeHistory(null);
      return;
    }
    const generation = ++historyGeneration.current;
    setHistoryLoading(true);
    setHistoryError('');
    setGradeHistory(null);
    try {
      const rows = await loadGradeRevisions(scope, reviewId, studentUid);
      if (historyGeneration.current === generation)
        setGradeHistory({ uid: studentUid, rows });
    } catch (error) {
      if (historyGeneration.current === generation)
        setHistoryError(message(error, '無法讀取更正紀錄。'));
    } finally {
      if (historyGeneration.current === generation) setHistoryLoading(false);
    }
  }

  async function openAssignmentEditor(id: string) {
    if (editingAssignment === id) { setEditingAssignment(null); return; }
    setEditError('');
    setEditSaved(null);
    setEditBusy(true);
    try {
      const draft = await loadEditableTeacherAssignment(scope, id);
      setEditDraft({ ...draft, dueAt: draft.dueAt ? toTaipeiDateTimeInput(draft.dueAt) : '' });
      setEditingAssignment(id);
    } catch (error) {
      setEditErrorKind('load');
      setEditError(message(error, '無法讀取作業設定。'));
    } finally {
      setEditBusy(false);
    }
  }

  async function saveAssignmentEdit(event: FormEvent) {
    event.preventDefault();
    if (!editingAssignment || editBusy) return;
    setEditBusy(true);
    setEditError('');
    try {
      await updateTeacherAssignment(scope, editingAssignment, editDraft.updatedAt, {
        title: editDraft.title, description: editDraft.description,
        dueAt: editDraft.dueAt, allowLateSubmission: editDraft.allowLateSubmission,
      });
      setEditSaved(editDraft.title.trim());
      setEditingAssignment(null);
      refresh();
    } catch (error) {
      setEditErrorKind('save');
      setEditError(message(error, '無法儲存作業變更。'));
    } finally {
      setEditBusy(false);
    }
  }

  return (
    <section className={styles.panel} aria-label="作業管理">
      {!continuous && <>
      <header className={styles.heading}>
        <div>
          <h2>作業管理</h2>
        </div>
      </header>
      <details className={styles.compose}>
        <summary>新增文字作業</summary>
        <form onSubmit={(event) => void publish(event)} className={styles.form}>
          <label>
            作業標題
            <input value={title} onChange={(event) => setTitle(event.target.value)}
              maxLength={120} required disabled={saving} placeholder="例如：資料結構分析報告" />
          </label>
          <label>
            作業說明
            <textarea value={description} onChange={(event) => setDescription(event.target.value)}
              rows={5} maxLength={10000} disabled={saving}
              placeholder="說明繳交內容、格式及評分重點" />
          </label>
          <div className={styles.fields}>
            <label>
              配分
              <input type="number" min={1} max={1000} step={1} required
                value={points} onChange={(event) => setPoints(event.target.value)}
                disabled={saving} />
            </label>
            <label>
              截止時間（台灣時間，可留空）
              <input type="datetime-local" value={dueAt}
                onChange={(event) => setDueAt(event.target.value)} disabled={saving} />
            </label>
          </div>
          <label className={styles.check}>
            <input type="checkbox" checked={allowLateSubmission}
              onChange={(event) => setAllowLateSubmission(event.target.checked)}
              disabled={saving} />
            允許截止後繳交
          </label>
          <label className={styles.check}>
            <input type="checkbox" checked={publishChecked}
              onChange={(event) => setPublishChecked(event.target.checked)}
              disabled={saving} />
            我已核對內容
          </label>
          <button className={styles.action} type="submit"
            disabled={saving || !title.trim() || !publishChecked}>
            {saving ? '發布中…' : '發布作業'}
          </button>
        </form>
      </details>
      </>}
      {saveError && (
        <div role="alert" className={styles.error}>
          <h3>發布文字作業未完成</h3>
          <p>{saveError}</p>
          <p>資料未確認儲存，已保留本次填寫內容。</p>
          <button type="button" className={styles.secondary} onClick={() => refresh()}>
            查詢目前狀態
          </button>
        </div>
      )}
      {saveSuccess && (
        <section role="status" className={styles.success} aria-label="作業已發布">
          <h3>作業已發布</h3>
          {published && (
            <dl className={styles.receipt}>
              <div><dt>作業</dt><dd>{published.title}</dd></div>
              <div><dt>配分</dt><dd>{published.points}</dd></div>
              <div><dt>截止時間</dt><dd>{published.dueAt ? published.dueAt.replace('T', ' ') : '未設定'}</dd></div>
              <div><dt>允許逾期繳交</dt><dd>{published.allowLate ? '是' : '否'}</dd></div>
            </dl>
          )}
          <p className={styles.srOnlyNote}>{saveSuccess}</p>
        </section>
      )}
      {editError ? (
        <div role="alert" className={styles.error}>
          <h3>{editErrorKind === 'load' ? '作業設定讀取失敗' : '修改已發布作業未完成'}</h3>
          <p>{editError}</p>
        </div>
      ) : null}
      {editSaved ? (
        <p role="status" className={styles.success}>作業修改已儲存：{editSaved}</p>
      ) : null}
      <div className={styles.reviews}>
        <h3>{continuous ? assignments[0]?.title : '繳交與評分'}</h3>
        {assignmentFocus.missing ? (
          <p role="status" className={styles.note}>{ASSIGNMENT_FOCUS_MISSING}</p>
        ) : null}
        {assignments.length === 0 ? (
          <p className={styles.note}>尚無已發布的作業。</p>
        ) : assignments.map((assignment) => (
          <div
            key={assignment.id}
            className={styles.reviewItem}
            data-assignment-focused={assignment.id === focusAssignmentId ? 'true' : undefined}
            id={`teacher-assignment-${assignment.id}`}
          >
            {!continuous && <div className={styles.reviewHeading}>
              <span>{assignment.title}</span>
              <button type="button" className={styles.secondary} disabled={editBusy}
                onClick={() => void openAssignmentEditor(assignment.id)}>
                {editingAssignment === assignment.id ? '取消編輯' : '編輯作業'}
              </button>
              <Link
                className={styles.secondary}
                href={teacherSubmissionListHref(courseId, assignment.id, searchParams.toString())}
              >
                開啟繳交列表
              </Link>
              <button type="button" className={styles.secondary}
                onClick={() => void openReview(assignment.id)}>
                {reviewId === assignment.id ? '收起' : '查看繳交'}
              </button>
            </div>}
            {editingAssignment === assignment.id ? (
              <form className={styles.form} onSubmit={(event) => void saveAssignmentEdit(event)}>
                <label>標題<input required maxLength={120} value={editDraft.title}
                  onChange={(event) => setEditDraft((d) => ({ ...d, title: event.target.value }))} /></label>
                <label>說明<textarea rows={4} maxLength={10000} value={editDraft.description}
                  onChange={(event) => setEditDraft((d) => ({ ...d, description: event.target.value }))} /></label>
                <label>截止時間（台灣時間）<input type="datetime-local" value={editDraft.dueAt}
                  onChange={(event) => setEditDraft((d) => ({ ...d, dueAt: event.target.value }))} /></label>
                <label className={styles.check}><input type="checkbox" checked={editDraft.allowLateSubmission}
                  onChange={(event) => setEditDraft((d) => ({ ...d, allowLateSubmission: event.target.checked }))} />
                  允許逾期繳交</label>
                <button className={styles.action} type="submit" disabled={editBusy}>儲存作業修改</button>
              </form>
            ) : null}
            {reviewId === assignment.id && (
              <div className={styles.submissions}>
                {loadingReview ? <p role="status">讀取繳交紀錄…</p> : null}
                {reviewError ? (
                  <p role="alert">{reviewError} <button type="button" className={styles.secondary}
                    onClick={() => void openReview(assignment.id, true)}>重新讀取繳交紀錄</button></p>
                ) : null}
                {review && !loadingReview ? (
                  review.submissions.length === 0 ? <p>尚無學生繳交。</p> : (
                    <div className={styles.submissionList}>
                      <div className={styles.queueFilters} role="group" aria-label="篩選繳交狀態">
                        {GRADE_FILTERS.map((value) => {
                          return (
                            <button
                              key={value}
                              type="button"
                              className={styles.secondary}
                              aria-pressed={gradeFilter === value}
                              onClick={() => { setGradeFilter(value); setDraftNotice(''); }}
                            >
                              {gradeQueueLabel(value)}
                            </button>
                          );
                        })}
                      </div>
                      {receipt && <p ref={receiptHeading} tabIndex={-1} role="status">{receipt}</p>}
                      {draftNotice && <p role="status">{draftNotice}</p>}
                      {continuous && queuedSubmissions.length > 0 && (
                        <label className={styles.studentChoice}>學生繳交
                          <select value={selectedStudent.uid} disabled={gradingUid !== null}
                            onChange={event => { setStudent(event.target.value); setGradeError(''); setDraftNotice(''); }}>
                            {queuedSubmissions.map(row => <option key={row.uid} value={row.uid}>{row.uid}</option>)}
                          </select>
                        </label>
                      )}
                      {queuedSubmissions.length === 0 ? (
                        <p role="status">
                          「{gradeQueueLabel(gradeFilter)}」目前沒有繳交。可改選「全部」查看其他狀態。
                        </p>
                      ) : null}
                      {visibleSubmissions.map((submission) => {
                        const input = gradeValues[submission.uid] ?? { score: '', feedback: '' };
                        return (
                          <article key={submission.uid} className={styles.submission}>
                            <p className={styles.note}>
                              學生編號：{submission.uid} · {timeLabel(submission.submittedAt)} ·{' '}
                              {submission.score !== null ? '已評分並發布' : '已繳交・尚未評分'}
                            </p>
                            <p className={styles.answer}>{submission.content || '本次繳交未包含文字內容。'}</p>
                            {submission.attachments?.map((path, index) => <PrivateAttachment key={path} path={path} ordinal={index + 1} />)}
                            {submission.score !== null ? (
                              <div className={styles.published}>
                                <strong>已發布：{submission.score} / {review.points} 分</strong>
                                {submission.feedback ? <p>{submission.feedback}</p> : null}
                                <p className={styles.note}>
                                  {timeLabel(submission.gradedAt)}
                                  {submission.revisionCount > 0 ? ' · 已更正 ' + submission.revisionCount + ' 次' : ''}
                                </p>
                                {editingUid === submission.uid ? (
                                  <form className={styles.form} onSubmit={(event) => void revise(event, submission)}>
                                    <label>
                                      更正後分數（滿分 {review.points} 分）
                                      <input type="number" min={0} max={review.points} step={0.01}
                                        required value={input.score} disabled={revising}
                                        onChange={(event) => {
                                          revisionToken.current = null;
                                          setGradeValues((values) => ({
                                            ...values,
                                            [submission.uid]: { ...input, score: event.target.value },
                                          }));
                                        }} />
                                    </label>
                                    <label>
                                      更正後評語
                                      <textarea rows={3} maxLength={4000} value={input.feedback}
                                        disabled={revising}
                                        onChange={(event) => {
                                          revisionToken.current = null;
                                          setGradeValues((values) => ({
                                            ...values,
                                            [submission.uid]: { ...input, feedback: event.target.value },
                                          }));
                                        }} />
                                    </label>
                                    <label>
                                      更正原因（必填，5–500 字）
                                      <textarea rows={3} minLength={5} maxLength={500} required
                                        value={revisionReason} disabled={revising}
                                        onChange={(event) => {
                                          revisionToken.current = null;
                                          setRevisionReason(event.target.value);
                                        }} />
                                    </label>
                                    <div className={styles.reviewHeading}>
                                      <button className={styles.action} type="submit" disabled={revising}>
                                        {revising ? '確認中…' : '確認更正並保留紀錄'}
                                      </button>
                                      <button className={styles.secondary} type="button" disabled={revising}
                                        onClick={() => { setEditingUid(null); revisionToken.current = null; }}>
                                        取消
                                      </button>
                                    </div>
                                  </form>
                                ) : (
                                  <div className={styles.reviewHeading}>
                                    <button className={styles.secondary} type="button"
                                      disabled={revising || gradingUid !== null}
                                      onClick={() => startRevision(submission)}>
                                      更正成績
                                    </button>
                                    {submission.revisionCount > 0 ? (
                                      <button className={styles.secondary} type="button"
                                        onClick={() => void showHistory(submission.uid)}>
                                        {gradeHistory?.uid === submission.uid ? '收起更正紀錄' : '查看更正紀錄'}
                                      </button>
                                    ) : null}
                                  </div>
                                )}
                                {historyLoading && !gradeHistory ? <p role="status">讀取更正紀錄…</p> : null}
                                {historyError ? <p role="alert">{historyError}</p> : null}
                                {gradeHistory?.uid === submission.uid ? (
                                  <ol className={styles.history}>
                                    {gradeHistory.rows.map((record) => (
                                      <li key={record.id}>
                                        <strong>{record.beforeScore} → {record.afterScore} 分</strong>
                                        <p>原因：{record.reason}</p>
                                        {record.beforeFeedback !== record.afterFeedback ? (
                                          <p>評語：{record.beforeFeedback || '無'} → {record.afterFeedback || '無'}</p>
                                        ) : null}
                                        <p className={styles.note}>
                                          {timeLabel(record.changedAt)} · 操作者：{record.changedBy}
                                        </p>
                                      </li>
                                    ))}
                                  </ol>
                                ) : null}
                              </div>
                            ) : review.points <= 0 ? (
                              <p className={styles.note}>此作業未設定有效配分，暫時無法評分。</p>
                            ) : (
                              <form className={styles.form} onChange={() => setDraftNotice('')} onSubmit={(event) => void grade(event, submission.uid)}>
                                <label>
                                  分數（滿分 {review.points} 分）
                                  <input type="number" min={0} max={review.points} step={0.01}
                                    value={input.score} required disabled={gradingUid !== null}
                                    onChange={(event) => setGradeValues((previous) => ({
                                      ...previous,
                                      [submission.uid]: { ...input, score: event.target.value },
                                    }))} />
                                </label>
                                <label>
                                  評語（選填）
                                  <textarea rows={3} maxLength={4000} value={input.feedback}
                                    disabled={gradingUid !== null}
                                    onChange={(event) => setGradeValues((previous) => ({
                                      ...previous,
                                      [submission.uid]: { ...input, feedback: event.target.value },
                                    }))} />
                                </label>
                                {continuous && <button type="button" className={styles.secondary}
                                  disabled={gradingUid !== null || (!input.score.trim() && !input.feedback.trim())}
                                  onClick={() => {
                                    continuous.drafts.set(draftKey(assignment.id, submission.uid), {
                                      ...input, baseline: draftBaseline(submission, review.points),
                                    });
                                    setDraftNotice('已暫存本次批改草稿');
                                  }}>暫存本次批改草稿</button>}
                                <button className={styles.action} type="submit" disabled={gradingUid !== null}>
                                  {gradingUid === submission.uid ? '發布中…' : '發布此筆評分'}
                                </button>
                              </form>
                            )}
                          </article>
                        );
                      })}
                    </div>
                  )
                ) : null}
                {gradeError && <div role="alert" className={styles.error}>{gradeError}{' '}
                  <button type="button" className={styles.secondary} disabled={gradingUid !== null}
                    onClick={() => void openReview(assignment.id, true)}>重新讀取繳交紀錄</button></div>}
                {continuous?.next && !gradeError && review && !review.submissions.some(row => row.score === null) && (
                  <button type="button" className={styles.action} onClick={continuous.next}>下一份待批作業</button>
                )}
              </div>
            )}
          </div>
        ))}
      </div>
    </section>
  );
}
