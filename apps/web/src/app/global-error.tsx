'use client';

import { GlobalRecovery } from '@/components/GlobalRecovery';
import styles from '@/components/GlobalRecovery.module.css';

/** Root-layout failures cannot depend on the application's auth, campus or router providers. */
export default function GlobalError({ reset }: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <html lang="zh-Hant-TW" className={styles.document}>
      <head>
        <title>nuni｜頁面復原</title>
        <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
      </head>
      <body className={styles.body}>
        <GlobalRecovery onRetry={reset} />
      </body>
    </html>
  );
}
