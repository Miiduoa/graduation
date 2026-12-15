'use client';

import Link from 'next/link';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type {
  CourseVerificationItem,
  CourseVerificationList,
} from '@campus/shared/src/courseVerification';
import { useAuth } from '@/components/AuthGuard';
import { SiteShell } from '@/components/SiteShell';
import { SignInPrompt } from '@/components/TronClassSignedIn';
import { Button } from '@/components/ui/Button';
import { useNuniSession } from '@/features/nuni/Session';
import {
  decideOperatorCourseVerification,
  listOperatorCourseVerifications,
} from '@/lib/platformOversightClient';
import {
  fetchSchoolDirectoryProfiles,
  type SchoolDirectoryProfile,
} from '@/lib/community/firestore';
import { useCampusBrowseContext } from '@/lib/useCampusBrowseContext';
import { useSchoolRoleState } from '@/lib/useSchoolRole';
import { schoolLoginHref } from '@/lib/navigation';
import {
  approvalBlock,
  labels,
  listLimit,
  readVerificationList,
  sendVerification,
  verificationFailure,
} from './verification';
import styles from './verification.module.css';

type Course = CourseVerificationItem;
type Outcome = {
  course: Course;
  state:
    | '等待中'
    | '處理中'
    | '已認證'
    | '已拒絕'
    | '先前已處理'
    | '未認證'
    | '未送出'
    | '結果待確認';
  message?: string;
  heading?: string;
};
type Mode = 'list' | 'detail' | 'reject' | 'batch' | 'confirm' | 'progress' | 'result';
const filters = ['待審核', '已認證', '已拒絕', '全部'] as const;

function formatDate(value: string | null) {
  if (!value || !Number.isFinite(Date.parse(value))) return '未提供';
  return new Date(value).toLocaleString('zh-TW', {
    timeZone: 'Asia/Taipei',
    dateStyle: 'medium',
    timeStyle: 'short',
  });
}

export function CourseVerificationAdmin() {
  const { user, loading, error } = useAuth();
  const nuni = useNuniSession();
  const operator = !nuni.loading && nuni.session?.isPlatformOperator === true;
  const campus = useCampusBrowseContext();
  const uid = !loading && !error && !user?.isAnonymous ? user?.uid : null;
  const schoolId = campus.status === 'ready' ? campus.schoolId : null;
  const role = useSchoolRoleState(operator ? null : uid, schoolId);
  let content;
  if (nuni.loading || loading || campus.status === 'loading' || (!operator && role.status === 'loading')) {
    content = <p role="status">正在確認本校管理員資格…</p>;
  } else if (!uid && !operator) {
    const path = '/admin/course-verifications' + campus.schoolSearch;
    content = (
      <SignInPrompt>
        <p>請以本校管理員的 TronClass 登入。</p>
        <Link href={schoolLoginHref(path)}>前往登入</Link>
      </SignInPrompt>
    );
  } else if (!schoolId) {
    content = (
      <>
        <p>{campus.status === 'error' ? '無法取得校園目錄。' : '請先選擇要審核的學校。'}</p>
        <Link href="/">返回今天並選擇學校</Link>
      </>
    );
  } else if (!operator && (role.status === 'error' || role.role !== 'admin')) {
    content = (
      <>
        <h2>{role.status === 'error' ? '無法確認課程認證權限' : '沒有課程認證權限'}</h2>
        <p>課程認證需要目前所選學校的有效管理員資格。</p>
        <Button onClick={role.retry}>重新確認權限</Button>
      </>
    );
  } else {
    content = (
      <VerificationWorkspace
        key={JSON.stringify([operator ? nuni.session?.platformAccountId : uid, schoolId])}
        uid={uid ?? ''}
        schoolId={schoolId}
        schoolName={campus.schoolName}
        operatorContext={operator ? nuni.session?.context : null}
      />
    );
  }
  return (
    <SiteShell
      title="課程認證"
      schoolName={schoolId ? campus.schoolName : undefined}
      showAcademicNavigation={false}
    >
      <div className={styles.page}>{content}</div>
    </SiteShell>
  );
}

function VerificationWorkspace({
  uid,
  schoolId,
  schoolName,
  operatorContext,
}: {
  uid: string;
  schoolId: string;
  schoolName: string;
  operatorContext: string | null | undefined;
}) {
  const [list, setList] = useState<CourseVerificationList | null>(null);
  const [loadFailure, setLoadFailure] = useState('');
  const [revision, setRevision] = useState(0);
  const [profiles, setProfiles] = useState<Map<string, SchoolDirectoryProfile>>(new Map());
  const [mode, setMode] = useState<Mode>('list');
  const [filter, setFilter] = useState<(typeof filters)[number]>('待審核');
  const [query, setQuery] = useState('');
  const [focusId, setFocusId] = useState('');
  const [selected, setSelected] = useState<string[]>([]);
  const [batch, setBatch] = useState(false);
  const [decision, setDecision] = useState<'approve' | 'reject'>('approve');
  const [note, setNote] = useState('');
  const [outcomes, setOutcomes] = useState<Outcome[]>([]);
  const scope = useRef<AbortController | null>(null);
  const pending = useRef(false);
  const heading = useRef<HTMLHeadingElement>(null);

  useLayoutEffect(() => {
    const controller = new AbortController();
    scope.current = controller;
    return () => {
      controller.abort();
      scope.current = null;
    };
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    const signal = controller.signal;
    void (operatorContext
      ? listOperatorCourseVerifications(operatorContext, schoolId)
      : readVerificationList(uid, schoolId, AbortSignal.any([signal, AbortSignal.timeout(25000)])))
      .then((data) => {
        if (signal.aborted) return;
        setList(data);
        const ids = [
          ...new Set(
            data.courses
              .flatMap((course) => [course.createdBy, course.verification.decidedBy])
              .filter((id): id is string => !!id),
          ),
        ];
        if (ids.length)
          void fetchSchoolDirectoryProfiles(schoolId, ids)
            .then((rows) => {
              if (!signal.aborted) setProfiles(new Map(rows.map((row) => [row.uid, row])));
            })
            .catch(() => {});
      })
      .catch((error) => {
        if (!signal.aborted)
          setLoadFailure(
            verificationFailure(error).denied ? '沒有課程認證權限' : '無法讀取課程認證',
          );
      });
    return () => controller.abort();
  }, [revision, schoolId, uid, operatorContext]);
  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
  }, [mode, list, loadFailure]);

  const courses = list?.courses ?? [];
  const focus = courses.find((course) => course.id === focusId);
  const queue = batch
    ? courses.filter((course) => selected.includes(course.id))
    : focus
      ? [focus]
      : [];
  const creator = (id: string | null) => (id ? profiles.get(id)?.displayName || id : '未提供');
  const newStatus = decision === 'approve' ? '老師認證' : '已拒絕';
  const memberText = (course: Course) =>
    course.memberCount === null ? '成員人數未提供' : `${course.memberCount} 位成員`;
  const selectedCourse = (id: string) => {
    setBatch(false);
    setFocusId(id);
    setMode('detail');
    setNote('');
  };
  const back = () => {
    setMode('list');
    setBatch(false);
    setSelected([]);
    setNote('');
  };

  function reload(detail = false) {
    if (pending.current) return;
    setList(null);
    setLoadFailure('');
    setProfiles(new Map());
    setSelected([]);
    setNote('');
    setBatch(false);
    setMode(detail ? 'detail' : 'list');
    setRevision((value) => value + 1);
  }

  async function commit() {
    const signal = scope.current?.signal;
    if (
      !signal ||
      signal.aborted ||
      pending.current ||
      mode !== 'confirm' ||
      !queue.length ||
      queue.length > listLimit
    )
      return;
    pending.current = true;
    const rows: Outcome[] = queue.map((course) => ({ course, state: '等待中' }));
    const publish = () => {
      if (!signal.aborted) setOutcomes([...rows]);
    };
    setMode('progress');
    try {
      for (const [index, course] of queue.entries()) {
        if (signal.aborted) return;
        rows[index] = { course, state: '處理中' };
        publish();
        try {
          const payload = {
            schoolId,
            groupId: course.id,
            expectedStatus: course.verification.status,
            decision,
            ...(decision === 'reject'
              ? { reason: note.trim() || null }
              : { note: batch ? '批量認證' : note.trim() || null }),
          };
          const result = operatorContext
            ? await decideOperatorCourseVerification(operatorContext, payload)
            : await sendVerification(
                uid,
                payload,
                AbortSignal.any([signal, AbortSignal.timeout(25000)]),
              );
          rows[index] = {
            course,
            state: result.alreadyDecided
              ? '先前已處理'
              : decision === 'approve'
                ? '已認證'
                : '已拒絕',
          };
        } catch (error) {
          if (signal.aborted) return;
          const failure = verificationFailure(error);
          if (failure.denied) {
            setList(null);
            setLoadFailure('沒有課程認證權限');
            setOutcomes([]);
            return;
          }
          rows[index] = {
            course,
            state: failure.uncertain ? '結果待確認' : '未認證',
            heading: failure.heading,
            message: failure.message,
          };
          if (failure.uncertain) {
            for (let next = index + 1; next < rows.length; next++)
              rows[next] = { course: queue[next], state: '未送出' };
            break;
          }
        }
        publish();
      }
      if (!signal.aborted) {
        publish();
        setMode('result');
      }
    } finally {
      pending.current = false;
    }
  }

  const title = (text: string) => (
    <h1 ref={heading} tabIndex={-1}>
      {text}
    </h1>
  );
  if (loadFailure)
    return (
      <>
        {title(loadFailure)}
        <p role="alert">請重新確認帳號、學校與連線後再查詢。</p>
        <Button onClick={() => reload()}>重新讀取</Button>
      </>
    );
  if (!list) return <p role="status">正在讀取課程認證…</p>;

  if (mode === 'progress' || mode === 'result') {
    const first = outcomes[0];
    const incomplete = outcomes.some((row) =>
      ['未認證', '未送出', '結果待確認'].includes(row.state),
    );
    const resultHeading = batch
      ? incomplete
        ? '部分課程尚未認證'
        : '批次課程已認證'
      : first?.state === '結果待確認'
        ? '認證結果待確認'
        : first?.state === '先前已處理'
          ? '這門課先前已處理'
          : incomplete
            ? first?.heading || '未完成課程審核'
            : decision === 'approve'
              ? '課程已通過認證'
              : '已拒絕課程認證';
    return (
      <>
        {title(mode === 'progress' ? '正在逐筆認證' : resultHeading)}
        {first?.state === '結果待確認' && (
          <p>尚未取得結果。請先確認目前認證狀態，再決定是否重新送出。</p>
        )}
        <section className={styles.card} aria-live="polite">
          {outcomes.map((row) => (
            <div key={row.course.id} className={styles.record}>
              <strong>{row.course.name}</strong>
              <span>{row.state}</span>
              {row.message && <p>{row.message}</p>}
            </div>
          ))}
        </section>
        {mode === 'result' && (
          <Button variant="primary" onClick={() => reload(!batch)}>
            重新讀取目前認證
          </Button>
        )}
      </>
    );
  }
  if (mode === 'confirm')
    return (
      <>
        {title(
          batch
            ? '確認批次認證'
            : decision === 'reject'
              ? '確認拒絕課程認證'
              : '確認認證為老師課程',
        )}
        <dl className={styles.card}>
          <dt>學校</dt>
          <dd>{schoolName}</dd>
          <dt>課程</dt>
          <dd>{queue.map((course) => course.name).join('、')}</dd>
          {batch ? (
            <>
              <dt>數量</dt>
              <dd>{queue.length} 門</dd>
            </>
          ) : (
            <>
              <dt>建立者</dt>
              <dd>{creator(focus?.createdBy ?? null)}</dd>
            </>
          )}
          <dt>認證結果</dt>
          <dd>{newStatus}</dd>
          <dt>{decision === 'reject' ? '拒絕原因' : '備註'}</dt>
          <dd>{batch ? '批量認證' : note.trim() || '未填寫'}</dd>
        </dl>
        <Button
          variant={decision === 'reject' ? 'danger' : 'primary'}
          onClick={() => void commit()}
        >
          {decision === 'reject' ? '確認拒絕' : '確認認證'}
        </Button>
        <Button
          onClick={() => setMode(batch ? 'batch' : decision === 'reject' ? 'reject' : 'detail')}
        >
          {batch ? '返回選擇' : '取消'}
        </Button>
      </>
    );
  if (mode === 'detail' || mode === 'reject') {
    if (!focus)
      return (
        <>
          {title('本次清單找不到這門課程')}
          <Button onClick={back}>返回清單</Button>
        </>
      );
    const status = focus.verification.status;
    const block = approvalBlock(focus, operatorContext ? '' : uid);
    if (mode === 'reject')
      return (
        <>
          {title('拒絕課程認證')}
          <div className={styles.card}>
            <strong>{focus.name}</strong>
            <label>
              拒絕原因（選填）
              <textarea
                maxLength={500}
                value={note}
                onChange={(event) => setNote(event.target.value)}
              />
            </label>
          </div>
          <Button variant="danger" onClick={() => setMode('confirm')}>
            核對拒絕內容
          </Button>
          <Button onClick={() => setMode('detail')}>取消</Button>
        </>
      );
    return (
      <>
        {title(status === 'rejected' ? '已拒絕的課程' : '核對課程認證')}
        <dl className={styles.card}>
          <dt>課程</dt>
          <dd>{focus.name}</dd>
          <dt>建立者</dt>
          <dd>
            {creator(focus.createdBy)}
            {focus.createdBy &&
              profiles.get(focus.createdBy)?.department &&
              ' · ' + profiles.get(focus.createdBy)?.department}
          </dd>
          <dt>成員</dt>
          <dd>{memberText(focus)}</dd>
          <dt>目前狀態</dt>
          <dd>{labels[status]}</dd>
          <dt>建立時間</dt>
          <dd>{formatDate(focus.createdAt)}</dd>
          {focus.description && (
            <>
              <dt>課程說明</dt>
              <dd>{focus.description}</dd>
            </>
          )}
          {focus.verification.decidedBy && (
            <>
              <dt>處理者</dt>
              <dd>{creator(focus.verification.decidedBy)}</dd>
            </>
          )}
          {focus.verification.decidedAt && (
            <>
              <dt>處理時間</dt>
              <dd>{formatDate(focus.verification.decidedAt)}</dd>
            </>
          )}
          {focus.verification.note && (
            <>
              <dt>備註</dt>
              <dd>{focus.verification.note}</dd>
            </>
          )}
          {focus.verification.rejectionReason && (
            <>
              <dt>拒絕原因</dt>
              <dd>{focus.verification.rejectionReason}</dd>
            </>
          )}
        </dl>
        {(status === 'unverified' || status === 'rejected') &&
          (block ? (
            <p>{block}</p>
          ) : (
            <Button
              variant="primary"
              onClick={() => {
                setNote('');
                setDecision('approve');
                setMode('confirm');
              }}
            >
              {status === 'rejected' ? '重新認證課程' : '認證為老師課程'}
            </Button>
          ))}
        {status === 'unverified' && focus.createdBy !== uid && (
          <Button
            variant="danger"
            onClick={() => {
              setNote('');
              setDecision('reject');
              setMode('reject');
            }}
          >
            拒絕認證
          </Button>
        )}
        <Button onClick={back}>返回清單</Button>
      </>
    );
  }

  const text = query.trim().normalize('NFKC').toLocaleLowerCase();
  const visible = courses.filter((course) => {
    const status = course.verification.status;
    if (mode === 'batch' && status !== 'unverified') return false;
    if (
      mode !== 'batch' &&
      filter !== '全部' &&
      filter !== (status === 'unverified' ? '待審核' : status === 'rejected' ? '已拒絕' : '已認證')
    )
      return false;
    return [course.name, creator(course.createdBy), course.createdBy ?? ''].some((value) =>
      value.normalize('NFKC').toLocaleLowerCase().includes(text),
    );
  });
  return (
    <>
      {title(mode === 'batch' ? '選擇批次認證課程' : '課程認證')}
      {list.truncated && (
        <div className={styles.card}>
          <strong>目前顯示 200 門課程</strong>
          <p>統計與搜尋只涵蓋這次已載入的課程。</p>
        </div>
      )}
      <div className={styles.card}>
        <div className={styles.record}>
          <span>學校</span>
          <strong>{schoolName}</strong>
        </div>
        <label>
          搜尋課程或建立者
          <input
            type="search"
            placeholder="請輸入搜尋課程或建立者"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </label>
        {mode === 'list' && (
          <fieldset>
            <legend>認證狀態</legend>
            {filters.map((value) => (
              <label className={styles.option} key={value}>
                <input
                  type="radio"
                  name="verification-status"
                  checked={filter === value}
                  onChange={() => setFilter(value)}
                />
                {value}
              </label>
            ))}
          </fieldset>
        )}
      </div>
      <section className={styles.items} aria-label="課程清單">
        {visible.map((course) => {
          const block = approvalBlock(course, operatorContext ? '' : uid);
          const action = mode === 'batch' && !block && course.memberCount !== null;
          const label =
            course.verification.status === 'unverified' && block
              ? block
              : mode === 'batch' && course.memberCount === null
                ? '需先核對'
                : labels[course.verification.status];
          const body = (
            <>
              <strong>{course.name}</strong>
              <span className={styles.badge}>{label}</span>
              <small>
                {creator(course.createdBy)} · {memberText(course)}
              </small>
            </>
          );
          return action ? (
            <label key={course.id} className={styles.item}>
              <input
                type="checkbox"
                checked={selected.includes(course.id)}
                onChange={(event) => {
                  const checked = event.target.checked;
                  setSelected((ids) =>
                    checked
                      ? [...new Set([...ids, course.id])].slice(0, listLimit)
                      : ids.filter((id) => id !== course.id),
                  );
                }}
              />
              {body}
            </label>
          ) : (
            <button
              key={course.id}
              type="button"
              className={styles.item}
              onClick={() => selectedCourse(course.id)}
            >
              {body}
            </button>
          );
        })}
        {!visible.length && (
          <>
            <h2>找不到符合的課程</h2>
            <Button
              onClick={() => {
                setQuery('');
                if (mode === 'list') setFilter('全部');
              }}
            >
              清除篩選
            </Button>
          </>
        )}
      </section>
      {mode === 'batch' ? (
        <>
          <Button
            variant="primary"
            disabled={!selected.length}
            onClick={() => {
              setDecision('approve');
              setMode('confirm');
            }}
          >
            核對 {selected.length} 門課程
          </Button>
          <Button onClick={back}>取消批次</Button>
        </>
      ) : (
        <>
          <Button
            variant="primary"
            disabled={!courses.some((course) => course.verification.status === 'unverified')}
            onClick={() => {
              setBatch(true);
              setSelected([]);
              setMode('batch');
            }}
          >
            批次認證
          </Button>
          <Button onClick={() => reload()}>重新讀取清單</Button>
        </>
      )}
    </>
  );
}
