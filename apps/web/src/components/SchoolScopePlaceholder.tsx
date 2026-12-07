'use client';

import { useOptionalSelectedSchool } from './SelectedSchoolProvider';
import { SchoolSelector } from './SchoolSelector';
import { StatusView } from './ui/StatusView';
import styles from './SchoolScopePlaceholder.module.css';

/**
 * Shown instead of a campus-bound page until a real school is selected. Never
 * falls back to another school's data: a failed directory read pauses the page
 * with a retry, and an unknown or missing school asks for a choice.
 */
export function SchoolScopePlaceholder() {
  const selection = useOptionalSelectedSchool();
  if (selection?.catalogStatus === 'error') {
    return (
      <StatusView
        kind="error"
        size="inline"
        title="校園目錄暫時無法讀取"
        description="為避免顯示其他學校的資訊，此頁先暫停載入。"
        retryLabel="重新讀取校園"
        onRetry={selection.onRetryCatalog ?? (() => window.location.reload())}
      />
    );
  }
  if (selection?.selectionError && selection.catalogStatus === 'ready') {
    return (
      <section className={styles.scope} aria-label="重新選擇校園">
        {/* The selector below says why; the title alone names the problem. */}
        <StatusView kind="unavailable" size="inline" title="找不到這所校園" />
        <SchoolSelector />
      </section>
    );
  }
  if (
    selection && !selection.loading && selection.catalogStatus === 'ready' &&
    selection.selectedSchoolId === null
  ) {
    return (
      <section className={styles.scope} aria-label="選擇校園資料範圍">
        <StatusView
          kind="empty"
          size="inline"
          title="先選擇要瀏覽的校園"
          description="地圖、公車、公告與交流會依所選學校提供資料。"
        />
        <SchoolSelector />
      </section>
    );
  }
  return <StatusView kind="loading" size="inline" title="正在確認校園目錄…" />;
}
