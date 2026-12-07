'use client';

import {
  formatClock,
  isDueWithinHours,
  isSameTaipeiDay,
  isTodoOverdue,
  sortTodayClasses,
  type TodayClass,
  type TodayTodo,
} from '@campus/shared/src/pickNextAction';
import { useOptionalAssistantWorkspace } from '@/components/AssistantWorkspaceContext';
import styles from './TodayBrief.module.css';

export const TODAY_BRIEF_PROMPT = '今天先做什麼？';

export type TodayBriefFacts = {
  remainingClasses: number;
  nextClassAt: number | null;
  ongoing: boolean;
  dueSoon: number;
  overdue: number;
};

/** Counts only. Each class and task is shown once on the page below, so the
 * brief never repeats a title; it reads nothing new and never guesses. */
export function todayBriefFacts(classes: readonly TodayClass[], todos: readonly TodayTodo[], now: Date): TodayBriefFacts {
  const nowMs = now.getTime();
  const remaining = sortTodayClasses(classes, now).filter((item) => item.endAt > nowMs && isSameTaipeiDay(item.startAt, nowMs));
  return {
    remainingClasses: remaining.length,
    nextClassAt: remaining[0]?.startAt ?? null,
    ongoing: !!remaining[0] && remaining[0].startAt <= nowMs,
    dueSoon: todos.filter((todo) => isDueWithinHours(todo, now, 24)).length,
    overdue: todos.filter((todo) => isTodoOverdue(todo, now)).length,
  };
}

export function todayBriefSentence(facts: TodayBriefFacts): string {
  const parts: string[] = [];
  if (facts.remainingClasses)
    parts.push(facts.ongoing
      ? `正在上課，今天還有 ${facts.remainingClasses} 堂`
      : `今天還有 ${facts.remainingClasses} 堂課，下一堂 ${formatClock(facts.nextClassAt!)} 開始`);
  if (facts.dueSoon) parts.push(`${facts.dueSoon} 項 24 小時內截止`);
  if (facts.overdue) parts.push(`${facts.overdue} 項已逾期`);
  return parts.join('，');
}

export function TodayBrief({ classes, todos, now }: { classes: readonly TodayClass[]; todos: readonly TodayTodo[]; now: Date }) {
  const workspace = useOptionalAssistantWorkspace();
  const facts = todayBriefFacts(classes, todos, now);
  const sentence = todayBriefSentence(facts);
  if (!sentence) return null;
  const busy = facts.dueSoon + facts.overdue > 0 || facts.remainingClasses > 1;
  return (
    <section className={styles.brief} aria-label="今日簡報">
      <p className={styles.sentence} data-tone={facts.overdue ? 'alert' : undefined}>
        <span className={styles.dot} aria-hidden="true" />
        {sentence}。
      </p>
      {busy && workspace && !workspace.paused && !workspace.draft.trim() ? (
        <button type="button" className={styles.ask} onClick={() => workspace.setDraft(TODAY_BRIEF_PROMPT)}>
          問 nuni：{TODAY_BRIEF_PROMPT}
        </button>
      ) : null}
    </section>
  );
}
