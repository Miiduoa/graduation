import styles from './InlineMark.module.css';

/**
 * Starts a link that goes back one level: the row chevron, pointing left. Write a
 * space after it; in running text the space sets the gap, and a flex row drops it
 * and uses its own.
 */
export function BackMark() {
  return (
    <svg
      className={`${styles.mark} ${styles.back}`}
      viewBox="4 0 16 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <path d="m15 5-7 7 7 7" />
    </svg>
  );
}
