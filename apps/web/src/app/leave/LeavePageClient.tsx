'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { type PersonalCourse } from '@campus/shared';
import { schoolLeaveGuide } from '@campus/shared/src/leave/schoolLeaveLinks';
import { SiteShell } from '@/components/SiteShell';
import { Button, SummaryCard } from '@/components/ui';
import { SchoolAccountRequired } from '@/components/SchoolAccountRequired';
import { SchoolScopePlaceholder } from '@/components/SchoolScopePlaceholder';
import { useAuth } from '@/components/AuthGuard';
import { useSelectedSchool } from '@/components/SelectedSchoolProvider';
import { useDemoRole } from '@/lib/demoRole';
import { leaveRequestHref } from '@/lib/leaveRequestLink';
import { ensureTimetableIndex, loadPersonalTimetable } from '@/lib/timetable/store';
import {
  LEAVE_COPY,
  initialLeavePageView,
  leavePageFailureFromError,
  leavePageSuccess,
  withLeaveLoadTimeout,
  type LeavePageView,
} from '@/lib/leavePageState';
import {
  LEAVE_KINDS, LEAVE_PERIODS, LEAVE_REVIEWS, LEAVE_STATUSES,
  LEAVE_DATE_ERROR, countLeaveReviews, formatLeaveRange, leaveCourseOptions, leaveKindLabel,
  getMyLeaveRequest, leaveRequestError, listMyLeaveRequests, shiftLeaveDay, submitLeaveRequest,
  suggestedLeaveCourses, taipeiToday, validLeaveDates, withdrawLeaveRequest,
  type LeaveKind, type LeavePeriod, type LeaveRequest,
} from '@/lib/leaveRequests';
import { courseSchedule } from './courseSchedule';
import { LeaveFailurePanel, LeaveStatusPanel } from './LeaveStatusPanel';
import styles from './leave.module.css';
import { ExternalMark } from '@/components/ExternalMark';

const EMPTY_COURSES: PersonalCourse[] = [];
type Filter = 'all' | 'open' | 'ended' | 'completed' | 'withdrawn';
type LeaveData = { timetable: PersonalCourse[]; records: LeaveRequest[] };
type LeavePrefill = { courseId: string; name: string; code: string; date: string };

function leavePrefillFromParams(params: Pick<URLSearchParams, 'get'>): LeavePrefill {
  return {
    courseId: (params.get('course') ?? '').trim(),
    name: (params.get('name') ?? '').trim(),
    code: (params.get('code') ?? '').trim(),
    date: (params.get('date') ?? '').trim(),
  };
}

function courseCodeOf(course: PersonalCourse): string {
  const raw = course as unknown as { courseCode?: unknown; code?: unknown };
  const value = raw.courseCode ?? raw.code;
  return typeof value === 'string' ? value.trim() : '';
}

function findPrefillCourse(courses: PersonalCourse[], prefill: LeavePrefill): PersonalCourse | undefined {
  if (prefill.courseId) {
    const byId = courses.find((course) => course.id === prefill.courseId);
    if (byId) return byId;
  }
  if (prefill.code) {
    const byCode = courses.find((course) => courseCodeOf(course) === prefill.code);
    if (byCode) return byCode;
  }
  if (prefill.name) return courses.find((course) => course.name.trim() === prefill.name);
  return undefined;
}

function newId() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'leave-' + Date.now() + '-' + Math.random().toString(36).slice(2, 12);
}

function createdLabel(value: unknown) {
  if (!value) return '等待時間確認';
  const item = value as { toDate?: () => Date; seconds?: number };
  const date = typeof item.toDate === 'function'
    ? item.toDate()
    : typeof item.seconds === 'number'
      ? new Date(item.seconds * 1000)
      : new Date(String(value));
  if (Number.isNaN(date.getTime())) return '等待時間確認';
  return new Intl.DateTimeFormat('zh-TW', {
    timeZone: 'Asia/Taipei', year: 'numeric', month: 'numeric', day: 'numeric',
    hour: '2-digit', minute: '2-digit',
  }).format(date);
}

function LeaveRequestDetails({ record }: { record: LeaveRequest }) {
  return (
    <div className={styles.details}>
      <p className={styles.requestId}>站內單號 {record.id}</p>
      {record.detail && <p className={styles.description}>你的說明：{record.detail}</p>}
      <ul>
        {record.courses.map((course) => <li key={course.courseId}>
          <div><strong>{course.courseName}</strong><span>{LEAVE_REVIEWS[course.reviewStatus] || '待核閱'}</span></div>
          {course.reviewerNote && <p>師長回覆：{course.reviewerNote}</p>}
        </li>)}
      </ul>
    </div>
  );
}

function LeaveRequestLookup({ uid, schoolId, schoolName, requestId, loginHref, busy, onWithdraw }: {
  uid: string; schoolId: string; schoolName: string; requestId: string; loginHref: string;
  busy: boolean; onWithdraw: (id: string) => void;
}) {
  const [view, setView] = useState<LeavePageView<LeaveRequest | null>>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const panelRef = useRef<HTMLElement>(null);

  useEffect(() => {
    let active = true;
    void getMyLeaveRequest(uid, schoolId, requestId).then(
      (record) => { if (active) setView(leavePageSuccess(record, record === null)); },
      (error: unknown) => { if (active) setView(leavePageFailureFromError(error)); },
    );
    return () => { active = false; };
  }, [uid, schoolId, requestId, attempt]);

  useEffect(() => {
    if (view.status === 'loading') return;
    panelRef.current?.focus();
    panelRef.current?.scrollIntoView?.({ block: 'nearest' });
  }, [view.status]);

  function retry() {
    setView({ status: 'loading' });
    setAttempt((current) => current + 1);
  }

  const record = view.status === 'ready' ? view.data : null;
  return (
    <section ref={panelRef} tabIndex={-1} className={`${styles.panel} ${styles.lookup}`} aria-labelledby="leave-linked-title">
      <div className={styles.sectionHead}>
        <div><h2 id="leave-linked-title">這筆請假紀錄</h2></div>
        {(view.status === 'ready' || view.status === 'empty' || view.status === 'forbidden') && (
          <button type="button" className={styles.refresh} disabled={busy} onClick={retry}>重新查詢</button>
        )}
      </div>
      {!record && <p className={styles.requestId}>站內單號 {requestId}</p>}
      {view.status === 'loading' ? <p role="status">正在查詢這筆請假紀錄…</p>
        : view.status === 'empty' ? <p role="status">找不到可查看的本人站內請假紀錄，請確認單號、校園與登入帳號。</p>
          : view.status === 'forbidden' ? <p role="alert">目前無法讀取這筆站內請假紀錄，請確認單號、校園與登入帳號。</p>
            : view.status !== 'ready' ? <LeaveFailurePanel kind="submit" failure={view} loginHref={loginHref} onRetry={retry} />
              : null}
      {record && (
        <>
          <span className={record.status === 'withdrawn' ? styles.mutedBadge : styles.statusBadge}>{LEAVE_STATUSES[record.status] || '處理中'}</span>
          <h3>{leaveKindLabel(record.kind)} · {record.startDate}{record.endDate !== record.startDate ? ` ～ ${record.endDate}` : ''}</h3>
          <p>{LEAVE_PERIODS.find((item) => item.id === record.period)?.label || '全天'} · {record.courses.length} 門課</p>
          <LeaveRequestDetails record={record} />
          {record.status === 'pending' && record.courses.every((course) => course.reviewStatus === 'pending') && (
            <div className={styles.requestActions}>
              <button type="button" disabled={busy} onClick={() => onWithdraw(record.id)}>撤回這筆紀錄</button>
            </div>
          )}
        </>
      )}
    </section>
  );
}

export function LeavePageClient({ leaveApiEnabled }: { leaveApiEnabled: boolean }) {
  const { user, loading: authLoading } = useAuth();
  const school = useSelectedSchool();
  const [demoRole] = useDemoRole();
  const params = useSearchParams();
  const query = params.toString();
  const returnUrl = query ? `/leave?${query}` : '/leave';
  if (authLoading) {
    return <SiteShell title="請假"><p role="status">正在確認 TronClass 帳號…</p></SiteShell>;
  }
  if (school.loading || !school.selectedSchoolId) {
    return <SiteShell title="請假"><SchoolScopePlaceholder /></SiteShell>;
  }
  if (!user) {
    return (
      <SiteShell title="請假" schoolName={school.selectedSchool?.name}>
        <SchoolAccountRequired returnUrl={returnUrl} />
        {(() => {
          const signedOutGuide = schoolLeaveGuide(school.selectedSchoolId);
          return signedOutGuide ? (
            <p><a href={signedOutGuide.url} target="_blank" rel="noopener noreferrer">{signedOutGuide.label}<ExternalMark /></a></p>
          ) : null;
        })()}
      </SiteShell>
    );
  }
  return (
    <LeaveWorkspace
      key={user.uid + ':' + school.selectedSchoolId + ':' + demoRole}
      uid={user.uid}
      schoolId={school.selectedSchoolId}
      schoolName={school.selectedSchool?.name || '目前學校'}
      leaveApiEnabled={leaveApiEnabled}
      linkedRequestId={params.get('requestId')}
      linkedSchoolId={params.get('schoolId')}
      returnUrl={returnUrl}
      prefill={leavePrefillFromParams(params)}
    />
  );
}

function LeaveWorkspace({ uid, schoolId, schoolName, leaveApiEnabled, linkedRequestId, linkedSchoolId, returnUrl, prefill }: {
  uid: string; schoolId: string; schoolName: string; leaveApiEnabled: boolean;
  linkedRequestId: string | null; linkedSchoolId: string | null; returnUrl: string;
  prefill: LeavePrefill;
}) {
  const today = useMemo(() => taipeiToday(), []);
  const [startDate, setStartDate] = useState(today);
  const [endDate, setEndDate] = useState(today);
  const [period, setPeriod] = useState<LeavePeriod>('all');
  const [kind, setKind] = useState<LeaveKind>('sick');
  const [detail, setDetail] = useState('');
  const [selection, setSelection] = useState<string[] | null>(null);
  const [filter, setFilter] = useState<Filter>('all');
  const [search, setSearch] = useState('');
  const [expanded, setExpanded] = useState<string | null>(null);
  const [lookupVersion, setLookupVersion] = useState(0);
  const [view, setView] = useState<LeavePageView<LeaveData>>(() =>
    initialLeavePageView(leaveApiEnabled),
  );
  const [notice, setNotice] = useState('');
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const idRef = useRef(newId());
  const busyRef = useRef(false);
  const activeRef = useRef(true);
  const loadGeneration = useRef(0);
  const noticeRef = useRef<HTMLParagraphElement>(null);
  useLayoutEffect(() => {
    // Hand off once the notice is committed, before a user can act on the refreshed history.
    if (notice && activeRef.current) noticeRef.current?.focus();
  }, [notice]);

  const revealSubmission = useCallback((id: string) => {
    idRef.current = newId();
    setFilter('all');
    setExpanded(id);
    setSearch('');
    setNotice(`已建立 nuni 請假紀錄，站內單號 ${id}。請另外完成校方正式請假程序。`);
  }, []);

  const load = useCallback(async () => {
    const generation = ++loadGeneration.current;
    if (!leaveApiEnabled) {
      setView({ status: 'unavailable' });
      return;
    }
    setView((current) =>
      current.status === 'empty' || current.status === 'ready' ? current : { status: 'loading' },
    );
    try {
      const [myTimetable, myRecords] = await withLeaveLoadTimeout(Promise.all([
        loadPersonalTimetable(uid, schoolId),
        listMyLeaveRequests(uid, schoolId),
      ]));
      if (!activeRef.current || generation !== loadGeneration.current) return;
      // A timed-out submission may already have reached the server.
      if (myRecords.some((record) => record.id === idRef.current)) {
        revealSubmission(idRef.current);
      }
      setView(leavePageSuccess({
        timetable: leaveCourseOptions(myTimetable.courses),
        records: myRecords,
      }, myRecords.length === 0));
    } catch (error) {
      if (activeRef.current && generation === loadGeneration.current) {
        setView(leavePageFailureFromError(error));
      }
    }
  }, [uid, schoolId, leaveApiEnabled, revealSubmission]);

  useEffect(() => {
    activeRef.current = true;
    if (leaveApiEnabled) void Promise.resolve().then(() => load());
    return () => { activeRef.current = false; };
  }, [load, leaveApiEnabled]);

  const loaded = view.status === 'empty' || view.status === 'ready' ? view.data : null;
  const initialPrefill = useRef(prefill);
  const prefillApplied = useRef(false);
  useEffect(() => {
    // Only the first loaded timetable is prefilled; later edits by the user are never overwritten.
    if (!loaded || prefillApplied.current) return;
    prefillApplied.current = true;
    const wanted = initialPrefill.current;
    const match = findPrefillCourse(loaded.timetable, wanted);
    if (!match) return;
    if (wanted.date && validLeaveDates(wanted.date, wanted.date)) {
      setStartDate(wanted.date);
      setEndDate(wanted.date);
    }
    setSelection([match.id]);
  }, [loaded]);
  const timetable = loaded?.timetable ?? EMPTY_COURSES;
  const records = loaded?.records ?? [];
  const suggested = useMemo(() =>
    suggestedLeaveCourses(timetable, startDate, endDate, period, schoolId),
  [timetable, startDate, endDate, period, schoolId]);
  const selectedIds = selection?.filter((id) => timetable.some((course) => course.id === id))
    ?? suggested.map((item) => item.id);
  const suggestedSet = new Set(suggested.map((item) => item.id));
  const available = useMemo(() => {
    const matching = new Set(suggested.map((course) => course.id));
    return [...timetable].sort((a, b) =>
      Number(matching.has(b.id)) - Number(matching.has(a.id)) ||
      a.day - b.day || a.start - b.start || a.name.localeCompare(b.name, 'zh-TW'),
    );
  }, [timetable, suggested]);
  const datesOk = validLeaveDates(startDate, endDate);
  const affected: { course: PersonalCourse; day: string }[] = [];
  if (datesOk) {
    for (let day = startDate; day <= endDate; day = shiftLeaveDay(day, 1)) {
      const weekday = new Date(day + 'T00:00:00Z').getUTCDay();
      for (const course of available) {
        if (course.day === weekday && selectedIds.includes(course.id) && suggestedSet.has(course.id)) {
          affected.push({ course, day });
        }
      }
    }
  }
  const manual = available.filter((course) => selectedIds.includes(course.id) && !suggestedSet.has(course.id));
  const schoolQuery = new URLSearchParams({ schoolId }).toString();
  const query = search.trim().normalize('NFKC').toLowerCase();
  const searchHref = leaveRequestHref(search.trim(), schoolId);
  const visible = records.filter((item) => {
    if (query && ![item.id, ...item.courses.map((course) => course.courseName)].some(
      (value) => value.normalize('NFKC').toLowerCase().includes(query),
    )) return false;
    if (filter === 'open') return item.status === 'pending' || item.status === 'partial';
    if (filter === 'ended') return item.status === 'completed' || item.status === 'withdrawn';
    if (filter === 'completed') return item.status === 'completed';
    if (filter === 'withdrawn') return item.status === 'withdrawn';
    return true;
  });
  function setQuickDate(day: string) {
    setStartDate(day);
    setEndDate(day);
    setSelection(null);
  }
  function toggleCourse(id: string) {
    const next = selectedIds.includes(id)
      ? selectedIds.filter((item) => item !== id)
      : [...selectedIds, id];
    setSelection(next);
  }
  async function submit() {
    if (busyRef.current || !loaded) return;
    if (!datesOk || selectedIds.length === 0) {
      setNotice('請選擇有效日期與至少一門課。');
      return;
    }
    if (selectedIds.length > 20) {
      setNotice('一次最多選擇 20 門課，請分開申請。');
      return;
    }
    const duplicate = records.find((record) =>
      record.status !== 'withdrawn' &&
      record.startDate === startDate &&
      record.endDate === endDate &&
      record.period === period &&
      record.courses.some((course) => selectedIds.includes(course.courseId)),
    );
    if (duplicate) {
      setFilter('all');
      setSearch('');
      setExpanded(duplicate.id);
      setNotice(`這段日期已有同一門課的申請，站內單號 ${duplicate.id}。請查看這筆紀錄。`);
      return;
    }
    busyRef.current = true;
    loadGeneration.current++;
    setBusy(true);
    setConfirming(false);
    setNotice('');
    try {
      // Mirrors the existing appeal flow: the server checks a school-scoped timetable.
      await withLeaveLoadTimeout(ensureTimetableIndex(uid, schoolId, loaded.timetable));
      if (!activeRef.current) return;
      const result = await submitLeaveRequest(uid, {
        schoolId, requestId: idRef.current, startDate, endDate, kind, period,
        detail: detail.trim(), courseIds: selectedIds,
      });
      if (!activeRef.current) return;
      revealSubmission(result.id);
      setDetail('');
      setSelection(null);
      await load();
    } catch (error) {
      if (activeRef.current) setNotice(leaveRequestError(error));
    } finally {
      if (activeRef.current) {
        busyRef.current = false;
        setBusy(false);
      }
    }
  }
  async function withdraw(id: string) {
    if (busyRef.current || !window.confirm('確定撤回這份尚未核閱的請假紀錄？')) return;
    busyRef.current = true;
    loadGeneration.current++;
    setBusy(true);
    setNotice('');
    try {
      await withdrawLeaveRequest(uid, id);
      if (!activeRef.current) return;
      if (id === linkedRequestId) setLookupVersion((current) => current + 1);
      setFilter((current) => current === 'all' ? 'all' : 'withdrawn');
      setExpanded(id);
      setNotice(`站內單號 ${id} 已撤回。若曾在學校系統申請，仍須另外處理。`);
      await load();
    } catch (error) {
      if (activeRef.current) setNotice(leaveRequestError(error));
    } finally {
      if (activeRef.current) {
        setBusy(false);
        busyRef.current = false;
      }
    }
  }

  const showWorkspace = view.status === 'empty' || view.status === 'ready';
  const historyShown = useRef(false);
  useEffect(() => {
    if (!showWorkspace || historyShown.current || linkedRequestId || window.location.hash !== '#leave-history-title') return;
    const heading = document.getElementById('leave-history-title');
    if (!heading) return;
    historyShown.current = true;
    heading.focus();
    heading.scrollIntoView?.({ block: 'start' });
  }, [showWorkspace, linkedRequestId]);
  const linkedHref = leaveRequestHref(linkedRequestId, linkedSchoolId);
  const loginHref = '/login?returnUrl=' + encodeURIComponent(returnUrl);
  const guide = schoolLeaveGuide(schoolId);

  return (
    <SiteShell title="請假" schoolName={schoolName}>
      <div className={styles.workspace}>
        <div className={styles.pageLinks}>
          <Link href="/requests" className={styles.textLink}>申請進度</Link>
          {guide && view.status !== 'unavailable' && (
            <a href={guide.url} target="_blank" rel="noopener noreferrer" className={styles.textLink}>
              {guide.label}<ExternalMark />
            </a>
          )}
        </div>
        {leaveApiEnabled && linkedRequestId !== null && (
          !linkedHref ? (
            <p role="alert" className={styles.notice}>請假連結中的單號或校園格式不正確，請重新從通知開啟。</p>
          ) : linkedSchoolId !== null && linkedSchoolId !== schoolId ? (
            <p role="alert" className={styles.notice}>
              這筆請假紀錄屬於連結指定的校園。<Link href={linkedHref}>切換至通知校園查詢</Link>
            </p>
          ) : (
            <LeaveRequestLookup
              key={linkedRequestId + ':' + lookupVersion}
              uid={uid}
              schoolId={schoolId}
              schoolName={schoolName}
              requestId={linkedRequestId}
              loginHref={loginHref}
              busy={busy}
              onWithdraw={(id) => void withdraw(id)}
            />
          )
        )}

        <LeaveStatusPanel
          kind="submit"
          view={view}
          loginHref={loginHref}
          onRetry={() => void load()}
        />
        {view.status === 'unavailable' && (
          <div className={styles.unavailableActions}>
            <Link href="/requests" className={styles.textLink}>返回申請進度</Link>
            {guide && (
              <a href={guide.url} target="_blank" rel="noopener noreferrer" className={styles.textLink}>
                {guide.label}<ExternalMark />
              </a>
            )}
          </div>
        )}
        {notice && (
          <p ref={noticeRef} tabIndex={-1} role="status" className={styles.notice}>{notice}</p>
        )}

        {showWorkspace && (
          <>
            <div className={styles.layout}>
              <section className={styles.panel} aria-labelledby="leave-new-title">
                <div className={styles.sectionHead}>
                  <h2 id="leave-new-title" tabIndex={-1}>新增請假</h2>
                </div>
                <div className={styles.form}>
                  <fieldset className={styles.fieldset} disabled={busy}>
                    <legend>日期</legend>
                    <div className={styles.quickDates}>
                      <button type="button" aria-pressed={startDate === today && endDate === today} onClick={() => setQuickDate(today)}>今天</button>
                      <button type="button" aria-pressed={startDate === shiftLeaveDay(today, 1) && endDate === shiftLeaveDay(today, 1)} onClick={() => setQuickDate(shiftLeaveDay(today, 1))}>明天</button>
                      <button type="button" aria-pressed={startDate !== endDate} onClick={() => {
                        setEndDate(shiftLeaveDay(startDate, 1)); setSelection(null);
                      }}>多天</button>
                    </div>
                    <div className={styles.twoColumns}>
                      <label className={styles.field}>開始日期
                        <input type="date" value={startDate} onChange={(event) => {
                          const value = event.target.value;
                          if (value && startDate === endDate) setEndDate(value);
                          setStartDate(value);
                          setSelection(null);
                        }} />
                      </label>
                      <label className={styles.field}>結束日期
                        <input type="date" min={startDate} value={endDate} onChange={(event) => {
                          setEndDate(event.target.value); setSelection(null);
                        }} />
                      </label>
                    </div>
                    {!datesOk && <p role="alert" className={styles.invalid}>{LEAVE_DATE_ERROR}</p>}
                    <div className={styles.periods} role="group" aria-label="請假時段">
                      {LEAVE_PERIODS.map((item) => (
                        <button key={item.id} type="button" aria-pressed={period === item.id} onClick={() => { setPeriod(item.id); setSelection(null); }}>{item.label}</button>
                      ))}
                    </div>
                  </fieldset>

                  <fieldset className={styles.fieldset} disabled={busy}>
                    <legend>影響課程</legend>
                    {available.length === 0
                      ? <div className={styles.emptySmall}><strong>目前沒有可選的課程</strong><Link href={`/timetable?${schoolQuery}`} className={styles.textLink}>前往我的課表</Link></div>
                      : <>
                          <div className={styles.selectionSummary}>
                            <span>影響課程 {selectedIds.length} 堂</span>
                            <button type="button" onClick={() => setSelection(available.map((course) => course.id).slice(0, 20))}>全選</button>
                            <button type="button" onClick={() => setSelection([])}>清除</button>
                          </div>
                          <div className={styles.courseList}>
                            {available.map((course) => (
                              <label key={course.id} className={styles.courseRow}>
                                <input type="checkbox" checked={selectedIds.includes(course.id)} onChange={() => toggleCourse(course.id)} />
                                <span><strong>{course.name}</strong><small>{course.teacher || '未填教師'} · {course.day ? '週' + '一二三四五六日'.charAt((course.day + 6) % 7) : '時間待定'}{suggestedSet.has(course.id) ? ' · 日期相符' : ''}</small></span>
                              </label>
                            ))}
                          </div>
                        </>}
                  </fieldset>

                  <fieldset className={styles.fieldset} disabled={busy}>
                    <legend>請假類別</legend>
                    <div className={styles.kindGrid} role="group" aria-label="請假類別">
                      {LEAVE_KINDS.map((item) => (
                        <button type="button" key={item.id} aria-pressed={kind === item.id} onClick={() => setKind(item.id)}>{item.label}</button>
                      ))}
                    </div>
                    <label className={styles.field}>原因
                      <textarea rows={3} maxLength={500} value={detail} onChange={(event) => setDetail(event.target.value)} placeholder="請輸入補充說明" aria-describedby="leave-detail-hint" />
                    </label>
                    <span id="leave-detail-hint" className={styles.srOnly}>請勿在這裡輸入診斷證明、病歷或身分證件等敏感資料。</span>
                  </fieldset>
                  {datesOk && selectedIds.length > 0 && (
                    <section className={styles.affected} aria-label="影響課程">
                      <div className={styles.requestHead}>
                        <h3>影響課程</h3>
                        <span>{affected.length} 堂{manual.length ? ` · 另選 ${manual.length} 門` : ''}</span>
                      </div>
                      {affected.map(({ course, day }) => (
                        <div key={`${course.id}:${day}`}>
                          <time dateTime={day}>{formatLeaveRange(day, day)}　{courseSchedule(course, schoolId)}</time>
                          <strong>{[course.name, course.room].filter(Boolean).join('・')}</strong>
                        </div>
                      ))}
                      {manual.map((course) => (
                        <div key={course.id}>
                          <strong>{course.name}</strong>
                          <span className={styles.srOnly}>手動選取，請核對上課日期與時段。</span>
                        </div>
                      ))}
                    </section>
                  )}
                  {confirming && !busy ? (
                    <SummaryCard
                      title="確認建立請假紀錄"
                      headingLevel={3}
                      className={styles.confirmCard}
                      items={[
                        { label: '日期', value: `${formatLeaveRange(startDate, endDate)}・${LEAVE_PERIODS.find((item) => item.id === period)?.label || '全天'}` },
                        { label: '假別', value: leaveKindLabel(kind) },
                        { label: '課程', value: timetable.filter((course) => selectedIds.includes(course.id)).map((course) => course.name).join('、') || `${selectedIds.length} 堂` },
                        { label: '提交範圍', value: 'nuni 站內請假紀錄' },
                      ]}
                    >
                      <div className={styles.confirmActions}>
                        <Button type="button" variant="secondary" size="action" onClick={() => setConfirming(false)}>返回修改</Button>
                        <Button type="button" variant="primary" size="action" disabled={!datesOk || !selectedIds.length || !loaded} onClick={() => void submit()}>建立請假紀錄</Button>
                      </div>
                    </SummaryCard>
                  ) : (
                    <div className={styles.submitArea}>
                      <strong>{formatLeaveRange(startDate, endDate)} · {selectedIds.length} 堂</strong>
                      <Button type="button" variant="primary" size="action" disabled={busy || !datesOk || !selectedIds.length || !loaded} onClick={() => setConfirming(true)}>{busy ? '處理中…' : '送出請假紀錄'}</Button>
                    </div>
                  )}
                </div>
              </section>

              <section className={styles.history} aria-labelledby="leave-history-title">
                <div className={styles.sectionHead}>
                  <h2 id="leave-history-title" tabIndex={-1}>申請進度</h2>
                  <div className={styles.historyActions}>
                    <a className={styles.textLink} href="#leave-new-title">新增請假</a>
                    <button type="button" className={styles.refresh} disabled={busy} onClick={() => { setLookupVersion((current) => current + 1); void load(); }}>更新</button>
                  </div>
                </div>
                <nav className={styles.destinations} aria-label="其他申請">
                  <Link href={`/dormitory?${schoolQuery}`}>外宿申請</Link>
                  <Link href={`/appeals?${schoolQuery}`}>課務申訴</Link>
                </nav>
                {records.length > 0 && (
                  <label className={styles.field}>搜尋最近 100 筆紀錄
                    <input type="search" placeholder="輸入站內單號或課程名稱" value={search} onChange={(event) => setSearch(event.target.value)} />
                  </label>
                )}
                {searchHref && <p className={styles.help}><Link className={styles.textLink} href={searchHref}>依完整單號查詢</Link></p>}
                <div className={styles.filters} role="group" aria-label="篩選請假紀錄">
                  {([
                    ['all', '全部'], ['open', '進行中'], ['ended', '已結束'],
                    ['completed', '已核閱'], ['withdrawn', '已撤回'],
                  ] as const).map(([id, label]) => (
                    <button key={id} type="button" aria-pressed={filter === id} onClick={() => setFilter(id)}>{label}</button>
                  ))}
                </div>
                {visible.length === 0
                  ? <div className={styles.empty}>
                      <strong>{!records.length ? LEAVE_COPY.emptySubmit : '沒有符合條件的紀錄'}</strong>
                      {!records.length ? null : (
                        <button type="button" className={styles.refresh} onClick={() => { setSearch(''); setFilter('all'); }}>顯示全部紀錄</button>
                      )}
                    </div>
                  : <ul className={styles.requests}>
                      {visible.map((record) => {
                        const counts = countLeaveReviews(record.courses || []);
                        const isExpanded = expanded === record.id;
                        return <li className={styles.request} key={record.id}>
                          <div className={styles.requestHead}>
                            <span className={record.status === 'withdrawn' ? styles.mutedBadge : styles.statusBadge}>{LEAVE_STATUSES[record.status] || '處理中'}</span>
                            <span>{createdLabel(record.createdAt)}</span>
                          </div>
                          <h3>{leaveKindLabel(record.kind)} · {formatLeaveRange(record.startDate, record.endDate)}</h3>
                          <p className={styles.recordCourses}>{record.courses.map((course) => course.courseName).join('、')}</p>
                          <p>{record.courses.length} 門課 · {LEAVE_PERIODS.find((item) => item.id === record.period)?.label || '全天'} · {counts.approved + counts.rejected}/{counts.total} 門已核閱</p>
                          <div className={styles.progress} aria-label={'已核閱 ' + (counts.approved + counts.rejected) + ' / ' + counts.total}>
                            <span style={{ width: (counts.total ? (counts.approved + counts.rejected) / counts.total * 100 : 0) + '%' }} />
                          </div>
                          <div className={styles.requestActions}>
                            <button type="button" aria-expanded={isExpanded} onClick={() => setExpanded(isExpanded ? null : record.id)}>{isExpanded ? '收合明細' : '查看明細'}</button>
                            {record.status === 'pending' && record.courses.every((course) => course.reviewStatus === 'pending') && <button type="button" disabled={busy} onClick={() => void withdraw(record.id)}>撤回</button>}
                          </div>
                          {isExpanded && <LeaveRequestDetails record={record} />}
                        </li>;
                      })}
                    </ul>}
              </section>
            </div>
          </>
        )}
      </div>
    </SiteShell>
  );
}
