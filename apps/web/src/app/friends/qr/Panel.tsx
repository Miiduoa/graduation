import type { ReactNode } from 'react';
import { SiteShell } from '@/components/SiteShell';
import styles from './qr.module.css';

export function Panel({ title, children }: { title: string; children: ReactNode }) {
  return (
    <SiteShell title={title} showAcademicNavigation={false}>
      <section className={styles.desk} aria-label={title}>
        {children}
      </section>
    </SiteShell>
  );
}
