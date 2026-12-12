'use client';

import Link from 'next/link';
import type { ReactNode } from 'react';
import { CampusIcon, type CampusIconName } from '@/components/CampusIcon';
import styles from './Workbench.module.css';

export type WorkbenchNavItem = {
  key: string;
  label: string;
  icon: CampusIconName;
  href: string;
};

export type WorkbenchProps = {
  /** Current workspace (校方空間, 住宿職員…), shown as the soft pill at the top. */
  workspace: string;
  /** Accessible name of the workspace navigation. */
  navLabel: string;
  items: readonly WorkbenchNavItem[];
  /** Key of the current page; `null` when no item matches. */
  current: string | null;
  /** Toolbar content: school name on the left, an optional control on the right. */
  toolbar?: ReactNode;
  settingsHref?: string;
  /** 回到個人空間 */
  personalHref?: string;
  children: ReactNode;
};

/**
 * Workbench page (Figma D08–D15): toolbar, then the page content. From 1024px the
 * site shell's rail lists the workspace links (lib/desktopWorkspaces), so the
 * in-page workspace column is shown only on narrower windows, where the rail is not.
 */
export function Workbench({
  workspace,
  navLabel,
  items,
  current,
  toolbar,
  settingsHref,
  personalHref = '/',
  children,
}: WorkbenchProps) {
  return (
    <div className={styles.workbench} data-workbench={workspace}>
      <aside className={styles.side}>
        <p className={styles.workspaceLabel}>{workspace}</p>
        <nav className={styles.nav} aria-label={navLabel}>
          {items.map((item) => (
            <Link
              key={item.key}
              href={item.href}
              className={styles.navItem}
              aria-current={item.key === current ? 'page' : undefined}
            >
              <CampusIcon name={item.icon} size={20} />
              <span>{item.label}</span>
            </Link>
          ))}
        </nav>
        <div className={styles.spacer} />
        <div className={styles.bottom}>
          {settingsHref ? (
            <Link
              href={settingsHref}
              className={styles.navItem}
              aria-current={current === 'settings' ? 'page' : undefined}
            >
              <CampusIcon name="settings" size={20} />
              <span>設定</span>
            </Link>
          ) : null}
          <Link href={personalHref} className={styles.navItem}>
            <CampusIcon name="profile" size={20} />
            <span>回到個人空間</span>
          </Link>
        </div>
      </aside>
      <div className={styles.main}>
        {toolbar ? <div className={styles.toolbar}>{toolbar}</div> : null}
        {children}
      </div>
    </div>
  );
}

/** Two-column body: 760 / 372 on desktop, one column below 1080px. */
export function WorkbenchColumns({ main, side }: { main: ReactNode; side?: ReactNode }) {
  return (
    <div className={styles.columns}>
      <div className={styles.column}>{main}</div>
      {side ? <div className={styles.column}>{side}</div> : null}
    </div>
  );
}

/** White card, radius 20, padding 24, labelled by its heading. */
export function WorkbenchCard({
  labelledBy,
  label,
  children,
}: {
  labelledBy?: string;
  label?: string;
  children: ReactNode;
}) {
  return (
    <section className={styles.card} aria-labelledby={labelledBy} aria-label={label}>
      {children}
    </section>
  );
}

export const workbenchStyles = styles;
