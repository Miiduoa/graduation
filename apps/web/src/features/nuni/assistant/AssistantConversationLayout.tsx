import { useId, useRef, useSyncExternalStore, type ReactNode } from 'react';
import type { AssistantConversationNavigation } from './conversationNavigation';
import type { V2ActionState, V2ActionStates, V2Turn } from './types';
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
const readWideLayout = () => typeof window.matchMedia !== 'function' || window.matchMedia(wideLayoutQuery).matches;
const serverWideLayout = () => false;

function actionLabel(state: V2ActionState | undefined): string {
  if (!state) return '待確認';
  switch (state.status) {
    case 'executing': return '處理中';
    case 'checking': return '核對中';
    case 'unknown': return '結果待核對';
    case 'blocked': return '需要處理';
    case 'conflict': return '內容有變動';
    case 'absent': return '尚未完成';
    case 'cancelled': return '已取消';
    case 'superseded': return '已更新提議';
    case 'handoff': return '待接續';
    case 'verified': return '已核對';
    case 'submitted': return '已繳交';
    case 'historical': return '原操作已結束';
  }
}

/** The side panels only navigate. All confirmation and write handlers stay in the original thread. */
export function AssistantConversationLayout({
  children, navigation, turns, states, enabled = true,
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
  const details = turns.flatMap((turn, turnIndex) => turn.reply.cards.map((card) => ({ card, turnIndex })));
  function showTurn(index: number) {
    const turn = root.current?.querySelector<HTMLElement>(`[data-assistant-turn-index="${index}"]`);
    if (!turn) return;
    turn.scrollIntoView({ block: 'center', behavior: 'auto' });
    turn.focus({ preventScroll: true });
  }
  return (
    <div ref={root} className={enabled ? styles.workspace : styles.compact} data-assistant-conversation-layout={enabled || undefined}>
      {enabled && navigation && (
        <details className={styles.history} open={wideLayout || undefined}>
          <summary>對話紀錄</summary>
          <div className={styles.historyBody}>
            <button type="button" className={styles.newConversation} onClick={navigation.onCreate}
              disabled={!!navigation.blockedReason} aria-describedby={navigation.blockedReason ? `${id}-blocked` : undefined}>
              <span aria-hidden="true">＋</span> 新對話
            </button>
            {navigation.blockedReason && <p id={`${id}-blocked`} className={styles.blocked} role="status">{navigation.blockedReason}</p>}
            <nav aria-label="助理對話紀錄">
              {navigation.items.map((item) => (
                <button type="button" key={item.id} onClick={() => navigation.onSelect(item.id)}
                  aria-current={item.id === navigation.activeId ? 'true' : undefined}
                  disabled={!!navigation.blockedReason && item.id !== navigation.activeId}
                  title={item.title}>
                  {item.title}
                </button>
              ))}
            </nav>
          </div>
        </details>
      )}
      <div key="conversation" className={enabled ? styles.conversation : styles.compact}>{children}</div>
      {enabled && details.length > 0 && (
        <details className={styles.details} open={wideLayout || undefined}>
          <summary>本次操作</summary>
          <ul>
            {details.map(({ card, turnIndex }, index) => (
              <li key={`${card.mutationId}:${index}`}>
                <button type="button" onClick={() => showTurn(turnIndex)}>
                  <strong>{typeof card.args.title === 'string' ? card.args.title : card.destination}</strong>
                  <span className={styles.actionState} data-state={states[card.mutationId]?.status ?? 'proposed'}>{actionLabel(states[card.mutationId])}</span>
                </button>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
