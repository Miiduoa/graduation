'use client';

import { AssistantReplyLink } from '@/components/AssistantReplyLink';
import type { V2Turn } from './types';
import replyStyles from './AssistantReply.module.css';
import styles from './AssistantPerceptionReply.module.css';

/**
 * What accompanies an answer the assistant gave from this device: where to go,
 * what it just wrote down (with a way to take that back), where the answer came
 * from, and what to ask next. All of it stays on the device.
 */
export function AssistantPerceptionReply({
  perception,
  disabled = false,
  onSuggest,
  onUndo,
}: {
  perception: NonNullable<V2Turn['perception']>;
  disabled?: boolean;
  /** Offered on the latest turn only, so old answers do not pile up buttons. */
  onSuggest?: (phrase: string) => void;
  onUndo?: () => void;
}) {
  const { links, saved, basis, suggestions } = perception;
  if (!links.length && !saved.length && !basis && !perception.undone && !(onSuggest && suggestions.length)) return null;
  return (
    <div className={styles.extras}>
      {links.length > 0 && (
        <ul className={styles.links}>
          {links.map((link) => (
            <li key={link.href + ':' + link.label}>
              <AssistantReplyLink href={link.href}>{link.label}</AssistantReplyLink>
            </li>
          ))}
        </ul>
      )}
      {saved.length > 0 && (
        <p className={styles.saved}>
          <span>已記在這台裝置：{saved.map((memory) => memory.text).join('；')}</span>
          {onUndo && (
            <button
              type="button"
              className={styles.undo}
              disabled={disabled}
              // A conversation can hold several of these: each one names what it takes back.
              aria-label={`不要記這個：${saved.map((memory) => memory.text).join('、')}`}
              onClick={onUndo}
            >
              不要記這個
            </button>
          )}
        </p>
      )}
      {perception.undone && <p className={replyStyles.sim}>已取消，這件事不會被記住。</p>}
      {basis && <p className={replyStyles.sim}>{basis}</p>}
      {onSuggest && suggestions.length > 0 && (
        <div className={replyStyles.chips} role="group" aria-label="接著問">
          {suggestions.map((phrase) => (
            <button key={phrase} type="button" className={replyStyles.chip} disabled={disabled} onClick={() => onSuggest(phrase)}>
              {phrase}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
