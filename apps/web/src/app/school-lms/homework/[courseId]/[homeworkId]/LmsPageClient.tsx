'use client';

import Link from 'next/link';
import { useParams, usePathname, useSearchParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { useAuth } from '@/components/AuthGuard';
import { SchoolAccountRequired } from '@/components/SchoolAccountRequired';
import { SchoolLearningLinks } from '@/components/academic/SchoolLearningLinks';
import { SiteShell } from '@/components/SiteShell';
import { AcademicConnectionError } from '@/lib/academicClient';
import { isOfficialAcademicSchool } from '@/lib/academicOfficialSchool';
import { useCampusBrowseContext } from '@/lib/useCampusBrowseContext';
import { useSignInOptions } from '@/lib/signInOptions';
import { findLmsHomework, loadTronClassLms } from '@/lib/tronClassLms';
import {
  isLmsConnectingRetryReason,
  LMS_CONNECTING_RETRY_LIMIT,
  lmsConnectingRetryDelayMs,
} from '@/lib/lmsConnectingRetry';
import { homeworkSubmissionLabel } from '@campus/shared/src/puLmsReadonly';
import { loadFailureCopy } from '@campus/shared/src/loadFailureCopy';
import { schoolLoginHref } from '@/lib/navigation';
import { tronClassWorkspaceHref } from '@/lib/tronClassWorkspaceLink';
import { readSchoolLmsNavigation, schoolLmsHref, schoolLmsPositiveId } from '../../../schoolLmsNavigation';
import styles from '@/components/academic/academic.module.css';
import lmsStyles from '../../../schoolLms.module.css';
import { ExternalMark } from '@/components/ExternalMark';

export default function HomeworkDetailPage({ integrationEnabled = false }: { integrationEnabled?: boolean } = {}) {
  const { user, loading, error } = useAuth();
  const path = usePathname();
  const search = useSearchParams();
  const route = useParams<{ courseId?: string; homeworkId?: string }>();
  const browse = useCampusBrowseContext({
    school: search.get('school') ?? undefined,
    schoolId: search.get('schoolId') ?? undefined,
    campus: search.get('campus') ?? undefined,
  });
  const navigation = readSchoolLmsNavigation(search);
  const returnUrl = schoolLmsHref(path, browse.schoolSearch, navigation);
  const listUrl = schoolLmsHref('/school-lms', browse.schoolSearch, navigation);
  const courseId = schoolLmsPositiveId(String(route.courseId || ''));
  const homeworkId = schoolLmsPositiveId(String(route.homeworkId || ''));
  const workspaceHref = integrationEnabled && browse.status === 'ready' && browse.schoolId === 'pu' && courseId && homeworkId
    ? tronClassWorkspaceHref(courseId, homeworkId) : null;
  return (
    <SiteShell title="作業說明">
      {workspaceHref && <div className={styles.actions}>
        <Link className="btn primary" href={workspaceHref}>在 nuni 開啟作業</Link>
      </div>}
      {browse.status === 'loading' || (isOfficialAcademicSchool(browse.schoolId) && loading) ? (
        <div className={styles.status} role="status">正在確認學校與帳號…</div>
      ) : browse.status === 'error' || (isOfficialAcademicSchool(browse.schoolId) && error) ? (
        <section className={styles.status} role="alert"><h2>暫時無法確認學校與帳號</h2></section>
      ) : browse.status !== 'ready' || !browse.schoolId ? (
        <section className={styles.status}><h2>請先選擇一所學校</h2></section>
      ) : !isOfficialAcademicSchool(browse.schoolId) ? (
        <SchoolLearningLinks schoolId={browse.schoolId} schoolName={browse.schoolName} />
      ) : !user ? (
        <SchoolAccountRequired returnUrl={returnUrl} alternative={workspaceHref ? '可從上方開啟這份作業。' : '請先至玩課雲查看作業。'} />
      ) : !courseId || !homeworkId ? (
        <section className={styles.status} role="alert"><h2>作業連結無效</h2>
          <p><Link href={listUrl}>回到作業清單</Link></p></section>
      ) : (
        <HomeworkDetail
          key={JSON.stringify([user.uid, browse.schoolId, courseId, homeworkId])}
          uid={user.uid} courseId={courseId} homeworkId={homeworkId}
          returnUrl={returnUrl} listUrl={listUrl} integrationEnabled={integrationEnabled}
        />
      )}
    </SiteShell>
  );
}

function HomeworkDetail({ uid, courseId, homeworkId, returnUrl, listUrl, integrationEnabled }: {
  uid: string; courseId: number; homeworkId: number; returnUrl: string; listUrl: string; integrationEnabled: boolean;
}) {
  const options = useSignInOptions(undefined, true, 'school');
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [reason, setReason] = useState<string>('unavailable');
  const [autoTries, setAutoTries] = useState(0);
  const [reload, setReload] = useState(0);
  const [refresh, setRefresh] = useState(false);
  const [item, setItem] = useState<ReturnType<typeof findLmsHomework>>();
  const connecting = state === 'error' && isLmsConnectingRetryReason(reason);
  const needsLogin = reason === 'reconnect' || reason === 'permission';
  const officialLink = !integrationEnabled && (
    <a className="btn" href={`https://tronclass.pu.edu.tw/course/${courseId}/content#/activity/${homeworkId}`}
      target="_blank" rel="noopener noreferrer">玩課雲同一筆<ExternalMark /></a>
  );

  function retryHomework() {
    setAutoTries(0);
    setItem(undefined);
    setState('loading');
    setRefresh(true);
    setReload((value) => value + 1);
  }

  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    void loadTronClassLms(uid, { expectedSchool: 'pu', refresh, signal: controller.signal }).then((snapshot) => {
      if (!active) return;
      if (snapshot.ownerUid !== uid || snapshot.schoolId !== 'pu') throw new AcademicConnectionError('unavailable');
      setItem(findLmsHomework(snapshot, courseId, homeworkId));
      setState('ready');
    }).catch((caught: unknown) => {
      if (!active) return;
      setReason(caught instanceof AcademicConnectionError ? caught.reason : 'unavailable');
      setState('error');
    });
    return () => { active = false; controller.abort(); };
  }, [uid, courseId, homeworkId, reload, refresh]);

  useEffect(() => {
    if (!connecting || autoTries >= LMS_CONNECTING_RETRY_LIMIT) return;
    const timer = window.setTimeout(() => {
      setAutoTries((value) => value + 1);
      setState('loading');
      setReload((value) => value + 1);
    }, lmsConnectingRetryDelayMs(autoTries));
    return () => window.clearTimeout(timer);
  }, [connecting, autoTries, reload]);

  return state === 'loading' ? (
    <div className={styles.status} role="status">正在讀取作業說明…</div>
  ) : connecting ? (
    <section className={styles.status} role="status">
      <h2>正在連線玩課雲</h2>
      <p>{autoTries >= LMS_CONNECTING_RETRY_LIMIT
        ? '還沒連上玩課雲，請稍後按重新讀取。'
        : '正在連線玩課雲。登入後會在背景接上課堂，完成後會自動再讀取。'}</p>
      <div className={styles.actions}>
        <button type="button" className="btn primary" onClick={retryHomework}>重新讀取</button>
        <Link className="btn" href={listUrl}>回到作業清單</Link>
        {officialLink}
      </div>
    </section>
  ) : state === 'error' && needsLogin && !options.loading && !options.studentId && integrationEnabled ? (
    // 已用 TronClass 登入的學校身分沒有學號登入的 WOW Class 連線；這份作業在玩課雲頁讀。
    <section className={styles.status} role="status">
      <h2>這份作業在玩課雲頁查看</h2>
      <div className={styles.actions}>
        <Link className="btn primary" href={tronClassWorkspaceHref(courseId, homeworkId)}>在 nuni 開啟作業</Link>
        <Link className="btn" href={listUrl}>回到作業清單</Link>
      </div>
    </section>
  ) : state === 'error' ? (
    <section className={styles.status} role="alert">
      <h2>{needsLogin ? '請重新連線 WOW Class' : '暫時無法讀取作業說明'}</h2>
      <p>{needsLogin
        ? '請重新連線 TronClass 後再打開這份作業。'
        : loadFailureCopy(new Error(reason), { online: navigator.onLine })}</p>
      <div className={styles.actions}>
        {needsLogin && options.studentId ? (
          <Link className="btn primary" href={schoolLoginHref(returnUrl)}>重新連線 TronClass</Link>
        ) : !needsLogin ? <button type="button" className="btn primary" onClick={retryHomework}>重新讀取</button> : null}
        <Link className="btn" href={listUrl}>回到作業清單</Link>
        {officialLink}
      </div>
    </section>
  ) : !item ? (
    <section className={styles.status} role="status">
      <h2>這次讀取裡沒有這份作業</h2>
      <p>請重新讀取以核對作業說明。</p>
      <div className={styles.actions}>
        <button type="button" className="btn primary" onClick={retryHomework}>重新讀取</button>
        <Link className="btn" href={listUrl}>回到作業清單</Link>
        {officialLink}
      </div>
    </section>
  ) : (
    <article className={lmsStyles.detail}>
      <p className={lmsStyles.meta}>{item.courseName} · {homeworkSubmissionLabel(item.submitted)} · {item.deadlineLabel || '截止時間未提供'}</p>
      <h2>{item.title}</h2>
      <p>{item.description || '學校這次沒有回傳作業說明文字。'}</p>
      <div className={lmsStyles.actions}>
        {officialLink}
        <Link className="btn" href={listUrl}>回到作業清單</Link>
      </div>
    </article>
  );
}
