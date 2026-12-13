import { resolveOfficialLostFoundEntry } from '@campus/shared/src/officialLostFound';
import { ExternalMark } from '@/components/ExternalMark';
import styles from './LostFound.module.css';

/** 學校公開的失物招領：不登入也顯示，直接連到校方頁面。 */
export function OfficialLostFound({ schoolId }: { schoolId: string | null | undefined }) {
  const entry = resolveOfficialLostFoundEntry(schoolId);
  if (!entry) return null;
  return (
    <section className={styles.panel} data-testid="official-lost-found">
      <h2>{entry.title}</h2>
      <a className="btn primary" href={entry.url} target="_blank" rel="noopener noreferrer">
        {entry.actionLabel}
        <ExternalMark />
      </a>
    </section>
  );
}
