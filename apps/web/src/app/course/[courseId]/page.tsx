'use client';
import { PRIVATE_IMAGE_TYPES, safePrivateFileName } from '@campus/shared/src/privateFileAccess';

import { use, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { PRIVATE_FILE_UPLOADS_PER_MINUTE, PRIVATE_FILE_UPLOAD_RATE_MESSAGE } from '@campus/shared/src/privateFileUploads';
import { privateFilesEnabled, privateGroupAssignmentPath, uploadPrivateFile, claimPrivateFile } from '@/lib/privateFiles';
import { PrivateAttachment } from '@/components/PrivateAttachment';
import { SiteShell } from '@/components/SiteShell';
import { ServiceBreadcrumbs } from '@/components/ServiceBreadcrumbs';
import { StatusView } from '@/components/ui/StatusView';
import { useAuth } from '@/components/AuthGuard';
import { SignInPrompt } from '@/components/TronClassSignedIn';
import { useOptionalSelectedSchool } from '@/components/SelectedSchoolProvider';
import {
  loadCourseWork,
  submitCourseText,
  type CourseAssignment,
  type CourseWork,
} from '@/lib/courseWork';
import { useSearchParams } from 'next/navigation';
import { buildCampusNavigationSearch, campusServiceHref } from '@/lib/campusNavigationLinks';
import { LoginLink } from '@/components/LoginLink';
import {
  COURSE_WORK_MISSING_ASSIGNMENT,
  COURSE_WORK_MISSING_MATERIAL,
  COURSE_WORK_MISSING_QUIZ,
  coursePageReturnPath,
  landOnCourseWork,
  parseCourseWorkHash,
} from '@/lib/courseWorkLanding';
import { describeMaterial, markMaterialRead } from '@/lib/courseMaterials';
import { useLocationHash } from '@/lib/useLocationHash';
import { gradeReadOwner, markPublishedGradeReadByLanding } from '@/lib/lmsStudentGrades';
import { useClientHydrated } from '@/lib/useClientHydrated';
import { useMinuteClock } from '@/lib/useMinuteClock';
import { materialBrowserStorage, useMaterialReadIds } from '@/lib/useMaterialClientState';
import { formatTaipeiDateTime, parseTaipeiInstant } from '@campus/shared/src/taipeiTime';
import { courseWeek } from '@/features/nuni/courseWeek';
import {
  CourseHeader,
  CourseJumpNav,
  CourseSignInPrompt,
  CourseSkeleton,
} from '@/features/nuni/CourseChrome';
import styles from '../../home.module.css';
import courseStyles from './courseWorkspace.module.css';
import { ExternalMark } from '@/components/ExternalMark';

function workKind(assignment: CourseAssignment) {
  return ['quiz', 'exam'].includes(assignment.type) ? 'quiz' : 'assignment';
}

function isClosed(assignment: CourseAssignment, now: number | null) {
  const due = assignment.dueAt && parseTaipeiInstant(assignment.dueAt);
  return assignment.closed ||
    (typeof due === 'number' && now !== null && due < now && !assignment.allowLateSubmission);
}

const workFilters = [
  ['all', '全部'],
  ['assignment', '作業'],
  ['quiz', '測驗'],
  ['pending', '待完成'],
  ['submitted', '已繳交'],
] as const;
type WorkFilter = (typeof workFilters)[number][0];

function Assignment({
  assignment,
  courseId,
  uid,
  canTeach,
  onSaved,
}: {
  assignment: CourseAssignment;
  courseId: string;
  uid: string;
  canTeach: boolean;
  onSaved: () => void;
}) {
  // One shared minute clock for every assignment (deadlines are set to the minute).
  const now = useMinuteClock();
  const [files, setFiles] = useState<File[]>([]);
  const uploadedFiles = useRef<string[]>([]);
  const [savedAttachments, setSavedAttachments] = useState<string[]>([]);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [error, setError] = useState('');
  const [savedText, setSavedText] = useState<string | null>(null);
  const active = useRef(false);
  useLayoutEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  const submitted = savedText !== null || !!assignment.submittedAt;
  const closed = isClosed(assignment, now);
  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!active.current || busyRef.current || closed || submitted) return;
    const answer = text.trim();
    if (!answer && !files.length) return;
    busyRef.current = true;
    setBusy(true);
    setError('');
    try {
      if (privateFilesEnabled() && files.length) {
        const batch = Date.now();
        for (const [index, file] of files.entries()) {
          if (!active.current) return;
          const completed = uploadedFiles.current[index];
          if (completed) {
            try { await claimPrivateFile(completed, `groups/${courseId}/assignments/${assignment.id}/submissions/${uid}`); continue; }
            catch (error) {
              if ((error as { statusCode?: number }).statusCode !== 410) throw error;
              delete uploadedFiles.current[index];
            }
          }
          const path = privateGroupAssignmentPath(
            courseId,
            assignment.id,
            uid,
            safePrivateFileName(`${batch}-${index}-${crypto.randomUUID().replace(/-/g, '')}`, file.name),
          );
          if (!path) throw new Error('附件路徑無效');
          await uploadPrivateFile({
            path,
            body: file,
            originalFilename: file.name,
            contentType: file.type || 'application/octet-stream',
          });
          if (!active.current) return;
          uploadedFiles.current[index] = path;
          try { await claimPrivateFile(path, `groups/${courseId}/assignments/${assignment.id}/submissions/${uid}`); }
          catch (error) { if ((error as { statusCode?: number }).statusCode === 410) delete uploadedFiles.current[index]; throw error; }
        }
      }
      if (!active.current) return;
      if (uploadedFiles.current.length)
        await submitCourseText(courseId, assignment.id, uid, answer, uploadedFiles.current);
      else
        await submitCourseText(courseId, assignment.id, uid, answer);
      if (!active.current) return;
      setSavedText(answer);
      setSavedAttachments(uploadedFiles.current);
      onSaved();
    } catch (error) {
      if (!active.current) return;
      setError((error as { statusCode?: number })?.statusCode === 429 ? PRIVATE_FILE_UPLOAD_RATE_MESSAGE : '未能確認繳交結果。內容已保留；請重新整理確認紀錄，或稍後重試。');
    } finally {
      busyRef.current = false;
      if (active.current) setBusy(false);
    }
  }
  return (
    <section
      className={`${styles.section} ${styles.courseWorkTarget}`}
      id={`${workKind(assignment)}-${assignment.id}`}
      tabIndex={-1}
      aria-labelledby={`assignment-title-${assignment.id}`}
    >
      <div className={styles.sectionHeading}>
        <h2 id={`assignment-title-${assignment.id}`}>{assignment.title}</h2>
        <span>
          {/* Minute precision, matching the shared minute clock and the week list. */}
          {assignment.dueAt
            ? formatTaipeiDateTime(assignment.dueAt, { seconds: false })
            : '未設截止時間'}
        </span>
      </div>
      {assignment.description ? (
        <p style={{ whiteSpace: 'pre-wrap' }}>{assignment.description}</p>
      ) : null}
      {submitted ? (
        <div>
          <p role="status">
            {assignment.grade
              ? '已繳交 · 教師已發布評分'
              : '已繳交 · 等待老師評分'}
            {assignment.submittedAt
              ? ` · ${new Date(assignment.submittedAt).toLocaleString('zh-TW', { timeZone: 'Asia/Taipei' })}`
              : ''}
          </p>
          <p style={{ whiteSpace: 'pre-wrap' }}>{assignment.submittedText ?? savedText}</p>
          {(assignment.attachments?.length ? assignment.attachments : savedAttachments).map((path, index) => (
            <PrivateAttachment key={path} path={path} ordinal={index + 1} />
          ))}
          {assignment.grade ? (
            <div
              aria-label="作業評分"
              style={{ borderTop: '1px solid var(--border)', marginTop: 18, paddingTop: 16 }}
            >
              <strong
                aria-label={assignment.grade.revisionCount > 0
                  ? `教師已評分：${assignment.grade.score}${assignment.points !== null ? ` / ${assignment.points}` : ''} 分，評分已更正 ${assignment.grade.revisionCount} 次`
                  : undefined}
              >
                教師已評分：{assignment.grade.score}
                {assignment.points !== null ? ` / ${assignment.points}` : ''} 分
              </strong>
              {assignment.grade.feedback ? (
                <p style={{ whiteSpace: 'pre-wrap' }}>{assignment.grade.feedback}</p>
              ) : null}
              {assignment.grade.publishedAt ? (
                <p>
                  發布時間：
                  {new Date(assignment.grade.publishedAt).toLocaleString('zh-TW', {
                    timeZone: 'Asia/Taipei',
                  })}
                </p>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : canTeach ? null : closed ? (
        <p>{workKind(assignment) === 'quiz' ? '測驗已結束。' : '作業已截止。如需補交，請聯絡授課教師。'}</p>
      ) : workKind(assignment) === 'quiz' ? (
        <StatusView
          kind="unavailable"
          size="inline"
          headingLevel={3}
          title="請在 nuni 手機版的課程評量中作答"
        />
      ) : (
        <form id={`${workKind(assignment)}-${assignment.id}-submit`} onSubmit={submit}>
          <label htmlFor={`answer-${assignment.id}`}>文字作業內容</label>
          <textarea
            id={`answer-${assignment.id}`}
            value={text}
            onChange={(e) => setText(e.target.value)}
            required={!files.length}
            maxLength={20000}
            rows={7}
            disabled={busy}
            style={{
              display: 'block',
              width: '100%',
              margin: '12px 0',
              padding: 14,
              font: 'inherit',
              border: '1px solid var(--border-strong)',
              borderRadius: 'var(--radius-sm)',
              background: 'var(--surface)',
              color: 'var(--text)',
            }}
          />
          {privateFilesEnabled() && (
            <label>
              作業附件
              <input
                type="file"
                multiple
                disabled={busy}
                accept={[...PRIVATE_IMAGE_TYPES, '.pdf', '.txt', '.doc', '.docx', '.xls', '.xlsx', '.ppt', '.pptx'].join(',')}
                onChange={(event) => {
                  const selected = Array.from(event.target.files ?? []);
                  // The list below owns the selection, including retries and individual removals.
                  event.target.value = '';
                  if (selected.length > PRIVATE_FILE_UPLOADS_PER_MINUTE) {
                    setError(`單次最多選取 ${PRIVATE_FILE_UPLOADS_PER_MINUTE} 個附件`);
                    return;
                  }
                  setError('');
                  setFiles(selected);
                  uploadedFiles.current = [];
                }}
              />
            </label>
          )}
          {files.length > 0 && (
            <ul className={courseStyles.files} aria-label="已選附件">
              {files.map((file, index) => (
                <li key={`${index}:${file.name}`}>
                  <strong>{file.name}</strong>
                  <span>
                    {file.size >= 1_048_576
                      ? `${(file.size / 1_048_576).toFixed(1)} MB`
                      : `${Math.ceil(file.size / 1024)} KB`}
                  </span>
                  <button
                    type="button"
                    className="btn"
                    disabled={busy}
                    aria-label={`移除附件 ${file.name}`}
                    onClick={() => {
                      uploadedFiles.current.splice(index, 1);
                      setFiles(files.filter((_, position) => position !== index));
                      setError('');
                    }}
                  >
                    移除
                  </button>
                </li>
              ))}
            </ul>
          )}
          {error && <p role="alert">{error}</p>}
          <button type="submit" className={styles.primary} disabled={busy || (!text.trim() && !files.length)}
          >
            {busy ? '繳交中…' : '繳交作業'}
          </button>
        </form>
      )}
    </section>
  );
}

/**
 * Loading keeps the loaded page's shape: the breadcrumb row, then the course
 * header, shortcuts and rows. No interim page title, so nothing jumps on arrival.
 * A plain element (not a component), so the shell stays mounted when content arrives.
 */
function courseLoading(label: string) {
  return (
    <SiteShell>
      <ServiceBreadcrumbs title="課程內容" />
      <CourseSkeleton label={label} />
    </SiteShell>
  );
}

export default function CoursePage({ params }: { params: Promise<{ courseId: string }> }) {
  const { courseId } = use(params);
  const hydrated = useClientHydrated();
  const { user, loading: authLoading } = useAuth();
  const school = useOptionalSelectedSchool();
  const hash = useLocationHash();
  const scopeLoading = !hydrated || authLoading || school?.loading;
  const campusSearch = buildCampusNavigationSearch(useSearchParams());
  const returnPath = campusServiceHref(coursePageReturnPath(courseId, hash), campusSearch);

  if (scopeLoading) return courseLoading('正在確認登入與校園…');
  if (!user) {
    return (
      <SiteShell title="課程內容">
        <SignInPrompt>
          <CourseSignInPrompt
            title="登入後查看課程"
            action={
              <LoginLink
                className="btn primary"
                returnPath={returnPath}
                liveReturnPath={() => campusServiceHref(
                  coursePageReturnPath(courseId, window.location.hash),
                  buildCampusNavigationSearch(new URLSearchParams(window.location.search)),
                )}
              >
                登入帳號
              </LoginLink>
            }
          />
        </SignInPrompt>
      </SiteShell>
    );
  }

  return (
    <CourseContent
      key={JSON.stringify([user.uid, courseId, school?.selectedSchoolId ?? null])}
      uid={user.uid}
      courseId={courseId}
      campusSearch={campusSearch}
    />
  );
}

function accessDenied(error: unknown) {
  const code = error && typeof error === 'object' && 'code' in error ? error.code : null;
  if (code === 'permission-denied' || code === 'unauthenticated') return true;
  return ( error instanceof Error && [
    'permission-denied',
    'unauthenticated',
    '找不到課程，或你尚未加入這門課。',
    '登入身分已變更，請重新開啟課程。',
    '請先登入。',
    ].includes(error.message)
  );
}

function CourseContent({ courseId, uid, campusSearch }: { courseId: string; uid: string; campusSearch: string }) {
  const [course, setCourse] = useState<CourseWork | null>(null);
  const now = useMinuteClock();
  const [filter, setFilter] = useState<WorkFilter>('all');
  const [confirmed, setConfirmed] = useState<Set<string>>(() => new Set());
  const [error, setError] = useState('');
  const [refreshing, setRefreshing] = useState(true);
  const generation = useRef(0);
  const active = useRef(false);
  const hash = useLocationHash();
  const revealed = useRef('');
  const readIds = useMaterialReadIds(uid);
  const hashId = hash.replace(/^#/, '').split('#')[0];
  const linked = parseCourseWorkHash(hash);
  const sectionHash = ['week', 'course-materials-title', 'assignments'].includes(hashId)
    ? hashId
    : '';
  const submitHash = hashId.endsWith('-submit') ? hashId : '';
  useLayoutEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
      generation.current += 1;
    };
  }, []);
  const load = useCallback(() => {
    if (!active.current) return;
    const request = ++generation.current;
    return loadCourseWork(courseId, uid)
      .then((next) => {
        if (active.current && request === generation.current) setCourse(next);
      })
      .catch((cause: unknown) => {
        if (active.current && request === generation.current) {
          // A rejected membership check must remove previously authorized records and drafts.
          if (accessDenied(cause)) {
            setCourse(null);
            setConfirmed(new Set());
            setFilter('all');
          }
          setError('無法讀取課程。請確認連線與課程成員資格後重試。');
        }
      })
      .finally(() => {
        if (active.current && request === generation.current) setRefreshing(false);
      });
  }, [courseId, uid]);
  useEffect(() => {
    void load();
  }, [load]);
  useEffect(() => {
    // A new destination can later return to the same work; background refreshes cannot.
    revealed.current = '';
  }, [hash]);
  useEffect(() => {
    const revealWork = () => {
      if (/^#(?:assignment-|quiz-|assignments$)/.test(window.location.hash)) setFilter('all');
    };
    window.addEventListener('hashchange', revealWork);
    return () => window.removeEventListener('hashchange', revealWork);
  }, []);
  useEffect(() => {
    if (course && sectionHash && revealed.current !== sectionHash) {
      const frame = window.requestAnimationFrame(() => {
        if (!landOnCourseWork(sectionHash)) return;
        revealed.current = sectionHash;
      });
      return () => window.cancelAnimationFrame(frame);
    }
    if (course && submitHash && revealed.current !== submitHash) {
      const frame = window.requestAnimationFrame(() => {
        if (!landOnCourseWork(submitHash)) return;
        revealed.current = submitHash;
      });
      return () => window.cancelAnimationFrame(frame);
    }
    if (!course || !linked) return;
    const target = `${linked.kind}-${linked.id}`;
    const exists =
      linked.kind === 'material'
        ? course.modules.some((item) => item.id === linked.id)
        : course.assignments.some((item) => item.id === linked.id);
    if (revealed.current === target || !exists) return;
    const frame = window.requestAnimationFrame(() => {
      if (!landOnCourseWork(target)) return;
      revealed.current = target;
      if (linked.kind === 'material') {
        markMaterialRead(uid, linked.id, materialBrowserStorage());
        return;
      }
      const current = course.assignments.find((entry) => entry.id === linked.id);
      if (current?.grade?.publishedAt) {
        markPublishedGradeReadByLanding(gradeReadOwner('school', uid), {
          source: 'school',
          courseId,
          kind: workKind(current),
          id: current.id,
          publishedAt: current.grade.publishedAt,
        });
      }
    });
    return () => window.cancelAnimationFrame(frame);
  }, [course, courseId, linked, uid, sectionHash, submitHash]);
  function revisitTarget(event: React.MouseEvent<HTMLAnchorElement>, target: string) {
    if (
      event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey ||
      event.shiftKey || event.altKey || event.currentTarget.hash !== window.location.hash
    ) return;
    // Native hash navigation emits no change when the current shortcut is chosen again.
    // Keep the anchor's URL/history behavior, while restoring its keyboard reading position.
    if (filter !== 'all' && /^(?:assignment-|quiz-|assignments$)/.test(target)) {
      setFilter('all');
      window.requestAnimationFrame(() => {
        if (active.current) landOnCourseWork(target);
      });
    } else {
      landOnCourseWork(target);
    }
  }
  function refresh() {
    if (!active.current) return;
    // Keep same-scope forms mounted while the server refreshes sibling submissions.
    setRefreshing(true);
    setError('');
    void load();
  }
  if (!course) {
    if (!error) return courseLoading('正在讀取課程…');
    return (
      <SiteShell title="課程內容">
        <StatusView
          kind="error"
          title="無法讀取課程"
          details={[{ label: '錯誤', value: '請確認連線與課程成員資格', tone: 'danger' }]}
          retryLabel="重試"
          onRetry={refresh}
        />
      </SiteShell>
    );
  }
  const thisWeek = courseWeek(now);
  const hasSubmitted = (item: CourseAssignment) => !!item.submittedAt || confirmed.has(item.id);
  const dueThisWeek = course.assignments
    .filter((item) => thisWeek(item.dueAt) && !item.closed && !hasSubmitted(item))
    .sort((a, b) => Date.parse(a.dueAt!) - Date.parse(b.dueAt!));
  const visible = (item: CourseAssignment) => {
    if (course.canTeach || filter === 'all') return true;
    if (filter === 'submitted') return hasSubmitted(item);
    if (filter === 'pending') return !hasSubmitted(item) && !isClosed(item, now);
    return workKind(item) === filter;
  };
  return (
    <SiteShell>
      <ServiceBreadcrumbs title={course.name} />
      <CourseHeader
        title={course.name}
        source="TronClass 帳號課程"
        role={course.canTeach ? '教師檢視' : '學生檢視'}
        actions={
          <>
            {([['discussion', '課程討論'], ['notes', '課程筆記']] as const).map(([path, label]) => (
              <Link key={path} className="btn" href={campusServiceHref(
                `/course/${encodeURIComponent(courseId)}/${path}`,
                course.schoolId ? new URLSearchParams({ schoolId: course.schoolId, campus: course.schoolId }).toString() : campusSearch,
              )}>{label}</Link>
            ))}
            {/* A document navigation applies the attendance page's camera policy. */}
            <a href={`/course/${encodeURIComponent(courseId)}/attendance`} className="btn">
              {course.canTeach ? '管理課堂點名' : '簽到與出席紀錄'}
            </a>
            {course.canTeach ? (
              <Link href={`/teacher/course/${encodeURIComponent(courseId)}`} className="btn">
                批改與成績
              </Link>
            ) : null}
            <button type="button" className="btn" onClick={refresh} disabled={refreshing}>
              更新課程
            </button>
          </>
        }
        status={refreshing ? '更新課程中，未送出的內容會保留。' : null}
      />
      {error && (
        <div role="alert" className={courseStyles.notice}>
          <span>{error}</span>
          <button type="button" className="btn" onClick={refresh} disabled={refreshing}>
            重試
          </button>
        </div>
      )}
      <div className={courseStyles.content}>
          <CourseJumpNav
            label="課程內容捷徑"
            items={[
              { href: '#week', label: '本週到期', count: dueThisWeek.length,
                onClick: (event) => revisitTarget(event, 'week') },
              { href: '#course-materials-title', label: '課程教材', count: course.modules.length,
                onClick: (event) => revisitTarget(event, 'course-materials-title') },
              { href: '#assignments', label: '作業與評量', count: course.assignments.length,
                onClick: (event) => revisitTarget(event, 'assignments') },
            ]}
          />
          <section
            className={`${styles.section} ${styles.courseWorkTarget}`}
            id="week"
            tabIndex={-1}
            aria-labelledby="course-week-title"
          >
            <h2 id="course-week-title">本週到期</h2>
            {dueThisWeek.length ? (
              <ul className={styles.list}>
                {dueThisWeek.map((item) => (
                  <li key={item.id}>
                    <a
                      href={`#${workKind(item)}-${encodeURIComponent(item.id)}`}
                      className={courseStyles.task}
                      onClick={(event) => revisitTarget(event, `${workKind(item)}-${item.id}`)}
                    >
                      <strong>{item.title}</strong>
                      {item.dueAt ? (
                        <span className={courseStyles.dueDate}>
                          {formatTaipeiDateTime(item.dueAt, { seconds: false })}
                        </span>
                      ) : null}
                    </a>
                  </li>
                ))}
              </ul>
            ) : (
              <StatusView kind="empty" size="inline" headingLevel={3} title="本週沒有到期的作業" />
            )}
          </section>
          <section className={styles.section} aria-labelledby="course-materials-title">
            <h2 id="course-materials-title" className={styles.courseWorkTarget} tabIndex={-1}>課程教材</h2>
            {linked?.kind === 'material' && !course.modules.some((item) => item.id === linked.id) ? (
              <p role="status" className={styles.notice}>
                {COURSE_WORK_MISSING_MATERIAL}
              </p>
            ) : null}
            {course.modules.length ? (
              course.modules.map((module) => {
                const described = describeMaterial({
                  title: module.title,
                  body: [module.description, module.resourceUrl].filter(Boolean).join('\n'),
                });
                const unread = readIds != null && !readIds.has(module.id);
                return (
                  <article
                    key={module.id}
                    className={`${courseStyles.material} ${styles.courseWorkTarget}`}
                    id={`material-${module.id}`}
                    tabIndex={-1}
                    aria-labelledby={`material-title-${module.id}`}
                  >
                    <div className={courseStyles.materialHeading}>
                      <h3 id={`material-title-${module.id}`}>{module.title}</h3>
                      <span>
                        {described.kindLabel} · {described.sizeLabel}
                        {unread ? ' · 新教材' : ''}
                      </span>
                    </div>
                    {module.description && (
                      <p className={courseStyles.materialDescription}>{module.description}</p>
                    )}
                    {module.resourceUrl ? (
                      <a
                        href={module.resourceUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className={styles.primary}
                        onClick={() => {
                          markMaterialRead(uid, module.id, materialBrowserStorage());
                        }}
                      >
                        {module.resourceLabel || described.open.label}
                        <ExternalMark />
                      </a>
                    ) : module.description ? (
                      <button
                        className="btn"
                        type="button"
                        disabled={!unread}
                        onClick={() => markMaterialRead(uid, module.id, materialBrowserStorage())}
                      >
                        {unread ? '標記已讀' : '已讀'}
                      </button>
                    ) : null}
                  </article>
                );
              })
            ) : (
              <StatusView kind="empty" size="inline" headingLevel={3} title="尚未發布課程單元" />
            )}
          </section>
          <h2 id="assignments" className={`${styles.section} ${styles.courseWorkTarget}`} tabIndex={-1}>
            作業與評量
          </h2>
          {linked &&
          linked.kind !== 'material' &&
          !course.assignments.some((item) => item.id === linked.id) ? (
            <p role="status" className={styles.notice}>
              {linked.kind === 'quiz' ? COURSE_WORK_MISSING_QUIZ : COURSE_WORK_MISSING_ASSIGNMENT}
            </p>
          ) : null}
          {!course.canTeach && course.assignments.length > 0 && (
            <div className={courseStyles.filters} role="group" aria-label="篩選作業與評量">
              {workFilters.map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  aria-pressed={filter === key}
                  onClick={() => setFilter(key)}
                >
                  {label}
                </button>
              ))}
            </div>
          )}
          {course.assignments.length > 0 && !course.assignments.some(visible) && (
            <p role="status">這個分類目前沒有項目。</p>
          )}
          {course.assignments.length ? (
            course.assignments.map((assignment) => (
              <div key={assignment.id} hidden={!visible(assignment)}>
                <Assignment
                  assignment={assignment}
                  courseId={courseId}
                  uid={uid}
                  canTeach={course.canTeach}
                  onSaved={() => {
                    setConfirmed((previous) => new Set(previous).add(assignment.id));
                    setFilter((current) => current === 'pending' ? 'submitted' : current);
                    refresh();
                  }}
                />
              </div>
            ))
          ) : (
            <StatusView kind="empty" size="inline" headingLevel={3} title="尚未發布作業" />
          )}
      </div>
    </SiteShell>
  );
}
