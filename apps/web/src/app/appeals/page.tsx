'use client';

import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {
  APPEAL_NEED_COURSE_COPY,
  APPEAL_STATUS_COPY,
  appealStatusDetail,
  appealSubmittedCopy,
  appealTimeValue,
  appealTopCard,
  courseOfferingId,
  type AppealTeacherMap,
  appealHasTeacher,
  type AppealStatus,
  type CourseAppeal,
  type PersonalCourse,
} from '@campus/shared';
import { SiteShell } from '@/components/SiteShell';
import { SchoolAccountRequired } from '@/components/SchoolAccountRequired';
import { SchoolScopePlaceholder } from '@/components/SchoolScopePlaceholder';
import { useAuth } from '@/components/AuthGuard';
import { useSelectedSchool } from '@/components/SelectedSchoolProvider';
import { useDemoRole } from '@/lib/demoRole';
import {
  appealOfferingId,
  createCourseAppeal,
  listCourseAppeals,
  loadAppealTeacherStatus,
  loadPersonalTimetable,
  withdrawCourseAppeal,
} from '@/lib/timetable/store';
import { courseSchedule } from '../leave/courseSchedule';
import styles from '@/components/academic/academic.module.css';
import form from './appeals.module.css';

function newRequestId() {
  try {
    return crypto.randomUUID();
  } catch {
    return `appeal-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  }
}

export default function AppealsPage() {
  const { user, loading: authLoading } = useAuth();
  const school = useSelectedSchool();
  const [demoRole] = useDemoRole();
  const schoolId = school.selectedSchoolId;

  if (authLoading) {
    return (
      <SiteShell title="課務申訴">
        <p role="status">正在確認登入狀態…</p>
      </SiteShell>
    );
  }

  if (school.loading || !schoolId) {
    return (
      <SiteShell title="課務申訴">
        <SchoolScopePlaceholder />
      </SiteShell>
    );
  }

  if (!user) {
    return (
      <SiteShell title="課務申訴">
        <SchoolAccountRequired
          returnUrl={`/appeals?schoolId=${encodeURIComponent(schoolId)}`}
          alternative="申訴請先向授課老師或系辦反映。"
        />
      </SiteShell>
    );
  }

  return (
    <AppealsContent
      key={`${user.uid}:${schoolId}:${demoRole}`}
      schoolId={schoolId}
      uid={user.uid}
    />
  );
}

function AppealsContent({ schoolId, uid }: { schoolId: string; uid: string }) {
  const [items, setItems] = useState<CourseAppeal[]>([]);
  const [courses, setCourses] = useState<PersonalCourse[] | null>(null);
  const [courseId, setCourseId] = useState('');
  const [assigned, setAssigned] = useState<AppealTeacherMap>({});
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [filter, setFilter] = useState<'all' | 'open' | 'ended'>('all');
  const [search, setSearch] = useState('');
  const schoolQuery = new URLSearchParams({ schoolId }).toString();
  const requestId = useRef(newRequestId());
  const mounted = useRef(false);
  const generation = useRef(0);
  const opLock = useRef(false);

  const load = useCallback(async () => {
    if (!mounted.current) return null;
    const run = ++generation.current;
    setLoading(true);
    setFailed(false);
    try {
      const [rows, timetable] = await Promise.all([
        listCourseAppeals(schoolId, uid),
        loadPersonalTimetable(uid, schoolId),
      ]);
      if (!mounted.current || run !== generation.current) return null;
      const list = rows as CourseAppeal[];
      const usable = timetable.courses.filter((course) => course.name.trim());
      const offeringIds = [
        ...new Set([
          ...usable.map((course) => courseOfferingId(course)),
          ...list.map((item) => item.offeringId || '').filter(Boolean),
        ]),
      ];
      const status = await loadAppealTeacherStatus(schoolId, offeringIds);
      if (!mounted.current || run !== generation.current) return null;
      setItems(list);
      setCourses(usable);
      setAssigned(status);
      return status;
    } catch {
      if (mounted.current && run === generation.current) {
        setFailed(true);
        setCourses(null);
        setItems([]);
        setAssigned({});
      }
      return null;
    } finally {
      if (mounted.current && run === generation.current) setLoading(false);
    }
  }, [uid, schoolId]);

  useLayoutEffect(() => {
    mounted.current = true;
    void Promise.resolve().then(load);
    return () => {
      mounted.current = false;
      generation.current += 1;
      opLock.current = false;
    };
  }, [load]);

  const sorted = useMemo(
    () =>
      [...items].sort(
        (a, b) =>
          appealTimeValue(b.updatedAt || b.createdAt) - appealTimeValue(a.updatedAt || a.createdAt),
      ),
    [items],
  );

  const query = search.trim().normalize('NFKC').toLocaleLowerCase();
  const visible = sorted.filter((item) => {
    const open = item.status === 'pending' || item.status === 'reviewing';
    if ((filter === 'open' && !open) || (filter === 'ended' && open)) return false;
    return [item.id, item.title, item.courseName].some((value) =>
      value.normalize('NFKC').toLocaleLowerCase().includes(query),
    );
  });
  const top = appealTopCard(items, assigned);
  const noCourses = courses !== null && courses.length === 0;
  const picked = courses?.find((course) => course.id === courseId);

  const submit = async () => {
    if (opLock.current || !mounted.current) return;
    if (!picked) {
      setNotice(noCourses ? APPEAL_NEED_COURSE_COPY : '請先選要申訴的課。');
      return;
    }
    if (title.trim().length < 4 || body.trim().length < 8) {
      setNotice('主旨至少四個字、說明至少八個字。');
      return;
    }
    const duplicate = items.some(
      (item) =>
        item.courseId === picked.id &&
        item.title.trim() === title.trim() &&
        (item.status === 'pending' || item.status === 'reviewing'),
    );
    if (duplicate) {
      setNotice('這門課已經有一樣主旨的申訴還沒處理完。');
      return;
    }
    opLock.current = true;
    setBusy(true);
    const offeringId = appealOfferingId(picked);
    try {
      await createCourseAppeal(
        {
          schoolId,
          studentUid: uid,
          courseId: picked.id,
          courseName: picked.name,
          offeringId,
          title: title.trim(),
          body: body.trim(),
        },
        requestId.current,
        courses || undefined,
      );
      if (!mounted.current) return;
      requestId.current = newRequestId();
      setTitle('');
      setBody('');
      setCourseId('');
      setSearch('');
      setFilter('all');
    } catch {
      if (mounted.current) {
        setNotice('這次沒有送出，請稍後再試。');
        setBusy(false);
      }
      opLock.current = false;
      return;
    }
    // 送出成功（包括連按時第一下已經送到）：看這門課有沒有對應老師再決定怎麼說
    const latest = await load().catch(() => null);
    if (!mounted.current) return;
    setNotice(appealSubmittedCopy(offeringId, latest || assigned));
    setBusy(false);
    opLock.current = false;
  };

  const withdraw = async (id: string) => {
    if (opLock.current || !mounted.current) return;
    opLock.current = true;
    setBusy(true);
    try {
      await withdrawCourseAppeal(id);
      if (!mounted.current) return;
      setNotice('已撤回。');
      setFilter('ended');
      await load();
    } catch {
      if (mounted.current) setNotice('這次沒有撤回，請稍後再試。');
    } finally {
      if (mounted.current) {
        setBusy(false);
        opLock.current = false;
      }
    }
  };

  return (
    <SiteShell title="課務申訴">
      <nav className={form.navigation} aria-label="課務申訴導覽">
        <Link href={`/leave?${schoolQuery}#leave-history-title`}>請假進度</Link>
        <Link href={`/timetable?${schoolQuery}`}>核對課表</Link>
        <Link href={`/grades?${schoolQuery}`}>核對成績</Link>
        <a href="#appeal-history">申訴紀錄</a>
      </nav>
      {failed && (
        <div className={form.card} role="alert">
          現在讀不到申訴，請稍後再試。
          <button type="button" className="btn" onClick={() => void load()}>
            重新讀取
          </button>
        </div>
      )}
      {loading && !courses && <p role="status">正在讀取課表與申訴紀錄…</p>}
      {courses && (
        <section className={form.card} aria-label="目前狀態">
          <h2>{top.title}</h2>
          <p>{top.body}</p>
        </section>
      )}
      {notice && (
        <p className={styles.note} role="status">
          {notice}
        </p>
      )}
      <div className={form.columns}>
        <section className={form.card} aria-label="新增申訴">
          <h2>新增申訴</h2>
          {noCourses ? (
            <>
              <p className={styles.notice}>{APPEAL_NEED_COURSE_COPY}</p>
              <Link href={`/timetable?${schoolQuery}`} className="btn primary">
                去我的課表
              </Link>
            </>
          ) : (
            <>
              <label className={styles.field}>
                課程
                <select
                  disabled={busy || loading || failed}
                  value={courseId}
                  onChange={(event) => setCourseId(event.target.value)}
                >
                  <option value="">從我的課表選一門課</option>
                  {(courses || []).map((course) => (
                    <option key={course.id} value={course.id}>
                      {course.name}
                      {course.day ? `（${courseSchedule(course, schoolId)}）` : ''}
                    </option>
                  ))}
                </select>
              </label>
              {picked && (
                <dl className={form.review}>
                  <dt>上課時間</dt>
                  <dd>
                    {picked.day ? `週${'日一二三四五六'[picked.day]} ` : ''}
                    {courseSchedule(picked, schoolId)}
                  </dd>
                  {picked.room && (
                    <>
                      <dt>教室</dt>
                      <dd>{picked.room}</dd>
                    </>
                  )}
                  <dt>處理對象</dt>
                  <dd>
                    {appealHasTeacher({ offeringId: appealOfferingId(picked) }, assigned)
                      ? '此課程老師'
                      : '學校（尚未對應老師）'}
                  </dd>
                  <dt>申請狀態</dt>
                  <dd>{busy ? '處理中' : '尚未送出'}</dd>
                </dl>
              )}
              <label className={styles.field}>
                主旨
                <input
                  disabled={busy}
                  placeholder="例如出席紀錄或作業成績"
                  value={title}
                  onChange={(event) => setTitle(event.target.value)}
                />
              </label>
              <label className={styles.field}>
                說明
                <textarea
                  rows={4}
                  disabled={busy}
                  placeholder="填寫日期、原紀錄與希望核對的內容"
                  value={body}
                  onChange={(event) => setBody(event.target.value)}
                />
              </label>
              <button
                type="button"
                className="btn primary"
                disabled={busy || loading || failed || !picked}
                onClick={() => void submit()}
              >
                {busy ? '送出中…' : '送出'}
              </button>
            </>
          )}
        </section>
        {courses && (
          <section className={form.card} aria-labelledby="appeal-history">
            <div className={form.heading}>
              <h2 id="appeal-history" tabIndex={-1}>
                申訴紀錄
              </h2>
              <button
                type="button"
                className="btn"
                disabled={busy || loading}
                onClick={() => void load()}
              >
                {loading ? '更新中…' : '更新紀錄'}
              </button>
            </div>
            <div className={form.filters} role="group" aria-label="篩選申訴紀錄">
              {(
                [
                  ['all', '全部'],
                  ['open', '進行中'],
                  ['ended', '已結束'],
                ] as const
              ).map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  aria-pressed={filter === value}
                  onClick={() => setFilter(value)}
                >
                  {label}
                </button>
              ))}
            </div>
            <label className={styles.field}>
              搜尋申訴
              <input
                type="search"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="課程、主旨或申請編號"
              />
            </label>
            {!visible.length && items.length > 0 && (
              <button
                type="button"
                className="btn"
                onClick={() => {
                  setSearch('');
                  setFilter('all');
                }}
              >
                沒有符合的申訴，顯示全部
              </button>
            )}
            <ul className={styles.list}>
              {visible.map((item) => {
                const copy =
                  APPEAL_STATUS_COPY[item.status as AppealStatus] ?? APPEAL_STATUS_COPY.pending;
                const updatedAt = appealTimeValue(item.updatedAt || item.createdAt);
                return (
                  <li key={item.id}>
                    <div>
                      <h3>
                        {item.courseName} · {copy.label}
                      </h3>
                      <p>{item.title}</p>
                      <p>{appealStatusDetail(item, assigned)}</p>
                      {item.teacherNote ? <p>老師說：{item.teacherNote}</p> : null}
                      <details>
                        <summary>查看明細</summary>
                        <dl className={form.review}>
                          <dt>申請編號</dt>
                          <dd>{item.id}</dd>
                          <dt>申訴說明</dt>
                          <dd>{item.body}</dd>
                          {updatedAt > 0 && (
                            <>
                              <dt>更新時間</dt>
                              <dd>
                                {new Date(updatedAt).toLocaleString('zh-TW', {
                                  timeZone: 'Asia/Taipei',
                                })}
                              </dd>
                            </>
                          )}
                        </dl>
                      </details>
                    </div>
                    {item.status === 'pending' && (
                      <button
                        type="button"
                        className="btn"
                        disabled={busy || loading}
                        onClick={() => void withdraw(item.id)}
                      >
                        撤回
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>
          </section>
        )}
      </div>
    </SiteShell>
  );
}
