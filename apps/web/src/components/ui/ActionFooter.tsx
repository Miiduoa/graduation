import type { ReactNode } from 'react';
import styles from './Kit.module.css';

export type ActionFooterProps = {
  /** One Primary, or Secondary + Primary (Button size="action"). Put Primary last. */
  children: ReactNode;
  /** Accessible name of the action region, e.g. 「繳交動作」. */
  label?: string;
  className?: string;
};

/**
 * Bottom action bar: sticky to the bottom of the detail column (84px, surface, top border).
 * On narrow screens it stacks full width above the mobile nav.
 */
export function ActionFooter({ children, label, className }: ActionFooterProps) {
  return (
    <div
      role={label ? 'region' : undefined}
      aria-label={label}
      className={[styles.footer, className].filter(Boolean).join(' ')}
      data-testid="action-footer"
    >
      {children}
    </div>
  );
}
