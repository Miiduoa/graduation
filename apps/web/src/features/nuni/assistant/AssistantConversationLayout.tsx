import { useEffect, useId, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import Link from 'next/link';
import type { AssistantConversationNavigation } from './conversationNavigation';
import { cardStatus, taskRecords } from './taskHistory';
import type { V2ActionStates, V2Turn } from './types';
import { assistantTaskNavigation, ASSISTANT_TASK_STATUS_LABELS, type AssistantTaskNavigationItem } from './taskPresentation';
import styles from './AssistantConversationLayout.module.css';

const wideLayoutQuery = '(min-width: 900px)';
function subscribeLayout(listener: () => void) {
  if (typeof window.matchMedia !== 'function') return () => {};
  const media = window.matchMedia(wideLayoutQuery);
  if (typeof media.addEventListener === 'function') {
    media.addEventListener('change', listener);
    return () => media.removeEventListener?.('change', listener);
  }
  media.addListener?.(listener);
  return () => media.removeListener?.(listener);
}
const readWideLayout = () =>
  typeof window.matchMedia !== 'function' || window.matchMedia(wideLayoutQuery).matches;
const serverWideLayout = () => false;

/** The side panels only navigate. All confirmation and write handlers stay in the original thread. */
export function AssistantConversationLayout({
  children,
  navigation,
  turns,
  states,
  enabled = true,
}: {
  children: ReactNode;
  navigation?: AssistantConversationNavigation;
  turns: V2Turn[];
  states: V2ActionStates;
  enabled?: boolean;
}) {
  const id = useId();
  const root = useRef<HTMLDivElement>(null);
  const [selection, setSelection] = useState<{ key: string; turn: V2Turn; scopeId?: string } | null>(null);
  const wideLayout = useSyncExternalStore(subscribeLayout, readWideLayout, serverWideLayout);
  const scope = navigation?.taskScope;
  const [selectedFilter, setFilter] = useState<'全部' | '處理中' | '已完成'>('全部');
  const filter = scope ? selectedFilter : '全部';
  const current = enabled ? assistantTaskNavigation(turns, states, scope?.schoolId).map((item) => {
    const target = item.target;
    if (target.kind !== 'card') return item;
    const card = turns[target.turnIndex].reply.cards[target.cardIndex];
    if (card.tool !== 'propose_assignment_submission') return item;
    const state = Object.prototype.hasOwnProperty.call(states, card.mutationId) ? states[card.mutationId] : undefined;
    const status = cardStatus(card, state, scope);
    return { ...item, label: status.label, status: status.completed ? 'completed' as const : item.status };
  }) : [];
  const currentVisible = current.filter(
    (item) => filter === '全部' || (filter === '已完成') === (item.status === 'completed'),
  );
  const details = enabled && scope
    ? scope.previous.slice().reverse().flatMap((item) => taskRecords(item.id, item.turns, item.states, scope))
    : [];
  const visible = details.filter(
    (item) => filter === '全部' || (filter === '已完成') === item.completed,
  );
  const initialTurn = useRef(navigation?.initialTurn);
  useEffect(() => {
    const index = initialTurn.current;
    if (index === undefined) return;
    initialTurn.current = undefined;
    const turn = root.current?.querySelector<HTMLElement>(`[data-assistant-turn-index="${index}"]`);
    if (!turn) return;
    turn.scrollIntoView?.({ block: 'center', behavior: 'auto' });
    turn.focus({ preventScroll: true });
  }, []);
  function showItem(item: AssistantTaskNavigationItem) {
    const { target } = item;
    const turn = root.current?.querySelector<HTMLElement>(`[data-assistant-turn-index="${target.turnIndex}"]`);
    const node = turn?.querySelector<HTMLElement>(target.kind === 'card'
      ? `[data-assistant-card-index="${target.cardIndex}"]`
      : `[data-assistant-task-step-index="${target.stepIndex}"]`);
    if (!node) return;
    setSelection({ key: item.key, turn: turns[target.turnIndex], scopeId: navigation?.activeId });
    node.focus({ preventScroll: true });
    const scroller = root.current?.closest<HTMLElement>('[data-assistant-scroll-root]');
    if (scroller?.contains(node)) {
      const top = scroller.scrollTop + node.getBoundingClientRect().top - scroller.getBoundingClientRect().top - scroller.clientTop - 16;
      scroller.scrollTop = Math.max(0, Math.min(top, scroller.scrollHeight - scroller.clientHeight));
    } else {
      node.scrollIntoView({ block: 'nearest', behavior: 'auto' });
    }
  }
  function itemButton(item: AssistantTaskNavigationItem & { label?: string }) {
    const label = item.label ?? ASSISTANT_TASK_STATUS_LABELS[item.status];
    const selected = selection?.key === item.key && selection.turn === turns[item.target.turnIndex]
      && selection.scopeId === navigation?.activeId;
    return <button type="button" onClick={() => showItem(item)} aria-current={selected ? 'true' : undefined}
      aria-label={`${item.title}，${label}`}>
      <strong>{item.title}</strong>
      <span className={styles.actionState} data-state={item.status}>{label}</span>
    </button>;
  }
  return (
    <div
      ref={root}
      className={enabled ? styles.workspace : styles.compact}
      data-assistant-conversation-layout={enabled || undefined}
    >
      {enabled && navigation && (
        <details className={styles.history} open={wideLayout || undefined}>
          <summary>對話紀錄</summary>
          <div className={styles.historyBody}>
            <button
              type="button"
              className={styles.newConversation}
              onClick={navigation.onCreate}
              disabled={!!navigation.blockedReason}
              aria-describedby={navigation.blockedReason ? `${id}-blocked` : undefined}
            >
              <span aria-hidden="true">＋</span> 新對話
            </button>
            {navigation.blockedReason && (
              <p id={`${id}-blocked`} className={styles.blocked} role="status">
                {navigation.blockedReason}
              </p>
            )}
            <nav aria-label="助理對話紀錄">
              {navigation.items.map((item) => (
                <button
                  type="button"
                  key={item.id}
                  onClick={() => navigation.onSelect(item.id)}
                  aria-current={item.id === navigation.activeId ? 'true' : undefined}
                  disabled={!!navigation.blockedReason && item.id !== navigation.activeId}
                  title={item.title}
                >
                  {item.title}
                </button>
              ))}
            </nav>
            {/* Operations this browser kept that still need checking: one place
                with the conversations, not a second entrance inside the chat. */}
            <Link className={styles.taskLog} href="/ai-assistant/tasks">
              最近的任務
            </Link>
          </div>
        </details>
      )}
      <div key="conversation" className={enabled ? styles.conversation : styles.compact}>
        {children}
      </div>
      {enabled && (details.length > 0 || current.length > 0) && (
        <details className={styles.details} open={wideLayout || undefined}>
          <summary>{scope ? '任務紀錄' : '本次任務'}</summary>
          {scope && (
            <div className={styles.filters} role="group" aria-label="任務狀態">
              {(['全部', '處理中', '已完成'] as const).map((label) => (
                <button
                  key={label}
                  type="button"
                  aria-pressed={filter === label}
                  onClick={() => setFilter(label)}
                >
                  {label}
                </button>
              ))}
            </div>
          )}
          {!visible.length && !currentVisible.length && (
            <p className={styles.blocked} role="status">
              目前沒有符合的任務
            </p>
          )}
          {currentVisible.length > 0 && (
            <nav aria-label="本次任務">
              <ul>
                {currentVisible.map((item) => (
                  <li key={item.key}>
                    {itemButton(item)}
                    {item.cards && <ul className={styles.cardSteps}>
                      {item.cards.map((card) => <li key={card.key}>{itemButton(card)}</li>)}
                    </ul>}
                  </li>
                ))}
              </ul>
            </nav>
          )}
          {visible.length > 0 && <ul>
            {visible.map(({ title, label, completed, turnIndex, conversationId }, index) => (
              <li key={`${conversationId}:${turnIndex}:${index}`}>
                <button
                  type="button"
                  disabled={Boolean(navigation?.blockedReason)}
                  aria-describedby={
                    navigation?.blockedReason
                      ? `${id}-blocked`
                      : undefined
                  }
                  onClick={() => navigation?.onSelect(conversationId, turnIndex)}
                >
                  <strong>{title}</strong>
                  <span
                    className={styles.actionState}
                    data-state={completed ? 'completed' : 'pending'}
                  >
                    {label}
                  </span>
                </button>
              </li>
            ))}
          </ul>}
        </details>
      )}
    </div>
  );
}
