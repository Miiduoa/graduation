import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { useSwipeReveal } from './useAssistantGestures';
import styles from './AssistantGestures.module.css';

/** The start of a follow-up question that quotes the beginning of a reply. */
export function followUpDraft(answer: string): string {
  const gist = answer.replace(/\s+/g, ' ').trim().slice(0, 20);
  return gist ? `關於「${gist}」，` : '關於上一則回覆，';
}

function DotsIcon() {
  return (
    <svg
      viewBox="0 0 20 20"
      width="20"
      height="20"
      fill="currentColor"
      aria-hidden="true"
      focusable="false"
    >
      <circle cx="4.5" cy="10" r="1.6" />
      <circle cx="10" cy="10" r="1.6" />
      <circle cx="15.5" cy="10" r="1.6" />
    </svg>
  );
}

/**
 * The assistant's reply row. Swiping it (touch, or a trackpad's horizontal
 * scroll) slides the reply aside to show 複製 and 追問. The toggle button and
 * Escape do the same for keyboard and mouse.
 */
export function AssistantSwipeReply({
  className,
  text,
  followUpDisabled = false,
  onFollowUp,
  children,
}: {
  className: string;
  text: string;
  followUpDisabled?: boolean;
  onFollowUp: () => void;
  children: ReactNode;
}) {
  const trayId = useId();
  const enabled = text.trim().length > 0;
  const swipe = useSwipeReveal<HTMLDivElement>({ enabled });
  const toggle = useRef<HTMLButtonElement>(null);
  const resetTimer = useRef(0);
  const [copy, setCopy] = useState<'idle' | 'done' | 'failed'>('idle');
  useEffect(() => () => window.clearTimeout(resetTimer.current), []);

  if (!enabled)
    return (
      <div className={className} data-turn-reply="">
        {children}
      </div>
    );

  const copyText = async () => {
    let next: 'done' | 'failed' = 'done';
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      next = 'failed';
    }
    setCopy(next);
    window.clearTimeout(resetTimer.current);
    resetTimer.current = window.setTimeout(() => setCopy('idle'), 1800);
  };

  return (
    <div
      {...swipe.bind}
      className={`${className} ${styles.swipeRow}`}
      data-turn-reply=""
      data-swipe-open={swipe.open || undefined}
      onKeyDown={(event: KeyboardEvent<HTMLDivElement>) => {
        if (event.key !== 'Escape' || !swipe.open) return;
        event.stopPropagation();
        toggle.current?.focus();
        swipe.close();
      }}
    >
      {children}
      <button
        ref={toggle}
        type="button"
        className={styles.swipeToggle}
        aria-expanded={swipe.open}
        aria-controls={trayId}
        aria-label={swipe.open ? '收起回覆動作' : '顯示回覆動作'}
        onClick={swipe.toggle}
      >
        <DotsIcon />
      </button>
      <div
        id={trayId}
        role="group"
        aria-label="回覆動作"
        className={styles.swipeTray}
        inert={!swipe.open}
        aria-hidden={!swipe.open || undefined}
      >
        <button type="button" className={styles.trayButton} onClick={copyText}>
          {copy === 'done' ? '已複製' : copy === 'failed' ? '複製失敗' : '複製'}
        </button>
        <button
          type="button"
          className={styles.trayButton}
          aria-label="針對這則回覆追問"
          disabled={followUpDisabled}
          onClick={() => {
            onFollowUp();
            swipe.close();
          }}
        >
          追問
        </button>
      </div>
      <span className={styles.srOnly} aria-live="polite">
        {copy === 'done' ? '已複製回覆' : copy === 'failed' ? '無法複製，請自行選取文字' : ''}
      </span>
    </div>
  );
}
