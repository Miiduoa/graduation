'use client';

import { useEffect, useState } from 'react';
import type { AssistantCourseworkFollowup } from '@campus/shared/src/assistantCourseworkFollowup';
import { AssistantReplyLink } from '@/components/AssistantReplyLink';
import { courseWorkHrefFromData } from '@/lib/courseWorkLanding';
import { buildTronClassWorkHref } from '@/lib/tronClassWorkLanding';
import styles from './AssistantFollowthrough.module.css';

type Followup = AssistantCourseworkFollowup;
export type AssistantFollowthroughProps = {
  items: Followup[];
  loading: boolean;
  checkedAt: string | null;
  error: string;
  paused: boolean;
  blocked: boolean;
  onRefresh(): void;
  onPause(paused: boolean): void;
};

const CURRENT_FOR_MS = 5 * 60_000;
const SERVER_CLOCK_SKEW_MS = 5_000;
const ATTENTION: Partial<Record<Followup['status'], number>> = {
  source_changed: 0,
  conflict: 1,
  event_changed: 2,
  event_missing: 3,
  closed: 4,
  elapsed: 5,
  unavailable: 6,
};

/** Presentation only: a displayed item never supplies permission to execute. */
export function followthroughNeedsAttention(item: Followup): boolean {
  return ATTENTION[item.status] !== undefined;
}

export function followthroughPriority(item: Followup): number {
  return ATTENTION[item.status] ?? 99;
}

function statusText(item: Followup): string {
  switch (item.status) {
    case 'source_changed': return '課務資料有變更，原安排需要重新核對。';
    case 'conflict': return '原準備時段已不符合目前的課表或行程。';
    case 'event_changed': return '原行事曆內容已變更，課務仍未完成。';
    case 'event_missing': return '目前找不到原行程，課務仍未完成。';
    case 'closed': return '收件已關閉，來源仍顯示未繳交。';
    case 'elapsed': return '已過準備時間，來源仍顯示未繳交。';
    case 'unavailable': return '最新狀態暫時無法核對，原安排仍保留。';
    default: return '';
  }
}

function fresh(value: string | null, now: number): boolean {
  const time = value ? Date.parse(value) : NaN;
  return Number.isFinite(time) && time <= now + SERVER_CLOCK_SKEW_MS && now - time <= CURRENT_FOR_MS;
}

function sourceHref(item: Followup): string | null {
  if (!item.task) return null;
  if ('source' in item.task && item.task.source === 'tronclass')
    return item.schoolId === 'pu' ? buildTronClassWorkHref(item.task) : null;
  const path = courseWorkHrefFromData({ workspaceId: item.task.workspaceId, kind: item.task.kind,
    [item.task.kind === 'quiz' ? 'quizId' : 'assignmentId']: item.task.taskId });
  if (!path?.startsWith('/classroom/course/')) return null;
  const url = new URL(path, 'https://campus.local');
  url.searchParams.set('schoolId', item.schoolId);
  return url.pathname + url.search + url.hash;
}

function checkedLabel(value: string | null): string | null {
  if (!value || !Number.isFinite(Date.parse(value))) return null;
  return new Intl.DateTimeFormat('zh-TW', {
    timeZone: 'Asia/Taipei', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false,
  }).format(new Date(value));
}

/** Refreshes only verified coursework arrangements; no claim about unconnected activities. */
export function AssistantFollowthrough(props: AssistantFollowthroughProps) {
  const [clock, setClock] = useState(() => Date.now());
  const [expanded, setExpanded] = useState(false);
  const now = clock;
  const attention = props.items.filter(followthroughNeedsAttention).sort((left, right) =>
    followthroughPriority(left) - followthroughPriority(right) || left.mutationId.localeCompare(right.mutationId));
  const visible = attention.slice(0, 3);
  const completed = props.items.filter(item => item.status === 'submitted' && item.source?.submitted === true).length;
  const following = props.items.filter(item => ['scheduled', 'in_progress'].includes(item.status)).length;
  const current = !props.loading && !props.error && !props.paused && fresh(props.checkedAt, now);
  const time = checkedLabel(props.checkedAt);

  useEffect(() => {
    const timer = window.setTimeout(() => setClock(Date.now()), 0);
    return () => window.clearTimeout(timer);
  }, [props.items, props.checkedAt, props.paused]);

  useEffect(() => {
    if (props.paused) return;
    const instant = Date.now();
    const deadlines = [props.checkedAt, ...props.items.map(item => item.checkedAt)]
      .flatMap(value => value && Number.isFinite(Date.parse(value)) ? [Date.parse(value) + CURRENT_FOR_MS + 1] : []);
    deadlines.push(...props.items.flatMap(item => item.source?.dueAt && Number.isFinite(Date.parse(item.source.dueAt))
      ? [Date.parse(item.source.dueAt)] : []));
    const next = Math.min(...deadlines.filter(value => value > instant));
    if (!Number.isFinite(next)) return;
    const timer = window.setTimeout(() => setClock(Date.now()), Math.min(next - instant, 2_147_483_647));
    return () => window.clearTimeout(timer);
  }, [props.items, props.checkedAt, props.paused, clock]);

  return <details className={styles.followthrough} open={expanded} onToggle={event => setExpanded(event.currentTarget.open)}>
    <summary className={styles.heading}>
      <span>持續留意</span>
      <span className={styles.count}>{props.paused ? '已暫停' : attention.length ? `${attention.length} 項待核對`
        : following ? `${following} 項安排` : completed ? `已核對繳交 ${completed} 項` : '課務安排'}</span>
    </summary>
    <div className={styles.content}>
      <div className={styles.toolbar}>
        <button type="button" onClick={props.onRefresh} disabled={props.loading || props.paused}>
          {props.loading ? '正在核對…' : '重新核對'}
        </button>
        <button type="button" onClick={() => props.onPause(!props.paused)}>
          {props.paused ? '繼續留意' : '暫停留意'}
        </button>
        {time && <time dateTime={props.checkedAt!}>上次核對 {time}</time>}
      </div>
      {props.error && <p className={styles.notice} role="alert">{props.error}</p>}
      {props.paused ? <p className={styles.notice} role="status">已暫停自動核對，原有安排仍保留。</p>
        : props.loading ? <p className={styles.notice} role="status">正在核對已安排的課務。</p>
          : !props.error && props.items.length > 0 && !current
            ? <p className={styles.notice} role="status">以下是上次核對結果，最新狀態尚未確認。</p> : null}
      {visible.length > 0 && <ul className={styles.items}>
        {visible.map(item => {
          const href = sourceHref(item);
          const calendarHref = '/calendar?schoolId=' + encodeURIComponent(item.schoolId) +
            '&eventId=' + encodeURIComponent(item.mutationId);
          const title = item.source?.title ?? item.event.title;
          const observation = fresh(item.checkedAt, now) && !props.paused
            ? statusText(item) : '上次觀察：' + statusText(item);
          return <li key={item.mutationId} className={styles.item} data-status={item.status}>
            <div className={styles.itemHeading}>
              <strong>{title}</strong>
              {item.source?.courseName && <span>{item.source.courseName}</span>}
            </div>
            <p>{observation}</p>
            <div className={styles.actions}>
              {href && <AssistantReplyLink href={href} aria-label={`查看${item.task?.kind === 'quiz' ? '測驗' : '作業'}：${title}`}>
                {item.task?.kind === 'quiz' ? '查看測驗' : '查看作業'}
              </AssistantReplyLink>}
              <AssistantReplyLink href={calendarHref} aria-label={`查看原安排：${title}`}>
                {item.calendar === 'matching' ? '查看原安排' : '查看行事曆'}
              </AssistantReplyLink>
            </div>
          </li>;
        })}
      </ul>}
      {attention.length > visible.length && <p className={styles.notice}>另有 {attention.length - visible.length} 項待核對。</p>}
      {completed > 0 && attention.length > 0 && <p className={styles.notice}>已核對繳交 {completed} 項。</p>}
      {!attention.length && !props.loading && !props.error && !props.paused && <p className={styles.notice}>
        {following ? `已保留 ${following} 項課務安排。`
          : completed ? '已核對的項目有繳交紀錄。' : '尚未保留課務安排。'}
      </p>}
    </div>
  </details>;
}
