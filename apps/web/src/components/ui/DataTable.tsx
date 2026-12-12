'use client';

import type { KeyboardEvent, ReactNode } from 'react';
import { StatusView } from './StatusView';
import styles from './Kit.module.css';

export type DataTableColumn<Row> = {
  key: string;
  header: string;
  /** Cell content: text, a StatusPill or an action Button. */
  render: (row: Row) => ReactNode;
  align?: 'start' | 'end';
  /** CSS width, e.g. '180px' for an action cell. */
  width?: string;
  /** Row header cell (the row's name) for screen readers. */
  rowHeader?: boolean;
};

export type DataTableState =
  | { kind: 'ready' }
  | { kind: 'loading'; label?: string }
  | { kind: 'error'; title?: string; onRetry: () => void }
  | { kind: 'empty'; title: string };

export type DataTableProps<Row> = {
  /** Accessible table name (visually hidden caption). */
  caption: string;
  columns: readonly DataTableColumn<Row>[];
  rows: readonly Row[];
  getRowKey: (row: Row) => string;
  /** Row click / Enter opens the row's detail. Cells with their own buttons still work. */
  onRowClick?: (row: Row) => void;
  /** Key of the selected row (detail pane open). */
  selectedKey?: string;
  /** loading / error / empty are distinct; `ready` shows the rows. */
  state?: DataTableState;
  /** Footer under the table (e.g. 「載入更多」 button). */
  footer?: ReactNode;
  className?: string;
};

/** Desktop data table: 44px soft header, 64px rows, dividers, pill/action cells. */
export function DataTable<Row>({
  caption,
  columns,
  rows,
  getRowKey,
  onRowClick,
  selectedKey,
  state = { kind: 'ready' },
  footer,
  className,
}: DataTableProps<Row>) {
  const stateCell =
    state.kind === 'loading' ? (
      <StatusView kind="loading" size="compact" title={state.label} />
    ) : state.kind === 'error' ? (
      <StatusView kind="error" size="compact" title={state.title} onRetry={state.onRetry} />
    ) : state.kind === 'empty' ? (
      <StatusView kind="empty" size="compact" title={state.title} />
    ) : null;

  function onKeyDown(event: KeyboardEvent<HTMLTableRowElement>, row: Row) {
    if (event.target !== event.currentTarget) return;
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      onRowClick?.(row);
    }
  }

  return (
    <div className={[styles.tableWrap, className].filter(Boolean).join(' ')}>
      <table className={styles.table} aria-busy={state.kind === 'loading' || undefined}>
        <caption className={styles.srOnly}>{caption}</caption>
        <thead>
          <tr>
            {columns.map((column) => (
              <th
                key={column.key}
                scope="col"
                data-align={column.align}
                style={column.width ? { width: column.width } : undefined}
              >
                {column.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {stateCell ? (
            <tr className={styles.tableState}>
              <td colSpan={columns.length}>{stateCell}</td>
            </tr>
          ) : (
            rows.map((row) => {
              const key = getRowKey(row);
              return (
                <tr
                  key={key}
                  data-clickable={onRowClick ? 'true' : undefined}
                  aria-selected={selectedKey !== undefined ? selectedKey === key : undefined}
                  tabIndex={onRowClick ? 0 : undefined}
                  onClick={onRowClick ? () => onRowClick(row) : undefined}
                  onKeyDown={onRowClick ? (event) => onKeyDown(event, row) : undefined}
                >
                  {columns.map((column) =>
                    column.rowHeader ? (
                      <th key={column.key} scope="row" data-align={column.align}>
                        {column.render(row)}
                      </th>
                    ) : (
                      <td key={column.key} data-align={column.align}>
                        {column.render(row)}
                      </td>
                    ),
                  )}
                </tr>
              );
            })
          )}
        </tbody>
      </table>
      {footer}
    </div>
  );
}
