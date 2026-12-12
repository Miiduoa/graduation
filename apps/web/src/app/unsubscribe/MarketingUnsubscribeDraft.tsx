'use client';

import { useId, useRef, useState } from 'react';
import { SUPPORT_EMAIL } from '@/lib/legal';
import { Button } from '@/components/ui/Button';
import { Textarea } from '@/components/ui/Input';
import { ServiceSection } from '@/components/services/ServiceWorkspace';
import styles from './unsubscribe.module.css';

const subject = 'nuni 行銷訊息退訂';
const body = '您好，請停止使用這個寄件信箱及對應個人資料寄送 nuni 行銷訊息。請回覆處理結果，謝謝。';
const draft = `收件人：${SUPPORT_EMAIL}\n主旨：${subject}\n\n${body}`;
const mailto = `mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;

export function MarketingUnsubscribeDraft({
  showPrepareMailLink = true,
}: {
  showPrepareMailLink?: boolean;
}) {
  const helpId = useId();
  const draftField = useRef<HTMLTextAreaElement>(null);
  const [notice, setNotice] = useState('');

  async function copyDraft() {
    try {
      if (!navigator.clipboard?.writeText) throw new Error('clipboard unavailable');
      await navigator.clipboard.writeText(draft);
      setNotice('退訂信已複製。請貼到郵件程式，核對後自行寄出；退訂在寄出後才提出。');
    } catch {
      draftField.current?.focus();
      draftField.current?.select();
      setNotice('無法自動複製，已選取草稿。請使用複製指令或長按選取，再貼到郵件程式自行寄出。');
    }
  }

  function markOpened() {
    setNotice(
      '已嘗試開啟郵件程式。請核對後自行寄出，退訂在寄出後才提出；若沒有開啟，可複製草稿。',
    );
  }

  return (
    <div className={styles.draft}>
      <ServiceSection title="信件草稿">
        <dl className={styles.values}>
          <div>
            <dt>收件人</dt>
            <dd>
              <bdi>{SUPPORT_EMAIL}</bdi>
            </dd>
          </div>
          <div>
            <dt>主旨</dt>
            <dd>{subject}</dd>
          </div>
        </dl>
        <Textarea
          label="可複製的行銷退訂信"
          ref={draftField}
          readOnly
          value={draft}
          rows={7}
          aria-describedby={helpId}
        />
        <p id={helpId}>
          請使用收到訊息的原信箱自行寄出。沒有設定預設郵件程式時，可複製草稿後貼到你慣用的
          Webmail，再自行寄出。
        </p>
      </ServiceSection>
      <ServiceSection title="交接到郵件">
        <a className={`btn primary ${styles.mailLink}`} href={mailto} onClick={markOpened}>
          開啟退訂信
        </a>
        {showPrepareMailLink ? (
          <a className={`btn primary ${styles.mailLink}`} href={mailto} onClick={markOpened}>
            準備行銷退訂信
          </a>
        ) : null}
        <Button variant="outline" fullWidth type="button" onClick={() => void copyDraft()}>
          複製退訂信
        </Button>
      </ServiceSection>
      <p role="status" aria-live="polite">
        {notice}
      </p>
    </div>
  );
}
