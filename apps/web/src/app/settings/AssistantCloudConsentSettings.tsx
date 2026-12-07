'use client';

import { useNuniSession } from '@/features/nuni/Session';
import { forgetAssistantConsent, useAssistantConsentGrantedAt } from '@/lib/assistantConsentPreference';
import { formatTaipeiDateTime } from '@campus/shared/src/taipeiTime';
import styles from './AgentMemorySettings.module.css';

/** The remembered cloud-answer consent is browser-local and revocable here. */
export function AssistantCloudConsentSettings() {
  const nuni = useNuniSession();
  const accountId = nuni.session?.platformAccountId ?? '';
  const grantedAt = useAssistantConsentGrantedAt(accountId);
  if (!accountId) return null;
  return (
    <section className={styles.notice} aria-labelledby="assistant-cloud-consent">
      <h3 id="assistant-cloud-consent" className={styles.itemTitle}>雲端回答同意</h3>
      {grantedAt ? (
        <>
          <p>
            這個瀏覽器已記住你的同意（{formatTaipeiDateTime(grantedAt, { seconds: false })}），
            之後的對話會直接把問題與必要的摘要傳送給雲端模型產生回答。登出時會自動清除。
          </p>
          <div className={styles.actions}>
            <button type="button" className={styles.linkButton} onClick={() => forgetAssistantConsent(accountId)}>
              撤回同意
            </button>
          </div>
        </>
      ) : (
        <p>
          目前沒有記住同意。每次對話需要雲端回答時，助理會先請你勾選；在對話中選「以後都同意」才會記住，且只保存在這個瀏覽器。
        </p>
      )}
    </section>
  );
}
