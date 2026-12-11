'use client';

import { useEffect, useRef, useState } from 'react';
import { AssistantReplyLink } from '@/components/AssistantReplyLink';
import { useOptionalAgentPerception } from './AgentPerceptionContext';
import styles from './AgentNudge.module.css';

/** Long enough to read two lines; the item stays in the list after the note goes away. */
const SHOW_MS = 20_000;

/**
 * The assistant speaking first: a small note for the one thing that just came
 * up. It never takes focus, goes away on its own, and closing it does not
 * dismiss the item itself.
 */
export function AgentNudge({ suppressed, onOpen }: { suppressed: boolean; onOpen: () => void }) {
  const perception = useOptionalAgentPerception();
  const nudge = perception && !suppressed ? perception.nudge : null;
  const dismissNudge = perception?.dismissNudge;
  const [held, setHeld] = useState(false);
  const latest = useRef(dismissNudge);
  useEffect(() => {
    latest.current = dismissNudge;
  }, [dismissNudge]);
  const key = nudge ? `${nudge.id}:${nudge.stage}` : '';
  // A note removed while the pointer or focus was inside never gets its leave/blur
  // event, so the hold must end with the note; otherwise the next one would never go away.
  if (!key && held) setHeld(false);
  /**
   * Focus inside the note, and where it came from. When the note goes away under the user's focus
   * (知道了, the close button, another tab handling the item), focus goes back there instead of being
   * dropped on the page body. The note itself never takes focus.
   */
  const inside = useRef(false);
  const cameFrom = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (key || !inside.current) return;
    inside.current = false;
    const target = cameFrom.current;
    cameFrom.current = null;
    const focused = document.activeElement;
    if ((!focused || focused === document.body) && target?.isConnected) target.focus();
  }, [key]);
  useEffect(() => {
    if (!key || held) return;
    const timer = setTimeout(() => latest.current?.(), SHOW_MS);
    return () => clearTimeout(timer);
  }, [key, held]);

  if (!perception) return null;
  return (
    // A plain live region (no status role): it is always mounted, and a second "status" would shadow a page's own.
    <div className={styles.region} aria-live="polite" aria-atomic="true">
      {nudge && (
        <div
          className={styles.nudge}
          data-level={nudge.level}
          onPointerEnter={() => setHeld(true)}
          onPointerLeave={() => setHeld(false)}
          onFocus={(event) => {
            if (!inside.current) {
              const from = event.relatedTarget;
              cameFrom.current = from instanceof HTMLElement && !event.currentTarget.contains(from) ? from : null;
            }
            inside.current = true;
            setHeld(true);
          }}
          onBlur={(event) => {
            const to = event.relatedTarget;
            if (!(to instanceof Node && event.currentTarget.contains(to))) {
              inside.current = false;
              cameFrom.current = null;
            }
            setHeld(false);
          }}
        >
          <p className={styles.eyebrow}>nuni 注意到</p>
          <p className={styles.title}>{nudge.title}</p>
          {nudge.body && <p className={styles.body}>{nudge.body}</p>}
          <div className={styles.actions}>
            <button
              type="button"
              onClick={() => {
                perception.dismissNudge();
                onOpen();
              }}
            >
              看看
            </button>
            {nudge.href && (
              <AssistantReplyLink
                href={nudge.href}
                onClick={() => {
                  perception.open(nudge.id);
                  perception.dismissNudge();
                }}
              >
                開啟
              </AssistantReplyLink>
            )}
            <button type="button" onClick={() => perception.act({ type: 'dismiss', id: nudge.id })}>
              知道了
            </button>
          </div>
          <button type="button" className={styles.close} aria-label="關閉這則提醒" onClick={() => perception.dismissNudge()}>
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
              <path d="M6 6l12 12M18 6L6 18" strokeLinecap="round" />
            </svg>
          </button>
        </div>
      )}
    </div>
  );
}
