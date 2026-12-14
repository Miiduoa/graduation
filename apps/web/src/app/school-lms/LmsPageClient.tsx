'use client';

import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
import { useAuth } from '@/components/AuthGuard';
import { SchoolAccountRequired } from '@/components/SchoolAccountRequired';
import { SchoolLearningLinks, TronClassWorkspaceEntry } from '@/components/academic/SchoolLearningLinks';
import { SiteShell } from '@/components/SiteShell';
import { AcademicConnectionError } from '@/lib/academicClient';
import { isOfficialAcademicSchool } from '@/lib/academicOfficialSchool';
import { useCampusBrowseContext } from '@/lib/useCampusBrowseContext';
import { useSignInOptions } from '@/lib/signInOptions';
import {
  lmsDeadlineAxis,
  loadTronClassLms,
  type LmsHomeworkItem,
  type LmsMaterialItem,
  type LmsReadonlySnapshot,
} from '@/lib/tronClassLms';
import {
  isLmsConnectingRetryReason,
  LMS_CONNECTING_RETRY_LIMIT,
  lmsConnectingRetryDelayMs,
} from '@/lib/lmsConnectingRetry';
import { homeworkSubmissionLabel } from '@campus/shared/src/puLmsReadonly';
import { loadFailureCopy } from '@campus/shared/src/loadFailureCopy';
import { schoolLoginHref } from '@/lib/navigation';
import { tronClassWorkspaceHref } from '@/lib/tronClassWorkspaceLink';
import {
  readSchoolLmsNavigation,
  schoolLmsHref,
  SCHOOL_LMS_VIEWS,
  type SchoolLmsNavigation,
  type SchoolLmsView,
} from './schoolLmsNavigation';
import styles from '@/components/academic/academic.module.css';
import lmsStyles from './schoolLms.module.css';
import { ExternalMark } from '@/components/ExternalMark';
import {
  enabledTronClassLoginSchoolIds,
  getTronClassLoginSchool,
} from '@campus/shared/src/tronClassLoginSchools';
const VIEW_LABELS: Record<SchoolLmsView, string> = {
  axis: '今天／七天內', homework: '全部作業', announcements: '公告', materials: '教材',
};

type ReadState = {
  scope: string;
  status: 'loading' | 'ready' | 'error';
  snapshot?: LmsReadonlySnapshot;
  refreshing?: boolean;
  error?: unknown;
};

function areaLabel(area: string) {
  return area === 'homework' ? '作業' : area === 'announcements' ? '公告' : '教材';
}

function HomeworkCard({ item, schoolId, navigation, integrationEnabled }: {
  item: LmsHomeworkItem; schoolId: string; navigation: SchoolLmsNavigation; integrationEnabled: boolean;
}) {
  const statusStyle = item.submitted === null ? '' : item.submitted ? lmsStyles.done : lmsStyles.todo;
  return (
    <li>
      <div className={lmsStyles.heading}>
        <h3>{item.title}</h3>
        <span className={`${lmsStyles.badge} ${statusStyle}`}>
          {homeworkSubmissionLabel(item.submitted)}
        </span>
      </div>
      <p className={lmsStyles.meta}>{item.courseName} · {item.deadlineLabel || '截止時間未提供'}</p>
      <div className={lmsStyles.actions}>
        {integrationEnabled && <Link href={tronClassWorkspaceHref(item.courseId, item.id)}>在 nuni 開啟作業</Link>}
        <Link href={schoolLmsHref(`/school-lms/homework/${item.courseId}/${item.id}`, `?campus=${schoolId}`, navigation)}>查看說明</Link>
        {!integrationEnabled && <a href={item.href} target="_blank" rel="noopener noreferrer">玩課雲同一筆<ExternalMark /></a>}
      </div>
    </li>
  );
}

function MaterialCard({ item, integrationEnabled }: { item: LmsMaterialItem; integrationEnabled: boolean }) {
  const schoolSource = <>
    {item.files.length > 0 && <ul>
      {item.files.map((file, index) => <li key={`${file.name}:${index}`}>
        {file.allowDownload && file.downloadHref
          ? <a href={file.downloadHref} target="_blank" rel="noopener noreferrer">{file.name}（從校方下載）<ExternalMark /></a>
          : <span>{file.name}{file.allowDownload ? '（未提供下載連結）' : '（學校未開放下載）'}</span>}
      </li>)}
    </ul>}
    <a href={item.href} target="_blank" rel="noopener noreferrer">查看校方原始教材<ExternalMark /></a>
  </>;
  return <li>
    <h3>{item.title}</h3>
    <p className={lmsStyles.meta}>{item.courseName} · {item.type}</p>
    {item.content && <p className={lmsStyles.content}>{item.content}</p>}
    {integrationEnabled ? <>
      <div className={lmsStyles.actions}>
        <Link href={tronClassWorkspaceHref(item.courseId, undefined, 'materials')}>開啟這門課的教材</Link>
      </div>
      <details>
        <summary>{item.files.length ? `校方來源與檔案（${item.files.length}）` : '校方來源'}</summary>
        {schoolSource}
      </details>
    </> : schoolSource}
  </li>;
}

function LmsBody({ uid, schoolId, schoolSearch, returnUrl, integrationEnabled }: {
  uid: string; schoolId: 'pu'; schoolSearch: string; returnUrl: string; integrationEnabled: boolean;
}) {
  const options = useSignInOptions(undefined, true, 'school');
  const params = useSearchParams();
  const router = useRouter();
  const { view, courseId: requestedCourseId } = readSchoolLmsNavigation(params);
  // Keep the memo key primitive when the route state is also passed to link builders.
  const courseId = requestedCourseId === null ? null : Number(requestedCourseId);
  const [reload, setReload] = useState(0);
  const [refresh, setRefresh] = useState(false);
  const [autoTries, setAutoTries] = useState(0);
  const [now, setNow] = useState(() => new Date());
  const [state, setState] = useState<ReadState | null>(null);
  const scope = JSON.stringify([uid, schoolId, reload, refresh, courseId]);

  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    void loadTronClassLms(uid, {
      refresh, expectedSchool: schoolId, signal: controller.signal, ...(courseId ? { courseId } : {}),
    }).then((snapshot) => {
      if (!active) return;
      if (snapshot.ownerUid !== uid || snapshot.schoolId !== schoolId) {
        throw new AcademicConnectionError('unavailable');
      }
      setNow(new Date());
      setState({ scope, status: 'ready', snapshot });
    }).catch((error: unknown) => {
      if (active) setState({ scope, status: 'error', error });
    });
    return () => { active = false; controller.abort(); };
  }, [uid, schoolId, scope, refresh, courseId]);

  const visible = state?.scope === scope ? state : null;
  const snapshot = visible?.status === 'ready' ? visible.snapshot : undefined;
  const error = visible?.error;
  const reason = error instanceof AcademicConnectionError ? error.reason : (visible?.status === 'error' ? 'unavailable' : '');
  const connecting = isLmsConnectingRetryReason(reason);
  const needsLogin = reason === 'reconnect' || reason === 'permission';
  const homework = useMemo(() => snapshot?.homework.filter((item) => !courseId || item.courseId === courseId) ?? [], [snapshot, courseId]);
  const unknownSubmissions = homework.filter((item) => item.submitted === null).length;
  const announcements = useMemo(() => snapshot?.announcements.filter((item) => !courseId || item.courseId === courseId) ?? [], [snapshot, courseId]);
  const materials = useMemo(() => snapshot?.materials.filter((item) => !courseId || item.courseId === courseId) ?? [], [snapshot, courseId]);
  const axis = useMemo(
    () => (snapshot ? lmsDeadlineAxis({ ...snapshot, homework }, now) : { overdue: [], today: [], next7Days: [] }),
    [snapshot, homework, now],
  );
  const contentsReady = Boolean(snapshot && (
    courseId ? snapshot.contentsLoadedFor.includes(courseId) : snapshot.contentsLoadedFor.length > 0 || announcements.length > 0 || materials.length > 0
  ));
  const navigation = { view, courseId };

  useEffect(() => {
    if (!connecting || autoTries >= LMS_CONNECTING_RETRY_LIMIT) return;
    const timer = window.setTimeout(() => {
      setAutoTries((value) => value + 1);
      setReload((value) => value + 1);
    }, lmsConnectingRetryDelayMs(autoTries));
    return () => window.clearTimeout(timer);
  }, [connecting, autoTries, scope]);

  function refreshLms() {
    const next = reload + 1;
    const nextScope = JSON.stringify([uid, schoolId, next, true, courseId]);
    setAutoTries(0);
    setRefresh(true);
    setState((previous) => previous?.scope === scope && previous.status === 'ready'
      ? { ...previous, scope: nextScope, refreshing: true }
      : { scope: nextScope, status: 'loading' });
    setReload(next);
  }

  return (
    <>
      <div className={lmsStyles.toolbar}>
        <div className={styles.segment} role="tablist" aria-label="玩課雲資料">
          {SCHOOL_LMS_VIEWS.map((value) => (
            <button key={value} id={`lms-tab-${value}`} type="button" role="tab"
              aria-selected={view === value} aria-controls="school-lms-results"
              onClick={() => router.replace(schoolLmsHref('/school-lms', schoolSearch, { view: value, courseId }), { scroll: false })}>{VIEW_LABELS[value]}</button>
          ))}
        </div>
      </div>
      <section id="school-lms-results" role="tabpanel" aria-labelledby={`lms-tab-${view}`}>
        {!visible || visible.status === 'loading' ? (
          <div className={styles.status} role="status">正在讀取玩課雲作業與教材…</div>
        ) : visible.status === 'error' ? (
          connecting ? (
            <section className={styles.status} role="status">
              <h2>正在連線玩課雲</h2>
              <p>{autoTries >= LMS_CONNECTING_RETRY_LIMIT
                ? '還沒連上玩課雲，請稍後按重新讀取。'
                : '正在連線玩課雲。登入後會在背景接上課堂，完成後會自動再讀取。'}</p>
              <div className={styles.actions}>
                <button type="button" className="btn primary" onClick={refreshLms}>重新讀取</button>
                {!integrationEnabled && <a className="btn" href="https://tronclass.pu.edu.tw/" target="_blank" rel="noopener noreferrer">前往玩課雲<ExternalMark /></a>}
              </div>
            </section>
          ) : needsLogin && !options.loading && !options.studentId && integrationEnabled ? (
            // 已用 TronClass 登入的學校身分沒有學號登入的 WOW Class 連線；作業與教材在玩課雲頁讀。
            <section className={styles.status} role="status">
              <h2>作業與教材在玩課雲頁查看</h2>
              <div className={styles.actions}>
                <Link className="btn primary" href={tronClassWorkspaceHref()}>開啟我的玩課雲課程</Link>
              </div>
            </section>
          ) : needsLogin && !options.loading && !options.studentId ? (
            <SchoolAccountRequired returnUrl={returnUrl} alternative="請先至玩課雲查看作業。" />
          ) : (
            <section className={styles.status} role="alert">
              <h2>{needsLogin ? '請重新連線 WOW Class' : '暫時無法讀取玩課雲資料'}</h2>
              <p>{needsLogin
                ? '這次學號登入未能建立 WOW Class 連線，或連線已到期。請重新連線學校帳號。'
                : `${loadFailureCopy(error, { online: navigator.onLine })}。成績與學分可從 e 校園資料頁分別查看。`}</p>
              <div className={styles.actions}>
                {needsLogin && options.studentId ? (
                  <Link className="btn primary" href={schoolLoginHref(returnUrl)}>重新連線 TronClass</Link>
                ) : <button type="button" className="btn primary" onClick={refreshLms}>重新讀取</button>}
                {!integrationEnabled && <a className="btn" href="https://tronclass.pu.edu.tw/" target="_blank" rel="noopener noreferrer">前往玩課雲<ExternalMark /></a>}
              </div>
            </section>
          )
        ) : snapshot ? (
          <>
            <div className={lmsStyles.source} aria-busy={visible.refreshing || undefined}>
              <div>
                <p className={lmsStyles.count}>已讀取 {snapshot.homework.length} 筆作業 · {snapshot.materials.length} 份教材</p>
                <p>來源：靜宜大學玩課雲 · {new Date(snapshot.fetchedAt).toLocaleString('zh-TW', {
                  timeZone: 'Asia/Taipei', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit',
                })} {snapshot.cache.stale ? '上次成功資料（待更新）' : snapshot.cache.hit ? '快取' : '讀取'} · 快取約 10 分鐘</p>
              </div>
              <button type="button" className="btn" disabled={visible.refreshing} onClick={refreshLms}>
                {visible.refreshing ? '更新中…' : '重新整理'}
              </button>
            </div>
            {snapshot.courseErrors.length || snapshot.siteAnnouncementError || snapshot.upcomingCoursesError ? (
              <section className={lmsStyles.errors} role="status">
                <h2>部分資料未能讀取</h2>
                <ul>
                  {snapshot.upcomingCoursesError ? <li>尚未開始的課程清單這次沒有完整回傳，進行中課程的作業仍會顯示。</li> : null}
                  {snapshot.siteAnnouncementError ? <li>全校公告這次無法讀取，不會顯示空白充數。</li> : null}
                  {snapshot.courseErrors.map((item) => (
                    <li key={`${item.courseId}:${item.area}`}>
                      {item.courseName}的{areaLabel(item.area)}暫時無法讀取
                      {item.status ? `（學校回應 ${item.status}）` : ''}，
                      {integrationEnabled ? (
                        <Link href={tronClassWorkspaceHref(item.courseId, undefined, item.area === 'homework' ? undefined : item.area)}>在 nuni 查看這門課</Link>
                      ) : <a href={`https://tronclass.pu.edu.tw/course/${item.courseId}/content`} target="_blank" rel="noopener noreferrer">改到玩課雲查看<ExternalMark /></a>}
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}
            {view === 'axis' ? (
              <div className={lmsStyles.axis}>
                {unknownSubmissions > 0 && (
                  <p className={styles.note}>有 {unknownSubmissions} 筆作業的繳交狀態待確認，請在「全部作業」核對。</p>
                )}
                <section>
                  <h2>已逾期</h2>
                  {axis.overdue.length ? (
                    <ul className={lmsStyles.list}>
                      {axis.overdue.map((item) => (
                        <HomeworkCard key={`${item.courseId}:${item.id}`} item={item} schoolId={schoolId} navigation={navigation} integrationEnabled={integrationEnabled} />
                      ))}
                    </ul>
                  ) : <p className={styles.note}>目前沒有已確認逾期未交的作業。</p>}
                </section>
                <section>
                  <h2>今天截止</h2>
                  {axis.today.length ? (
                    <ul className={lmsStyles.list}>
                      {axis.today.map((item) => (
                        <HomeworkCard key={`${item.courseId}:${item.id}`} item={item} schoolId={schoolId} navigation={navigation} integrationEnabled={integrationEnabled} />
                      ))}
                    </ul>
                  ) : <p className={styles.note}>目前沒有已確認未交且今天即將截止的作業。</p>}
                </section>
                <section>
                  <h2>七天內截止</h2>
                  {axis.next7Days.length ? (
                    <ul className={lmsStyles.list}>
                      {axis.next7Days.map((item) => (
                        <HomeworkCard key={`${item.courseId}:${item.id}`} item={item} schoolId={schoolId} navigation={navigation} integrationEnabled={integrationEnabled} />
                      ))}
                    </ul>
                  ) : <p className={styles.note}>七天內沒有其他已確認未交的作業。</p>}
                </section>
              </div>
            ) : null}
            {view === 'homework' ? (
              homework.length ? (
                <ul className={lmsStyles.list}>
                  {homework.map((item) => (
                    <HomeworkCard key={`${item.courseId}:${item.id}`} item={item} schoolId={schoolId} navigation={navigation} integrationEnabled={integrationEnabled} />
                  ))}
                </ul>
              ) : <div className={styles.status} role="status"><h2>目前沒有作業資料</h2><p>若有課程讀取失敗，請重新整理以核對作業。</p></div>
            ) : null}
            {view === 'announcements' || view === 'materials' ? (
              !contentsReady && !courseId ? (
                <div className={styles.status} role="status">
                  <h2>{view === 'announcements' ? '進入課程後才讀取公告' : '進入課程後才讀取教材'}</h2>
                  <p>選擇要查看的課程。</p>
                  {snapshot?.courses.length ? (
                    <ul className={lmsStyles.list}>
                      {snapshot.courses.map((course) => (
                        <li key={course.id}>
                          <h3>{course.name}</h3>
                          <div className={lmsStyles.actions}>
                            <Link href={schoolLmsHref('/school-lms', schoolSearch, { view, courseId: course.id })}>{view === 'announcements' ? '讀取此課公告' : '讀取此課教材'}</Link>
                          </div>
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </div>
              ) : view === 'announcements' ? (
                announcements.length ? (
                  <ul className={lmsStyles.list}>
                    {announcements.map((item) => (
                      <li key={`${item.courseId}:${item.id}`}>
                        <h3>{item.title}</h3>
                        <p className={lmsStyles.meta}>{item.courseName || '全校'}</p>
                        {item.content ? <details>
                          <summary>閱讀公告</summary>
                          <p className={lmsStyles.content}>{item.content}</p>
                          <a href={item.href} target="_blank" rel="noopener noreferrer">查看校方公告來源<ExternalMark /></a>
                        </details> : <a href={item.href} target="_blank" rel="noopener noreferrer">查看校方公告來源<ExternalMark /></a>}
                      </li>
                    ))}
                  </ul>
                ) : <div className={styles.status} role="status"><h2>目前沒有公告資料</h2><p>請到玩課雲確認最新公告。</p></div>
              ) : materials.length ? (
                <ul className={lmsStyles.list}>
                  {materials.map((item) => (
                    <MaterialCard key={`${item.courseId}:${item.id}`} item={item} integrationEnabled={integrationEnabled} />
                  ))}
                </ul>
              ) : <div className={styles.status} role="status"><h2>目前沒有教材資料</h2></div>
            ) : null}
          </>
        ) : null}
      </section>
      {!integrationEnabled && <p className={styles.note}>繳交作業請到玩課雲。</p>}
    </>
  );
}

function tronClassWorkspaceEntryVisible(
  schoolId: string | null | undefined,
  enabledIds: readonly string[],
): boolean {
  const school = getTronClassLoginSchool(schoolId);
  return school !== null && enabledIds.includes(school.schoolId);
}

export default function SchoolLmsPage({
  integrationEnabled = false,
  tronClassLoginSchoolIds = enabledTronClassLoginSchoolIds(undefined),
}: {
  integrationEnabled?: boolean;
  tronClassLoginSchoolIds?: readonly string[];
} = {}) {
  const { user, loading, error } = useAuth();
  const path = usePathname();
  const params = useSearchParams();
  const browse = useCampusBrowseContext({
    school: params.get('school') ?? undefined,
    schoolId: params.get('schoolId') ?? undefined,
    campus: params.get('campus') ?? undefined,
  });
  const returnUrl = schoolLmsHref(path, browse.schoolSearch, readSchoolLmsNavigation(params));
  return (
    <SiteShell title="校方作業與教材">
      {integrationEnabled && browse.status === 'ready'
        && tronClassWorkspaceEntryVisible(browse.schoolId, tronClassLoginSchoolIds)
        && <TronClassWorkspaceEntry />}
      {browse.status === 'loading' || (isOfficialAcademicSchool(browse.schoolId) && loading) ? (
        <div className={styles.status} role="status">正在確認學校與帳號…</div>
      ) : browse.status === 'error' || (isOfficialAcademicSchool(browse.schoolId) && error) ? (
        <section className={styles.status} role="alert"><h2>暫時無法確認學校與帳號</h2><p>請重新整理後再讀取。</p></section>
      ) : browse.status !== 'ready' || !browse.schoolId ? (
        <section className={styles.status}><h2>請先選擇一所學校</h2><p>選擇校園後，再連線該校的學習平臺。</p></section>
      ) : !isOfficialAcademicSchool(browse.schoolId) ? (
        <SchoolLearningLinks schoolId={browse.schoolId} schoolName={browse.schoolName} />
      ) : !user ? (
        <>
          {!integrationEnabled && <SchoolLearningLinks schoolId={browse.schoolId} schoolName={browse.schoolName} />}
          <SchoolAccountRequired returnUrl={returnUrl} alternative={integrationEnabled ? '可使用上方的 nuni 工作區查看課務。' : '請先至玩課雲查看作業。'} />
        </>
      ) : <LmsBody key={`${user.uid}:${browse.schoolId}`} uid={user.uid} schoolId={browse.schoolId} schoolSearch={browse.schoolSearch} returnUrl={returnUrl} integrationEnabled={integrationEnabled} />}
    </SiteShell>
  );
}
