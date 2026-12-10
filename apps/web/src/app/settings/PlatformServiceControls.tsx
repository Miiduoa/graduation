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
        <p>
          {t(
            '選擇 nuni 可以替你的平台帳號準備哪些操作。變更後請按儲存。',
            'Choose which actions Nuni can prepare for your platform account, then save your changes.',
          )}
        </p>
      </div>
      <PlatformAssistantPermissions returnUrl={returnUrl ?? '/settings?section=platform'} />
    </section>
  );
}
