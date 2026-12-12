'use client';

import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import {
  APPEAL_NEED_COURSE_COPY,
  APPEAL_STATUS_COPY,
  appealStatusDetail,
  appealSubmittedCopy,
  appealTimeValue,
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
import { Button, StatusPill, SummaryCard, buttonClassName } from '@/components/ui';
import type { StatusPillTone } from '@/components/ui';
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
import appealStyles from './appeals.module.css';

type Category = 'attendance' | 'grade' | 'other';
const CATEGORIES: ReadonlyArray<{ id: Category; label: string }> = [
  { id: 'attendance', label: '出席紀錄' },
  { id: 'grade', label: '成績' },
  { id: 'other', label: '其他' },
];
const APPEAL_TONE: Record<AppealStatus, StatusPillTone> = {
  pending: 'warning',
  reviewing: 'brand',
  approved: 'success',
  rejected: 'danger',
  withdrawn: 'neutral',
};

function isCategory(value: string | null | undefined): value is Category {
  return CATEGORIES.some((item) => item.id === value);
}

/** M/D in Taipei time, or '' when the value is not a date. */
function monthDay(value: string | null | undefined): string {
  if (!value) return '';
  const time = Date.parse(value);
  if (!Number.isFinite(time)) return '';
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Taipei', month: 'numeric', day: 'numeric',
  }).formatToParts(new Date(time));
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? '';
  return `${get('month')}/${get('day')}`;
}

type Preset = { courseName: string; category: Category | null; sessionId: string; sessionDay: string };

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
  const params = useSearchParams();
  const rawCategory = params?.get('category');
  const preset: Preset = {
    courseName: (params?.get('course') || '').slice(0, 120),
    category: isCategory(rawCategory) ? rawCategory : null,
    sessionId: (params?.get('sessionId') || '').slice(0, 256),
    sessionDay: monthDay(params?.get('sessionDate')),
  };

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
        <SchoolAccountRequired returnUrl={`/appeals?schoolId=${encodeURIComponent(schoolId)}`} />
      </SiteShell>
    );
  }

  return (
    <AppealsContent
      key={`${user.uid}:${schoolId}:${demoRole}`}
      schoolId={schoolId}
      uid={user.uid}
      preset={preset}
    />
  );
}

function AppealsContent({ schoolId, uid, preset }: { schoolId: string; uid: string; preset: Preset }) {
  const [items, setItems] = useState<CourseAppeal[]>([]);
  const [courses, setCourses] = useState<PersonalCourse[] | null>(null);
  const [courseId, setCourseId] = useState('');
  const [category, setCategory] = useState<Category | ''>(preset.category ?? '');
  const presetApplied = useRef(false);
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
      if (!presetApplied.current && preset.courseName) {
        presetApplied.current = true;
        const match = usable.find((course) => course.name === preset.courseName);
        if (match) setCourseId((current) => current || match.id);
      }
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
  }, [uid, schoolId, preset.courseName]);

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
      (value || '').normalize('NFKC').toLocaleLowerCase().includes(query),
    );
  });
  const noCourses = courses !== null && courses.length === 0;
  const picked = courses?.find((course) => course.id === courseId);
  const composedTitle =
    category === 'other' ? title.trim()
      : category === 'attendance' ? `${preset.sessionDay ? preset.sessionDay + ' ' : ''}出席紀錄核對`
        : category === 'grade' ? '成績核對'
          : '';
  const teacherBound = picked
    ? appealHasTeacher({ offeringId: appealOfferingId(picked) }, assigned)
    : false;

  const submit = async () => {
    if (opLock.current || !mounted.current) return;
    if (!picked) {
      setNotice(noCourses ? APPEAL_NEED_COURSE_COPY : '請先選要申訴的課。');
      return;
    }
    if (!category) {
      setNotice('請選擇申訴項目。');
      return;
    }
    if (composedTitle.length < 4 || body.trim().length < 8) {
      setNotice('主旨至少四個字、說明至少八個字。');
      return;
    }
    const duplicate = items.some(
      (item) =>
        item.courseId === picked.id &&
        item.title.trim() === composedTitle &&
        (item.status === 'pending' || item.status === 'reviewing'),
    );
    if (duplicate) {
      setNotice('這門課有相同主旨的申訴尚未處理完成。');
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
          title: composedTitle,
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
      setCategory('');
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

  const showRecord = category === 'attendance' && !!preset.sessionId;
  return (
    <SiteShell title="課務申訴">
      <nav className={appealStyles.navigation} aria-label="課務申訴導覽">
        <Link href={`/leave?${schoolQuery}#leave-history-title`}>請假進度</Link>
        <Link href={`/timetable?${schoolQuery}`}>核對課表</Link>
        <Link href={`/grades?${schoolQuery}`}>核對成績</Link>
        <a href="#appeal-history-title">申訴紀錄</a>
      </nav>
      {failed && (
        <div className={appealStyles.card} role="alert">
          現在讀不到申訴，請稍後再試。
          <Button type="button" variant="secondary" onClick={() => void load()}>
            重新讀取
          </Button>
        </div>
      )}
      {loading && !courses && <p role="status">正在讀取課表與申訴紀錄…</p>}
      {notice && (
        <p className={styles.note} role="status">
          {notice}
        </p>
      )}
      <section className={appealStyles.form} aria-label="新增申訴">
        {noCourses ? (
          <div className={appealStyles.empty}>
            <h2>目前沒有可選的課程</h2>
            <Link href={`/timetable?${schoolQuery}`} className={buttonClassName({ variant: 'primary', size: 'action' })}>
              去我的課表
            </Link>
          </div>
        ) : (
          <>
            <label className={styles.field} htmlFor="appeal-course">課程</label>
            <select
              id="appeal-course"
              className={appealStyles.select}
              disabled={busy || loading || failed}
              value={courseId}
              onChange={(event) => setCourseId(event.target.value)}
            >
              <option value="">請選擇課程</option>
              {(courses || []).map((course) => (
                <option key={course.id} value={course.id}>
                  {course.name}
                  {course.day ? `（${courseSchedule(course, schoolId)}）` : ''}
                </option>
              ))}
            </select>
            <label className={styles.field} htmlFor="appeal-category">申訴項目</label>
            <select
              id="appeal-category"
              className={appealStyles.select}
              disabled={busy}
              value={category}
              onChange={(event) => setCategory(isCategory(event.target.value) ? event.target.value : '')}
            >
              <option value="">請選擇申訴項目</option>
              {CATEGORIES.map((item) => (
                <option key={item.id} value={item.id}>{item.label}</option>
              ))}
            </select>
            {showRecord && (
              <SummaryCard
                title={`${preset.sessionDay ? preset.sessionDay + ' ' : ''}課堂點名`}
                headingLevel={3}
                items={[{ label: '目前紀錄', value: '尚未確認' }]}
              />
            )}
            {category === 'other' && (
              <>
                <label className={styles.field} htmlFor="appeal-title">主旨</label>
                <input
                  id="appeal-title"
                  className={appealStyles.input}
                  disabled={busy}
                  value={title}
                  onChange={(event) => setTitle(event.target.value)}
                />
              </>
            )}
            <label className={styles.field} htmlFor="appeal-body">申訴說明</label>
            <textarea
              id="appeal-body"
              className={appealStyles.textarea}
              rows={4}
              disabled={busy}
              value={body}
              placeholder="申訴說明"
              onChange={(event) => setBody(event.target.value)}
            />
            <SummaryCard
              headingLevel={3}
              items={[
                ...(picked
                  ? [
                      {
                        label: '上課時間',
                        value: `${picked.day ? `週${'日一二三四五六'[picked.day]} ` : ''}${courseSchedule(picked, schoolId)}`,
                      },
                      ...(picked.room ? [{ label: '教室', value: picked.room }] : []),
                    ]
                  : []),
                {
                  label: '處理對象',
                  value: picked ? (teacherBound ? '此課程老師' : '學校（尚未對應老師）') : '尚未選擇課程',
                },
                { label: '申請狀態', value: busy ? '處理中' : '尚未送出' },
              ]}
            />
            <div className={appealStyles.actions}>
              <Link href={`/timetable?${schoolQuery}`} className={buttonClassName({ variant: 'secondary', size: 'action' })}>
                回到課程
              </Link>
              <Button
                type="button"
                variant="primary"
                size="action"
                disabled={busy || loading || failed || !picked || !category}
                onClick={() => void submit()}
              >
                {busy ? '送出中…' : '確認送出申訴'}
              </Button>
            </div>
          </>
        )}
      </section>
      {courses && (
        <section aria-labelledby="appeal-history-title" className={appealStyles.history}>
          <div className={appealStyles.historyHead}>
            <h2 id="appeal-history-title" tabIndex={-1}>申訴紀錄</h2>
            <Link href="/requests" className={appealStyles.link}>申請進度</Link>
            <Button
              type="button"
              variant="secondary"
              disabled={busy || loading}
              onClick={() => void load()}
            >
              {loading ? '更新中…' : '更新紀錄'}
            </Button>
          </div>
          <div className={appealStyles.filters} role="group" aria-label="篩選申訴紀錄">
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
          <label className={styles.field} htmlFor="appeal-search">搜尋申訴</label>
          <input
            id="appeal-search"
            className={appealStyles.input}
            type="search"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="課程、主旨或申請編號"
          />
          {!visible.length && items.length > 0 && (
            <Button
              type="button"
              variant="secondary"
              onClick={() => {
                setSearch('');
                setFilter('all');
              }}
            >
              沒有符合的申訴，顯示全部
            </Button>
          )}
          <ul className={styles.list}>
            {visible.map((item) => {
              const status = (item.status as AppealStatus) || 'pending';
              const copy = APPEAL_STATUS_COPY[status] ?? APPEAL_STATUS_COPY.pending;
              const updatedAt = appealTimeValue(item.updatedAt || item.createdAt);
              return (
                <li key={item.id}>
                  <div>
                    <h3>{item.courseName}</h3>
                    <StatusPill label={copy.label} tone={APPEAL_TONE[status] ?? 'neutral'} />
                    <p>{item.title}</p>
                    <p>{appealStatusDetail(item, assigned)}</p>
                    {item.teacherNote ? <p>老師說：{item.teacherNote}</p> : null}
                    <details>
                      <summary>查看明細</summary>
                      <dl className={appealStyles.review}>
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
                    <Button
                      type="button"
                      variant="secondary"
                      disabled={busy || loading}
                      onClick={() => void withdraw(item.id)}
                    >
                      撤回
                    </Button>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </SiteShell>
  );
}
