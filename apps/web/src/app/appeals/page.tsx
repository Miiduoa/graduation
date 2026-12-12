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
  courseTimeLabel,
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
        <SchoolAccountRequired returnUrl="/appeals" />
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
  const requestId = useRef(newRequestId());
  const mounted = useRef(false);
  const generation = useRef(0);
  const opLock = useRef(false);

  const load = useCallback(async () => {
    if (!mounted.current) return null;
    const run = ++generation.current;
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
        setNotice('現在讀不到申訴，請稍後再試。');
      }
      return null;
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

  const noCourses = courses !== null && courses.length === 0;
  const picked = courses?.find((course) => course.id === courseId);
  const composedTitle =
    category === 'other' ? title.trim()
      : category === 'attendance' ? `${preset.sessionDay ? preset.sessionDay + ' ' : ''}出席紀錄核對`
        : category === 'grade' ? '成績核對'
          : '';
  const teacherBound = picked ? assigned[appealOfferingId(picked)] === true : false;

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
      {notice && (
        <p className={styles.note} role="status">
          {notice}
        </p>
      )}
      <section className={appealStyles.form} aria-label="新增申訴">
        {noCourses ? (
          <div className={appealStyles.empty}>
            <h2>目前沒有可選的課程</h2>
            <Link href="/timetable" className={buttonClassName({ variant: 'primary', size: 'action' })}>
              去我的課表
            </Link>
          </div>
        ) : (
          <>
            <label className={styles.field} htmlFor="appeal-course">課程</label>
            <select
              id="appeal-course"
              className={appealStyles.select}
              value={courseId}
              onChange={(event) => setCourseId(event.target.value)}
            >
              <option value="">請選擇課程</option>
              {(courses || []).map((course) => (
                <option key={course.id} value={course.id}>
                  {course.name}
                  {course.day ? `（${courseTimeLabel(course)}）` : ''}
                </option>
              ))}
            </select>
            <label className={styles.field} htmlFor="appeal-category">申訴項目</label>
            <select
              id="appeal-category"
              className={appealStyles.select}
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
              value={body}
              placeholder="申訴說明"
              onChange={(event) => setBody(event.target.value)}
            />
            <SummaryCard
              headingLevel={3}
              items={[
                {
                  label: '處理對象',
                  value: picked ? (teacherBound ? '此課程老師' : '學校') : '尚未選擇課程',
                },
                { label: '申請狀態', value: '尚未送出' },
              ]}
            />
            <div className={appealStyles.actions}>
              <Link href="/timetable" className={buttonClassName({ variant: 'secondary', size: 'action' })}>
                回到課程
              </Link>
              <Button
                type="button"
                variant="primary"
                size="action"
                disabled={busy || !courseId || !category}
                onClick={() => void submit()}
              >
                {busy ? '送出中…' : '確認送出申訴'}
              </Button>
            </div>
          </>
        )}
      </section>
      <section aria-labelledby="appeal-history-title" className={appealStyles.history}>
        <div className={appealStyles.historyHead}>
          <h2 id="appeal-history-title">申訴紀錄</h2>
          <Link href="/requests" className={appealStyles.link}>申請進度</Link>
        </div>
        <ul className={styles.list}>
          {sorted.map((item) => {
            const status = (item.status as AppealStatus) || 'pending';
            const copy = APPEAL_STATUS_COPY[status] || APPEAL_STATUS_COPY.pending;
            return (
              <li key={item.id}>
                <div>
                  <h3>{item.courseName}</h3>
                  <StatusPill label={copy.label} tone={APPEAL_TONE[status] ?? 'neutral'} />
                  <p>{item.title}</p>
                  <p>{appealStatusDetail(item, assigned)}</p>
                  {item.teacherNote ? <p>老師說：{item.teacherNote}</p> : null}
                </div>
                {item.status === 'pending' && (
                  <Button
                    type="button"
                    variant="secondary"
                    disabled={busy}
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
    </SiteShell>
  );
}
