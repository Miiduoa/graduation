import { useEffect, useId, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import type { AssistantConversationNavigation } from './conversationNavigation';
import { taskRecords } from './taskHistory';
import type { V2ActionStates, V2Turn } from './types';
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
  const wideLayout = useSyncExternalStore(subscribeLayout, readWideLayout, serverWideLayout);
  const scope = navigation?.taskScope;
  const active = navigation?.activeId ?? '';
  const [filter, setFilter] = useState<'全部' | '處理中' | '已完成'>('全部');
  const details = enabled
    ? [
        ...taskRecords(active, turns, states, scope),
        ...(scope?.previous ?? [])
          .slice()
          .reverse()
          .flatMap((item) => taskRecords(item.id, item.turns, item.states, scope)),
      ]
    : [];
  const visible = details.filter(
    (item) => filter === '全部' || (filter === '已完成') === item.completed,
  );
  const initialTurn = useRef(navigation?.initialTurn);
  useEffect(() => {
    if (initialTurn.current !== undefined) {
      showTurn(initialTurn.current);
      initialTurn.current = undefined;
    }
  }, []);
  function showTurn(index: number) {
    const turn = root.current?.querySelector<HTMLElement>(`[data-assistant-turn-index="${index}"]`);
    if (!turn) return;
    turn.scrollIntoView({ block: 'center', behavior: 'auto' });
    turn.focus({ preventScroll: true });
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
          </div>
        </details>
      )}
      <div key="conversation" className={enabled ? styles.conversation : styles.compact}>
        {children}
      </div>
      {enabled && details.length > 0 && (
        <details className={styles.details} open={wideLayout || undefined}>
          <summary>任務紀錄</summary>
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
          {!visible.length && (
            <p className={styles.blocked} role="status">
              目前沒有符合的任務
            </p>
          )}
          <ul>
            {visible.map(({ title, label, completed, turnIndex, conversationId }, index) => (
              <li key={`${conversationId}:${turnIndex}:${index}`}>
                <button
                  type="button"
                  disabled={conversationId !== active && Boolean(navigation?.blockedReason)}
                  aria-describedby={
                    conversationId !== active && navigation?.blockedReason
                      ? `${id}-blocked`
                      : undefined
                  }
                  onClick={() =>
                    conversationId === active
                      ? showTurn(turnIndex)
                      : navigation?.onSelect(conversationId, turnIndex)
                  }
                >
                  <strong>{title}</strong>
                  <span
                    className={styles.actionState}
                    data-state={completed ? 'verified' : 'pending'}
                  >
                    {label}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
