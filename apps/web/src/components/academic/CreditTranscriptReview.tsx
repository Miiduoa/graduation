'use client';

import Link from 'next/link';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useAuth } from '@/components/AuthGuard';
import { Button, SegmentedTabs, StatusPill, SummaryCard, buttonClassName } from '@/components/ui';
import { getAuth } from '@/lib/firebase';
import type { AcademicSnapshot } from '@/lib/academicClient';
import { PLANNER_CATEGORIES, creditPlanStorageKey, formatCredits, type CreditPlan, type PlannerCategory } from '@/lib/creditPlanner';
import { isCreditReviewFresh, readTranscriptPlan, replaceTranscriptPlan } from '@/lib/creditTranscriptStorage';
import {
  reviewTranscript, reviewedCreditTotals, suggestedTranscriptSelection, transcriptPlanOverlaps,
  applyTranscriptReview, type TranscriptSelection, type TranscriptPlanChange,
} from '@campus/shared/src/creditTranscriptReview';
import styles from './CreditTranscriptReview.module.css';

type Props = { snapshot: AcademicSnapshot<'grades'> };
type Preview = { plan: CreditPlan; choices: Record<string, 'remove' | 'keep'> };
const message = (failure: unknown) => failure instanceof Error ? failure.message : '這次核對未完成，原規劃沒有更新。';

export function CreditTranscriptReview({ snapshot }: Props) {
  const { user, loading, error } = useAuth();
  if (loading || error || !user || user.uid !== snapshot.ownerUid || snapshot.schoolId !== 'pu') {
    return <section role="status">正在確認成績所屬帳號與校園…</section>;
  }
  return <Review key={`${snapshot.ownerUid}:${snapshot.schoolId}:${snapshot.fetchedAt}`} snapshot={snapshot} />;
}

function Review({ snapshot }: Props) {
  const { ownerUid, schoolId, fetchedAt, records } = snapshot;
  const [passMark, setPassMark] = useState<number | null>(null);
  const [selected, setSelected] = useState<TranscriptSelection[]>([]);
  const [classified, setClassified] = useState<string[]>([]);
  const courseRows = useRef<HTMLUListElement>(null);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<'all' | 'review' | 'selected'>('all');
  const [limit, setLimit] = useState(25);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [acknowledged, setAcknowledged] = useState(false);
  const [error, setError] = useState('');
  const [receipt, setReceipt] = useState<TranscriptPlanChange | null>(null);
  const storageKey = creditPlanStorageKey(ownerUid, schoolId);
  const planHref = `/credit-planner?school=${encodeURIComponent(schoolId)}`;
  const reviewState = useMemo(() => {
    if (passMark === null) return { value: null, error: '' };
    try {
      return { value: reviewTranscript(records.grades.map((grade) => ({
        id: grade.id, courseName: grade.courseName, semester: grade.semester,
        courseType: grade.courseType, credits: grade.credits, score: grade.score, source: 'school' as const,
      })), passMark), error: '' };
    } catch (failure) { return { value: null, error: message(failure) }; }
  }, [records, passMark]);
  const review = reviewState.value;
  const pendingCategories = useMemo(() => {
    const picked = new Set(selected.map((item) => item.key));
    const confirmed = new Set(classified);
    return new Set(review?.rows.filter((row) =>
      picked.has(row.key) && row.category === 'other' && !confirmed.has(row.key),
    ).map((row) => row.key));
  }, [review, selected, classified]);
  const totals = useMemo(() => {
    if (!review || !selected.length) return null;
    try { return reviewedCreditTotals(review, selected); } catch { return null; }
  }, [review, selected]);
  const overlaps = preview && totals ? transcriptPlanOverlaps(preview.plan, totals) : [];
  const visible = review?.rows.filter((row) => {
    const matches = `${row.name} ${row.semester}`.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase());
    return matches && (filter === 'all' || (filter === 'selected' ? selected.some((item) => item.key === row.key) :
      row.duplicateCount > 1 || !row.eligible || row.category === 'other'));
  }) ?? [];
  useEffect(() => {
    function onExternalChange(event: StorageEvent) {
      if (event.storageArea && event.storageArea !== window.localStorage) return;
      if (event.key !== storageKey && event.key !== null) return;
      setPreview(null); setAcknowledged(false);
      setError('個人規劃已在其他分頁變更，請重新預覽差異；核對選取仍保留。');
    }
    window.addEventListener('storage', onExternalChange);
    return () => window.removeEventListener('storage', onExternalChange);
  }, [storageKey]);

  function isCurrent() {
    return getAuth()?.currentUser?.uid === ownerUid && isCreditReviewFresh(fetchedAt);
  }
  function preparePreview() {
    if (!review || !totals || pendingCategories.size || receipt) return;
    setError('');
    try {
      if (!isCurrent()) throw new Error('登入已變更或成績讀取已超過 10 分鐘，請重新讀取後核對。');
      const plan = readTranscriptPlan(window.localStorage, ownerUid, schoolId);
      setPreview({ plan, choices: {} }); setAcknowledged(false);
    } catch (failure) { setError(message(failure)); }
  }
  function apply() {
    if (!review || !preview || !acknowledged || receipt) return;
    setError('');
    try {
      const change = applyTranscriptReview(preview.plan, review, selected, preview.choices);
      replaceTranscriptPlan(window.localStorage, ownerUid, schoolId, preview.plan, change.next, isCurrent);
      setReceipt(change); setPreview(null);
    } catch (failure) { setError(message(failure)); }
  }
  function toggle(key: string) {
    if (!review) return;
    const row = review.rows.find((item) => item.key === key);
    if (!row?.eligible) return;
    if (selected.some((item) => item.key === key)) {
      setSelected((old) => old.filter((item) => item.key !== key));
      setClassified((old) => old.filter((item) => item !== key));
      return;
    }
    if (selected.some((item) => review.rows.find((other) => other.key === item.key)?.group === row.group)) {
      setError('同名或同課號群組已有選取項目，請先取消原項目，再選取這筆。'); return;
    }
    setError(''); setSelected((old) => [...old, { key, category: row.category }]);
  }

  const needsReview = (row: { duplicateCount: number; eligible: boolean; category: string }) =>
    row.duplicateCount > 1 || !row.eligible || row.category === 'other';
  const pendingCount = review?.rows.filter(needsReview).length ?? 0;
  const ambiguousPicked = review
    ? selected
      .map((item) => ({ item, row: review.rows.find((row) => row.key === item.key) }))
      .filter(({ item, row }) => row && (item.category === 'other' || row.duplicateCount > 1))
    : [];
  // Keep the reviewed campus when returning to the source grades.
  const sourceHref = `/grades?tab=semester&school=${encodeURIComponent(schoolId)}`;

  if (receipt) return <section className={styles.root} aria-label="學分採計核對結果">
    <SummaryCard title="已更新個人規劃" headingLevel={2} items={[
      { label: '採計學分', value: `${formatCredits(receipt.totals.credits)} 學分` },
      { label: '核對課程', value: `${receipt.totals.selectedCount} 門` },
      { label: '移除未來安排', value: `${receipt.removedCourseIds.length} 門` },
    ]}>
      <p role="status" className={styles.srOnly}>已更新個人規劃，採計 {formatCredits(receipt.totals.credits)} 學分。</p>
      <div className={styles.actions}>
        <Link className={buttonClassName({ variant: 'primary', size: 'action' })} href={planHref}>查看學分規劃</Link>
      </div>
    </SummaryCard>
  </section>;
  return <section className={styles.root} aria-label="學分採計核對工作區">
    {error || reviewState.error ? <p role="alert" className={styles.error}>{error || reviewState.error}</p> : null}
    {!records.grades.length ? <div className={styles.card}><h2>目前沒有可核對的成績</h2>
      <div className={styles.actions}>
        <Link className={buttonClassName({ variant: 'secondary', size: 'action' })} href={sourceHref}>回到來源資料</Link>
        <Link className={buttonClassName({ variant: 'ghost', size: 'action' })} href={planHref}>返回規劃</Link>
      </div>
    </div> : preview && totals ? <>
      <div className={styles.card}>
        <h2>核對採計更新</h2>
        <div className={styles.total}><span>已確認合計</span><strong>{preview.plan.recognized || '未設定'} → {formatCredits(totals.credits)} <small>學分</small></strong></div>
        <div className={styles.grid}>{PLANNER_CATEGORIES.map(({ key, label }) => <div key={key} className={styles.metric}>
          <span>{label}</span><strong>{preview.plan.categoryGoals[key].recognized || '未設定'} → {formatCredits(totals.byCategory[key])}</strong>
        </div>)}</div>
      </div>
      {overlaps.length ? <div className={styles.card}><h3>未來規劃中相同課程</h3>
        {overlaps.map((course) => <fieldset className={styles.overlap} key={course.id}>
          <legend>{course.name} · 未來第 {course.term} 學期 · {course.credits} 學分</legend>
          <label><input type="radio" name={`overlap-${course.id}`} checked={preview.choices[course.id] === 'remove'}
            onChange={() => setPreview({ ...preview, choices: { ...preview.choices, [course.id]: 'remove' } })} />移除這門已修課程的未來安排</label>
          <label><input type="radio" name={`overlap-${course.id}`} checked={preview.choices[course.id] === 'keep'}
            onChange={() => setPreview({ ...preview, choices: { ...preview.choices, [course.id]: 'keep' } })} />不同課程，保留未來安排</label>
        </fieldset>)}
      </div> : null}
      <div className={styles.card}>
        <label className={styles.confirm}><input type="checkbox" checked={acknowledged} onChange={(event) => setAcknowledged(event.target.checked)} />
          已核對來源、採計與重修規則，使用本次合計取代個人規劃</label>
        <div className={styles.footer}>
          <Button type="button" variant="secondary" size="action" onClick={() => { setPreview(null); setAcknowledged(false); }}>返回選取與分類</Button>
          <Button type="button" variant="primary" size="action" disabled={!acknowledged || overlaps.some((course) => !preview.choices[course.id])} onClick={apply}>確認套用</Button>
        </div>
      </div>
    </> : <>
      <SummaryCard
        title={review ? (pendingCount ? `${pendingCount} 門課待核對` : '成績已核對') : '選擇及格標準'}
        headingLevel={2}
      >
        <label className={styles.passMark} htmlFor="credit-pass-mark">及格標準</label>
        <select id="credit-pass-mark" className={styles.select} value={passMark ?? ''}
          onChange={(event) => {
            const mark = Number(event.target.value);
            if (mark === 60 || mark === 70) { setPassMark(mark); setSelected([]); setClassified([]); setFilter('all'); setLimit(25); }
          }}>
          {passMark === null ? <option value="">請選擇</option> : null}
          {[60, 70].map((mark) => <option key={mark} value={mark}>{mark} 分</option>)}
        </select>
        <div className={styles.actions}>
          <Link className={buttonClassName({ variant: 'ghost', size: 'action' })} href={planHref}>返回規劃</Link>
        </div>
      </SummaryCard>
      {review ? <>
        <div className={styles.card}>
          <label className={styles.search}>搜尋課程或學期<input value={query} onChange={(event) => { setQuery(event.target.value); setLimit(25); }} placeholder="搜尋課程或學期" /></label>
          {query.trim() ? <p className={styles.count} role="status">找到 {visible.length} 門課</p> : null}
          <SegmentedTabs<'all' | 'review' | 'selected'> label="篩選課程" idPrefix="credit-filter" selected={filter}
            tabs={[{ id: 'all', label: '全部' }, { id: 'review', label: '需核對' }, { id: 'selected', label: '已選' }]}
            onSelect={(value) => { setFilter(value); setLimit(25); }} />
          <div className={styles.actions}>
            <Button type="button" variant="ghost" onClick={() => setSelected((old) => [...old, ...suggestedTranscriptSelection(review).filter((item) => !old.some((entry) => entry.key === item.key))])} aria-describedby="credit-suggest-hint">選取建議課程</Button>
            <span id="credit-suggest-hint" className={styles.srOnly}>僅選取明確通過且沒有同名或同課號疑義的校務紀錄</span>
            <Button type="button" variant="ghost" disabled={!selected.length} onClick={() => { setSelected([]); setClassified([]); }}>取消全部選取</Button>
          </div>
        </div>
        <ul className={styles.rows} ref={courseRows} role="tabpanel" id="credit-filter-panel" aria-labelledby={`credit-filter-tab-${filter}`}>{visible.slice(0, limit).map((row) => {
          const picked = selected.find((item) => item.key === row.key);
          return <li className={styles.row} key={row.key}>
            <div className={styles.rowHead}><label className={styles.selectCourse}>
              <input type="checkbox" checked={Boolean(picked)} disabled={!row.eligible} aria-label={`選取${row.name} ${row.semester}`} aria-describedby={`credit-reason-${row.key}`} onChange={() => toggle(row.key)} />
              <span><strong>{row.name}</strong><small>{row.semester ? `${row.semester} · ` : ''}{row.scoreLabel}</small></span>
            </label><strong>{row.credits ?? '—'} 學分</strong></div>
            <span id={`credit-reason-${row.key}`} className={styles.srOnly}>{row.reason}</span>
            {row.duplicateCount > 1 || !row.eligible ? <div className={styles.pills}>
              {row.duplicateCount > 1 ? <StatusPill label="同名重修" tone="warning" /> : null}
              {!row.eligible ? <StatusPill label="不可採計" tone="neutral" /> : null}
            </div> : null}
            {picked ? <label className={styles.category}>{row.name}的規劃分類<select aria-label={`${row.name}的規劃分類`}
              value={pendingCategories.has(row.key) ? '' : picked.category}
              aria-invalid={pendingCategories.has(row.key) || undefined}
              onChange={(event) => {
                const category = event.target.value as PlannerCategory;
                if (!PLANNER_CATEGORIES.some((entry) => entry.key === category)) return;
                setSelected((old) => old.map((item) => item.key === row.key ? { ...item, category } : item));
                if (row.category === 'other') setClassified((old) => old.includes(row.key) ? old : [...old, row.key]);
              }}>
              {pendingCategories.has(row.key) && <option value="" disabled>請確認採計類別</option>}
              {PLANNER_CATEGORIES.map(({ key, label }) => <option value={key} key={key}>{label}</option>)}
            </select></label> : null}
          </li>;
        })}</ul>
        {!visible.length ? <p className={styles.empty}>沒有符合的課程</p> : null}
        {visible.length > limit ? <Button type="button" variant="ghost" onClick={() => setLimit((value) => value + 25)}>顯示更多課程</Button> : null}
        {pendingCategories.size > 0 ? <div className={styles.pending}>
          <span aria-live="polite">已選課程中有 {pendingCategories.size} 門的分類待核對</span>
          <Button type="button" variant="secondary" onClick={() => {
            const first = review.rows.findIndex((row) => pendingCategories.has(row.key));
            setFilter('review'); setQuery(''); setLimit(Math.max(25, first + 1));
            requestAnimationFrame(() => {
              courseRows.current?.querySelector<HTMLSelectElement>('select[aria-invalid="true"]')?.focus();
            });
          }}>查看待核對課程</Button>
        </div> : null}
        {ambiguousPicked.filter(({ row }) => row && !pendingCategories.has(row.key)).map(({ row }) => row ? <p key={row.key} className={styles.pending} role="note">{row.name}的分類待核對</p> : null)}
        <div className={styles.footer}>
          <Link className={buttonClassName({ variant: 'secondary', size: 'action' })} href={sourceHref}>回到來源資料</Link>
          <Button type="button" variant="primary" size="action" disabled={!totals || pendingCategories.size > 0} onClick={preparePreview}>
            採計已核對的 {totals ? formatCredits(totals.credits) : '0'} 學分
          </Button>
        </div>
      </> : null}
    </>}
  </section>;
}
