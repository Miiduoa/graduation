import styles from './ExternalMark.module.css';

/** What a screen reader hears at the end of a link that opens in a new tab. */
export const NEW_TAB_LABEL = '（另開分頁）';

/**
 * Ends a link or button that leaves nuni.
 *
 * The ↗ is for the eye. When the press opens a new tab, the glyph itself carries the
 * label（另開分頁）, so a screen reader hears that instead of an arrow, and the link's
 * name reads straight through it: 「官方網站（另開分頁）」.
 *
 * - `glyph={false}`: the link shows no ↗ of its own (a card, a photo, a row that already
 *   says where it goes); only the hidden label is added.
 * - `newTab={false}`: the press only leads towards another site in this tab; the ↗ is
 *   shown and nothing is announced.
 *
 * A link named by `aria-label` ignores its contents: end that label with NEW_TAB_LABEL
 * instead. Where the visible text already says 另開分頁, add nothing.
 */
export function ExternalMark({ newTab = true, glyph = true }: { newTab?: boolean; glyph?: boolean }) {
  // An empty inline image carries the label: nothing is drawn, and unlike a clipped,
  // absolutely positioned label, browsers join it to the link text without a space.
  if (!glyph) return newTab ? <span role="img" aria-label={NEW_TAB_LABEL} /> : null;
  return newTab ? (
    <span role="img" aria-label={NEW_TAB_LABEL} className={styles.glyph}>
      {' '}↗
    </span>
  ) : (
    <span aria-hidden="true" className={styles.glyph}>
      {' '}↗
    </span>
  );
}
