'use client';

import {
  useCallback,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
} from 'react';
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
 *
 * The selected pill is one measured element that slides between tabs instead of
 * each tab painting its own background, so the eye can follow where the
 * selection went. Until the first measurement lands (and if scripting never
 * runs) the selected tab paints its own background, so there is no flash of
 * unselected track.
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
  const trackRef = useRef<HTMLDivElement | null>(null);
  const [pill, setPill] = useState<{ left: number; width: number } | null>(null);
  const enabled = tabs.map((tab, index) => (tab.disabled ? -1 : index)).filter((i) => i >= 0);
  const selectedIndex = tabs.findIndex((tab) => tab.id === selected);

  const measure = useCallback(() => {
    const track = trackRef.current;
    const tab = refs.current[selectedIndex];
    if (!track || !tab) return;
    const left = tab.offsetLeft;
    const width = tab.offsetWidth;
    if (width === 0) return;
    setPill((current) =>
      current && current.left === left && current.width === width ? current : { left, width },
    );
  }, [selectedIndex]);

  useLayoutEffect(() => {
    measure();
    const track = trackRef.current;
    if (!track || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(track);
    return () => observer.disconnect();
  }, [measure, tabs]);

  function move(event: KeyboardEvent<HTMLDivElement>) {
    const position = enabled.indexOf(selectedIndex);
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
      ref={trackRef}
      role="tablist"
      aria-label={label}
      data-pill={pill ? 'measured' : undefined}
      className={[styles.tabs, className].filter(Boolean).join(' ')}
      onKeyDown={move}
    >
      {pill ? (
        <span
          aria-hidden="true"
          className={styles.tabPill}
          style={
            {
              '--tab-pill-left': `${pill.left}px`,
              '--tab-pill-width': `${pill.width}px`,
            } as CSSProperties
          }
        />
      ) : null}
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
