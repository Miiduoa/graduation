'use client';

import Link from 'next/link';
import type {
  PuOfficialCreditAudit, PuOfficialAuditAvailability, PuOfficialAuditSection,
  PuOfficialAuditStatus, PuOfficialAuditTable,
} from '@campus/shared/src/puOfficialCreditAudit';
import { isProvidenceSchoolId } from '@campus/shared/src/schoolIds';
import { Button, buttonClassName } from '@/components/ui/Button';
import { ExternalMark } from '@/components/ExternalMark';
import { usePuOfficialCreditAudit } from '@/lib/usePuOfficialCreditAudit';
import { formatCredits } from '@/lib/creditPlanner';
import styles from './SchoolOfficialCreditAudit.module.css';

const OFFICIAL_URL = 'https://mypu.pu.edu.tw/Framework/Academic/grade_review/';
const STATUS: Record<PuOfficialAuditStatus, string> = {
  passed: '已通過', in_progress: '修習中', missing: '尚未修習',
  waived: '免修', failed: '未通過', unknown: '校方尚未確認',
};
const credits = (value: number | null) => value === null ? '校方未提供' : `${formatCredits(value)} 學分`;
const date = (value: string) => new Date(value).toLocaleString('zh-TW', {
  timeZone: 'Asia/Taipei', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false,
});

function Availability({ value }: { value: PuOfficialAuditAvailability }) {
  return value === 'available' ? null : <p role="status">
    {value === 'empty' ? '校方未列出資料。' : '尚未取得這個項目的校方資料。'}
  </p>;
}

function SchoolStatus({ status, text }: { status: PuOfficialAuditStatus; text: string }) {
  const sourceText = text.trim();
  const unknownDetail = sourceText && sourceText !== STATUS.unknown && !/^審核結果\s*[:：]?\s*$/.test(sourceText)
    ? `（${sourceText}）` : '';
  const label = status === 'unknown' ? `${STATUS.unknown}${unknownDetail}` : sourceText || STATUS[status];
  return <span className={styles.schoolStatus} data-status={status}>{label}</span>;
}

function SchoolTable({ table, title }: { table: PuOfficialAuditTable; title: string }) {
  return <div className={styles.tableScroll} role="region" aria-label={table.caption || title} tabIndex={0}>
    <table className={styles.table}>
      <caption>{table.caption || title}</caption>
      {table.columns.length > 0 && <thead><tr>{table.columns.map((column, index) => (
        <th scope="col" key={index}>{column}</th>
      ))}</tr></thead>}
      <tbody>{table.rows.map((row, rowIndex) => <tr key={rowIndex}>{row.map((cell, columnIndex) => (
        <td key={columnIndex}>{cell.trim() || '未提供'}</td>
      ))}</tr>)}</tbody>
    </table>
  </div>;
}

function SchoolSection({ section, fallback }: { section: PuOfficialAuditSection; fallback: string }) {
  const title = section.title || fallback;
  return <details className={styles.detail}>
    <summary>{title}</summary>
    <Availability value={section.availability} />
    {section.text && <p className={styles.schoolText}>{section.text}</p>}
    {section.tables.map((table, index) => <SchoolTable key={index} table={table} title={title} />)}
  </details>;
}

function Report({ report }: { report: PuOfficialCreditAudit }) {
  return <>
    <div className={styles.metadata}>
      <p>校方資料讀取時間：<time dateTime={report.fetchedAt}>{date(report.fetchedAt)}</time></p>
      <p>適用學年度：{report.cohortYear ?? '校方未提供'}</p>
    </div>
    <p className={styles.schoolText}>這是校方學分試算，不是逐學期修課清單；目前無法確認歷年各學期的學分是否完整。</p>
    {report.partial && <p className={styles.statusMessage} role="status">部分校方欄位尚未取得，請更新學分試算。</p>}
    <dl className={styles.summary} aria-label="校方列示學分">
      <div><dt>已取得學分小計</dt><dd>{credits(report.earnedCreditsSubtotal)}</dd></div>
      <div><dt>畢業應修總學分</dt><dd>{credits(report.requiredGraduationCredits)}</dd></div>
    </dl>
    <p className={styles.schoolText}>小計是及格取得的學分，不等於畢業採計；畢業採計須符合各類學分及畢業條件，校方註明不列入的英文替代學分須排除。</p>
    {report.categories.length > 0 && <table className={styles.table}>
      <caption className="srOnly">校方已取得學分類別</caption>
      <thead><tr><th scope="col">類別</th><th scope="col">已取得學分</th></tr></thead>
      <tbody>{report.categories.map(category => {
        const parent = report.categories.find(value => value.key === category.includedIn);
        return <tr key={category.key}>
          <th scope="row">{category.label}{category.includedIn ? `（已含於${parent?.label ?? '新制通識學分'}）` : ''}</th>
          <td>{category.credits === null ? '校方未提供' : formatCredits(category.credits)}</td>
        </tr>;
      })}</tbody>
    </table>}
    <details className={styles.detail} open>
      <summary>{report.requiredCourses.title || '必修課程檢核'}</summary>
      <Availability value={report.requiredCourses.availability} />
      {report.requiredCourses.rows.length > 0 && <div className={styles.tableScroll} role="region" aria-label="必修課程明細" tabIndex={0}>
        <table className={styles.table}>
          <caption className="srOnly">校方必修課程與修習狀態</caption>
          <thead><tr><th scope="col">年級</th><th scope="col">學期</th><th scope="col">課程</th>
            <th scope="col">修課屬性</th><th scope="col">學分</th><th scope="col">校方狀態</th></tr></thead>
          <tbody>{report.requiredCourses.rows.map((course, index) => <tr key={index}>
            <td>{course.grade || '未提供'}</td><td>{course.semester || '未提供'}</td><th scope="row">{course.name}</th>
            <td>{course.termAttribute || '未提供'}</td><td>{course.credits === null ? '校方未提供' : formatCredits(course.credits)}</td>
            <td><SchoolStatus status={course.status} text={course.statusText} /></td>
          </tr>)}</tbody>
        </table>
      </div>}
    </details>
    <section aria-label="通識檢核" className={styles.group}>
      <h3>通識檢核</h3>
      {report.generalEducation.length ? report.generalEducation.map(section => (
        <SchoolSection key={section.id} section={section} fallback="通識檢核" />
      )) : <p role="status">尚未取得通識檢核資料。</p>}
    </section>
    <details className={styles.detail} open>
      <summary>{report.graduationConditions.title || '畢業條件審核'}</summary>
      <Availability value={report.graduationConditions.availability} />
      {report.graduationConditions.rows.map((condition, index) => <section className={styles.condition} key={index}>
        <div className={styles.conditionHeading}>
          <h3>{condition.name}</h3>
          <SchoolStatus status={condition.status} text={condition.statusText} />
        </div>
        {condition.description && <p className={styles.schoolText}>{condition.description}</p>}
        {condition.reviewUnit && <p>審核單位：{condition.reviewUnit}</p>}
        {condition.tables.map((table, tableIndex) => <SchoolTable key={tableIndex} table={table} title={condition.name} />)}
      </section>)}
    </details>
    <SchoolSection section={report.minorDoubleMajor} fallback="輔系與雙主修" />
    <SchoolSection section={report.programs} fallback="學程" />
  </>;
}

export function SchoolOfficialCreditAudit({ schoolId, returnUrl }: { schoolId: string; returnUrl: string }) {
  const state = usePuOfficialCreditAudit(schoolId);
  if (!isProvidenceSchoolId(schoolId)) return null;
  const recheck = state.error === 'PU_CREDIT_AUDIT_REVISION_MISMATCH';
  const loginHref = `/auth/platform/campus?${new URLSearchParams({ school: 'pu', returnUrl })}`;
  let message = '';
  if (state.error === 'PU_CREDIT_AUDIT_SESSION_EXPIRED') message = '學校連線已到期，請重新登入後更新學分試算。';
  else if (state.error === 'PU_CREDIT_AUDIT_IDENTITY_MISMATCH') message = '目前的學校帳號已變更，請重新登入。';
  else if (recheck) message = '學校連線已更新，請重新載入學分試算。';
  else if (state.error === 'PU_CREDIT_AUDIT_IDENTITY_UNAVAILABLE') message = '暫時無法確認學校登入狀態，請重新載入。';
  else if (state.error === 'PU_CREDIT_AUDIT_CONNECT_REQUIRED') message = '請登入學校帳號後更新學分試算。';
  else if (state.error) message = state.snapshot ? '這次更新未完成，已保留上次讀取的學分試算。' : '暫時無法讀取學分試算，請重新載入或稍後更新。';
  else if (state.needsLogin) message = '請登入學校帳號後更新學分試算。';
  else if (!state.snapshot && !state.loading) message = '尚未保存校方學分試算。';
  return <section className={styles.audit} aria-label="校方學分試算" aria-busy={state.loading || state.updating || undefined}>
    <div className={styles.heading}>
      <h2>校方學分試算</h2>
      <div className={styles.actions}>
        {state.connected ? <Button type="button" variant="primary" disabled={!state.canRefresh} loading={state.updating}
          onClick={() => void state.refresh()}>{state.updating ? '更新中…' : '更新學分試算'}</Button>
          : state.needsLogin && !recheck ? <Link className={buttonClassName({ variant: 'primary' })} href={loginHref}>登入學校帳號</Link>
            : !state.loading ? <Button type="button" onClick={() => void state.reloadSaved()}>重新載入學分試算</Button> : null}
        <a className={buttonClassName()} href={OFFICIAL_URL} target="_blank" rel="noopener noreferrer">
          開啟校方試算表<ExternalMark />
        </a>
      </div>
    </div>
    {state.loading && !state.snapshot && <p role="status">正在讀取已保存的學分試算…</p>}
    {message && <p className={styles.statusMessage} role={state.error ? 'alert' : 'status'}>{message}</p>}
    {state.snapshot && <Report report={state.snapshot} />}
  </section>;
}
