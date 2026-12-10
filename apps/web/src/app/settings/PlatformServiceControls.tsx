'use client';

import { PlatformAssistantPermissions } from './PlatformAssistantPermissions';
import { useWebLanguage } from '@/lib/useWebLanguage';
import styles from './settings.module.css';

export function PlatformServiceControls({ returnUrl }: { returnUrl?: string }) {
  const t = useWebLanguage();
  return (
    <section className={styles.stack}>
      <div className={styles.sectionHeading}>
        <h2>{t('平台權限', 'Platform permissions')}</h2>
      </div>
      <PlatformAssistantPermissions returnUrl={returnUrl ?? '/settings?section=platform'} />
    </section>
  );
}
