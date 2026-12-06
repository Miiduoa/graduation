import type { Metadata } from 'next';
import { RequireAdmin } from '@/components/RequireAdmin';
import { SiteShell } from '@/components/SiteShell';
import { segmentTitle } from '@/lib/routeTitle';
import styles from './workbench.module.css';

export const metadata: Metadata = { title: segmentTitle('教學管理') };

export default function TeachingLayout({ children }: { children: React.ReactNode }) {
  return (
    <SiteShell title="教學管理">
      <div className={styles.workspace}><RequireAdmin>{children}</RequireAdmin></div>
    </SiteShell>
  );
}
