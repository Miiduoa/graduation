import Link from 'next/link';
import { Button } from '@/components/ui/Button';
import { formatTaipeiDateTime } from '@campus/shared/src/taipeiTime';
import { formatEventWhen } from './assistant/copy';
import { canConfirmAction, priorCalendarActionsVerified } from './assistant/execution';
import type { V2ActionState, V2ActionStates, V2Card } from './assistant/types';
import styles from './StudyWorkloadPlanner.module.css';

type Props = {
  cards: V2Card[];
  states: V2ActionStates;
  pending: boolean;
  confirmationDisabled: boolean;
  onConfirm(cards: V2Card[]): void;
  onCancel(index: number): void;
  onReconcile(card: V2Card): void;
  sourceLabels: string[];
  sourceLinks: Record<string, { href: string; label: string }>;
};

function stateText(state: V2ActionState): string {
  if (state.status === 'executing') return '正在儲存並核對…';
  if (state.status === 'checking') return '正在讀回核對…';
  if (state.status === 'cancelled') return '已取消未執行的安排';
  if (state.status === 'superseded') return '這份安排已由新的安排取代';
  return 'message' in state ? state.message : '原操作的結果尚待核對';
}

/** Calendar-only review: every button shares the same source and tracking validity gate. */
export function StudyWorkloadCards(props: Props) {
  const { cards, states, pending, confirmationDisabled, onConfirm, onCancel, onReconcile } = props;
  if (!cards.length) return null;
  const supported = cards.every((card) => card.tool === 'propose_personal_event');
  if (!supported)
    return (
      <p role="alert" className={styles.error}>
        這份安排的操作類型無法核對，請重新讀取。
      </p>
    );
  const open = cards.filter((card) => canConfirmAction(states[card.mutationId]));
  const uncertain = cards.some((card) =>
    ['unknown', 'executing', 'checking'].includes(states[card.mutationId]?.status),
  );
  return (
    <section className={styles.planCard} aria-label="個人行程">
      <h4>個人行程</h4>
      {!!props.sourceLabels.length && (
        <dl className={styles.values}>
          <div>
            <dt>資料來源</dt>
            <dd>{props.sourceLabels.join(' ＋ ')}</dd>
          </div>
        </dl>
      )}
      {cards.map((card, index) => {
        const state = states[card.mutationId];
        const verified = state?.status === 'verified' ? state : null;
        const link = props.sourceLinks[card.mutationId];
        const needsReadback =
          !!state &&
          ['unknown', 'absent', 'conflict', 'historical', 'verified'].includes(state.status);
        const confirmationReady = priorCalendarActionsVerified(cards, index, states);
        return (
          <article key={card.mutationId} className={styles.eventCard} aria-label="行程確認卡">
            <h5>{String(card.args.title || '準備課務')}</h5>
            <p className={styles.eventTime}>{formatEventWhen(card.args)}</p>
            {link && (
              <Link href={link.href} className={styles.sourceLink}>
                {link.label}
              </Link>
            )}
            {verified ? (
              <div className={styles.receipt} aria-label="行程執行回執">
                <p role="status">已核對並加入個人行事曆</p>
                <time dateTime={verified.receipt.verifiedAt}>
                  核對時間：{formatTaipeiDateTime(verified.receipt.verifiedAt, { seconds: true })}
                </time>
                {verified.local !== 'ready' && (
                  <p role="alert" className={styles.error}>
                    {verified.localMessage || '此裝置的行程尚待更新。'}
                  </p>
                )}
                {verified.verificationWarning && (
                  <p role="alert" className={styles.error}>
                    {verified.verificationWarning}
                  </p>
                )}
                <Link
                  href={`/calendar?schoolId=${encodeURIComponent(card.schoolId)}&eventId=${encodeURIComponent(verified.receipt.record.id)}`}
                >
                  開啟這筆行程
                </Link>
              </div>
            ) : state ? (
              <p role="status" className={styles.status}>
                {stateText(state)}
              </p>
            ) : null}
            {needsReadback && (
              <Button
                type="button"
                variant="outline"
                disabled={pending}
                onClick={() => onReconcile(card)}
              >
                {verified?.local === 'unavailable' ? '重新核對並更新此裝置' : '重新核對結果'}
              </Button>
            )}
            {canConfirmAction(state) && (
              <div className={styles.actions}>
                <Button
                  type="button"
                  variant="primary"
                  disabled={pending || confirmationDisabled || !confirmationReady}
                  onClick={() => onConfirm([card])}
                >
                  {state ? '重試原確認' : '確認'}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  disabled={pending || uncertain}
                  onClick={() => onCancel(index)}
                >
                  取消
                </Button>
              </div>
            )}
          </article>
        );
      })}
      {open.length > 1 && (
        <Button
          type="button"
          variant="primary"
          fullWidth
          disabled={
            pending ||
            confirmationDisabled ||
            !priorCalendarActionsVerified(cards, cards.indexOf(open[0]), states)
          }
          onClick={() => onConfirm(open)}
        >
          依序確認 {open.length} 筆個人行程
        </Button>
      )}
      {open.length > 1 && (
        <Button
          type="button"
          variant="outline"
          fullWidth
          disabled={pending || uncertain}
          onClick={() => onCancel(cards.indexOf(open[0]))}
        >
          取消剩餘安排
        </Button>
      )}
    </section>
  );
}
