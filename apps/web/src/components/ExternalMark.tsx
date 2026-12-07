import styles from './InlineMark.module.css';

/**
 * Ends a link or button that leaves this site. The arrow is for the eye. When the press
 * opens a new tab, the drawing carries the label（另開分頁） itself, so a screen reader
 * hears that instead of the arrow. The label sits on the drawing rather than in a hidden
 * span beside it, so the name of the link reads straight through it. In a flex or grid box,
 * wrap the label and this mark in one `<span>`; the box would otherwise read them as two parts.
 * Pass `newTab={false}` where the press only leads towards another site.
 */
export function ExternalMark({ newTab = true }: { newTab?: boolean }) {
  return (
    <svg
      className={`${styles.mark} ${styles.trailing}`}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.2"
      strokeLinecap="round"
      strokeLinejoin="round"
      role={newTab ? 'img' : undefined}
      aria-label={newTab ? '（另開分頁）' : undefined}
      aria-hidden={newTab ? undefined : 'true'}
      focusable="false"
    >
      <path d="M6 18 18 6M9 6h9v9" />
    </svg>
  );
}
