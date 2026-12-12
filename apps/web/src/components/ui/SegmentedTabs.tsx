'use client';

import { useRef, type KeyboardEvent } from 'react';
import styles from './Kit.module.css';

export type SegmentedTab<Id extends string> = {
  id: Id;
  label: string;
  /** Real count only (e.g. unread); announced with the label. */
  badge?: number;
  disabled?: boolean;
};

export type SegmentedTabsProps<Id extends string> = {
  tabs: readonly SegmentedTab<Id>[];
  selected: Id;
  onSelect: (id: Id) => void;
  /** Accessible name of the tab list. */
  label: string;
  /**
   * Prefix for tab / panel ids. When given, each tab gets `aria-controls="{idPrefix}-panel-{id}"`;
   * render the panel with `id={tabPanelId(idPrefix, id)}` and `aria-labelledby={tabId(idPrefix, id)}`.
   */
  idPrefix?: string;
  className?: string;
};

export const tabId = (prefix: string, id: string) => `${prefix}-tab-${id}`;
export const tabPanelId = (prefix: string, id: string) => `${prefix}-panel-${id}`;

/**
 * Segmented tabs (52px track, equal 44px tabs). `role=tablist`, roving tab index,
 * Arrow / Home / End keys move and select. URL sync is up to the caller (`onSelect`).
 */
export function SegmentedTabs<Id extends string>({
  tabs,
  selected,
  onSelect,
  label,
  idPrefix,
  className,
}: SegmentedTabsProps<Id>) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const enabled = tabs.map((tab, index) => (tab.disabled ? -1 : index)).filter((i) => i >= 0);

  function move(event: KeyboardEvent<HTMLDivElement>) {
    const current = tabs.findIndex((tab) => tab.id === selected);
    const position = enabled.indexOf(current);
    let next: number | undefined;
    if (event.key === 'ArrowRight') next = enabled[(position + 1) % enabled.length];
    else if (event.key === 'ArrowLeft')
      next = enabled[(position - 1 + enabled.length) % enabled.length];
    else if (event.key === 'Home') next = enabled[0];
    else if (event.key === 'End') next = enabled[enabled.length - 1];
    if (next === undefined) return;
    event.preventDefault();
    refs.current[next]?.focus();
    if (tabs[next].id !== selected) onSelect(tabs[next].id);
  }

  return (
    <div
      role="tablist"
      aria-label={label}
      className={[styles.tabs, className].filter(Boolean).join(' ')}
      onKeyDown={move}
    >
      {tabs.map((tab, index) => {
        const isSelected = tab.id === selected;
        return (
          <button
            key={tab.id}
            ref={(node) => {
              refs.current[index] = node;
            }}
            type="button"
            role="tab"
            id={idPrefix ? tabId(idPrefix, tab.id) : undefined}
            aria-controls={idPrefix ? tabPanelId(idPrefix, tab.id) : undefined}
            aria-selected={isSelected}
            tabIndex={isSelected ? 0 : -1}
            disabled={tab.disabled}
            className={styles.tab}
            onClick={() => {
              if (!isSelected) onSelect(tab.id);
            }}
          >
            {tab.label}
            {tab.badge ? (
              <span className={styles.tabBadge}>
                {tab.badge > 99 ? '99+' : tab.badge}
                <span className={styles.srOnly}> 項</span>
              </span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}
