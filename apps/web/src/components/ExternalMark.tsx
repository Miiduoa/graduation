import styles from './InlineMark.module.css';

/**
 * Ends a link or button that leaves this site. The arrow is for the eye; a screen
 * reader hears that a new tab opens instead, so the label itself carries no glyph.
 * Pass `newTab={false}` where the press only leads towards another site.
 */
export function ExternalMark({ newTab = true }: { newTab?: boolean }) {
  return (
    <>
      <svg
        className={`${styles.mark} ${styles.trailing}`}
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.2"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
        focusable="false"
      >
        <path d="M6 18 18 6M9 6h9v9" />
      </svg>
      {newTab ? <span className={styles.spoken}>（另開分頁）</span> : null}
    </>
  );
}
