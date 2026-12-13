'use client';

import Link from 'next/link';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  parsePersonalImport,
  periodProfileForSchool,
  periodSlots,
  planPersonalImport,
  validatePersonalImportRow,
  type PeriodProfileId,
  type PersonalImportRecord,
  type PersonalImportRow,
} from '@campus/shared';
import {
  currentAcademicTerm,
  parseTronClassSemester,
  tronClassTimetableDrafts,
} from '@campus/shared/src/imports/tronClassTimetable';
import { isProvidenceSchoolId } from '@campus/shared/src/schoolIds';
import { parseTimetableText } from '@campus/shared/src/timetable/textImport';
import { isTronClassActorRevoked } from '@campus/shared/src/tronClassIntegration';
import type { TronClassCourseSummary } from '@campus/shared/src/tronClassCourseIndex';
import { useTronClassConnectEnabled } from '@/components/TronClassConnectProvider';
import { Button } from '@/components/ui/Button';
import { StatusPill } from '@/components/ui/StatusPill';
import { useOptionalNuniSession } from '@/features/nuni/Session';
import { useSignInOptions } from '@/lib/signInOptions';
import { savePersonalImportBatch, undoPersonalImports } from '@/lib/personalImports';
import {
  createTimetableImportReviewLease,
  createTimetableImportScopeGuard,
  timetableImportScopeIdentity,
  timetableImportSessionKey,
  type TimetableImportScopeGuard,
} from '@/lib/timetableImportScope';
import {
  createTronClassClient,
  tronClassErrorMessage,
  TronClassRequestError,
} from '@/lib/tronClassIntegrationClient';
import { usePersonalImportScope, usePersonalImports } from '@/lib/usePersonalImports';
import styles from './TimetableImport.module.css';

const DAYS = ['一', '二', '三', '四', '五'];
type Term = { academicYear: string; semester: string };
const termKey = (term: Term) => `${term.academicYear}-${term.semester}`;
const termLabel = (term: Term) =>
  `${term.academicYear} 學年度第 ${term.semester === '2' ? '2' : '1'} 學期`;

type Source =
  | { phase: 'checking' }
  | { phase: 'signin'; reconnect: boolean }
  | { phase: 'ready'; courses: TronClassCourseSummary[]; partial: boolean }
  | { phase: 'error'; message: string }
  | { phase: 'manual' };

type Item = {
  row: PersonalImportRow;
  selected: boolean;
  editing: boolean;
  needsReview: boolean;
  scheduleText: string;
};

function loginHref(campus: string) {
  const back = `/import?kind=timetable&campus=${campus}`;
  return `/auth/platform/campus?returnUrl=${encodeURIComponent(back)}`;
}

/** Reads the student's own TronClass course list; never writes to TronClass. */
function useTronClassCourses(
  enabled: boolean,
  context: string | null,
  attempt: number,
  owner: string,
  schoolId: string,
): Source {
  const [source, setSource] = useState<{ key: string; value: Source } | null>(null);
  const key = `${enabled}:${owner}:${schoolId}:${context}:${attempt}`;
  useEffect(() => {
    if (!enabled || !context) return;
    const controller = new AbortController();
    const client = createTronClassClient({ kind: 'platform', context });
    const publish = (value: Source) => {
      if (!controller.signal.aborted) setSource({ key, value });
    };
    void (async () => {
      try {
        const connection = await client.status(controller.signal);
        if (!connection.connected || !connection.revision) {
          publish({ phase: 'signin', reconnect: !!connection.account });
          return;
        }
        const index = await client.courses(controller.signal, connection.revision, true);
        publish({ phase: 'ready', courses: index.courses, partial: index.partial });
      } catch (error) {
        if (controller.signal.aborted) return;
        if (error instanceof TronClassRequestError && isTronClassActorRevoked(error.code))
          publish({ phase: 'signin', reconnect: true });
        else publish({ phase: 'error', message: tronClassErrorMessage(error) });
      }
    })();
    return () => controller.abort();
  }, [enabled, context, key]);
  if (!enabled) return { phase: 'manual' };
  if (!context) return { phase: 'signin', reconnect: false };
  return source?.key === key ? source.value : { phase: 'checking' };
}

function errorsOf(row: PersonalImportRow, profile?: PeriodProfileId) {
  return validatePersonalImportRow(row, { periodProfile: profile }).filter(
    (issue) => issue.severity === 'error',
  );
}

function isSaved(row: PersonalImportRow, records: PersonalImportRecord[], profile?: PeriodProfileId) {
  const plan = planPersonalImport(records, [row], {
    batchId: 'preview',
    importedAt: new Date(0).toISOString(),
    periodProfile: profile,
  });
  return plan.duplicates.length > 0;
}

function timeLabel(row: PersonalImportRow) {
  if (!row.dayOfWeek || !row.startPeriod || !row.endPeriod) return '';
  const periods =
    row.startPeriod === row.endPeriod
      ? `${row.startPeriod}`
      : `${row.startPeriod}–${row.endPeriod}`;
  return `週${DAYS[row.dayOfWeek - 1] ?? ''} ${periods} 節`;
}

function toItems(rows: { row: PersonalImportRow; needsReview: boolean; scheduleText: string }[], profile?: PeriodProfileId): Item[] {
  return rows.map(({ row, needsReview, scheduleText }) => {
    const valid = errorsOf(row, profile).length === 0;
    return { row, scheduleText, needsReview: needsReview || !valid, selected: valid, editing: !valid };
  });
}

export function TimetableImport() {
  const context = usePersonalImportScope();
  const nuni = useOptionalNuniSession();
  const connectEnabled = useTronClassConnectEnabled();
  const { scope } = context;
  const sessionReady = !!nuni && !nuni.loading && !nuni.pendingLogout && !nuni.error;
  const committed = {
    owner: scope.owner,
    schoolId: scope.schoolId,
    ready: sessionReady && !context.loading,
    sessionKey: timetableImportSessionKey(nuni?.session?.context),
  };
  const identity = timetableImportScopeIdentity(committed);
  const [guard] = useState(() => createTimetableImportScopeGuard(committed));
  useLayoutEffect(() => {
    guard.commit(committed);
    return () => {
      guard.dispose();
    };
    // identity is the committed fingerprint; a new object each render must not dispose the lease.
  }, [guard, identity]); // eslint-disable-line react-hooks/exhaustive-deps -- committed tracked via identity
  const profile = periodProfileForSchool(scope.schoolId);
  const ledger = usePersonalImports(scope, !context.loading);
  const [attempt, setAttempt] = useState(0);
  const providence = isProvidenceSchoolId(scope.schoolId);
  // Guests do not get the connect entry; ask whether campus login is open so
  // they can sign in with TronClass instead of typing the timetable.
  const guestOptions = useSignInOptions(
    providence ? scope.schoolId : null,
    providence && sessionReady && !nuni?.session && !connectEnabled,
    'school',
  );
  const guestCanSignIn =
    sessionReady && !nuni?.session && guestOptions.campusAccountLogin && guestOptions.tronClassWorkspace;
  const tronClassSchool = providence && (connectEnabled || guestCanSignIn);
  const source = useTronClassCourses(
    tronClassSchool && sessionReady && !context.loading,
    nuni?.session?.context ?? null,
    attempt,
    scope.owner,
    scope.schoolId,
  );
  const waiting =
    context.loading ||
    !!nuni?.pendingLogout ||
    (providence && !sessionReady) ||
    (providence && !connectEnabled && !nuni?.session && guestOptions.loading);
  const campus = scope.schoolId === 'personal' ? '' : scope.schoolId;
  const advancedHref = `/import?kind=timetable&source=files${campus ? `&campus=${campus}` : ''}`;

  if (waiting || source.phase === 'checking')
    return (
      <div className={styles.root}>
        <section className={styles.card} aria-busy="true">
          <p role="status">正在從 TronClass 讀取你的課程…</p>
          <div className={styles.skeleton} aria-hidden="true">
            <span />
            <span />
            <span />
          </div>
        </section>
      </div>
    );

  return (
    <div className={styles.root}>
      {source.phase === 'signin' && (
        <section className={styles.card} aria-labelledby="timetable-import-signin">
          <h2 id="timetable-import-signin">從 TronClass 帶入</h2>
          <Link className={`btn ${styles.primaryLink}`} href={loginHref(campus || 'pu')}>
            {source.reconnect ? '重新登入 TronClass' : '登入 TronClass'}
          </Link>
        </section>
      )}
      {source.phase === 'error' && (
        <section className={styles.card} aria-labelledby="timetable-import-error">
          <h2 id="timetable-import-error">從 TronClass 帶入</h2>
          <p role="alert" className={styles.error}>
            {source.message}
          </p>
          <Button variant="outline" onClick={() => setAttempt((value) => value + 1)}>
            重新讀取
          </Button>
        </section>
      )}
      {source.phase === 'ready' ? (
        <TronClassReview
          key={identity}
          courses={source.courses}
          partial={source.partial}
          scope={scope}
          scopeKey={identity}
          guard={guard}
          profile={profile}
          records={ledger.records}
          ledgerReady={ledger.ready}
          ledgerError={ledger.error}
          campus={campus}
          advancedHref={advancedHref}
          onReload={() => setAttempt((value) => value + 1)}
        />
      ) : (
        <ManualImport
          key={identity}
          scope={scope}
          scopeKey={identity}
          guard={guard}
          profile={profile}
          records={ledger.records}
          ledgerReady={ledger.ready}
          ledgerError={ledger.error}
          campus={campus}
          advancedHref={advancedHref}
          primary={source.phase === 'manual'}
        />
      )}
    </div>
  );
}

type ReviewContext = {
  scope: { owner: string; schoolId: string };
  scopeKey: string;
  guard: TimetableImportScopeGuard;
  profile?: PeriodProfileId;
  records: PersonalImportRecord[];
  ledgerReady: boolean;
  ledgerError: string;
  campus: string;
  advancedHref: string;
};

function TronClassReview({
  courses,
  partial,
  onReload,
  ...review
}: ReviewContext & { courses: TronClassCourseSummary[]; partial: boolean; onReload: () => void }) {
  const terms = useMemo(() => {
    const found = new Map<string, Term>();
    for (const course of courses) {
      const term = parseTronClassSemester(course.semester);
      if (term) found.set(termKey(term), term);
    }
    const list = [...found.values()].sort((a, b) => termKey(b).localeCompare(termKey(a)));
    return list.length ? list : [currentAcademicTerm()];
  }, [courses]);
  const [chosen, setChosen] = useState(() => termKey(terms[0]));
  const term = terms.find((entry) => termKey(entry) === chosen) ?? terms[0];
  const schoolId = review.scope.schoolId;
  const profile = review.profile;
  const drafts = useMemo(
    () =>
      tronClassTimetableDrafts(
        courses.filter((course) => {
          const parsed = parseTronClassSemester(course.semester);
          return !parsed || termKey(parsed) === termKey(term);
        }),
        {
          schoolId,
          academicYear: term.academicYear,
          semester: term.semester,
          profile: profile ?? 'pu',
        },
      ),
    [courses, term, schoolId, profile],
  );
  return (
    <ReviewWorkspace
      key={`${review.scopeKey}:${chosen}`}
      {...review}
      heading="TronClass 課程"
      initial={drafts}
      emptyText="這個學期在 TronClass 沒有修課紀錄。"
      warning={partial ? '部分課程沒有讀到，可稍後重新讀取。' : ''}
      termControl={
        terms.length > 1 ? (
          <label className={styles.field}>
            學期
            <select value={chosen} onChange={(event) => setChosen(event.target.value)}>
              {terms.map((entry) => (
                <option key={termKey(entry)} value={termKey(entry)}>
                  {termLabel(entry)}
                </option>
              ))}
            </select>
          </label>
        ) : (
          <p className={styles.term}>{termLabel(term)}</p>
        )
      }
      onReload={onReload}
    />
  );
}

function ManualImport({ primary, ...review }: ReviewContext & { primary: boolean }) {
  const [open, setOpen] = useState(primary);
  const [text, setText] = useState('');
  const [term, setTerm] = useState<Term>(() => currentAcademicTerm());
  const [drafts, setDrafts] = useState<Item['row'][] | null>(null);
  const [message, setMessage] = useState('');
  const [version, setVersion] = useState(0);
  const textarea = useRef<HTMLTextAreaElement>(null);
  const leavePaste = useCallback(() => {
    setDrafts(null);
    requestAnimationFrame(() => textarea.current?.focus());
  }, []);
  const read = () => {
    const parsed = parsePersonalImport(text, {
      kind: 'timetable',
      schoolId: review.scope.schoolId,
      academicYear: term.academicYear,
      semester: term.semester,
      source: { type: 'paste' },
      periodProfile: review.profile,
    });
    // Lines such as「星期一 第2-4節 課名 / 老師 / 教室」read better with the line parser.
    const lines: PersonalImportRow[] = review.profile
      ? parseTimetableText(text, review.profile)
          .filter((course) => course.day >= 1 && course.start >= 1)
          .map((course, index) => {
            const slots = periodSlots(review.profile);
            return {
              id: `paste-${Date.now().toString(36)}-${index}`,
              kind: 'timetable',
              title: course.name,
              schoolId: review.scope.schoolId,
              academicYear: term.academicYear,
              semester: term.semester,
              dayOfWeek: course.day,
              startPeriod: course.start,
              endPeriod: course.end,
              startTime: slots[course.start - 1]?.start,
              endTime: slots[course.end - 1]?.end,
              ...(course.teacher ? { teacher: course.teacher } : {}),
              ...(course.room ? { location: course.room } : {}),
              source: { type: 'paste', line: index + 1, rawText: '' },
            };
          })
      : [];
    // Keep the reading with more usable rows; on a tie, the one that also found teacher and room.
    const score = (rows: PersonalImportRow[]) =>
      rows.reduce(
        (total, row) =>
          total +
          (errorsOf(row, review.profile).length === 0 ? 10 : 0) +
          (row.teacher ? 1 : 0) +
          (row.location ? 1 : 0),
        0,
      );
    if (score(lines) > score(parsed.rows)) parsed.rows = lines;
    if (!parsed.rows.length) {
      setMessage('沒有讀到課程，請確認貼上的內容包含課名、星期與節次。');
      return;
    }
    setMessage('');
    setDrafts(parsed.rows);
    setVersion((value) => value + 1);
  };
  if (drafts)
    return (
      <ReviewWorkspace
        key={`${review.scopeKey}:${version}`}
        {...review}
        heading="貼上的課表"
        initial={drafts.map((row) => ({ row, needsReview: false, scheduleText: row.source.rawText }))}
        emptyText=""
        warning=""
        termControl={<p className={styles.term}>{termLabel(term)}</p>}
        onBack={leavePaste}
      />
    );
  if (!open)
    return (
      <div className={styles.alternatives}>
        <Button variant="ghost" onClick={() => setOpen(true)}>
          改用貼上課表
        </Button>
        <Link className={`btn ${styles.textLink}`} href={review.advancedHref}>
          截圖或檔案
        </Link>
      </div>
    );
  return (
    <section className={styles.card} aria-labelledby="timetable-import-paste">
      <h2 id="timetable-import-paste">貼上課表</h2>
      <div className={styles.termRow}>
        <label className={styles.field}>
          學年度
          <input
            value={term.academicYear}
            inputMode="numeric"
            maxLength={4}
            onChange={(event) => setTerm({ ...term, academicYear: event.target.value.trim() })}
          />
        </label>
        <label className={styles.field}>
          學期
          <select value={term.semester} onChange={(event) => setTerm({ ...term, semester: event.target.value })}>
            <option value="1">第 1 學期</option>
            <option value="2">第 2 學期</option>
          </select>
        </label>
      </div>
      <label className={styles.field}>
        <span className={styles.srOnly}>從校務系統複製的課表</span>
        <textarea
          ref={textarea}
          rows={6}
          value={text}
          maxLength={200000}
          placeholder="星期一 第2-4節 資料庫管理 / 王老師 / 資訊館302"
          onChange={(event) => setText(event.target.value)}
        />
      </label>
      {message && (
        <p role="alert" className={styles.error}>
          {message}
        </p>
      )}
      <div className={styles.row}>
        <Button variant="primary" disabled={!text.trim() || !/^\d{2,4}$/.test(term.academicYear)} onClick={read}>
          讀取
        </Button>
        <Link className={`btn ${styles.textLink}`} href={review.advancedHref}>
          截圖或檔案
        </Link>
      </div>
    </section>
  );
}

function ReviewWorkspace({
  scope,
  guard,
  profile,
  records,
  ledgerReady,
  ledgerError,
  campus,
  advancedHref,
  heading,
  initial,
  emptyText,
  warning,
  termControl,
  onReload,
  onBack,
}: ReviewContext & {
  heading: string;
  initial: { row: PersonalImportRow; needsReview: boolean; scheduleText: string }[];
  emptyText: string;
  warning: string;
  termControl: ReactNode;
  onReload?: () => void;
  onBack?: () => void;
}) {
  const [lease] = useState(() => createTimetableImportReviewLease());
  const mounted = useRef(true);
  const [items, setItems] = useState<Item[]>(() => toItems(initial, profile));
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [done, setDone] = useState<{ batchId: string; added: number } | null>(null);
  const [undone, setUndone] = useState(false);
  useLayoutEffect(() => {
    lease.enter();
    return () => {
      lease.leave();
    };
  }, [lease]);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const slots = periodSlots(profile ?? 'pu');
  const savedIds = useMemo(
    () => new Set(items.filter((item) => isSaved(item.row, records, profile)).map((item) => item.row.id)),
    [items, records, profile],
  );
  const pending = items.filter((item) => !savedIds.has(item.row.id));
  const chosen = pending.filter((item) => item.selected && errorsOf(item.row, profile).length === 0);
  const timetableHref = `/timetable${campus ? `?campus=${campus}` : ''}`;

  const update = (id: string, patch: Partial<PersonalImportRow>) =>
    setItems((current) =>
      current.map((item) => {
        if (item.row.id !== id) return item;
        const row = { ...item.row, ...patch };
        if (patch.startPeriod !== undefined) row.startTime = slots[(row.startPeriod ?? 0) - 1]?.start;
        if (patch.endPeriod !== undefined) row.endTime = slots[(row.endPeriod ?? 0) - 1]?.end;
        if (row.startPeriod && (!row.endPeriod || row.endPeriod < row.startPeriod)) {
          row.endPeriod = row.startPeriod;
          row.endTime = slots[row.startPeriod - 1]?.end;
        }
        const valid = errorsOf(row, profile).length === 0;
        const wasValid = errorsOf(item.row, profile).length === 0;
        // A row the student just completed is included; otherwise keep their choice.
        return { ...item, row, needsReview: false, selected: valid && (wasValid ? item.selected : true) };
      }),
    );

  const save = async () => {
    if (!chosen.length || saving) return;
    const reviewActive = guard.bindActive(lease);
    setSaving(true);
    setSaveError('');
    try {
      const result = await savePersonalImportBatch(
        scope,
        chosen.map((item) => item.row),
        reviewActive,
      );
      if (!mounted.current) return;
      setDone({ batchId: result.batchId, added: result.added });
    } catch (error) {
      if (!mounted.current) return;
      setSaveError(error instanceof Error ? error.message : '這次沒有存成，請再試一次。');
    } finally {
      if (mounted.current) setSaving(false);
    }
  };

  const undo = async () => {
    if (!done || saving) return;
    const reviewActive = guard.bindActive(lease);
    setSaving(true);
    try {
      await undoPersonalImports(scope, done.batchId, reviewActive);
      if (!mounted.current) return;
      setUndone(true);
    } catch (error) {
      if (!mounted.current) return;
      setSaveError(error instanceof Error ? error.message : '沒有復原，請再試一次。');
    } finally {
      if (mounted.current) setSaving(false);
    }
  };

  if (done)
    return (
      <section className={`${styles.card} ${styles.done}`} aria-labelledby="timetable-import-done">
        <div role="status">
          <h2 id="timetable-import-done">
            {undone ? '已復原這次匯入' : `已加入 ${done.added} 堂課`}
          </h2>
        </div>
        {saveError && (
          <p role="alert" className={styles.error}>
            {saveError}
          </p>
        )}
        <div className={styles.row}>
          <Link className={`btn ${styles.primaryLink}`} href={timetableHref}>
            查看課表
          </Link>
          {!undone && done.added > 0 && (
            <Button variant="outline" loading={saving} onClick={() => void undo()}>
              復原
            </Button>
          )}
        </div>
      </section>
    );

  const allSaved = items.length > 0 && pending.length === 0;

  return (
    <div className={styles.layout}>
      <section className={styles.card} aria-labelledby="timetable-import-review">
        <div className={styles.cardHead}>
          <h2 id="timetable-import-review">{heading}</h2>
          {onReload && (
            <Button variant="ghost" size="sm" onClick={onReload} disabled={saving}>
              重新讀取
            </Button>
          )}
          {onBack && (
            <Button variant="ghost" size="sm" onClick={onBack} disabled={saving}>
              修改貼上內容
            </Button>
          )}
        </div>
        {warning && (
          <p role="status" className={styles.warning}>
            {warning}
          </p>
        )}
        {items.length === 0 ? (
          <p role="status">{emptyText}</p>
        ) : (
          <ul className={styles.list} aria-label="核對課程">
            <li className={styles.listHead} aria-hidden="true">
              <span />
              <span>課程</span>
              <span>時間</span>
              <span>教師</span>
              <span>教室</span>
              <span />
            </li>
            {items.map((item) => {
              const saved = savedIds.has(item.row.id);
              const errors = saved ? [] : errorsOf(item.row, profile);
              const label = timeLabel(item.row);
              return (
                <li
                  key={item.row.id}
                  className={styles.item}
                  data-state={saved ? 'saved' : errors.length ? 'invalid' : item.selected ? 'selected' : 'idle'}
                >
                  <span className={styles.check}>
                    {saved ? (
                      <StatusPill tone="success" label="已在課表" />
                    ) : (
                      <input
                        type="checkbox"
                        checked={item.selected && !errors.length}
                        disabled={!!errors.length || saving}
                        aria-label={`加入 ${item.row.title}`}
                        onChange={(event) =>
                          setItems((current) =>
                            current.map((entry) =>
                              entry.row.id === item.row.id ? { ...entry, selected: event.target.checked } : entry,
                            ),
                          )
                        }
                      />
                    )}
                  </span>
                  <strong className={styles.title}>{item.row.title}</strong>
                  <span>{label}</span>
                  <span className={styles.meta}>{item.row.teacher}</span>
                  <span className={styles.meta}>{item.row.location}</span>
                  <span className={styles.itemEnd}>
                    {!saved && (
                      <Button
                        variant="ghost"
                        size="sm"
                        aria-label={`${item.editing ? '收起' : '修改'} ${item.row.title}`}
                        aria-expanded={item.editing}
                        disabled={item.editing && errors.length > 0}
                        onClick={() =>
                          setItems((current) =>
                            current.map((entry) =>
                              entry.row.id === item.row.id ? { ...entry, editing: !entry.editing } : entry,
                            ),
                          )
                        }
                      >
                        {item.editing ? '完成' : '修改'}
                      </Button>
                    )}
                  </span>
                  {item.editing && !saved && (
                    <span className={styles.editor} role="group" aria-label={`${item.row.title} 上課時間`}>
                      <select
                        aria-label="星期"
                        value={item.row.dayOfWeek ?? ''}
                        onChange={(event) => update(item.row.id, { dayOfWeek: Number(event.target.value) || undefined })}
                      >
                        <option value="">星期</option>
                        {DAYS.map((day, index) => (
                          <option key={day} value={index + 1}>
                            週{day}
                          </option>
                        ))}
                      </select>
                      <select
                        aria-label="開始節次"
                        value={item.row.startPeriod ?? ''}
                        onChange={(event) => update(item.row.id, { startPeriod: Number(event.target.value) || undefined })}
                      >
                        <option value="">開始</option>
                        {slots.map((slot, index) => (
                          <option key={slot.label} value={index + 1}>
                            第 {slot.label} 節
                          </option>
                        ))}
                      </select>
                      <select
                        aria-label="結束節次"
                        value={item.row.endPeriod ?? ''}
                        onChange={(event) => update(item.row.id, { endPeriod: Number(event.target.value) || undefined })}
                      >
                        <option value="">結束</option>
                        {slots.map((slot, index) => (
                          <option key={slot.label} value={index + 1} disabled={index + 1 < (item.row.startPeriod ?? 0)}>
                            第 {slot.label} 節
                          </option>
                        ))}
                      </select>
                      <input
                        aria-label={`${item.row.title} 教室`}
                        value={item.row.location ?? ''}
                        placeholder="教室"
                        maxLength={60}
                        onChange={(event) => update(item.row.id, { location: event.target.value || undefined })}
                      />
                    </span>
                  )}
                  {!saved && (item.needsReview || errors.length > 0) && (
                    <span className={styles.issue} role={errors.length ? 'alert' : undefined}>
                      {errors.length
                        ? item.row.dayOfWeek
                          ? errors[0].message
                          : item.scheduleText
                            ? `TronClass 時間「${item.scheduleText}」無法對應節次，請選擇上課時間。`
                            : '請選擇上課時間'
                        : item.scheduleText
                          ? `請確認時間：TronClass 寫「${item.scheduleText}」`
                          : '請確認時間'}
                    </span>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <aside className={styles.card} aria-labelledby="timetable-import-save">
        <h2 id="timetable-import-save">加入我的課表</h2>
        {termControl}
        {ledgerError && (
          <p role="alert" className={styles.error}>
            {ledgerError}
          </p>
        )}
        {saveError && (
          <p role="alert" className={styles.error}>
            {saveError}
          </p>
        )}
        {allSaved ? (
          <>
            <StatusPill tone="success" label="課表已是最新" />
            <Link className={`btn ${styles.primaryLink}`} href={timetableHref}>
              查看課表
            </Link>
          </>
        ) : (
          <Button
            variant="primary"
            size="action"
            fullWidth
            loading={saving}
            disabled={!chosen.length || !ledgerReady}
            onClick={() => void save()}
          >
            {chosen.length ? `加入 ${chosen.length} 堂課` : '加入課表'}
          </Button>
        )}
        <Link className={`btn ${styles.textLink}`} href={advancedHref}>
          改用截圖或檔案
        </Link>
      </aside>
    </div>
  );
}
